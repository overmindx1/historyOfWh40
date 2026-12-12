import * as THREE from 'three';
import { CONTROL_SEEDS, InterpolatedEraState, MAX_CONTROL_NODES } from '../data/eras';
import { EventPreviewMode, HistoricalEvent } from '../data/events';
import { FACTION_BORDER_COLORS_RGB, FACTION_BY_ID, FACTION_COLORS_RGB, FACTIONS, FactionId } from '../data/factions';
import { GALAXY_RADIUS } from './constants';

const TOTAL_SHADER_NODES = 30; // 28 era control seeds + 2 local event-preview nodes
const TOMB_WORLD_COUNT = 36;

const TERRITORY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const TERRITORY_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uGalaxyRadius;
  uniform float uNecronAwaken;
  uniform float uLionRise;
  uniform float uInterference;
  uniform float uRiftIntensity;
  uniform vec4 uNodes[30];
  uniform float uNodeFaction[30];
  uniform vec3 uFactionColors[8];
  uniform vec3 uFactionBorderColors[8];

  varying vec3 vWorldPos;

  float getRiftZ(float x) {
    return -14.0 + 4.2 * sin(x * 0.07) + x * 0.14;
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 3; i++) {
      v += amp * noise2D(p);
      p = p * 2.07 + vec2(13.4, 7.9);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 pos = vWorldPos.xz;
    float radialDist = length(pos);
    float discMask = 1.0 - smoothstep(uGalaxyRadius * 0.78, uGalaxyRadius + 3.0, radialDist);
    if (discMask <= 0.002) discard;

    // Organic cosmic domain warping so borders follow galactic sectors rather than rigid polygons
    vec2 warp = vec2(
      fbm(pos * 0.075 + vec2(1.7, 9.2)),
      fbm(pos * 0.075 + vec2(8.3, 2.8))
    ) - 0.5;
    vec2 warpedPos = pos + warp * 8.5;

    float bestScore = 0.0;
    float secondScore = 0.0;
    vec3 bestFill = vec3(0.0);
    vec3 bestBorder = vec3(0.0);
    float bestFactionId = -1.0;

    // Constant-indexed loop over 8 factions avoids dynamic array indexing in GLSL
    for (int f = 0; f < 8; f++) {
      float factionScore = 0.0;
      float fFloat = float(f);

      for (int i = 0; i < 30; i++) {
        if (abs(uNodeFaction[i] - fFloat) < 0.25) {
          float w = uNodes[i].w;
          if (w > 0.001) {
            float rad = max(1.0, uNodes[i].z);
            vec2 delta = warpedPos - uNodes[i].xy;
            float d2 = dot(delta, delta) / (rad * rad);
            float influence = w * exp(-d2 * 1.48);
            factionScore += influence;
          }
        }
      }

      if (factionScore > bestScore) {
        secondScore = bestScore;
        bestScore = factionScore;
        bestFill = uFactionColors[f];
        bestBorder = uFactionBorderColors[f];
        bestFactionId = fFloat;
      } else if (factionScore > secondScore) {
        secondScore = factionScore;
      }
    }

    if (bestScore < 0.14) discard;

    float dominance = smoothstep(0.14, 0.42, bestScore);
    float margin = max(0.0, bestScore - secondScore);
    float borderLine = 1.0 - smoothstep(0.01, 0.125, margin);

    // Subtle hololith tactical scan-grid inside territories
    float gridX = abs(fract(pos.x * 0.125) - 0.5);
    float gridZ = abs(fract(pos.y * 0.125) - 0.5);
    float holoGrid = (1.0 - smoothstep(0.46, 0.5, min(gridX, gridZ))) * 0.22;

    float fillAlpha = dominance * (0.14 + holoGrid * 0.16);
    float borderAlpha = borderLine * dominance * 0.62;

    // Lion's Protectorate (faction 7) calibanite emerald-gold shield pulse in Imperium Nihilus
    if (abs(bestFactionId - 7.0) < 0.25 && uLionRise > 0.01) {
      float bastionPulse = 0.85 + 0.15 * sin(uTime * 2.2 - radialDist * 0.18);
      fillAlpha += uLionRise * dominance * 0.10 * bastionPulse;
      borderAlpha += uLionRise * borderLine * 0.30 * bastionPulse;
      bestBorder = mix(bestBorder, vec3(0.77, 0.63, 0.35), 0.28 * uLionRise);
    }

    // Necron tomb-world Gauss shimmer inside Necron territories (faction 4)
    if (abs(bestFactionId - 4.0) < 0.25 && uNecronAwaken > 0.01) {
      float gaussRipple = 0.82 + 0.18 * sin(uTime * 3.1 + pos.x * 0.35 + pos.y * 0.35);
      borderAlpha += uNecronAwaken * borderLine * 0.28 * gaussRipple;
    }

    // Subtle warp static shimmer during high-interference eras (Horus Heresy / Great Rift)
    float staticNoise = 1.0 - uInterference * 0.18 * hash21(pos * 0.4 + vec2(uTime * 11.0, uTime * 7.0));

    // Darken Imperium Nihilus north of Great Rift while keeping Lion's Protectorate (faction 7) bright
    float riftZ = getRiftZ(pos.x);
    float nihilusMask = smoothstep(riftZ + 1.5, riftZ - 5.5, pos.y);
    float nihilusDim = (abs(bestFactionId - 7.0) < 0.25)
      ? 1.0
      : (1.0 - uRiftIntensity * 0.42 * nihilusMask);

    vec3 finalColor = mix(bestFill, bestBorder, clamp(borderLine * 1.15 + holoGrid * 0.4, 0.0, 1.0)) * staticNoise * nihilusDim;
    float finalAlpha = clamp((fillAlpha + borderAlpha) * discMask * (0.68 + 0.32 * nihilusDim), 0.0, 0.75);

    gl_FragColor = vec4(finalColor, finalAlpha);
  }
