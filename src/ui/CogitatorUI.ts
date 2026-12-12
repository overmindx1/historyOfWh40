import { AudioStateSnapshot } from '../audio/AudioEngine';
import { ERAS, EraDefinition, InterpolatedEraState } from '../data/eras';
import { EventPreviewMode, EVENTS, getEventsByEra, HistoricalEvent } from '../data/events';
import { FACTION_BY_ID, FACTIONS, FactionId } from '../data/factions';
import { TRACKS } from '../data/tracks';
import { FleetHoverInfo } from '../scene/FleetModels';
import { TacticalLayerId } from '../scene/HololithScene';

export interface CogitatorUICallbacks {
  onInitialize: () => void;
  onResetCamera: () => void;
  onSelectEra: (index: number) => void;
  onScrubEra: (progress: number) => void;
  onSelectEvent: (event: HistoricalEvent) => void;
  onCloseDossier: () => void;
  onPreviewModeChange: (mode: EventPreviewMode) => void;
  onToggleChronicle: () => void;
  onToggleLayer: (layer: TacticalLayerId, visible: boolean) => void;
  onTogglePlayPause: () => void;
  onPrevTrack: () => void;
  onNextTrack: () => void;
  onSelectTrack: (index: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onHoverSfx: () => void;
  onClickSfx: () => void;
}

const ROLE_LABELS_ZH: Record<FleetHoverInfo['role'], string> = {
  crusade: '遠征主力 // CRUSADE',
  assault: '進攻突襲 // ASSAULT',
  defense: '防禦攔截 // DEFENSE',
  reinforce: '增援推進 // REINFORCE',
  retreat: '撤退轉進 // RETREAT',
};

const LAYER_CONFIG: ReadonlyArray<{ id: TacticalLayerId; label: string }> = [
  { id: 'polarGrid', label: '星域網格' },
  { id: 'territories', label: '勢力區塊' },
  { id: 'anomalies', label: '重大異常' },
  { id: 'routes', label: '遠征航線' },
];

export class CogitatorUI {
  private readonly root: HTMLElement;
  private readonly callbacks: CogitatorUICallbacks;

  private hudLayer!: HTMLElement;
  private bootOverlay!: HTMLElement;

  // Telemetry refs
  private telemetryPanel!: HTMLElement;
  private telemetryStatusPill!: HTMLElement;
  private telemetryEraCode!: HTMLElement;
  private telemetryEraZh!: HTMLElement;
  private telemetryEraDate!: HTMLElement;
  private telemetryEraSummary!: HTMLElement;
  private telemetryEventsList!: HTMLUListElement;
  private astronomicanBarFill!: HTMLElement;
  private astronomicanPct!: HTMLElement;

  // Pure view toggle refs
  private pureViewBtn!: HTMLButtonElement;

  // Right tactical & dossier refs
  private rightColumn!: HTMLElement;
  private layerButtons = new Map<TacticalLayerId, HTMLButtonElement>();
  private readonly layerState: Record<TacticalLayerId, boolean> = {
    polarGrid: true,
    territories: true,
    anomalies: true,
    routes: true,
  };
  private dominionBarSegments = new Map<FactionId, HTMLElement>();
  private dominionLegendEl!: HTMLElement;

  private dossierFactionBadge!: HTMLElement;
  private dossierTitleZh!: HTMLElement;
  private dossierDate!: HTMLElement;
  private dossierSector!: HTMLElement;
  private dossierLore!: HTMLElement;
  private dossierBeforeBtn!: HTMLButtonElement;
  private dossierAfterBtn!: HTMLButtonElement;
  private dossierImpactNote!: HTMLElement;

  // Chronicle & Nihilus refs
  private chronicleBtn!: HTMLButtonElement;
  private chronicleSubtitleBar!: HTMLElement;
  private chronicleSubtitleKicker!: HTMLElement;
  private chronicleSubtitleText!: HTMLElement;

  // Fleet tactical tooltip refs
  private fleetTooltipEl!: HTMLElement;
  private fleetTooltipSwatch!: HTMLElement;
  private fleetTooltipTitle!: HTMLElement;
  private fleetTooltipMeta!: HTMLElement;

  // Timeline refs
  private eraButtons: HTMLButtonElement[] = [];
  private eraSlider!: HTMLInputElement;
  private eraActiveReadout!: HTMLElement;
  private isDraggingSlider = false;

  // Vox audio refs
  private voxStatusBadge!: HTMLElement;
  private voxTrackSelect!: HTMLSelectElement;
  private voxPlayBtn!: HTMLButtonElement;
  private voxMuteBtn!: HTMLButtonElement;
  private voxVolumeSlider!: HTMLInputElement;
  private voxOfflineHint!: HTMLElement;
  private spectrumCanvas!: HTMLCanvasElement;
  private spectrumCtx: CanvasRenderingContext2D | null = null;
  private readonly peakCaps = new Float32Array(20);

