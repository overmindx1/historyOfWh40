import * as THREE from 'three';
import { ERAS, InterpolatedEraState } from '../data/eras';
import { EventPreviewMode, FleetMovementRole, EVENTS, HistoricalEvent } from '../data/events';
import { FACTION_BY_ID, FactionId } from '../data/factions';
import { FleetFormationInstance, FleetHoverInfo, FleetModelFactory } from './FleetModels';
import { ModelLoader } from './ModelLoader';

const ROUTE_LINE_VERTEX = /* glsl */ `
  attribute float aProgress;
  varying float vProgress;

  void main() {
    vProgress = aProgress;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ROUTE_LINE_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uPhaseOffset;
  uniform vec3 uColor;
  uniform float uIsEventRoute;

  varying float vProgress;

  void main() {
    if (uOpacity <= 0.01) discard;

    float dashPattern = fract(vProgress * 18.0 - uTime * 1.15 + uPhaseOffset * 6.0);
    float dashMask = step(0.36, dashPattern);

    float flow = fract(vProgress * 3.0 - uTime * 0.48 + uPhaseOffset);
    float pulse = smoothstep(0.72, 1.0, flow) * (uIsEventRoute > 0.5 ? 1.3 : 1.0);
    float baseTrack = (uIsEventRoute > 0.5 ? 0.28 : 0.20) + 0.14 * sin(vProgress * 3.14159265);

    vec3 color = uColor * (0.95 + pulse * 1.05);
    float alpha = (baseTrack * dashMask + pulse * 0.85) * uOpacity;

    gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.95));
  }
`;

const WAKE_VERTEX = /* glsl */ `
  attribute vec2 aWakeUv;
  varying vec2 vWakeUv;

  void main() {
    vWakeUv = aWakeUv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const WAKE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vWakeUv;

  void main() {
    if (uOpacity <= 0.01) discard;
    float edgeFade = 1.0 - abs(vWakeUv.y * 2.0 - 1.0);
    edgeFade = pow(clamp(edgeFade, 0.0, 1.0), 1.35);
    float alongFade = pow(clamp(vWakeUv.x, 0.0, 1.0), 1.75);
    float alpha = edgeFade * alongFade * 0.62 * uOpacity;
    gl_FragColor = vec4(uColor * (1.05 + 0.35 * alongFade), alpha);
  }
`;

const WAKE_SEGMENTS = 14;

interface RouteSpecUnified {
  id: string;
  labelZh: string;
  factionId: FactionId;
  from: [number, number];
  to: [number, number];
  arcHeight: number;
  role: FleetMovementRole | 'crusade';
  isEventRoute: boolean;
  eventId?: string;
  phase?: 'before' | 'after' | 'both';
  fleetCount: number;
}

interface FleetConvoy {
  fleet: FleetFormationInstance;
  phaseOffset: number;
  speed: number;
  wakeMesh: THREE.Mesh;
  wakePositions: Float32Array;
  wakeGeometry: THREE.BufferGeometry;
  wakeMaterial: THREE.ShaderMaterial;
}

interface OrbitalClashFx {
  group: THREE.Group;
  ringMesh: THREE.Mesh;
  ringMaterial: THREE.MeshBasicMaterial;
  coreMesh: THREE.Mesh;
  coreMaterial: THREE.MeshBasicMaterial;
}

interface RouteTrackVisual {
  spec: RouteSpecUnified;
  curve: THREE.QuadraticBezierCurve3;
  line: THREE.Line;
  lineMaterial: THREE.ShaderMaterial;
  convoys: FleetConvoy[];
  clashFx: OrbitalClashFx | null;
  eraBaseOpacity: number;
  currentOpacity: number;
  targetOpacity: number;
  phaseOffset: number;
}

function getFactionSpeed(factionId: FactionId, role: RouteSpecUnified['role']): number {
  let base = 0.21;
  switch (factionId) {
    case 'aeldari':
      base = 0.27;
      break;
    case 'tyranids':
    case 'chaos':
      base = 0.23;
      break;
    case 'orks':
      base = 0.19;
      break;
    case 'necrons':
      base = 0.20;
      break;
    default:
      base = 0.21;
      break;
  }
  if (role === 'assault') base *= 1.08;
  if (role === 'retreat') base *= 0.94;
  return base;
}

export class CrusadeRoutesLayer {
  public readonly group = new THREE.Group();

