import * as THREE from 'three';
import { GALAXY_RADIUS } from './constants';

const STAR_COUNT = 30000;
const DUST_COUNT = 4800;
const BG_STAR_COUNT = 1500;
const ARM_COUNT = 4;

// Deterministic PRNG so the galaxy structure remains consistent across loads
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianRandom(rng: () => number): number {
  const u1 = Math.max(1e-6, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

const STAR_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aPhase;
  attribute float aBrightness;

  varying vec3 vColor;
  varying float vBrightness;
  varying float vTwinkle;
  varying vec2 vWorldXZ;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldXZ = worldPos.xz;
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    float twinkle = 0.86 + 0.14 * sin(uTime * 1.45 + aPhase);
    vColor = aColor;
    vBrightness = aBrightness;
    vTwinkle = twinkle;

    float attenuated = aSize * uPixelRatio * (190.0 / max(1.0, -mvPosition.z));
    gl_PointSize = clamp(attenuated, 1.1, 26.0);
  }
`;

const STAR_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uMoodColor;
  uniform float uMoodStrength;
  uniform float uInterference;
  uniform float uRiftIntensity;

  varying vec3 vColor;
  varying float vBrightness;
  varying float vTwinkle;
  varying vec2 vWorldXZ;

  float getRiftZ(float x) {
    return -14.0 + 4.2 * sin(x * 0.07) + x * 0.14;
  }

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float dist = length(uv) * 2.0;
    if (dist > 1.0) discard;

    float core = exp(-dist * dist * 16.0);
    float halo = exp(-dist * 3.4) * 0.58;
    float edgeFade = smoothstep(1.0, 0.35, dist);
    float alpha = (core + halo) * edgeFade * vTwinkle;

    float riftZ = getRiftZ(vWorldXZ.x);
    float nihilusMask = smoothstep(riftZ + 1.5, riftZ - 5.5, vWorldXZ.y);
    float nihilusDim = 1.0 - uRiftIntensity * 0.62 * nihilusMask;

    vec3 tinted = mix(vColor, vColor * (0.72 + uMoodColor * 0.65), uMoodStrength * 0.55);
    float flicker = 1.0 - uInterference * 0.12 * (1.0 - vTwinkle);
    vec3 finalColor = tinted * vBrightness * flicker * nihilusDim * (1.0 + core * 0.65);
    gl_FragColor = vec4(finalColor, clamp(alpha * (0.52 + 0.48 * nihilusDim), 0.0, 1.0));
  }
`;

const DUST_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aPhase;
  attribute float aOpacity;

  varying vec3 vColor;
  varying float vPhase;
  varying float vOpacity;
  varying vec2 vWorldXZ;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldXZ = worldPos.xz;
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    vColor = aColor;
    vPhase = aPhase + uTime * 0.04;
    vOpacity = aOpacity;

    float attenuated = aSize * uPixelRatio * (210.0 / max(1.0, -mvPosition.z));
    gl_PointSize = clamp(attenuated, 4.0, 96.0);
  }
`;

const DUST_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uMoodColor;
  uniform float uMoodStrength;
  uniform float uRiftIntensity;

  varying vec3 vColor;
  varying float vPhase;
  varying float vOpacity;
  varying vec2 vWorldXZ;

  float getRiftZ(float x) {
    return -14.0 + 4.2 * sin(x * 0.07) + x * 0.14;
  }

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float dist = length(uv) * 2.0;
    if (dist > 1.0) discard;

    float angle = atan(uv.y, uv.x);
    float wisp = 0.78 + 0.22 * sin(angle * 3.0 + vPhase) * cos(dist * 3.5 - vPhase * 0.7);
    float radial = pow(1.0 - dist, 2.35);

    float riftZ = getRiftZ(vWorldXZ.x);
    float nihilusMask = smoothstep(riftZ + 1.5, riftZ - 5.5, vWorldXZ.y);
    float nihilusDim = 1.0 - uRiftIntensity * 0.68 * nihilusMask;

    float alpha = radial * wisp * vOpacity * nihilusDim;

    vec3 color = mix(vColor, uMoodColor * 0.75, uMoodStrength * 0.52) * nihilusDim;
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.45));
  }
`;