  private activeEraIndex = 0;
  private lastRenderedEraKey = -1;
  private lastLegendSignature = '';
  private selectedEvent: HistoricalEvent | null = null;
  private pureView = false;
  private booted = false;

  constructor(root: HTMLElement, callbacks: CogitatorUICallbacks) {
    this.root = root;
    this.callbacks = callbacks;
    this.render();
    this.bindEvents();
    this.applyEraHeader(ERAS[0]);
  }

  private render(): void {
    const initialEra = ERAS[0];

    const eraNodesHtml = ERAS.map(
      (era, idx) => `
        <button
          type="button"
          class="era-node-btn ${idx === 0 ? 'is-active' : ''}"
          data-era-index="${idx}"
          data-threat="${era.threatLevel}"
          title="${era.code} ${era.nameZh} (${era.imperialDate})"
        >
          <span class="era-node-diamond"></span>
          <span class="era-node-code">${era.code}</span>
          <span class="era-node-name">${era.nameZh}</span>
          <span class="era-node-date">${era.imperialDate}</span>
        </button>
      `
    ).join('');

    const trackOptionsHtml = TRACKS.map(
      (track) => `
        <option value="${track.index}">
          ${String(track.index + 1).padStart(2, '0')}/05 // ${track.displayTitle}
        </option>
      `
    ).join('');

    const layerButtonsHtml = LAYER_CONFIG.map(
      (layer) => `
        <button
          type="button"
          class="chamfer-btn layer-toggle-btn is-active"
          data-layer-id="${layer.id}"
          aria-pressed="true"
        >
          <span>${layer.label}</span>
          <span class="layer-dot"></span>
        </button>
      `
    ).join('');

    const dominionSegmentsHtml = FACTIONS.map(
      (faction) => `
        <div
          class="dominion-bar-segment"
          data-faction-seg="${faction.id}"
          style="background-color: ${faction.color}; width: ${initialEra.factionShares[faction.id] ?? 0}%"
          title="${faction.nameZh}"
        ></div>
      `
    ).join('');

    this.root.innerHTML = `
      <div class="crt-overlay" aria-hidden="true"></div>

      <div class="chamfer-box nihilus-warning-banner" id="nihilus-warning-banner" aria-live="polite">
        ⚠ IMPERIUM NIHILUS // 星炬訊號中斷 · 亞空間干擾偵測
      </div>

      <div class="boot-overlay" id="boot-overlay">
        <div class="chamfer-box boot-terminal">
          <div class="boot-header">
            <span>ADEPTUS MECHANICUS // NOOSPHERIC COGITATOR MK.IX</span>
            <span class="boot-clearance">
              <span class="pulse-dot"></span>
              CLEARANCE: VERMILION
            </span>
          </div>
          <h1 class="boot-title">WARHAMMER 40,000 // TACTICAL HOLOLITH</h1>
          <p class="boot-subtitle">銀河演變戰術全息桌 — SEGMENTUM POLAR PROJECTION SYSTEM</p>
          <div class="boot-log">
            <div class="boot-log-line">
              <span>&gt; ASTRONOMICAN_CARTOGRAPHY.DAT (30,000 STARS)</span>
              <span class="boot-log-ok">[CALIBRATED]</span>
            </div>
            <div class="boot-log-line">
              <span>&gt; VORONOI_FACTION_DOMINION.SHD (08 FACTIONS)</span>
              <span class="boot-log-ok">[ONLINE]</span>
            </div>
            <div class="boot-log-line">
              <span>&gt; EVENT_BEACONS_ARCHIVE.JSON (${EVENTS.length} NODES // FLY-TO)</span>
              <span class="boot-log-ok">[INDEXED]</span>
            </div>
            <div class="boot-log-line">
              <span>&gt; HOLOLITH_TABLE &amp; LANDMARKS.GLB (DRACO/FALLBACK)</span>
              <span class="boot-log-ok">[ARMED]</span>
            </div>
            <div class="boot-log-line">
              <span>&gt; VOX_AUDIO_SYNTH &amp; WARP_STATIC_BUS</span>
              <span class="boot-log-ok">[AWAITING BIOMETRIC INPUT]</span>
            </div>
          </div>
          <div class="boot-action-row">
            <button type="button" class="chamfer-btn boot-init-btn" id="boot-init-btn">
              [ 認證通過：點擊啟動戰術全息桌 / INITIALIZE HOLOLITH ]
            </button>
            <div class="boot-note">
              操作提示：點擊星圖事件標記開啟考吉特戰報 · 拖曳滑桿演變疆域 · [▶ 播放歷史] 自動巡禮 · [H] 純淨模式
            </div>
          </div>
        </div>
      </div>

      <div class="hud-layer" id="hud-layer">
        <div class="hud-top-row">
          <aside class="chamfer-box telemetry-panel hud-fadeable" id="telemetry-panel" data-threat="${initialEra.threatLevel}">
            <div class="telemetry-kicker">
              <span>COGITATOR HOLOLITH // TACTICAL FEED</span>
              <span class="telemetry-status-pill" id="telemetry-status-pill" data-threat="${initialEra.threatLevel}">
                ${initialEra.statusTag}
              </span>
            </div>
            <div class="telemetry-era-title">
              <span class="telemetry-era-code" id="telemetry-era-code">[${initialEra.code}]</span>
              <span class="telemetry-era-zh" id="telemetry-era-zh">${initialEra.nameZh}</span>
              <span class="telemetry-era-date" id="telemetry-era-date">${initialEra.imperialDate}</span>
            </div>
            <p class="telemetry-era-summary" id="telemetry-era-summary">${initialEra.summaryZh}</p>
            <ul class="era-events-list" id="era-events-list"></ul>
            <div class="astronomican-meter-row">
              <span>ASTRONOMICAN SIGNAL</span>
              <div class="astronomican-bar-track">
                <div class="astronomican-bar-fill" id="astronomican-bar-fill"></div>
              </div>
              <span class="astronomican-pct" id="astronomican-pct">132%</span>
            </div>
          </aside>

          <div class="hud-right-column hud-fadeable" id="hud-right-column">
            <div class="top-controls-cluster">
              <button type="button" class="chamfer-btn" id="btn-reset-camera">
                [重置全景視角]
              </button>
              <button type="button" class="chamfer-btn" id="btn-pure-view">
                [隱藏介面 / 純淨觀賞模式]
              </button>
            </div>

            <section class="chamfer-box right-tactical-panel right-tactical-panel--overview" aria-label="戰術圖層開關">
              <div class="right-panel-title">
                <span>TACTICAL LAYERS // 圖層開關</span>
                <span class="panel-header-sub">4 CHANNELS</span>
              </div>
              <div class="layer-toggles-grid">
                ${layerButtonsHtml}
              </div>
            </section>

            <section class="chamfer-box right-tactical-panel right-tactical-panel--overview" aria-label="銀河勢力佔比">
              <div class="right-panel-title">
                <span>GALACTIC DOMINION // 勢力佔比</span>
                <span class="panel-header-sub">LIVE TELEMETRY</span>
              </div>
              <div class="dominion-stacked-bar" id="dominion-stacked-bar">
                ${dominionSegmentsHtml}
              </div>
              <div class="dominion-legend-grid" id="dominion-legend-grid"></div>
            </section>

            <aside class="chamfer-box dossier-panel" id="dossier-panel" aria-label="考吉特戰報面板">
              <div class="dossier-header">
                <span id="dossier-faction-badge">COGITATOR BATTLE DOSSIER</span>
                <button type="button" class="chamfer-btn dossier-close-btn" id="dossier-close-btn">
                  [× 關閉戰報]
                </button>
              </div>
              <h2 class="dossier-title-zh" id="dossier-title-zh"></h2>
              <div class="dossier-meta">
                <span id="dossier-date"></span>
                <span class="dossier-sector" id="dossier-sector"></span>
              </div>
              <p class="dossier-lore" id="dossier-lore"></p>
              <div class="dossier-preview-box">
                <span class="dossier-preview-label">演變預覽 // LOCAL TERRITORY SHIFT</span>
                <div class="dossier-toggle-row">
                  <button type="button" class="chamfer-btn dossier-mode-btn" id="dossier-before-btn">
                    事件前 BEFORE
                  </button>
                  <button type="button" class="chamfer-btn dossier-mode-btn is-active" id="dossier-after-btn">
                    事件後 AFTER
                  </button>
                </div>
                <p class="dossier-impact-note" id="dossier-impact-note" data-mode="after"></p>
              </div>
            </aside>
          </div>
        </div>

        <div class="chamfer-box fleet-tactical-tooltip" id="fleet-tactical-tooltip" aria-hidden="true">
          <div class="fleet-tooltip-header">
            <span class="fleet-tooltip-swatch" id="fleet-tooltip-swatch"></span>
            <span class="fleet-tooltip-title" id="fleet-tooltip-title"></span>
          </div>
          <div class="fleet-tooltip-meta" id="fleet-tooltip-meta"></div>
        </div>

        <button type="button" class="chamfer-btn restore-ui-btn" id="btn-restore-ui">
          [顯示介面 / RESTORE HUD]
        </button>

        <div class="chamfer-box chronicle-subtitle-bar hud-fadeable" id="chronicle-subtitle-bar" aria-live="polite">
          <div class="chronicle-subtitle-kicker" id="chronicle-subtitle-kicker"></div>
          <div class="chronicle-subtitle-text" id="chronicle-subtitle-text"></div>
        </div>

        <div class="hud-bottom-dock hud-fadeable">
          <section class="chamfer-box timeline-panel" aria-label="銀河編年史時間軸">
            <div class="panel-header">
              <span>CHRONO-KEYFRAMES // 銀河演變關鍵時代 (01 — 09)</span>
              <span class="panel-header-sub" id="era-active-readout">
                01 // ${initialEra.nameEn} (${initialEra.imperialDate})
              </span>
            </div>
            <div class="timeline-controls-row">
              <button type="button" class="chamfer-btn chronicle-play-btn" id="btn-chronicle-play">
                [▶ 播放歷史]
              </button>
              <button type="button" class="chamfer-btn era-step-btn" id="btn-era-prev" title="上一時代">
                &lt;
              </button>
              <div class="timeline-track-wrapper">
                <div class="timeline-rail" id="timeline-rail">
                  ${eraNodesHtml}
                </div>
                <input
                  type="range"
                  class="era-range-slider"
                  id="era-range-slider"
                  min="0"
                  max="${ERAS.length - 1}"
                  step="0.01"
                  value="0"
                  aria-label="時代節點平滑時間軸滑桿"
                />
              </div>
              <button type="button" class="chamfer-btn era-step-btn" id="btn-era-next" title="下一時代">
                &gt;
              </button>
            </div>
          </section>

          <section class="chamfer-box vox-panel" aria-label="考吉特音訊系統">
            <div class="panel-header">
              <span>VOX-CASTER // 音訊矩陣</span>
              <span class="vox-status-badge" id="vox-status-badge" data-status="locked">
                LOCKED
              </span>
            </div>
            <div class="vox-track-row">
              <select class="vox-track-select" id="vox-track-select" aria-label="選擇背景音軌">
                ${trackOptionsHtml}
              </select>
            </div>
            <canvas
              class="vox-spectrum-canvas"
              id="vox-spectrum-canvas"
              width="320"
              height="42"
            ></canvas>
            <div class="vox-controls-row">
              <div class="vox-transport-group">
                <button type="button" class="chamfer-btn vox-transport-btn" id="vox-prev-btn" title="上一首">
                  |&lt;
                </button>
                <button type="button" class="chamfer-btn vox-transport-btn" id="vox-play-btn">
                  PLAY
                </button>
                <button type="button" class="chamfer-btn vox-transport-btn" id="vox-next-btn" title="下一首">
                  &gt;|
                </button>
              </div>
              <div class="vox-volume-group">
                <button type="button" class="chamfer-btn vox-transport-btn" id="vox-mute-btn">
                  VOL
                </button>
                <input
                  type="range"
                  class="vox-volume-slider"
                  id="vox-volume-slider"
                  min="0"
                  max="1"
                  step="0.01"
                  value="0.72"
                  aria-label="音量控制"
                />
              </div>
            </div>
            <div class="vox-offline-hint" id="vox-offline-hint"></div>
          </section>
        </div>
      </div>
    `;

    this.hudLayer = this.requireEl('#hud-layer');
    this.bootOverlay = this.requireEl('#boot-overlay');
    this.telemetryPanel = this.requireEl('#telemetry-panel');
    this.telemetryStatusPill = this.requireEl('#telemetry-status-pill');
    this.telemetryEraCode = this.requireEl('#telemetry-era-code');
    this.telemetryEraZh = this.requireEl('#telemetry-era-zh');
    this.telemetryEraDate = this.requireEl('#telemetry-era-date');
    this.telemetryEraSummary = this.requireEl('#telemetry-era-summary');
    this.telemetryEventsList = this.requireEl<HTMLUListElement>('#era-events-list');
    this.astronomicanBarFill = this.requireEl('#astronomican-bar-fill');
    this.astronomicanPct = this.requireEl('#astronomican-pct');

    this.pureViewBtn = this.requireEl<HTMLButtonElement>('#btn-pure-view');
    this.rightColumn = this.requireEl('#hud-right-column');
    this.eraButtons = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.era-node-btn'));
    this.eraSlider = this.requireEl<HTMLInputElement>('#era-range-slider');
    this.eraActiveReadout = this.requireEl('#era-active-readout');

    for (const cfg of LAYER_CONFIG) {
      this.layerButtons.set(
        cfg.id,
        this.requireEl<HTMLButtonElement>(`[data-layer-id="${cfg.id}"]`)
      );
    }

    for (const faction of FACTIONS) {
      this.dominionBarSegments.set(
        faction.id,
        this.requireEl(`[data-faction-seg="${faction.id}"]`)
      );
    }
    this.dominionLegendEl = this.requireEl('#dominion-legend-grid');

    this.dossierFactionBadge = this.requireEl('#dossier-faction-badge');
    this.dossierTitleZh = this.requireEl('#dossier-title-zh');
    this.dossierDate = this.requireEl('#dossier-date');
    this.dossierSector = this.requireEl('#dossier-sector');
    this.dossierLore = this.requireEl('#dossier-lore');
    this.dossierBeforeBtn = this.requireEl<HTMLButtonElement>('#dossier-before-btn');
    this.dossierAfterBtn = this.requireEl<HTMLButtonElement>('#dossier-after-btn');
    this.dossierImpactNote = this.requireEl('#dossier-impact-note');

    this.chronicleBtn = this.requireEl<HTMLButtonElement>('#btn-chronicle-play');
    this.chronicleSubtitleBar = this.requireEl('#chronicle-subtitle-bar');
    this.chronicleSubtitleKicker = this.requireEl('#chronicle-subtitle-kicker');
    this.chronicleSubtitleText = this.requireEl('#chronicle-subtitle-text');

    this.fleetTooltipEl = this.requireEl('#fleet-tactical-tooltip');
    this.fleetTooltipSwatch = this.requireEl('#fleet-tooltip-swatch');
    this.fleetTooltipTitle = this.requireEl('#fleet-tooltip-title');
    this.fleetTooltipMeta = this.requireEl('#fleet-tooltip-meta');

    this.voxStatusBadge = this.requireEl('#vox-status-badge');
    this.voxTrackSelect = this.requireEl<HTMLSelectElement>('#vox-track-select');
    this.voxPlayBtn = this.requireEl<HTMLButtonElement>('#vox-play-btn');
    this.voxMuteBtn = this.requireEl<HTMLButtonElement>('#vox-mute-btn');
    this.voxVolumeSlider = this.requireEl<HTMLInputElement>('#vox-volume-slider');
    this.voxOfflineHint = this.requireEl('#vox-offline-hint');
    this.spectrumCanvas = this.requireEl<HTMLCanvasElement>('#vox-spectrum-canvas');
    this.spectrumCtx = this.spectrumCanvas.getContext('2d');
  }

