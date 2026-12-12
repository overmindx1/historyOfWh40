import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { InterpolatedEraState, interpolateEraState } from '../data/eras';
import { EVENT_BY_ID, EventPreviewMode, HistoricalEvent } from '../data/events';
import { AnomaliesLayer } from './AnomaliesLayer';
import {
  DEFAULT_CAMERA_POS,
  DEFAULT_CAMERA_TARGET,
  isInImperiumNihilus,
  PALETTE,
} from './constants';
import { CrusadeRoutesLayer } from './CrusadeRoutesLayer';
import { EventMarkersLayer } from './EventMarkersLayer';
import { FleetHoverInfo } from './FleetModels';
import { GalaxyField } from './GalaxyField';
import { HololithTable } from './HololithTable';
import { LandmarksLayer } from './LandmarksLayer';
import { ModelLoader } from './ModelLoader';
import { SegmentumPolarGrid } from './SegmentumPolarGrid';
import { TerritoryField } from './TerritoryField';

export type TacticalLayerId = 'polarGrid' | 'territories' | 'anomalies' | 'routes';

export interface HololithSceneCallbacks {
  onSelectEvent?: (event: HistoricalEvent) => void;
  onHoverMarker?: (event: HistoricalEvent | null) => void;
  onHoverFleet?: (
    info: FleetHoverInfo | null,
    screenX: number,
    screenY: number,
    isNewHover: boolean
  ) => void;
  onNihilusHoverChange?: (active: boolean) => void;
  onUserCameraInteract?: () => void;
}

interface CameraTween {
  startTime: number;
  duration: number;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
}

export class HololithScene {
  private readonly container: HTMLElement;
  private readonly callbacks: HololithSceneCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly galaxyField: GalaxyField;
  private readonly polarGrid: SegmentumPolarGrid;
  private readonly territoryField: TerritoryField;
  private readonly anomaliesLayer: AnomaliesLayer;
  private readonly routesLayer: CrusadeRoutesLayer;
  private readonly eventMarkersLayer: EventMarkersLayer;
  private readonly modelLoader: ModelLoader;
  private readonly hololithTable: HololithTable;
  private readonly landmarksLayer: LandmarksLayer;
  private readonly rimLight: THREE.DirectionalLight;

  private readonly backgroundColor = new THREE.Color(PALETTE.obsidian);
  private readonly fog: THREE.FogExp2;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly galacticPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly planeHitPoint = new THREE.Vector3();

  private pointerDownPos: { x: number; y: number } | null = null;
  private hoveredEventId: string | null = null;
  private hoveredFleetId: string | null = null;
  private isHoveringNihilus = false;

  private activeTween: CameraTween | null = null;
  private lastElapsed = 0;

  private currentEraProgress = 0;
  private targetEraProgress = 0;
  private currentEraState: InterpolatedEraState;

  constructor(container: HTMLElement, callbacks: HololithSceneCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setClearColor(PALETTE.obsidian, 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = this.backgroundColor;
    this.fog = new THREE.FogExp2(PALETTE.obsidian, 0.0014);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.5, 1000);
    this.camera.position.set(
      DEFAULT_CAMERA_POS[0],
      DEFAULT_CAMERA_POS[1],
      DEFAULT_CAMERA_POS[2]
    );

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.9;
    this.controls.panSpeed = 0.75;
    this.controls.minDistance = 10;
    this.controls.maxDistance = 245;
    this.controls.minPolarAngle = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.82;
    this.controls.target.set(
      DEFAULT_CAMERA_TARGET[0],
      DEFAULT_CAMERA_TARGET[1],
      DEFAULT_CAMERA_TARGET[2]
    );
    this.controls.update();

    this.controls.addEventListener('start', () => {
      // Cancel automatic camera tween immediately if the operator grabs the camera
      this.activeTween = null;
      this.callbacks.onUserCameraInteract?.();
    });

    // Balanced PBR lighting for gothic Hololith Table & 3D Landmark models
    const hemiLight = new THREE.HemisphereLight(0xdfd0ae, 0x0b151c, 0.9);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffe6b3, 1.35);
    keyLight.position.set(55, 105, 65);
    this.scene.add(keyLight);

    this.rimLight = new THREE.DirectionalLight(0x33ff99, 0.55);
    this.rimLight.position.set(-65, 45, -60);
    this.scene.add(this.rimLight);

    this.modelLoader = new ModelLoader();

    this.hololithTable = new HololithTable(this.modelLoader);
    this.scene.add(this.hololithTable.group);

    this.galaxyField = new GalaxyField(pixelRatio);
    this.scene.add(this.galaxyField.group);

    this.polarGrid = new SegmentumPolarGrid();
    this.scene.add(this.polarGrid.group);

    this.territoryField = new TerritoryField(pixelRatio);
    this.scene.add(this.territoryField.group);

    this.anomaliesLayer = new AnomaliesLayer();
    this.scene.add(this.anomaliesLayer.group);

    this.routesLayer = new CrusadeRoutesLayer(this.modelLoader);
    this.scene.add(this.routesLayer.group);

    this.landmarksLayer = new LandmarksLayer(this.modelLoader);
    this.scene.add(this.landmarksLayer.group);