  private readonly fleetFactory: FleetModelFactory;
  private readonly eraRoutesById = new Map<string, RouteTrackVisual>();
  private readonly eventRoutes: RouteTrackVisual[] = [];
  private readonly allRoutes: RouteTrackVisual[] = [];

  private readonly sharedClashRingGeom: THREE.RingGeometry;
  private readonly sharedClashCoreGeom: THREE.CircleGeometry;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private focusedEventId: string | null = null;
  private focusedPreviewMode: EventPreviewMode = 'after';
  private hasInitializedEra = false;

  // Pre-allocated scratch math objects (zero GC churn per frame)
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly fallbackUp = new THREE.Vector3(0, 0, 1);
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpTan = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpWakePos = new THREE.Vector3();
  private readonly tmpWakeTan = new THREE.Vector3();
  private readonly tmpWakeSide = new THREE.Vector3();

  constructor(modelLoader: ModelLoader) {
    this.group.name = 'CrusadeRoutesLayer';
    this.fleetFactory = new FleetModelFactory(modelLoader);

    this.sharedClashRingGeom = new THREE.RingGeometry(0.45, 0.72, 24);
    this.sharedClashCoreGeom = new THREE.CircleGeometry(0.52, 16);
    this.geometries.push(this.sharedClashRingGeom, this.sharedClashCoreGeom);

    let phaseIdx = 0;

    // 1. Era-level macro routes
    for (const era of ERAS) {
      for (const spec of era.routes) {
        if (!this.eraRoutesById.has(spec.id)) {
          const unified: RouteSpecUnified = {
            id: spec.id,
            labelZh: spec.labelZh,
            factionId: spec.factionId,
            from: spec.from,
            to: spec.to,
            arcHeight: spec.arcHeight,
            role: 'crusade',
            isEventRoute: false,
            fleetCount: 1,
          };
          const visual = this.createRouteVisual(unified, phaseIdx * 0.27);
          this.eraRoutesById.set(spec.id, visual);
          this.allRoutes.push(visual);
          phaseIdx++;
        }
      }
    }

    // 2. Event-level tactical before/after movements
    for (const ev of EVENTS) {
      if (!ev.movements) continue;
      for (const mv of ev.movements) {
        const unified: RouteSpecUnified = {
          id: `${ev.id}::${mv.id}`,
          labelZh: mv.labelZh,
          factionId: mv.factionId,
          from: mv.from,
          to: mv.to,
          arcHeight: mv.arcHeight,
          role: mv.role,
          isEventRoute: true,
          eventId: ev.id,
          phase: mv.phase,
          fleetCount: mv.fleetCount ?? 1,
        };
        const visual = this.createRouteVisual(unified, phaseIdx * 0.31);
        this.eventRoutes.push(visual);
        this.allRoutes.push(visual);
        phaseIdx++;
      }
    }
  }

  private createWakeRibbon(color: THREE.Color): {
    wakeMesh: THREE.Mesh;
    wakePositions: Float32Array;
    wakeGeometry: THREE.BufferGeometry;
    wakeMaterial: THREE.ShaderMaterial;
  } {
    const vertexCount = (WAKE_SEGMENTS + 1) * 2;
    const wakePositions = new Float32Array(vertexCount * 3);
    const wakeUvs = new Float32Array(vertexCount * 2);
    const indices: number[] = [];

    for (let i = 0; i <= WAKE_SEGMENTS; i++) {
      const u = i / WAKE_SEGMENTS;
      wakeUvs[(i * 2) * 2] = u;
      wakeUvs[(i * 2) * 2 + 1] = 0;
      wakeUvs[(i * 2 + 1) * 2] = u;
      wakeUvs[(i * 2 + 1) * 2 + 1] = 1;

      if (i < WAKE_SEGMENTS) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const wakeGeometry = new THREE.BufferGeometry();
    wakeGeometry.setAttribute('position', new THREE.BufferAttribute(wakePositions, 3));
    wakeGeometry.setAttribute('aWakeUv', new THREE.BufferAttribute(wakeUvs, 2));
    wakeGeometry.setIndex(indices);

    const wakeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: color.clone() },
        uOpacity: { value: 0 },
      },
      vertexShader: WAKE_VERTEX,
      fragmentShader: WAKE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    const wakeMesh = new THREE.Mesh(wakeGeometry, wakeMaterial);
    wakeMesh.frustumCulled = false;
    wakeMesh.renderOrder = 3;
    wakeMesh.visible = false;
    this.group.add(wakeMesh);
    this.geometries.push(wakeGeometry);
    this.materials.push(wakeMaterial);