  private requireEl<T extends HTMLElement = HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) {
      throw new Error(`Missing required UI element: ${selector}`);
    }
    return el;
  }

  private bindEvents(): void {
    const bootBtn = this.requireEl<HTMLButtonElement>('#boot-init-btn');
    bootBtn.addEventListener('click', () => {
      this.dismissBootOverlay();
      this.callbacks.onInitialize();
    });

    const resetBtn = this.requireEl<HTMLButtonElement>('#btn-reset-camera');
    resetBtn.addEventListener('click', () => {
      this.callbacks.onClickSfx();
      this.callbacks.onResetCamera();
    });

    this.pureViewBtn.addEventListener('click', () => {
      this.callbacks.onClickSfx();
      this.togglePureView();
    });

    const restoreBtn = this.requireEl<HTMLButtonElement>('#btn-restore-ui');
    restoreBtn.addEventListener('click', () => {
      this.callbacks.onClickSfx();
      this.setPureView(false);
    });

    for (const [layerId, btn] of this.layerButtons) {
      btn.addEventListener('click', () => {
        this.callbacks.onClickSfx();
        const nextVisible = !this.layerState[layerId];
        this.layerState[layerId] = nextVisible;
        btn.classList.toggle('is-active', nextVisible);
        btn.setAttribute('aria-pressed', String(nextVisible));
        this.callbacks.onToggleLayer(layerId, nextVisible);
      });
    }

    this.requireEl('#dossier-close-btn').addEventListener('click', () => {
      this.callbacks.onClickSfx();
      this.closeEventDossier();
      this.callbacks.onCloseDossier();
    });

    this.dossierBeforeBtn.addEventListener('click', () => {
      this.callbacks.onClickSfx();
      this.setDossierPreviewMode('before');
      this.callbacks.onPreviewModeChange('before');
    });

    this.dossierAfterBtn.addEventListener('click', () => {
      this.callbacks.onClickSfx();
      this.setDossierPreviewMode('after');
      this.callbacks.onPreviewModeChange('after');
    });

    this.chronicleBtn.addEventListener('click', () => {
      this.callbacks.onClickSfx();
      this.callbacks.onToggleChronicle();
    });

    this.eraButtons.forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        this.callbacks.onClickSfx();
        this.activeEraIndex = idx;
        this.callbacks.onSelectEra(idx);
      });
    });

    this.eraSlider.addEventListener('pointerdown', () => {
      this.isDraggingSlider = true;
    });
    window.addEventListener('pointerup', () => {
      this.isDraggingSlider = false;
    });
    this.eraSlider.addEventListener('input', () => {
      const progress = Number(this.eraSlider.value);
      this.callbacks.onScrubEra(progress);
    });

    this.requireEl('#btn-era-prev').addEventListener('click', () => {
      this.callbacks.onClickSfx();
      const nextIdx = (this.activeEraIndex - 1 + ERAS.length) % ERAS.length;
      this.activeEraIndex = nextIdx;
      this.callbacks.onSelectEra(nextIdx);
    });

    this.requireEl('#btn-era-next').addEventListener('click', () => {
      this.callbacks.onClickSfx();
      const nextIdx = (this.activeEraIndex + 1) % ERAS.length;
      this.activeEraIndex = nextIdx;
      this.callbacks.onSelectEra(nextIdx);
    });

    this.voxPlayBtn.addEventListener('click', () => {
      this.callbacks.onClickSfx();
      this.callbacks.onTogglePlayPause();
    });

    this.requireEl('#vox-prev-btn').addEventListener('click', () => {
      this.callbacks.onClickSfx();
      this.callbacks.onPrevTrack();
    });

    this.requireEl('#vox-next-btn').addEventListener('click', () => {
      this.callbacks.onClickSfx();
      this.callbacks.onNextTrack();
    });

    this.voxTrackSelect.addEventListener('change', () => {
      this.callbacks.onClickSfx();
      this.callbacks.onSelectTrack(Number(this.voxTrackSelect.value));
    });

    this.voxMuteBtn.addEventListener('click', () => {
      this.callbacks.onClickSfx();
      this.callbacks.onToggleMute();
    });

    this.voxVolumeSlider.addEventListener('input', () => {
      this.callbacks.onVolumeChange(Number(this.voxVolumeSlider.value));
    });

    // Hover SFX on interactive buttons and era nodes
    const hoverTargets = this.root.querySelectorAll<HTMLElement>(
      '.chamfer-btn, .era-node-btn, .vox-track-select'
    );
    hoverTargets.forEach((el) => {
      el.addEventListener('pointerenter', () => {
        if (this.booted) {
          this.callbacks.onHoverSfx();
        }
      });
    });

    window.addEventListener('keydown', this.handleKeyDown);
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.booted) return;
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    if (event.key === 'h' || event.key === 'H') {
      this.callbacks.onClickSfx();
      this.togglePureView();
    } else if (event.key === 'ArrowRight') {
      this.callbacks.onClickSfx();
      const next = Math.min(ERAS.length - 1, this.activeEraIndex + 1);
      this.activeEraIndex = next;
      this.callbacks.onSelectEra(next);
    } else if (event.key === 'ArrowLeft') {
      this.callbacks.onClickSfx();
      const prev = Math.max(0, this.activeEraIndex - 1);
      this.activeEraIndex = prev;
      this.callbacks.onSelectEra(prev);
    } else if (event.key === 'Escape' && this.selectedEvent) {
      this.callbacks.onClickSfx();
      this.closeEventDossier();
      this.callbacks.onCloseDossier();
    }
  };

  public dismissBootOverlay(): void {
    this.booted = true;
    this.bootOverlay.classList.add('is-dismissed');
  }

  public togglePureView(): void {
    this.setPureView(!this.pureView);
  }

  public setPureView(enabled: boolean): void {
    this.pureView = enabled;
    this.hudLayer.classList.toggle('is-pure-view', enabled);
  }

  public setNihilusGlitch(active: boolean): void {
    this.root.classList.toggle('is-nihilus-glitch', active);
  }

  public openEventDossier(event: HistoricalEvent, mode: EventPreviewMode): void {
    this.selectedEvent = event;
    const faction = FACTION_BY_ID[event.factionId];

    this.dossierFactionBadge.textContent = `戰報檔案 // ${faction ? faction.nameZh : event.factionId} · ${event.scopeLabelZh}`;
    this.dossierFactionBadge.style.color = faction ? faction.borderColor : 'var(--phosphor)';
    this.dossierTitleZh.textContent = event.titleZh;
    this.dossierDate.textContent = `[${event.date}] ${event.titleEn}`;
    this.dossierSector.textContent = event.sectorZh;
    this.dossierLore.textContent = event.loreZh;

    this.setDossierPreviewMode(mode);
    this.rightColumn.classList.add('is-dossier-open');
    this.highlightSelectedTelemetryEvent();
  }

  public setDossierPreviewMode(mode: EventPreviewMode): void {
    this.dossierBeforeBtn.classList.toggle('is-active', mode === 'before');
    this.dossierAfterBtn.classList.toggle('is-active', mode === 'after');

    if (this.selectedEvent) {
      this.dossierImpactNote.dataset.mode = mode;
      this.dossierImpactNote.textContent =
        mode === 'before' ? this.selectedEvent.beforeNoteZh : this.selectedEvent.afterNoteZh;
    }
  }

  public closeEventDossier(): void {
    this.selectedEvent = null;
    this.rightColumn.classList.remove('is-dossier-open');
    this.highlightSelectedTelemetryEvent();
  }

  public setChronicleState(
    playing: boolean,
    era?: EraDefinition,
    event?: HistoricalEvent,
    eventStep?: number,
    eventTotal?: number,
    phase?: EventPreviewMode
  ): void {
    this.chronicleBtn.classList.toggle('is-active', playing);
    this.chronicleBtn.textContent = playing ? '[❚❚ 停止巡禮]' : '[▶ 播放歷史]';

    if (playing && era && event) {
      const progressText =
        eventStep !== undefined && eventTotal !== undefined
          ? ` · EVENT ${eventStep}/${eventTotal}`
          : '';
      const phaseText =
        phase === 'before'
          ? ' · [事件前 BEFORE 5s]'
          : phase === 'after'
            ? ' · [事件後 AFTER 5s]'
            : '';
      this.chronicleSubtitleKicker.textContent = `CHRONICLE AUTO-PLAY // ${era.code} ${era.nameZh} (${era.imperialDate})${progressText} · ${event.titleZh} [${event.scopeLabelZh}]${phaseText}`;
      const impactText =
        phase === 'before'
          ? event.beforeNoteZh
          : phase === 'after'
            ? event.afterNoteZh
            : '';
      this.chronicleSubtitleText.textContent = impactText
        ? `${event.epicSubtitleZh} ｜ ${impactText}`
        : event.epicSubtitleZh;
      this.chronicleSubtitleBar.classList.add('is-visible');
    } else {
      this.chronicleSubtitleBar.classList.remove('is-visible');
    }
  }

  private highlightSelectedTelemetryEvent(): void {
    const triggers = this.telemetryEventsList.querySelectorAll<HTMLButtonElement>('.era-event-trigger');
    triggers.forEach((btn) => {
      const id = btn.dataset.eventId;
      const isSelected = Boolean(this.selectedEvent && id === this.selectedEvent.id);
      btn.classList.toggle('is-selected', isSelected);
      if (isSelected) {
        btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });
  }

  private applyEraHeader(era: EraDefinition): void {
    if (this.lastRenderedEraKey === era.index) return;
    this.lastRenderedEraKey = era.index;
    this.activeEraIndex = era.index;

    this.telemetryPanel.dataset.threat = era.threatLevel;
    this.telemetryStatusPill.dataset.threat = era.threatLevel;
    this.telemetryStatusPill.textContent = era.statusTag;
    this.telemetryEraCode.textContent = `[${era.code}]`;
    this.telemetryEraZh.textContent = era.nameZh;
    this.telemetryEraDate.textContent = era.imperialDate;
    this.telemetryEraSummary.textContent = era.summaryZh;

    const eraEvents = getEventsByEra(era.index);
    this.telemetryEventsList.innerHTML = '';
    for (const ev of eraEvents) {
      const li = document.createElement('li');
      li.className = 'era-event-item';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'era-event-trigger';
      btn.dataset.eventId = ev.id;
      btn.innerHTML = `
        <span>
          <span class="era-event-date">[${ev.date}]</span>
          <span class="era-event-title">${ev.titleZh}</span>
        </span>
        <span class="era-event-locate">[定位]</span>
      `;
      btn.addEventListener('pointerenter', () => {
        if (this.booted) this.callbacks.onHoverSfx();
      });
      btn.addEventListener('click', () => {
        this.callbacks.onClickSfx();
        this.callbacks.onSelectEvent(ev);
      });
      li.appendChild(btn);
      this.telemetryEventsList.appendChild(li);
    }
    this.highlightSelectedTelemetryEvent();

    this.eraActiveReadout.textContent = `${era.code} // ${era.nameEn} (${era.imperialDate})`;

    this.eraButtons.forEach((btn, idx) => {
      btn.classList.toggle('is-active', idx === era.index);
    });
  }

  public syncEraVisualState(state: InterpolatedEraState, bassLevel: number): void {
    this.applyEraHeader(state.nearestEra);

    if (!this.isDraggingSlider) {
      this.eraSlider.value = state.progress.toFixed(2);
    }

    const astroBase = state.mood.astronomicanBrightness;
    this.astronomicanPct.textContent = `${Math.round(astroBase * 100)}%`;
    const meterPercent = Math.min(100, Math.round(astroBase * 68 + bassLevel * 32));
    this.astronomicanBarFill.style.width = `${meterPercent}%`;

    const r = Math.round(state.mood.ambientTint.r * 255);
    const g = Math.round(state.mood.ambientTint.g * 255);
    const b = Math.round(state.mood.ambientTint.b * 255);
    document.documentElement.style.setProperty('--crt-tint-rgb', `${r}, ${g}, ${b}`);
    document.documentElement.style.setProperty(
      '--crt-interference',
      state.mood.interference.toFixed(2)
    );

    for (const faction of FACTIONS) {
      const seg = this.dominionBarSegments.get(faction.id);
      if (seg) {
        const pct = Math.max(0, state.factionShares[faction.id] ?? 0);
        seg.style.width = `${pct.toFixed(2)}%`;
      }
    }

    const activeFactions = FACTIONS.filter((f) => (state.factionShares[f.id] ?? 0) >= 0.5);
    const signature = activeFactions
      .map((f) => `${f.id}:${Math.round(state.factionShares[f.id] ?? 0)}`)
      .join('|');

    if (signature !== this.lastLegendSignature) {
      this.lastLegendSignature = signature;
      this.dominionLegendEl.innerHTML = activeFactions
        .map((f) => {
          const val = Math.round(state.factionShares[f.id] ?? 0);
          return `
            <div class="dominion-legend-item">
              <div class="dominion-legend-left">
                <span class="dominion-swatch" style="background-color: ${f.color}"></span>
                <span class="dominion-name">${f.nameZh}</span>
              </div>
              <span class="dominion-pct">${val}%</span>
            </div>
          `;
        })
        .join('');
    }
  }

  public updateAudioState(state: AudioStateSnapshot): void {
    this.voxTrackSelect.value = String(state.currentTrackIndex);
    this.voxStatusBadge.dataset.status = state.status;

    switch (state.status) {
      case 'playing':
        this.voxStatusBadge.textContent = 'ACTIVE // 1.2s XFADE';
        this.voxPlayBtn.textContent = 'PAUSE';
        this.voxPlayBtn.classList.add('is-active');
        this.voxOfflineHint.textContent = '';
        break;
      case 'loading':
        this.voxStatusBadge.textContent = 'LINKING...';
        this.voxPlayBtn.textContent = 'WAIT';
        this.voxPlayBtn.classList.remove('is-active');
        this.voxOfflineHint.textContent = '';
        break;
      case 'paused':
        this.voxStatusBadge.textContent = 'STANDBY';
        this.voxPlayBtn.textContent = 'PLAY';
        this.voxPlayBtn.classList.remove('is-active');
        this.voxOfflineHint.textContent = '';
        break;
      case 'missing':
        this.voxStatusBadge.textContent = 'OFFLINE // 音檔未就緒';
        this.voxPlayBtn.textContent = 'RETRY';
        this.voxPlayBtn.classList.remove('is-active');
        this.voxOfflineHint.textContent = `未偵測到 public/audio/${state.currentTrack.filename}（已優雅降級）`;
        break;
      default:
        this.voxStatusBadge.textContent = 'LOCKED';
        this.voxPlayBtn.textContent = 'PLAY';
        this.voxPlayBtn.classList.remove('is-active');
        this.voxOfflineHint.textContent = '';
        break;
    }

    this.voxMuteBtn.textContent = state.muted ? 'MUTED' : 'VOL';
    this.voxMuteBtn.classList.toggle('chamfer-btn--crimson', state.muted);
    this.voxVolumeSlider.value = String(state.volume);
  }

  public updateSpectrum(bands: Float32Array, isPlaying: boolean): void {
    const ctx = this.spectrumCtx;
    if (!ctx) return;

    const w = this.spectrumCanvas.width;
    const h = this.spectrumCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(7, 9, 11, 0.9)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(197, 160, 89, 0.14)';
    ctx.lineWidth = 1;
    for (let y = 8; y < h; y += 8) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
      ctx.stroke();
    }

    const barCount = bands.length;
    const gap = 3;
    const paddingX = 6;
    const usableW = w - paddingX * 2;
    const barW = (usableW - gap * (barCount - 1)) / barCount;
    const maxBarH = h - 8;

    for (let i = 0; i < barCount; i++) {
      const value = isPlaying ? bands[i] : bands[i] * 0.65;
      const barH = Math.max(2, value * maxBarH);

      if (value > this.peakCaps[i]) {
        this.peakCaps[i] = value;
      } else {
        this.peakCaps[i] = Math.max(0, this.peakCaps[i] - 0.018);
      }

      const x = paddingX + i * (barW + gap);
      const yBase = h - 4;

      const segHeight = 3;
      const segStep = 4;
      const numSegs = Math.max(1, Math.floor(barH / segStep));

      for (let s = 0; s < numSegs; s++) {
        const sy = yBase - (s + 1) * segStep + 1;
        const ratio = (s * segStep) / maxBarH;
        if (ratio > 0.78) {
          ctx.fillStyle = '#B81D24';
        } else if (ratio > 0.52) {
          ctx.fillStyle = '#C5A059';
        } else {
          ctx.fillStyle = '#33FF99';
        }
        ctx.fillRect(x, sy, barW, segHeight);
      }

      if (this.peakCaps[i] > 0.03) {
        const capY = yBase - this.peakCaps[i] * maxBarH - 2;
        ctx.fillStyle = '#E9C983';
        ctx.fillRect(x, Math.max(2, capY), barW, 1.5);
      }
    }
  }

  public setFleetTooltip(info: FleetHoverInfo | null, clientX: number, clientY: number): void {
    if (!info || this.pureView || !this.booted) {
      this.fleetTooltipEl.style.display = 'none';
      return;
    }

    const faction = FACTION_BY_ID[info.factionId];
    const color = faction ? faction.borderColor : '#F0D290';
    const factionName = faction ? faction.nameEn : info.factionId.toUpperCase();
    const roleLabel = ROLE_LABELS_ZH[info.role];

    this.fleetTooltipSwatch.style.backgroundColor = color;
    this.fleetTooltipSwatch.style.boxShadow = `0 0 8px ${color}`;
    this.fleetTooltipTitle.textContent = info.labelZh;
    this.fleetTooltipMeta.textContent = `${factionName} // ${roleLabel}`;
    this.fleetTooltipMeta.style.color = color;

    this.fleetTooltipEl.style.display = 'block';
    const maxW = Math.max(200, window.innerWidth - 290);
    const maxH = Math.max(80, window.innerHeight - 86);
    const left = Math.min(Math.max(12, clientX + 16), maxW);
    const top = Math.min(Math.max(12, clientY - 14), maxH);
    this.fleetTooltipEl.style.left = `${left}px`;
    this.fleetTooltipEl.style.top = `${top}px`;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
  }
}