    this.eventMarkersLayer = new EventMarkersLayer();
    this.scene.add(this.eventMarkersLayer.group);

    this.composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.45,
      0.42,
      0.5
    );
    this.composer.addPass(this.bloomPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);

    this.currentEraState = interpolateEraState(0);
    this.applyInterpolatedState(this.currentEraState);

    window.addEventListener('resize', this.handleResize);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.addEventListener('pointerleave', this.handlePointerLeave);
  }

  public setEraProgress(progress: number, immediate = false): void {
    this.targetEraProgress = Math.max(0, Math.min(8, progress));
    if (immediate) {
      this.currentEraProgress = this.targetEraProgress;
      this.currentEraState = interpolateEraState(this.currentEraProgress);
      this.applyInterpolatedState(this.currentEraState);
    }
  }

  public getCurrentEraState(): InterpolatedEraState {
    return this.currentEraState;
  }

  public setLayerVisibility(layer: TacticalLayerId, visible: boolean): void {
    switch (layer) {
      case 'polarGrid':
        this.polarGrid.setGridVisible(visible);
        break;
      case 'territories':
        this.territoryField.setVisible(visible);
        break;
      case 'anomalies':
        this.anomaliesLayer.setVisible(visible);
        break;
      case 'routes':
        this.routesLayer.setVisible(visible);
        break;
    }
  }

  public setEventPreview(event: HistoricalEvent | null, mode: EventPreviewMode): void {
    this.eventMarkersLayer.setSelectedEvent(event ? event.id : null);
    this.territoryField.setEventPreview(event, mode);
    this.routesLayer.setEventFocus(event, mode);
  }

  public flyTo(
    target: readonly [number, number, number],
    offset: readonly [number, number, number],
    duration = 1.15
  ): void {
    const targetVec = new THREE.Vector3(target[0], target[1], target[2]);
    const posVec = new THREE.Vector3(
      target[0] + offset[0],
      target[1] + offset[1],
      target[2] + offset[2]
    );

    this.activeTween = {
      startTime: this.lastElapsed,
      duration,
      fromPos: this.camera.position.clone(),
      toPos: posVec,
      fromTarget: this.controls.target.clone(),
      toTarget: targetVec,
    };
  }

  private applyInterpolatedState(state: InterpolatedEraState): void {
    this.backgroundColor.copy(state.mood.backgroundTint);
    this.fog.color.copy(state.mood.backgroundTint);

    this.bloomPass.strength = Math.min(0.62, state.mood.bloomStrength * 0.54);
    this.bloomPass.threshold = Math.max(0.48, state.mood.bloomThreshold + 0.22);

    const moodStrength = 0.24 + state.mood.interference * 0.28 + state.mood.riftIntensity * 0.14;
    this.galaxyField.setMood(
      state.mood.ambientTint,
      moodStrength,
      state.mood.interference,
      state.mood.riftIntensity
    );

    this.polarGrid.setEraAtmosphere(
      state.mood.astronomicanBrightness,
      state.mood.ambientTint,
      state.mood.interference,
      state.mood.riftIntensity
    );

    this.territoryField.applyEraState(state);
    this.anomaliesLayer.applyEraState(state);
    this.routesLayer.applyEraState(state);
    this.landmarksLayer.applyEraState(state);
    this.eventMarkersLayer.setActiveEra(state.nearestEra.index);
    this.rimLight.color.copy(state.mood.ambientTint);

    if (state.mood.riftIntensity <= 0.35 && this.isHoveringNihilus) {
      this.isHoveringNihilus = false;
      this.callbacks.onNihilusHoverChange?.(false);
    }
  }

  private updatePointerNdc(event: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private pickEventAtPointer(): HistoricalEvent | null {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const activeMeshes = this.eventMarkersLayer
      .getInteractiveHitMeshes()
      .filter((m) => m.visible);
    if (activeMeshes.length === 0) return null;

    const hits = this.raycaster.intersectObjects(activeMeshes, false);
    if (hits.length === 0) return null;

    const eventId = hits[0].object.userData.eventId as string | undefined;
    return eventId ? EVENT_BY_ID[eventId] ?? null : null;
  }

  private pickFleetAtPointer(): FleetHoverInfo | null {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const fleetMeshes = this.routesLayer.getInteractiveFleetMeshes();
    if (fleetMeshes.length === 0) return null;

    const hits = this.raycaster.intersectObjects(fleetMeshes, false);
    if (hits.length === 0) return null;

    return (hits[0].object.userData.fleetHoverInfo as FleetHoverInfo | undefined) ?? null;
  }

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
  };

  private handlePointerMove = (event: PointerEvent): void => {
    this.updatePointerNdc(event);

    const hitEvent = this.pickEventAtPointer();
    const hitId = hitEvent ? hitEvent.id : null;
    if (hitId !== this.hoveredEventId) {
      this.hoveredEventId = hitId;
      this.eventMarkersLayer.setHoveredEvent(hitId);
      this.renderer.domElement.style.cursor = hitId ? 'pointer' : 'grab';
      this.callbacks.onHoverMarker?.(hitEvent);
    }

    // Fleet hover check only when not hovering a primary event marker
    const fleetHit = hitEvent ? null : this.pickFleetAtPointer();
    const fleetId = fleetHit ? fleetHit.id : null;
    if (fleetId !== null || this.hoveredFleetId !== null) {
      const isNewHover = fleetId !== null && fleetId !== this.hoveredFleetId;
      this.hoveredFleetId = fleetId;
      this.callbacks.onHoverFleet?.(fleetHit, event.clientX, event.clientY, isNewHover);
    }

    // Imperium Nihilus hover check when Cicatrix Maledictum is active
    let nihilusNow = false;
    if (this.currentEraState.mood.riftIntensity > 0.35) {
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const hitPlane = this.raycaster.ray.intersectPlane(this.galacticPlane, this.planeHitPoint);
      if (hitPlane) {
        nihilusNow = isInImperiumNihilus(this.planeHitPoint.x, this.planeHitPoint.z);
      }
    }

    if (nihilusNow !== this.isHoveringNihilus) {
      this.isHoveringNihilus = nihilusNow;
      this.callbacks.onNihilusHoverChange?.(nihilusNow);
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.pointerDownPos) return;
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    this.pointerDownPos = null;

    // Ignore drags meant for OrbitControls rotation
    if (dx * dx + dy * dy > 36) return;

    this.updatePointerNdc(event);
    const hitEvent = this.pickEventAtPointer();
    if (hitEvent) {
      this.callbacks.onSelectEvent?.(hitEvent);
    }
  };

  private handlePointerLeave = (): void => {
    this.pointerDownPos = null;
    if (this.hoveredEventId !== null) {
      this.hoveredEventId = null;
      this.eventMarkersLayer.setHoveredEvent(null);
      this.renderer.domElement.style.cursor = 'grab';
      this.callbacks.onHoverMarker?.(null);
    }
    if (this.hoveredFleetId !== null) {
      this.hoveredFleetId = null;
      this.callbacks.onHoverFleet?.(null, 0, 0, false);
    }
    if (this.isHoveringNihilus) {
      this.isHoveringNihilus = false;
      this.callbacks.onNihilusHoverChange?.(false);
    }
  };

  public resetCamera(): void {
    this.activeTween = {
      startTime: this.lastElapsed,
      duration: 0.95,
      fromPos: this.camera.position.clone(),
      toPos: new THREE.Vector3(
        DEFAULT_CAMERA_POS[0],
        DEFAULT_CAMERA_POS[1],
        DEFAULT_CAMERA_POS[2]
      ),
      fromTarget: this.controls.target.clone(),
      toTarget: new THREE.Vector3(
        DEFAULT_CAMERA_TARGET[0],
        DEFAULT_CAMERA_TARGET[1],
        DEFAULT_CAMERA_TARGET[2]
      ),
    };
  }

  private handleResize = (): void => {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
    this.galaxyField.setPixelRatio(pixelRatio);
    this.territoryField.setPixelRatio(pixelRatio);
  };

  public render(elapsed: number, delta: number, bassLevel: number): void {
    this.lastElapsed = elapsed;

    // Smooth continuous transition between timeline keyframes
    const diff = this.targetEraProgress - this.currentEraProgress;
    if (Math.abs(diff) > 0.0005) {
      const stepFactor = 1 - Math.exp(-delta * 5.2);
      this.currentEraProgress += diff * stepFactor;
      if (Math.abs(this.targetEraProgress - this.currentEraProgress) < 0.0005) {
        this.currentEraProgress = this.targetEraProgress;
      }
      this.currentEraState = interpolateEraState(this.currentEraProgress);
      this.applyInterpolatedState(this.currentEraState);
    }

    if (this.activeTween) {
      const progress = Math.min(1, (elapsed - this.activeTween.startTime) / this.activeTween.duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      this.camera.position.lerpVectors(this.activeTween.fromPos, this.activeTween.toPos, eased);
      this.controls.target.lerpVectors(
        this.activeTween.fromTarget,
        this.activeTween.toTarget,
        eased
      );
      if (progress >= 1) {
        this.activeTween = null;
      }
    }

    this.controls.update();
    this.hololithTable.update(elapsed, bassLevel, this.currentEraState.mood.ambientTint);
    this.galaxyField.update(elapsed);
    this.polarGrid.update(elapsed, bassLevel);
    this.territoryField.update(elapsed, delta);
    this.anomaliesLayer.update(elapsed);
    this.routesLayer.update(elapsed, delta, this.camera.position);
    this.landmarksLayer.update(elapsed, delta, bassLevel);
    this.eventMarkersLayer.update(elapsed, delta);

    this.composer.render();
  }

  public dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.removeEventListener('pointerleave', this.handlePointerLeave);
    this.controls.dispose();
    this.hololithTable.dispose();
    this.galaxyField.dispose();
    this.polarGrid.dispose();
    this.territoryField.dispose();
    this.anomaliesLayer.dispose();
    this.routesLayer.dispose();
    this.landmarksLayer.dispose();
    this.eventMarkersLayer.dispose();
    this.modelLoader.dispose();
    this.bloomPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