    return { wakeMesh, wakePositions, wakeGeometry, wakeMaterial };
  }

  private createClashFx(endPoint: THREE.Vector3, color: THREE.Color): OrbitalClashFx {
    const fxGroup = new THREE.Group();
    fxGroup.position.set(endPoint.x, 0.48, endPoint.z);
    fxGroup.rotation.x = -Math.PI * 0.5;
    fxGroup.visible = false;

    const ringMaterial = new THREE.MeshBasicMaterial({
      color: color.clone(),
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(this.sharedClashRingGeom, ringMaterial);
    ringMesh.renderOrder = 4;
    fxGroup.add(ringMesh);

    const coreMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(this.sharedClashCoreGeom, coreMaterial);
    coreMesh.renderOrder = 4;
    fxGroup.add(coreMesh);

    this.group.add(fxGroup);
    this.materials.push(ringMaterial, coreMaterial);

    return { group: fxGroup, ringMesh, ringMaterial, coreMesh, coreMaterial };
  }

  private createRouteVisual(spec: RouteSpecUnified, phaseOffset: number): RouteTrackVisual {
    const start = new THREE.Vector3(spec.from[0], 0.35, spec.from[1]);
    let endX = spec.to[0];
    let endZ = spec.to[1];
    // Guard against degenerate zero-length bezier tangents
    if (Math.hypot(endX - spec.from[0], endZ - spec.from[1]) < 0.25) {
      endX += 0.35;
      endZ += 0.35;
    }
    const end = new THREE.Vector3(endX, 0.35, endZ);
    const mid = start.clone().lerp(end, 0.5);
    mid.y = spec.arcHeight;

    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const segments = 64;
    const points = curve.getPoints(segments);

    const positions = new Float32Array((segments + 1) * 3);
    const progress = new Float32Array(segments + 1);
    for (let i = 0; i <= segments; i++) {
      positions[i * 3] = points[i].x;
      positions[i * 3 + 1] = points[i].y;
      positions[i * 3 + 2] = points[i].z;
      progress[i] = i / segments;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aProgress', new THREE.BufferAttribute(progress, 1));

    const factionDef = FACTION_BY_ID[spec.factionId];
    const routeColor = new THREE.Color(factionDef ? factionDef.borderColor : '#F0D290');

    const lineMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uPhaseOffset: { value: phaseOffset },
        uColor: { value: routeColor },
        uIsEventRoute: { value: spec.isEventRoute ? 1.0 : 0.0 },
      },
      vertexShader: ROUTE_LINE_VERTEX,
      fragmentShader: ROUTE_LINE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const line = new THREE.Line(geometry, lineMaterial);
    line.renderOrder = 3;
    line.visible = false;
    this.group.add(line);
    this.geometries.push(geometry);
    this.materials.push(lineMaterial);

    const convoys: FleetConvoy[] = [];
    const arcLen = curve.getLength();
    const convoyCount = spec.fleetCount >= 2 || arcLen > 42 ? 2 : 1;
    const speed = getFactionSpeed(spec.factionId, spec.role);

    for (let i = 0; i < convoyCount; i++) {
      const hoverInfo: FleetHoverInfo = {
        id: `${spec.id}::convoy${i}`,
        labelZh: spec.labelZh,
        factionId: spec.factionId,
        role: spec.role,
      };
      const fleet = this.fleetFactory.createFormation(hoverInfo);
      fleet.root.visible = false;
      fleet.root.renderOrder = 4;
      this.group.add(fleet.root);

      const wake = this.createWakeRibbon(routeColor);
      convoys.push({
        fleet,
        phaseOffset: (phaseOffset + i * (1 / convoyCount)) % 1,
        speed,
        ...wake,
      });
    }

    const clashFx =
      spec.role === 'assault' || spec.role === 'crusade'
        ? this.createClashFx(end, routeColor)
        : null;

    return {
      spec,
      curve,
      line,
      lineMaterial,
      convoys,
      clashFx,
      eraBaseOpacity: 0,
      currentOpacity: 0,
      targetOpacity: 0,
      phaseOffset,
    };
  }

  private recomputeTargets(): void {
    const hasFocus = this.focusedEventId !== null;

    for (const visual of this.eraRoutesById.values()) {
      visual.targetOpacity = visual.eraBaseOpacity * (hasFocus ? 0.24 : 1.0);
    }

    for (const visual of this.eventRoutes) {
      const matchesEvent = visual.spec.eventId === this.focusedEventId;
      const matchesPhase =
        visual.spec.phase === 'both' || visual.spec.phase === this.focusedPreviewMode;
      visual.targetOpacity = matchesEvent && matchesPhase ? 1.0 : 0.0;
    }
  }

  public applyEraState(state: InterpolatedEraState): void {
    const activeOpacityMap = new Map<string, number>();
    for (const r of state.routes) {
      activeOpacityMap.set(r.spec.id, r.opacity);
    }

    for (const [id, visual] of this.eraRoutesById) {
      visual.eraBaseOpacity = activeOpacityMap.get(id) ?? 0;
    }

    this.recomputeTargets();

    if (!this.hasInitializedEra) {
      this.hasInitializedEra = true;
      for (const visual of this.allRoutes) {
        visual.currentOpacity = visual.targetOpacity;
      }
    }
  }

  public setEventFocus(event: HistoricalEvent | null, mode: EventPreviewMode): void {
    this.focusedEventId = event ? event.id : null;
    this.focusedPreviewMode = mode;
    this.recomputeTargets();
  }

  public getInteractiveFleetMeshes(): THREE.Object3D[] {
    if (!this.group.visible) return [];
    const meshes: THREE.Object3D[] = [];
    for (const visual of this.allRoutes) {
      if (visual.currentOpacity <= 0.14) continue;
      for (const convoy of visual.convoys) {
        if (convoy.fleet.root.visible) {
          meshes.push(convoy.fleet.hitMesh);
        }
      }
    }
    return meshes;
  }

  private updateConvoyWake(
    curve: THREE.QuadraticBezierCurve3,
    convoy: FleetConvoy,
    tHead: number,
    halfWidth: number,
    opacity: number
  ): void {
    const tailLength = 0.14;
    const tTail = Math.max(0, tHead - tailLength);
    const span = tHead - tTail;

    const posAttr = convoy.wakeGeometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = convoy.wakePositions;

    if (span < 0.005) {
      convoy.wakeMesh.visible = false;
      return;
    }

    convoy.wakeMesh.visible = true;
    convoy.wakeMaterial.uniforms.uOpacity.value = opacity;

    for (let i = 0; i <= WAKE_SEGMENTS; i++) {
      const along = i / WAKE_SEGMENTS;
      const tSample = tTail + span * along;
      curve.getPointAt(tSample, this.tmpWakePos);
      curve.getTangentAt(tSample, this.tmpWakeTan).normalize();

      this.tmpWakeSide.crossVectors(this.worldUp, this.tmpWakeTan);
      if (this.tmpWakeSide.lengthSq() < 1e-6) {
        this.tmpWakeSide.set(1, 0, 0);
      } else {
        this.tmpWakeSide.normalize();
      }

      const w = halfWidth * (0.25 + 0.75 * along);
      const v0 = (i * 2) * 3;
      const v1 = (i * 2 + 1) * 3;

      arr[v0] = this.tmpWakePos.x - this.tmpWakeSide.x * w;
      arr[v0 + 1] = this.tmpWakePos.y - this.tmpWakeSide.y * w;
      arr[v0 + 2] = this.tmpWakePos.z - this.tmpWakeSide.z * w;

      arr[v1] = this.tmpWakePos.x + this.tmpWakeSide.x * w;
      arr[v1 + 1] = this.tmpWakePos.y + this.tmpWakeSide.y * w;
      arr[v1 + 2] = this.tmpWakePos.z + this.tmpWakeSide.z * w;
    }

    posAttr.needsUpdate = true;
  }

  public update(elapsed: number, delta: number, cameraPos: THREE.Vector3): void {
    const smoothLerp = delta > 0 ? 1 - Math.exp(-delta * 6.5) : 1;

    for (const visual of this.allRoutes) {
      const diff = visual.targetOpacity - visual.currentOpacity;
      if (Math.abs(diff) > 0.002) {
        visual.currentOpacity += diff * smoothLerp;
      } else {
        visual.currentOpacity = visual.targetOpacity;
      }

      const opacity = visual.currentOpacity;
      const isVisible = opacity > 0.015;
      visual.line.visible = isVisible;

      if (!isVisible) {
        for (const convoy of visual.convoys) {
          convoy.fleet.root.visible = false;
          convoy.wakeMesh.visible = false;
        }
        if (visual.clashFx) {
          visual.clashFx.group.visible = false;
        }
        continue;
      }

      visual.lineMaterial.uniforms.uTime.value = elapsed;
      visual.lineMaterial.uniforms.uOpacity.value = opacity;

      let maxArrivalBurst = 0;

      for (const convoy of visual.convoys) {
        const t = (elapsed * convoy.speed + convoy.phaseOffset) % 1;
        visual.curve.getPointAt(t, this.tmpPos);
        visual.curve.getTangentAt(t, this.tmpTan);

        if (this.tmpTan.lengthSq() < 1e-6) {
          this.tmpTan.set(0, 0, 1);
        } else {
          this.tmpTan.normalize();
        }

        // Orthonormal basis so local +Z points along curve tangent and +Y stays upright
        this.tmpRight.crossVectors(this.worldUp, this.tmpTan);
        if (this.tmpRight.lengthSq() < 1e-6) {
          this.tmpRight.crossVectors(this.fallbackUp, this.tmpTan);
        }
        this.tmpRight.normalize();
        this.tmpUp.crossVectors(this.tmpTan, this.tmpRight).normalize();
        this.tmpMat.makeBasis(this.tmpRight, this.tmpUp, this.tmpTan);

        convoy.fleet.root.position.copy(this.tmpPos);
        convoy.fleet.root.quaternion.setFromRotationMatrix(this.tmpMat);

        // Distance-aware scale clamping + gentle fade at curve endpoints (0..0.06 and 0.94..1)
        const dist = cameraPos.distanceTo(this.tmpPos);
        const distScale = THREE.MathUtils.clamp(0.58 + dist * 0.0115, 0.75, 2.05);
        const focusMult = visual.spec.isEventRoute ? 1.15 : 1.0;
        convoy.fleet.root.scale.setScalar(distScale * focusMult);

        const edgeEnvelope =
          THREE.MathUtils.smoothstep(t, 0.0, 0.07) * (1.0 - THREE.MathUtils.smoothstep(t, 0.92, 1.0));
        const convoyOpacity = opacity * edgeEnvelope;

        convoy.fleet.root.visible = convoyOpacity > 0.015;
        convoy.fleet.update(elapsed, convoyOpacity, convoy.phaseOffset);

        this.updateConvoyWake(
          visual.curve,
          convoy,
          t,
          0.32 * distScale * focusMult,
          convoyOpacity
        );

        if (t >= 0.84) {
          const u = (t - 0.84) / 0.16;
          maxArrivalBurst = Math.max(maxArrivalBurst, Math.sin(u * Math.PI));
        }
      }

      // Orbital Clash FX on assault/crusade destination
      if (visual.clashFx) {
        const steadyEmber =
          visual.spec.isEventRoute && visual.spec.role === 'assault'
            ? 0.22 + 0.12 * Math.sin(elapsed * 5.2 + visual.phaseOffset * 5.0)
            : 0;
        const fxStrength = Math.max(maxArrivalBurst, steadyEmber) * opacity;

        if (fxStrength > 0.02) {
          visual.clashFx.group.visible = true;
          const ringScale = 0.85 + maxArrivalBurst * 1.95 + (steadyEmber > 0 ? 0.3 : 0);
          visual.clashFx.ringMesh.scale.setScalar(ringScale);
          visual.clashFx.ringMaterial.opacity = Math.min(0.7, fxStrength * 0.72);

          const flashScale = 0.65 + maxArrivalBurst * 1.15;
          visual.clashFx.coreMesh.scale.setScalar(flashScale);
          visual.clashFx.coreMaterial.opacity = Math.min(0.68, maxArrivalBurst * opacity * 0.75);
        } else {
          visual.clashFx.group.visible = false;
        }
      }
    }
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public dispose(): void {
    for (const visual of this.allRoutes) {
      for (const convoy of visual.convoys) {
        convoy.fleet.dispose();
      }
    }
    this.fleetFactory.dispose();
    for (const geometry of this.geometries) {
      geometry.dispose();
    }
    for (const material of this.materials) {
      material.dispose();
    }
  }
}