`;

const TOMB_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uNecronAwaken;

  attribute float aThreshold;
  attribute float aPhase;

  varying float vActive;
  varying float vPulse;

  void main() {
    float awaken = smoothstep(aThreshold - 0.18, aThreshold + 0.14, uNecronAwaken);
    vActive = awaken;
    vPulse = 0.72 + 0.28 * sin(uTime * 2.9 + aPhase);

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float baseSize = mix(1.0, 9.5, awaken) * (0.9 + 0.2 * vPulse);
    gl_PointSize = clamp(baseSize * uPixelRatio * (180.0 / max(1.0, -mvPosition.z)), 0.0, 32.0);
  }
`;

const TOMB_FRAGMENT_SHADER = /* glsl */ `
  varying float vActive;
  varying float vPulse;

  void main() {
    if (vActive <= 0.01) discard;

    vec2 uv = gl_PointCoord - vec2(0.5);
    float dist = length(uv) * 2.0;
    if (dist > 1.0) discard;

    float core = exp(-dist * dist * 16.0);
    float ring = exp(-pow(dist - 0.62, 2.0) * 32.0) * 0.75;
    float edgeFade = smoothstep(1.0, 0.25, dist);

    vec3 gaussCore = vec3(0.76, 1.0, 0.98);
    vec3 gaussCyan = vec3(0.0, 0.90, 0.85);
    vec3 color = mix(gaussCyan, gaussCore, core) * (1.1 + core * 0.7) * vPulse;
    float alpha = clamp((core + ring) * edgeFade * vActive, 0.0, 1.0);

    gl_FragColor = vec4(color, alpha);
  }
`;

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class TerritoryField {
  public readonly group = new THREE.Group();

  private readonly territoryMaterial: THREE.ShaderMaterial;
  private readonly tombMaterial: THREE.ShaderMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private readonly territoryLabels = new Map<
    FactionId,
    { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial }
  >();

  private readonly nodeUniforms: THREE.Vector4[] = [];
  private readonly nodeFactions: number[] = [];
  private readonly targetRadii = new Float32Array(TOTAL_SHADER_NODES);
  private readonly targetWeights = new Float32Array(TOTAL_SHADER_NODES);
  private hasInitializedNodes = false;
  private activeEvent: HistoricalEvent | null = null;
  private previewMode: EventPreviewMode = 'after';
  private lastEraState: InterpolatedEraState | null = null;

  constructor(pixelRatio: number) {
    this.group.name = 'TerritoryField';

    for (let i = 0; i < MAX_CONTROL_NODES; i++) {
      const seed = CONTROL_SEEDS[i];
      this.nodeUniforms.push(new THREE.Vector4(seed.x, seed.z, 12, 0));
      this.nodeFactions.push(seed.factionIndex);
    }
    // Slots 28 & 29 reserved for local event before/after preview overrides
    for (let i = MAX_CONTROL_NODES; i < TOTAL_SHADER_NODES; i++) {
      this.nodeUniforms.push(new THREE.Vector4(0, 0, 14, 0));
      this.nodeFactions.push(0);
    }

    const territoryGeom = new THREE.CircleGeometry(GALAXY_RADIUS + 4, 128);
    this.territoryMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uGalaxyRadius: { value: GALAXY_RADIUS },
        uNecronAwaken: { value: 0 },
        uLionRise: { value: 0 },
        uInterference: { value: 0 },
        uRiftIntensity: { value: 0 },
        uNodes: { value: this.nodeUniforms },
        uNodeFaction: { value: this.nodeFactions },
        uFactionColors: { value: FACTION_COLORS_RGB.map((c) => c.clone()) },
        uFactionBorderColors: { value: FACTION_BORDER_COLORS_RGB.map((c) => c.clone()) },
      },
      vertexShader: TERRITORY_VERTEX_SHADER,
      fragmentShader: TERRITORY_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });

    const territoryMesh = new THREE.Mesh(territoryGeom, this.territoryMaterial);
    territoryMesh.rotation.x = -Math.PI / 2;
    territoryMesh.position.y = -0.35;
    territoryMesh.renderOrder = 1;
    territoryMesh.name = 'FactionTerritoryPlane';
    this.group.add(territoryMesh);
    this.geometries.push(territoryGeom);
    this.materials.push(this.territoryMaterial);

    this.tombMaterial = this.createTombWorldBeacons(pixelRatio);
    this.createTerritoryWatermarks();
  }

  private createTerritoryWatermarks(): void {
    const basePositions: Record<FactionId, [number, number]> = {
      imperium: [-16, 15],
      chaos: [-26, -15],
      orks: [34, 4],
      aeldari: [-44, -8],
      necrons: [38, -26],
      tyranids: [52, 8],
      tau: [46, 26],
      lion: [2, -31],
    };

    const geom = new THREE.PlaneGeometry(24, 5.4);
    this.geometries.push(geom);

    for (const faction of FACTIONS) {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 116;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // Soft dark cartography halo (borderless so it never distracts from stars or pins)
        ctx.shadowColor = 'rgba(4, 6, 8, 0.95)';
        ctx.shadowBlur = 10;

        ctx.font = '700 36px "Share Tech Mono", "JetBrains Mono", "Noto Sans TC", monospace';
        ctx.fillStyle = faction.borderColor;
        ctx.globalAlpha = 0.95;
        ctx.fillText(faction.nameZh, 256, 44);

        ctx.font = '500 18px "Share Tech Mono", "JetBrains Mono", monospace';
        ctx.fillStyle = faction.borderColor;
        ctx.globalAlpha = 0.72;
        ctx.fillText(faction.nameEn, 256, 82);
      }

      const texture = new THREE.CanvasTexture(canvas);
      texture.anisotropy = 4;
      this.textures.push(texture);

      const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.materials.push(material);

      const mesh = new THREE.Mesh(geom, material);
      const [wx, wz] = basePositions[faction.id];
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(wx, -0.22, wz);
      mesh.renderOrder = 2;
      mesh.visible = false;
      mesh.name = `TerritoryLabel_${faction.id}`;

      this.group.add(mesh);
      this.territoryLabels.set(faction.id, { mesh, material });
    }
  }

  private createTombWorldBeacons(pixelRatio: number): THREE.ShaderMaterial {
    const rng = createSeededRandom(41900);
    const positions = new Float32Array(TOMB_WORLD_COUNT * 3);
    const thresholds = new Float32Array(TOMB_WORLD_COUNT);
    const phases = new Float32Array(TOMB_WORLD_COUNT);

    for (let i = 0; i < TOMB_WORLD_COUNT; i++) {
      const i3 = i * 3;
      // Scatter tomb worlds across Imperial heartland & Eastern Fringe
      let x = 0;
      let z = 0;
      if (i < 12) {
        // Eastern Fringe / Sautekh Dynasty clusters
        x = 22 + rng() * 28;
        z = -34 + rng() * 44;
      } else if (i < 26) {
        // Imperium Heartland (Solar / Tempestus / Segmentum core periphery)
        const angle = rng() * Math.PI * 2;
        const radius = 10 + rng() * 34;
        x = -8 + Math.cos(angle) * radius;
        z = 4 + Math.sin(angle) * radius * 0.88;
      } else {
        // Imperium Nihilus North tomb worlds
        x = -26 + rng() * 54;
        z = -12 - rng() * 28;
      }

      positions[i3] = x;
      positions[i3 + 1] = -0.18;
      positions[i3 + 2] = z;

      thresholds[i] = 0.16 + (i / TOMB_WORLD_COUNT) * 0.72;
      phases[i] = rng() * Math.PI * 2;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aThreshold', new THREE.BufferAttribute(thresholds, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uNecronAwaken: { value: 0 },
      },
      vertexShader: TOMB_VERTEX_SHADER,
      fragmentShader: TOMB_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(geometry, material);
    points.renderOrder = 2;
    points.name = 'NecronTombBeacons';
    this.group.add(points);
    this.geometries.push(geometry);
    this.materials.push(material);
    return material;
  }

  public setEventPreview(event: HistoricalEvent | null, mode: EventPreviewMode): void {
    this.activeEvent = event;
    this.previewMode = mode;
    if (this.lastEraState) {
      this.applyEraState(this.lastEraState);
    }
  }

  public applyEraState(state: InterpolatedEraState): void {
    this.lastEraState = state;
    const preview =
      this.activeEvent !== null
        ? this.previewMode === 'before'
          ? this.activeEvent.beforePreview
          : this.activeEvent.afterPreview
        : null;

    for (let i = 0; i < MAX_CONTROL_NODES; i++) {
      const mult = preview?.seedMultipliers?.[String(i)] ?? 1;
      this.targetRadii[i] = state.nodeRadii[i] * (mult > 1 ? 1.08 : 1);
      this.targetWeights[i] = state.nodeWeights[i] * mult;
    }

    // Slots 28 (before) & 29 (after) morph local territories smoothly when toggling preview mode
    if (this.activeEvent) {
      const beforeDef = FACTION_BY_ID[this.activeEvent.beforePreview.localFactionId];
      const afterDef = FACTION_BY_ID[this.activeEvent.afterPreview.localFactionId];

      this.nodeUniforms[28].x = this.activeEvent.coords[0];
      this.nodeUniforms[28].y = this.activeEvent.coords[2];
      this.nodeFactions[28] = beforeDef ? beforeDef.index : 0;
      this.targetRadii[28] = this.activeEvent.beforePreview.radius;
      this.targetWeights[28] =
        this.previewMode === 'before' ? this.activeEvent.beforePreview.weight : 0;

      this.nodeUniforms[29].x = this.activeEvent.coords[0];
      this.nodeUniforms[29].y = this.activeEvent.coords[2];
      this.nodeFactions[29] = afterDef ? afterDef.index : 0;
      this.targetRadii[29] = this.activeEvent.afterPreview.radius;
      this.targetWeights[29] =
        this.previewMode === 'after' ? this.activeEvent.afterPreview.weight : 0;
    } else {
      this.targetWeights[28] = 0;
      this.targetWeights[29] = 0;
    }

    if (!this.hasInitializedNodes) {
      for (let i = 0; i < TOTAL_SHADER_NODES; i++) {
        this.nodeUniforms[i].z = this.targetRadii[i];
        this.nodeUniforms[i].w = this.targetWeights[i];
      }
      this.hasInitializedNodes = true;
    }

    this.territoryMaterial.uniforms.uNecronAwaken.value = state.mood.necronAwaken;
    this.territoryMaterial.uniforms.uLionRise.value = state.mood.lionRise;
    this.territoryMaterial.uniforms.uInterference.value = state.mood.interference;
    this.territoryMaterial.uniforms.uRiftIntensity.value = state.mood.riftIntensity;

    this.tombMaterial.uniforms.uNecronAwaken.value = state.mood.necronAwaken;

    // Update subtle territory watermark labels according to each faction's share
    for (const faction of FACTIONS) {
      const entry = this.territoryLabels.get(faction.id);
      if (!entry) continue;
      const share = state.factionShares[faction.id] ?? 0;
      const visible = share >= 1.5;
      entry.mesh.visible = visible;
      if (visible) {
        const normalized = Math.min(1, (share - 1.5) / 22);
        entry.material.opacity = 0.22 + normalized * 0.26;
      } else {
        entry.material.opacity = 0;
      }

      // Shift Chaos watermark slightly east toward the Great Rift center when active
      if (faction.id === 'chaos') {
        const rift = state.mood.riftIntensity;
        entry.mesh.position.x = -26 + rift * 32;
        entry.mesh.position.z = -15 + rift * 1;
      }
    }
  }

  public update(elapsed: number, delta: number): void {
    this.territoryMaterial.uniforms.uTime.value = elapsed;
    this.tombMaterial.uniforms.uTime.value = elapsed;

    const smooth = 1 - Math.exp(-delta * 4.8);
    for (let i = 0; i < TOTAL_SHADER_NODES; i++) {
      this.nodeUniforms[i].z += (this.targetRadii[i] - this.nodeUniforms[i].z) * smooth;
      this.nodeUniforms[i].w += (this.targetWeights[i] - this.nodeUniforms[i].w) * smooth;
    }
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public setPixelRatio(pixelRatio: number): void {
    this.tombMaterial.uniforms.uPixelRatio.value = pixelRatio;
  }

  public dispose(): void {
    for (const geometry of this.geometries) {
      geometry.dispose();
    }
    for (const material of this.materials) {
      material.dispose();
    }
    for (const texture of this.textures) {
      texture.dispose();
    }
  }
}