const CORE_GLOW_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CORE_GLOW_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uMoodColor;
  uniform float uMoodStrength;
  varying vec2 vUv;

  void main() {
    vec2 centered = (vUv - vec2(0.5)) * 2.0;
    float dist = length(centered);
    if (dist > 1.0) discard;

    float pulse = 0.96 + 0.04 * sin(uTime * 0.9);
    float inner = exp(-dist * dist * 18.0) * 1.15;
    float outer = exp(-dist * 4.2) * 0.42;
    float edgeFade = smoothstep(1.0, 0.15, dist);

    vec3 innerColor = vec3(1.0, 0.94, 0.80);
    vec3 outerColor = mix(vec3(0.77, 0.63, 0.35), uMoodColor, uMoodStrength * 0.45);
    vec3 color = mix(outerColor, innerColor, clamp(inner, 0.0, 1.0)) * pulse;
    float alpha = clamp((inner * 0.65 + outer * 0.5) * edgeFade, 0.0, 0.88);

    gl_FragColor = vec4(color, alpha);
  }
`;

export class GalaxyField {
  public readonly group = new THREE.Group();

  private readonly starMaterial: THREE.ShaderMaterial;
  private readonly dustMaterial: THREE.ShaderMaterial;
  private readonly coreGlowMaterial: THREE.ShaderMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor(pixelRatio: number) {
    this.group.name = 'GalaxyField';

    this.starMaterial = this.createStarLayer(pixelRatio);
    this.dustMaterial = this.createDustLayer(pixelRatio);
    this.coreGlowMaterial = this.createCoreGlow();
    this.createBackgroundStars();
  }

  private createStarLayer(pixelRatio: number): THREE.ShaderMaterial {
    const rng = createSeededRandom(40000);

    const positions = new Float32Array(STAR_COUNT * 3);
    const colors = new Float32Array(STAR_COUNT * 3);
    const sizes = new Float32Array(STAR_COUNT);
    const phases = new Float32Array(STAR_COUNT);
    const brightness = new Float32Array(STAR_COUNT);

    const cCoreHot = new THREE.Color(0xfff4d2);
    const cCoreGold = new THREE.Color(0xe8c07a);
    const cArmGold = new THREE.Color(0xc5a059);
    const cArmCyan = new THREE.Color(0x9fd8ff);
    const cArmWhite = new THREE.Color(0xd9e9ff);
    const cRimSlate = new THREE.Color(0x446688);
    const cRimEmber = new THREE.Color(0x8c533e);
    const tmpColor = new THREE.Color();

    for (let i = 0; i < STAR_COUNT; i++) {
      const i3 = i * 3;
      const roll = rng();

      let x = 0;
      let y = 0;
      let z = 0;
      let radialNorm = 0;

      if (roll < 0.22) {
        // Dense galactic core bulge & slight central bar
        const r = Math.pow(rng(), 1.8) * (GALAXY_RADIUS * 0.22);
        const angle = rng() * Math.PI * 2;
        const barStretch = 1.0 + 0.28 * Math.cos(angle * 2.0 - 0.5);
        x = Math.cos(angle) * r * barStretch;
        z = Math.sin(angle) * r * (2.0 - barStretch * 0.72);
        y = gaussianRandom(rng) * (1.7 * Math.exp(-r / 9.0) + 0.35);
        radialNorm = Math.min(1, r / GALAXY_RADIUS);

        tmpColor.copy(cCoreHot).lerp(cCoreGold, Math.min(1, r / 12.0) * 0.75 + rng() * 0.25);
        sizes[i] = 1.05 + rng() * 1.9;
        brightness[i] = 1.05 + (1.0 - radialNorm) * 0.45 + rng() * 0.25;
      } else if (roll < 0.88) {
        // 4 logarithmic spiral arms
        const armIndex = i % ARM_COUNT;
        const t = Math.pow(rng(), 0.78);
        const r = 3.5 + t * (GALAXY_RADIUS - 3.5);
        radialNorm = r / GALAXY_RADIUS;

        const armBaseAngle = (armIndex / ARM_COUNT) * Math.PI * 2;
        const spiralTwist = Math.log(1.0 + r * 0.24) * 2.45;
        const angularSpread = (0.14 + 0.32 * radialNorm) * gaussianRandom(rng);
        const theta = armBaseAngle + spiralTwist + angularSpread;

        const radialScatter = gaussianRandom(rng) * (0.85 + 2.2 * radialNorm);
        x = Math.cos(theta) * (r + radialScatter);
        z = Math.sin(theta) * (r + radialScatter);
        y = gaussianRandom(rng) * (0.28 + 0.95 * Math.exp(-radialNorm * 1.8));

        const colorRoll = rng();
        if (radialNorm < 0.28) {
          tmpColor.copy(cCoreGold).lerp(cArmWhite, colorRoll * 0.6);
        } else if (colorRoll < 0.42) {
          tmpColor.copy(cArmCyan).lerp(cArmWhite, rng() * 0.5);
        } else if (colorRoll < 0.76) {
          tmpColor.copy(cArmWhite).lerp(cArmGold, rng() * 0.55);
        } else if (colorRoll < 0.92) {
          tmpColor.copy(cArmGold).lerp(cRimEmber, rng() * 0.35);
        } else {
          tmpColor.copy(cRimSlate);
        }

        const isHighlightStar = rng() > 0.965;
        sizes[i] = isHighlightStar ? 2.4 + rng() * 2.1 : 0.75 + rng() * 1.55;
        brightness[i] = isHighlightStar
          ? 1.35 + rng() * 0.45
          : 0.55 + (1.0 - radialNorm * 0.65) * 0.55;
      } else {
        // Sparse galactic disc & outer halo stars
        const r = Math.pow(rng(), 0.65) * (GALAXY_RADIUS * 1.12);
        const theta = rng() * Math.PI * 2;
        radialNorm = Math.min(1, r / GALAXY_RADIUS);

        x = Math.cos(theta) * r;
        z = Math.sin(theta) * r;
        y = gaussianRandom(rng) * (0.65 + 1.4 * radialNorm);

        tmpColor.copy(cRimSlate).lerp(cArmWhite, rng() * 0.45);
        if (rng() > 0.8) tmpColor.lerp(cRimEmber, 0.4);
        sizes[i] = 0.65 + rng() * 1.15;
        brightness[i] = 0.32 + rng() * 0.42;
      }

      positions[i3] = x;
      positions[i3 + 1] = y;
      positions[i3 + 2] = z;

      colors[i3] = tmpColor.r;
      colors[i3 + 1] = tmpColor.g;
      colors[i3 + 2] = tmpColor.b;

      phases[i] = rng() * Math.PI * 2;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aBrightness', new THREE.BufferAttribute(brightness, 1));

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uMoodColor: { value: new THREE.Color(0xc5a059) },
        uMoodStrength: { value: 0.2 },
        uInterference: { value: 0 },
        uRiftIntensity: { value: 0 },
      },
      vertexShader: STAR_VERTEX_SHADER,
      fragmentShader: STAR_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(geometry, material);
    points.renderOrder = 2;
    points.name = 'GalaxyStars';
    this.group.add(points);
    this.geometries.push(geometry);
    this.materials.push(material);
    return material;
  }

  private createDustLayer(pixelRatio: number): THREE.ShaderMaterial {
    const rng = createSeededRandom(40404);

    const positions = new Float32Array(DUST_COUNT * 3);
    const colors = new Float32Array(DUST_COUNT * 3);
    const sizes = new Float32Array(DUST_COUNT);
    const phases = new Float32Array(DUST_COUNT);
    const opacities = new Float32Array(DUST_COUNT);

    const cCoreAmber = new THREE.Color(0x9b7738);
    const cTealNebula = new THREE.Color(0x194a48);
    const cCyanDust = new THREE.Color(0x2a5e6b);
    const cCrimsonWisp = new THREE.Color(0x5c2028);
    const tmpColor = new THREE.Color();

    for (let i = 0; i < DUST_COUNT; i++) {
      const i3 = i * 3;
      const armIndex = i % ARM_COUNT;
      const t = Math.pow(rng(), 0.85);
      const r = 2.0 + t * (GALAXY_RADIUS * 0.96);
      const radialNorm = r / GALAXY_RADIUS;

      const armBaseAngle = (armIndex / ARM_COUNT) * Math.PI * 2;
      const spiralTwist = Math.log(1.0 + r * 0.24) * 2.45;
      const angularSpread = (0.12 + 0.22 * radialNorm) * gaussianRandom(rng);
      const theta = armBaseAngle + spiralTwist + angularSpread;

      positions[i3] = Math.cos(theta) * r;
      positions[i3 + 1] = gaussianRandom(rng) * (0.35 + 0.55 * Math.exp(-radialNorm * 1.6));
      positions[i3 + 2] = Math.sin(theta) * r;

      if (radialNorm < 0.26) {
        tmpColor.copy(cCoreAmber).lerp(cCyanDust, rng() * 0.3);
      } else if (rng() < 0.72) {
        tmpColor.copy(cTealNebula).lerp(cCyanDust, rng());
      } else if (rng() < 0.88) {
        tmpColor.copy(cCoreAmber).lerp(cTealNebula, 0.55);
      } else {
        tmpColor.copy(cCrimsonWisp);
      }

      colors[i3] = tmpColor.r;
      colors[i3 + 1] = tmpColor.g;
      colors[i3 + 2] = tmpColor.b;

      sizes[i] = 10.0 + rng() * 18.0 + radialNorm * 8.0;
      phases[i] = rng() * Math.PI * 2;
      opacities[i] = (1.0 - radialNorm * 0.55) * (0.045 + rng() * 0.055);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aOpacity', new THREE.BufferAttribute(opacities, 1));

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uMoodColor: { value: new THREE.Color(0xc5a059) },
        uMoodStrength: { value: 0.25 },
        uRiftIntensity: { value: 0 },
      },
      vertexShader: DUST_VERTEX_SHADER,
      fragmentShader: DUST_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(geometry, material);
    points.renderOrder = 2;
    points.name = 'GalaxyDust';
    this.group.add(points);
    this.geometries.push(geometry);
    this.materials.push(material);
    return material;
  }

  private createCoreGlow(): THREE.ShaderMaterial {
    const geometry = new THREE.PlaneGeometry(34, 34);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uMoodColor: { value: new THREE.Color(0xc5a059) },
        uMoodStrength: { value: 0.25 },
      },
      vertexShader: CORE_GLOW_VERTEX_SHADER,
      fragmentShader: CORE_GLOW_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const horizontalGlow = new THREE.Mesh(geometry, material);
    horizontalGlow.rotation.x = -Math.PI / 2;
    horizontalGlow.position.y = 0.02;
    horizontalGlow.renderOrder = 2;
    horizontalGlow.name = 'GalacticCoreGlow';

    this.group.add(horizontalGlow);
    this.geometries.push(geometry);
    this.materials.push(material);
    return material;
  }

  private createBackgroundStars(): void {
    const rng = createSeededRandom(99001);
    const positions = new Float32Array(BG_STAR_COUNT * 3);
    const colors = new Float32Array(BG_STAR_COUNT * 3);

    const cCool = new THREE.Color(0x526b84);
    const cWarm = new THREE.Color(0x8a7d65);
    const tmp = new THREE.Color();

    for (let i = 0; i < BG_STAR_COUNT; i++) {
      const i3 = i * 3;
      const radius = 260 + rng() * 160;
      const u = rng() * 2 - 1;
      const theta = rng() * Math.PI * 2;
      const sqrtOneMinusU2 = Math.sqrt(Math.max(0, 1 - u * u));

      positions[i3] = radius * sqrtOneMinusU2 * Math.cos(theta);
      positions[i3 + 1] = radius * u;
      positions[i3 + 2] = radius * sqrtOneMinusU2 * Math.sin(theta);

      tmp.copy(cCool).lerp(cWarm, rng());
      const dim = 0.35 + rng() * 0.45;
      colors[i3] = tmp.r * dim;
      colors[i3 + 1] = tmp.g * dim;
      colors[i3 + 2] = tmp.b * dim;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
      size: 1.15,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });

    const bgPoints = new THREE.Points(geometry, material);
    bgPoints.name = 'DeepSpaceStars';
    this.group.add(bgPoints);
    this.geometries.push(geometry);
    this.materials.push(material);
  }

  public setMood(
    moodColor: THREE.Color,
    strength: number,
    interference: number,
    riftIntensity = 0
  ): void {
    this.starMaterial.uniforms.uMoodColor.value.copy(moodColor);
    this.starMaterial.uniforms.uMoodStrength.value = strength;
    this.starMaterial.uniforms.uInterference.value = interference;
    this.starMaterial.uniforms.uRiftIntensity.value = riftIntensity;

    this.dustMaterial.uniforms.uMoodColor.value.copy(moodColor);
    this.dustMaterial.uniforms.uMoodStrength.value = strength;
    this.dustMaterial.uniforms.uRiftIntensity.value = riftIntensity;

    this.coreGlowMaterial.uniforms.uMoodColor.value.copy(moodColor);
    this.coreGlowMaterial.uniforms.uMoodStrength.value = strength;
  }

  public update(elapsed: number): void {
    this.starMaterial.uniforms.uTime.value = elapsed;
    this.dustMaterial.uniforms.uTime.value = elapsed;
    this.coreGlowMaterial.uniforms.uTime.value = elapsed;
  }

  public setPixelRatio(pixelRatio: number): void {
    this.starMaterial.uniforms.uPixelRatio.value = pixelRatio;
    this.dustMaterial.uniforms.uPixelRatio.value = pixelRatio;
  }

  public dispose(): void {
    for (const geometry of this.geometries) {
      geometry.dispose();
    }
    for (const material of this.materials) {
      material.dispose();
    }
  }
}
