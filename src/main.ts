import './styles/cogitator.css';
import { AudioEngine } from './audio/AudioEngine';
import { ERAS } from './data/eras';
import {
  EventPreviewMode,
  getEventCameraOffset,
  getEventCameraTarget,
  getEventsByEra,
  HistoricalEvent,
} from './data/events';
import { DEFAULT_TRACK_INDEX } from './data/tracks';
import { HololithScene, TacticalLayerId } from './scene/HololithScene';
import { CogitatorUI } from './ui/CogitatorUI';

function bootstrap(): void {
  const canvasContainer = document.getElementById('canvas-container');
  const uiRoot = document.getElementById('ui-root');

  if (!canvasContainer || !uiRoot) {
    throw new Error('Cogitator Hololith mount targets missing in DOM.');
  }

  const audioEngine = new AudioEngine();

  let activeEvent: HistoricalEvent | null = null;
  let previewMode: EventPreviewMode = 'after';

  let chroniclePlaying = false;
  let chronicleTimer: number | null = null;

  // Declare ui & scene with mutual coordination helpers
  let ui: CogitatorUI;
  let scene: HololithScene;

  const stopChronicle = (): void => {
    if (!chroniclePlaying) return;
    chroniclePlaying = false;
    if (chronicleTimer !== null) {
      window.clearTimeout(chronicleTimer);
      chronicleTimer = null;
    }
    ui.setChronicleState(false);
  };

  const focusEvent = (event: HistoricalEvent, fromAutoPlay = false): void => {
    activeEvent = event;
    previewMode = 'after';
    if (!fromAutoPlay) {
      stopChronicle();
    }
    scene.setEraProgress(event.eraIndex, false);
    scene.setEventPreview(event, 'after');
    scene.flyTo(getEventCameraTarget(event), getEventCameraOffset(event, 'after'), 1.25);
    ui.openEventDossier(event, 'after');
  };

  const clearSelectedEvent = (): void => {
    activeEvent = null;
    scene.setEventPreview(null, 'after');
    ui.closeEventDossier();
  };

  const stepChronicle = (eraIdx: number, eventIdx: number): void => {
    if (!chroniclePlaying) return;
    if (eraIdx >= ERAS.length) {
      stopChronicle();
      clearSelectedEvent();
      scene.resetCamera();
      return;
    }

    const eraEvents = getEventsByEra(eraIdx);
    if (eventIdx >= eraEvents.length) {
      stepChronicle(eraIdx + 1, 0);
      return;
    }

    const era = ERAS[eraIdx];
    const event = eraEvents[eventIdx];

    // Phase 1 (0s -> 5s): Show BEFORE state with event-scale camera zoom
    const targetPos = getEventCameraTarget(event);
    scene.setEraProgress(eraIdx, false);
    scene.setEventPreview(event, 'before');
    scene.flyTo(targetPos, getEventCameraOffset(event, 'before'), 1.35);
    activeEvent = event;
    previewMode = 'before';
    ui.openEventDossier(event, 'before');
    ui.setChronicleState(true, era, event, eventIdx + 1, eraEvents.length, 'before');
    audioEngine.playHoverBeep();

    const nextEraIdx = eventIdx + 1 < eraEvents.length ? eraIdx : eraIdx + 1;
    const nextEventIdx = eventIdx + 1 < eraEvents.length ? eventIdx + 1 : 0;

    chronicleTimer = window.setTimeout(() => {
      if (!chroniclePlaying) return;

      // Phase 2 (5s -> 10s): Transition smoothly to AFTER state & adapt zoom to expanded/receded impact
      previewMode = 'after';
      scene.setEventPreview(event, 'after');
      scene.flyTo(targetPos, getEventCameraOffset(event, 'after'), 1.35);
      ui.setDossierPreviewMode('after');
      ui.setChronicleState(true, era, event, eventIdx + 1, eraEvents.length, 'after');
      audioEngine.playMechanicalClick();

      chronicleTimer = window.setTimeout(() => {
        stepChronicle(nextEraIdx, nextEventIdx);
      }, 5000);
    }, 5000);
  };

  const toggleChronicle = (): void => {
    if (chroniclePlaying) {
      stopChronicle();
      return;
    }
    chroniclePlaying = true;
    const currentEraIdx = scene.getCurrentEraState().nearestEra.index;
    const startEraIdx = currentEraIdx >= ERAS.length - 1 ? 0 : currentEraIdx;
    stepChronicle(startEraIdx, 0);
  };

  scene = new HololithScene(canvasContainer, {
    onSelectEvent: (event) => {
      audioEngine.playMechanicalClick();
      focusEvent(event, false);
    },
    onHoverMarker: (event) => {
      if (event) {
        audioEngine.playHoverBeep();
      }
    },
    onHoverFleet: (info, screenX, screenY, isNewHover) => {
      if (isNewHover) {
        audioEngine.playHoverBeep();
      }
      ui.setFleetTooltip(info, screenX, screenY);
    },
    onNihilusHoverChange: (active) => {
      ui.setNihilusGlitch(active);
      audioEngine.setWarpStaticActive(active);
    },
    onUserCameraInteract: () => {
      if (chroniclePlaying) {
        stopChronicle();
      }
    },
  });

  ui = new CogitatorUI(uiRoot, {
    onInitialize: async () => {
      await audioEngine.unlock();
      audioEngine.playBootSequence();
      await audioEngine.selectTrack(DEFAULT_TRACK_INDEX, true);
    },
    onResetCamera: () => {
      stopChronicle();
      clearSelectedEvent();
      scene.resetCamera();
    },
    onSelectEra: (index: number) => {
      stopChronicle();
      if (activeEvent && activeEvent.eraIndex !== index) {
        clearSelectedEvent();
      }
      scene.setEraProgress(index, false);
    },
    onScrubEra: (progress: number) => {
      stopChronicle();
      const nearestIdx = Math.round(progress);
      if (activeEvent && activeEvent.eraIndex !== nearestIdx) {
        clearSelectedEvent();
      }
      scene.setEraProgress(progress, true);
    },
    onSelectEvent: (event: HistoricalEvent) => {
      focusEvent(event, false);
    },
    onCloseDossier: () => {
      clearSelectedEvent();
    },
    onPreviewModeChange: (mode: EventPreviewMode) => {
      previewMode = mode;
      if (activeEvent) {
        scene.setEventPreview(activeEvent, previewMode);
        scene.flyTo(
          getEventCameraTarget(activeEvent),
          getEventCameraOffset(activeEvent, previewMode),
          1.05
        );
      }
    },
    onToggleChronicle: () => {
      toggleChronicle();
    },
    onToggleLayer: (layer: TacticalLayerId, visible: boolean) => {
      scene.setLayerVisibility(layer, visible);
    },
    onTogglePlayPause: () => {
      void audioEngine.togglePlayPause();
    },
    onPrevTrack: () => {
      audioEngine.prevTrack();
    },
    onNextTrack: () => {
      audioEngine.nextTrack();
    },
    onSelectTrack: (index: number) => {
      void audioEngine.selectTrack(index, true);
    },
    onVolumeChange: (volume: number) => {
      audioEngine.setVolume(volume);
    },
    onToggleMute: () => {
      audioEngine.toggleMute();
    },
    onHoverSfx: () => {
      audioEngine.playHoverBeep();
    },
    onClickSfx: () => {
      audioEngine.playMechanicalClick();
    },
  });

  const unsubscribeAudio = audioEngine.subscribe((snapshot) => {
    ui.updateAudioState(snapshot);
  });

  let rafId = 0;
  let lastTime = performance.now();
  const startTime = lastTime;

  const tick = (now: number): void => {
    rafId = window.requestAnimationFrame(tick);

    const elapsed = (now - startTime) * 0.001;
    const delta = Math.min(0.1, (now - lastTime) * 0.001);
    lastTime = now;

    const metrics = audioEngine.getAudioMetrics();
    const isPlaying = audioEngine.getSnapshot().status === 'playing';

    scene.render(elapsed, delta, metrics.bassLevel);
    ui.syncEraVisualState(scene.getCurrentEraState(), metrics.bassLevel);
    ui.updateSpectrum(metrics.bands, isPlaying);
  };

  rafId = window.requestAnimationFrame(tick);

  window.addEventListener('beforeunload', () => {
    stopChronicle();
    window.cancelAnimationFrame(rafId);
    unsubscribeAudio();
    ui.dispose();
    audioEngine.dispose();
    scene.dispose();
  });
}

bootstrap();
