import { DEFAULT_TRACK_INDEX, getTrackUrl, TRACKS, TrackDefinition } from '../data/tracks';

export type TrackPlaybackStatus = 'locked' | 'loading' | 'playing' | 'paused' | 'missing';

export interface AudioStateSnapshot {
  unlocked: boolean;
  currentTrackIndex: number;
  currentTrack: TrackDefinition;
  status: TrackPlaybackStatus;
  volume: number;
  muted: boolean;
}

export interface AudioMetrics {
  bassLevel: number;
  bands: Float32Array;
}

interface AudioDeck {
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  trackIndex: number | null;
}

const CROSSFADE_SECONDS = 1.2;
const BAND_COUNT = 20;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxBusGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private warpNoiseBuffer: AudioBuffer | null = null;
  private warpStaticGain: GainNode | null = null;
  private warpStaticActive = false;

  private decks: [AudioDeck, AudioDeck] | null = null;
  private activeDeckIdx: 0 | 1 = 0;

  private freqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(128));
  private readonly bands = new Float32Array(BAND_COUNT);
  private smoothedBass = 0;

  private unlocked = false;
  private currentTrackIndex = DEFAULT_TRACK_INDEX;
  private status: TrackPlaybackStatus = 'locked';
  private volume = 0.72;
  private muted = false;

  private transitionId = 0;
  private cleanupTimer: number | null = null;
  private lastHoverBeepMs = 0;

  private readonly availabilityCache = new Map<number, boolean>();
  private readonly listeners = new Set<(state: AudioStateSnapshot) => void>();

  public subscribe(listener: (state: AudioStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSnapshot(): AudioStateSnapshot {
    return {
      unlocked: this.unlocked,
      currentTrackIndex: this.currentTrackIndex,
      currentTrack: TRACKS[this.currentTrackIndex],
      status: this.status,
      volume: this.volume,
      muted: this.muted,
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  public async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.muted ? 0 : this.volume;
      masterGain.connect(ctx.destination);
      this.masterGain = masterGain;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;
      analyser.connect(masterGain);
      this.analyser = analyser;
      this.freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

      const musicBusGain = ctx.createGain();
      musicBusGain.gain.value = 1;
      musicBusGain.connect(analyser);

      // SFX bus bypasses analyser so UI clicks do not spike the music spectrum
      const sfxBusGain = ctx.createGain();
      sfxBusGain.gain.value = 1;
      sfxBusGain.connect(masterGain);
      this.sfxBusGain = sfxBusGain;

      this.noiseBuffer = this.createNoiseBuffer(ctx);
      this.setupWarpStaticLoop(ctx, sfxBusGain);
      this.decks = [this.createDeck(ctx, musicBusGain), this.createDeck(ctx, musicBusGain)];
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this.unlocked = true;
    if (this.status === 'locked') {
      this.status = 'paused';
    }
    this.emit();
  }

  private createDeck(ctx: AudioContext, bus: GainNode): AudioDeck {
    const audio = new Audio();
    audio.loop = true;
    audio.preload = 'auto';
    audio.crossOrigin = 'anonymous';

    const source = ctx.createMediaElementSource(audio);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain);
    gain.connect(bus);

    return {
      audio,
      source,
      gain,
      trackIndex: null,
    };
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.08);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private async checkTrackAvailability(index: number): Promise<boolean> {
    const cached = this.availabilityCache.get(index);
    if (cached !== undefined) {
      return cached;
    }

    const track = TRACKS[index];
    if (!track) return false;
    const url = getTrackUrl(track);

    try {
      const response = await fetch(url, { method: 'HEAD' });
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      // Guard against Vite dev server / SPA fallback returning index.html with 200 OK
      const available =
        response.ok &&
        !contentType.includes('text/html') &&
        !contentType.includes('application/xhtml');
      this.availabilityCache.set(index, available);
      return available;
    } catch {
      this.availabilityCache.set(index, false);
      return false;
    }
  }

  public async selectTrack(index: number, autoplay = true): Promise<void> {
    const wrappedIndex = ((index % TRACKS.length) + TRACKS.length) % TRACKS.length;
    this.currentTrackIndex = wrappedIndex;

    if (!this.unlocked || !this.ctx || !this.decks) {
      this.emit();
      return;
    }

    const myTransitionId = ++this.transitionId;
    if (this.cleanupTimer !== null) {
      window.clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }

    this.status = 'loading';
    this.emit();

    const available = await this.checkTrackAvailability(wrappedIndex);
    if (myTransitionId !== this.transitionId) return;

    const outgoingDeck = this.decks[this.activeDeckIdx];
    const now = this.ctx.currentTime;

    if (!available) {
      // Gracefully fade out current deck and enter OFFLINE state with zero console errors
      outgoingDeck.gain.gain.cancelScheduledValues(now);
      outgoingDeck.gain.gain.setValueAtTime(outgoingDeck.gain.gain.value, now);
      outgoingDeck.gain.gain.linearRampToValueAtTime(0, now + CROSSFADE_SECONDS);

      this.status = 'missing';
      this.emit();

      this.cleanupTimer = window.setTimeout(() => {
        if (myTransitionId !== this.transitionId) return;
        outgoingDeck.audio.pause();
        this.cleanupTimer = null;
      }, (CROSSFADE_SECONDS + 0.06) * 1000);
      return;
    }

    const incomingIdx: 0 | 1 = this.activeDeckIdx === 0 ? 1 : 0;
    const incomingDeck = this.decks[incomingIdx];
    const trackUrl = getTrackUrl(TRACKS[wrappedIndex]);

    if (incomingDeck.trackIndex !== wrappedIndex || incomingDeck.audio.src === '') {
      incomingDeck.audio.src = trackUrl;
      incomingDeck.audio.currentTime = 0;
      incomingDeck.trackIndex = wrappedIndex;
    }

    if (!autoplay) {
      outgoingDeck.gain.gain.cancelScheduledValues(now);
      outgoingDeck.gain.gain.setValueAtTime(outgoingDeck.gain.gain.value, now);
      outgoingDeck.gain.gain.linearRampToValueAtTime(0, now + 0.15);
      window.setTimeout(() => {
        if (myTransitionId === this.transitionId) {
          outgoingDeck.audio.pause();
        }
      }, 170);

      this.activeDeckIdx = incomingIdx;
      incomingDeck.gain.gain.setValueAtTime(0, now);
      this.status = 'paused';
      this.emit();
      return;
    }

    incomingDeck.gain.gain.cancelScheduledValues(now);
    incomingDeck.gain.gain.setValueAtTime(0, now);

    try {
      await incomingDeck.audio.play();
    } catch {
      if (myTransitionId !== this.transitionId) return;
      this.status = 'missing';
      this.emit();
      return;
    }

    if (myTransitionId !== this.transitionId) {
      incomingDeck.audio.pause();
      return;
    }

    const fadeStart = this.ctx.currentTime;
    const outgoingHasAudio =
      !outgoingDeck.audio.paused && outgoingDeck.gain.gain.value > 0.001;

    if (outgoingHasAudio) {
      outgoingDeck.gain.gain.cancelScheduledValues(fadeStart);
      outgoingDeck.gain.gain.setValueAtTime(outgoingDeck.gain.gain.value, fadeStart);
      outgoingDeck.gain.gain.linearRampToValueAtTime(0, fadeStart + CROSSFADE_SECONDS);
    } else {
      outgoingDeck.gain.gain.setValueAtTime(0, fadeStart);
    }

    incomingDeck.gain.gain.cancelScheduledValues(fadeStart);
    incomingDeck.gain.gain.setValueAtTime(0, fadeStart);
    incomingDeck.gain.gain.linearRampToValueAtTime(1, fadeStart + CROSSFADE_SECONDS);

    this.activeDeckIdx = incomingIdx;
    this.status = 'playing';
    this.emit();

    this.cleanupTimer = window.setTimeout(() => {
      if (myTransitionId !== this.transitionId) return;
      outgoingDeck.audio.pause();
      this.cleanupTimer = null;
    }, (CROSSFADE_SECONDS + 0.06) * 1000);
  }

  public async togglePlayPause(): Promise<void> {
    if (!this.unlocked) {
      await this.unlock();
    }
    if (!this.ctx || !this.decks) return;

    if (this.status === 'missing') {
      // Retry current track availability in case user added audio files
      this.availabilityCache.delete(this.currentTrackIndex);
      await this.selectTrack(this.currentTrackIndex, true);
      return;
    }

    const activeDeck = this.decks[this.activeDeckIdx];
    const now = this.ctx.currentTime;

    if (this.status === 'playing') {
      activeDeck.gain.gain.cancelScheduledValues(now);
      activeDeck.gain.gain.setValueAtTime(activeDeck.gain.gain.value, now);
      activeDeck.gain.gain.linearRampToValueAtTime(0, now + 0.14);

      this.status = 'paused';
      this.emit();

      const pauseId = ++this.transitionId;
      window.setTimeout(() => {
        if (pauseId === this.transitionId && this.status === 'paused') {
          activeDeck.audio.pause();
        }
      }, 150);
    } else {
      if (activeDeck.trackIndex !== this.currentTrackIndex || !activeDeck.audio.src) {
        await this.selectTrack(this.currentTrackIndex, true);
        return;
      }

      try {
        await activeDeck.audio.play();
        const resumeTime = this.ctx.currentTime;
        activeDeck.gain.gain.cancelScheduledValues(resumeTime);
        activeDeck.gain.gain.setValueAtTime(activeDeck.gain.gain.value, resumeTime);
        activeDeck.gain.gain.linearRampToValueAtTime(1, resumeTime + 0.18);
        this.status = 'playing';
        this.emit();
      } catch {
        this.status = 'missing';
        this.emit();
      }
    }
  }

  public nextTrack(): void {
    void this.selectTrack(this.currentTrackIndex + 1, true);
  }

  public prevTrack(): void {
    void this.selectTrack(this.currentTrackIndex - 1, true);
  }

  public setVolume(value: number): void {
    this.volume = Math.min(1, Math.max(0, value));
    if (this.volume > 0 && this.muted) {
      this.muted = false;
    }
    if (this.ctx && this.masterGain) {
      const target = this.muted ? 0 : this.volume;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.03);
    }
    this.emit();
  }

  public toggleMute(): void {
    this.muted = !this.muted;
    if (this.ctx && this.masterGain) {
      const target = this.muted ? 0 : this.volume;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.03);
    }
    this.emit();
  }

  public getAudioMetrics(): AudioMetrics {
    if (!this.unlocked || !this.analyser || this.status !== 'playing' || this.muted) {
      this.smoothedBass *= 0.86;
      for (let i = 0; i < BAND_COUNT; i++) {
        this.bands[i] *= 0.84;
      }
      return {
        bassLevel: this.smoothedBass,
        bands: this.bands,
      };
    }

    this.analyser.getByteFrequencyData(this.freqData);

    // Sub-bass + bass bins (0..4 at 48kHz / 256 FFT ≈ 0..937Hz)
    let bassSum = 0;
    const bassBins = 5;
    for (let i = 0; i < bassBins; i++) {
      bassSum += this.freqData[i] / 255;
    }
    const rawBass = Math.min(1, (bassSum / bassBins) * 1.15);
    this.smoothedBass += (rawBass - this.smoothedBass) * 0.28;

    // Map lower ~68% of frequency bins (most musical energy) into 20 retro spectrum bars
    const usableBins = Math.floor(this.freqData.length * 0.68);
    const binsPerBand = Math.max(1, Math.floor(usableBins / BAND_COUNT));

    for (let b = 0; b < BAND_COUNT; b++) {
      const start = b * binsPerBand;
      const end = Math.min(this.freqData.length, start + binsPerBand);
      let sum = 0;
      for (let i = start; i < end; i++) {
        sum += this.freqData[i] / 255;
      }
      const val = Math.min(1, (sum / Math.max(1, end - start)) * 1.08);
      this.bands[b] += (val - this.bands[b]) * 0.45;
    }

    return {
      bassLevel: this.smoothedBass,
      bands: this.bands,
    };
  }

  public playHoverBeep(): void {
    if (!this.unlocked || !this.ctx || !this.sfxBusGain || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastHoverBeepMs < 48) return;
    this.lastHoverBeepMs = nowMs;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(1380, now);
    osc.frequency.exponentialRampToValueAtTime(1590, now + 0.028);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.022, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.034);

    osc.connect(gain);
    gain.connect(this.sfxBusGain);

    osc.start(now);
    osc.stop(now + 0.038);
  }

  public playMechanicalClick(): void {
    if (!this.unlocked || !this.ctx || !this.sfxBusGain || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Crisp filtered noise burst (tactile mechanical switch transient)
    if (this.noiseBuffer) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1950, now);
      filter.Q.setValueAtTime(2.3, now);

      const noiseGain = this.ctx.createGain();
      noiseGain.gain.setValueAtTime(0.055, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(this.sfxBusGain);
      noise.start(now);
      noise.stop(now + 0.026);
    }

    // 2. Low relay thud
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(120, now + 0.04);

    oscGain.gain.setValueAtTime(0.048, now);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);

    osc.connect(oscGain);
    oscGain.connect(this.sfxBusGain);
    osc.start(now);
    osc.stop(now + 0.048);
  }

  private setupWarpStaticLoop(ctx: AudioContext, sfxBus: GainNode): void {
    // 1.4s deterministic crackle-textured buffer for Imperium Nihilus hover interference
    const length = Math.floor(ctx.sampleRate * 1.4);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      const baseNoise = (Math.random() * 2 - 1) * 0.35;
      const crackle = Math.random() > 0.992 ? (Math.random() * 2 - 1) * 0.95 : 0;
      data[i] = baseNoise + crackle;
    }
    this.warpNoiseBuffer = buffer;

    const warpGain = ctx.createGain();
    warpGain.gain.value = 0;
    warpGain.connect(sfxBus);
    this.warpStaticGain = warpGain;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.warpNoiseBuffer;
    noiseSrc.loop = true;

    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.value = 2150;
    bandpass.Q.value = 1.8;

    noiseSrc.connect(bandpass);
    bandpass.connect(warpGain);
    noiseSrc.start();

    // Subtle low warp hum
    const buzzOsc = ctx.createOscillator();
    buzzOsc.type = 'sawtooth';
    buzzOsc.frequency.value = 64;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 180;

    const buzzGain = ctx.createGain();
    buzzGain.gain.value = 0.25;

    buzzOsc.connect(lowpass);
    lowpass.connect(buzzGain);
    buzzGain.connect(warpGain);
    buzzOsc.start();
  }

  public setWarpStaticActive(active: boolean): void {
    if (this.warpStaticActive === active) return;
    this.warpStaticActive = active;
    if (!this.unlocked || !this.ctx || !this.warpStaticGain) return;

    const now = this.ctx.currentTime;
    const targetGain = active && !this.muted ? 0.032 : 0;
    this.warpStaticGain.gain.cancelScheduledValues(now);
    this.warpStaticGain.gain.setValueAtTime(this.warpStaticGain.gain.value, now);
    this.warpStaticGain.gain.linearRampToValueAtTime(targetGain, now + (active ? 0.12 : 0.18));

    if (active && !this.muted && this.sfxBusGain && this.noiseBuffer) {
      // Soft initial electric static spark when crossing into Imperium Nihilus
      const spark = this.ctx.createBufferSource();
      spark.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2400, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.028, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      spark.connect(hp);
      hp.connect(g);
      g.connect(this.sfxBusGain);
      spark.start(now);
      spark.stop(now + 0.06);
    }
  }

  public playBootSequence(): void {
    if (!this.unlocked || !this.ctx || !this.sfxBusGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [440, 660, 880, 1320];

    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.sfxBusGain) return;
      const start = now + idx * 0.075;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = idx === notes.length - 1 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.04, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);

      osc.connect(gain);
      gain.connect(this.sfxBusGain);
      osc.start(start);
      osc.stop(start + 0.17);
    });
  }

  public dispose(): void {
    if (this.cleanupTimer !== null) {
      window.clearTimeout(this.cleanupTimer);
    }
    if (this.decks) {
      for (const deck of this.decks) {
        deck.audio.pause();
        deck.audio.src = '';
      }
    }
    if (this.ctx) {
      void this.ctx.close();
    }
  }
}
