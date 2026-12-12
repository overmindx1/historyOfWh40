import * as THREE from 'three';
import { InterpolatedEraState } from '../data/eras';
import { getRiftZ } from './constants';

const VORTEX_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const VORTEX_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform vec3 uPrimaryColor;
  uniform vec3 uSecondaryColor;

  varying vec2 vUv;

  void main() {
    vec2 centered = (vUv - vec2(0.5)) * 2.0;
    float dist = length(centered);
    if (dist > 1.0) discard;

    float angle = atan(centered.y, centered.x);
    float swirl = sin(angle * 4.0 - dist * 10.0 + uTime * 1.9);
    float arms = 0.55 + 0.45 * swirl;

    float core = exp(-dist * dist * 14.0);
    float ring = exp(-pow(dist - 0.38, 2.0) * 16.0) * arms;
    float edgeFade = smoothstep(1.0, 0.18, dist);

    vec3 color = mix(uPrimaryColor, uSecondaryColor, clamp(core + ring * 0.5, 0.0, 1.0)) * (0.78 + uIntensity * 0.42);
    float alpha = clamp((core * 0.65 + ring * 0.52) * edgeFade * (0.35 + uIntensity * 0.4), 0.0, 0.78);

    gl_FragColor = vec4(color, alpha);
  }
`;

const RIFT_TUBE_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uRiftIntensity;

  varying vec2 vUv;
  varying float vNoise;

  void main() {
    vUv = uv;

    // Warp turbulence displacing the 3D rift tube organically
    float waveA = sin(uv.x * 38.0 - uTime * 3.1 + position.z * 0.5);
    float waveB = cos(uv.x * 64.0 + uTime * 4.2 + uv.y * 6.28318);
    vec3 displaced = position + normal * (waveA * 0.48 + waveB * 0.25) * uRiftIntensity;
    displaced.y += waveA * 0.55 * uRiftIntensity;

    vNoise = 0.5 + 0.5 * waveB;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const RIFT_TUBE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uRiftIntensity;

  varying vec2 vUv;
  varying float vNoise;

  void main() {
    if (uRiftIntensity <= 0.01) discard;

    float endsMask = smoothstep(0.0, 0.06, vUv.x) * (1.0 - smoothstep(0.94, 1.0, vUv.x));
    float vein = pow(0.5 + 0.5 * sin(vUv.x * 52.0 - uTime * 4.8 + vUv.y * 12.566), 3.0);

    vec3 darkCrimson = vec3(0.76, 0.08, 0.28);
    vec3 magentaRift = vec3(0.96, 0.22, 0.78);
    vec3 whiteHot = vec3(1.0, 0.78, 0.92);

    vec3 color = mix(darkCrimson, magentaRift, clamp(vNoise + vein * 0.5, 0.0, 1.0));
    color = mix(color, whiteHot, vein * 0.48) * (0.85 + uRiftIntensity * 0.38);

    float alpha = clamp((0.44 + vein * 0.36) * endsMask * uRiftIntensity, 0.0, 0.78);
    gl_FragColor = vec4(color, alpha);
  }
`;

const RIFT_RIBBON_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RIFT_RIBBON_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uRiftIntensity;

  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    if (uRiftIntensity <= 0.01) discard;

    float across = abs(vUv.y - 0.5) * 2.0;
    float endsMask = smoothstep(0.0, 0.08, vUv.x) * (1.0 - smoothstep(0.92, 1.0, vUv.x));

    float warpA = noise(vec2(vUv.x * 16.0 - uTime * 0.45, vUv.y * 6.0));
    float warpB = noise(vec2(vUv.x * 32.0 + uTime * 0.75, vUv.y * 12.0 + 3.1));
    float jaggedOffset = (warpA - 0.5) * 0.36 + (warpB - 0.5) * 0.18;

    float distortedDist = abs((vUv.y - 0.5) * 2.0 + jaggedOffset);
    float coreScar = exp(-distortedDist * distortedDist * 24.0);
    float lightning = smoothstep(0.32, 0.02, distortedDist) * (0.55 + 0.45 * sin(vUv.x * 48.0 - uTime * 4.5 + warpB * 8.0));
    float outerMiasma = exp(-across * 3.1) * (0.65 + 0.35 * warpA);

    vec3 crimsonWarp = vec3(0.82, 0.10, 0.28);
    vec3 magentaRift = vec3(0.95, 0.24, 0.78);
    vec3 hotCore = vec3(1.0, 0.72, 0.88);

    vec3 color = mix(crimsonWarp, magentaRift, clamp(outerMiasma + lightning * 0.5, 0.0, 1.0));
    color = mix(color, hotCore, clamp(coreScar * 0.55, 0.0, 1.0)) * (0.72 + uRiftIntensity * 0.32);

    float alpha = clamp((coreScar * 0.52 + lightning * 0.32 + outerMiasma * 0.28) * endsMask * uRiftIntensity, 0.0, 0.65);
    gl_FragColor = vec4(color, alpha);
  }
`;

const NACHMUND_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.01) discard;

    // Flickering thin golden thread bridging Imperium Sanctus and Imperium Nihilus
    float flicker = 0.55 + 0.45 * sin(uTime * 11.0 + vUv.x * 24.0) * cos(uTime * 7.0);
    float pulse = smoothstep(0.55, 1.0, fract(vUv.x * 2.0 - uTime * 0.55));
    float ends = smoothstep(0.0, 0.1, vUv.x) * (1.0 - smoothstep(0.9, 1.0, vUv.x));

    vec3 imperialGold = vec3(0.96, 0.82, 0.44);
    vec3 brightCore = vec3(1.0, 0.96, 0.84);
    vec3 color = mix(imperialGold, brightCore, pulse * 0.75) * (1.2 + flicker * 0.45);
    float alpha = clamp((0.42 + pulse * 0.52) * flicker * ends * uOpacity, 0.0, 0.95);

    gl_FragColor = vec4(color, alpha);
  }
`;

const TYRANID_TENDRIL_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uGrowth;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    float sway = sin(uv.x * 16.0 - uTime * 1.8) * 0.32 * uv.x * uGrowth;
    vec3 displaced = position + normal * (0.12 * sin(uv.x * 28.0 - uTime * 3.0));
    displaced.y += sway;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const TYRANID_TENDRIL_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uGrowth;
  uniform vec3 uPrimaryColor;
  uniform vec3 uVeinColor;

  varying vec2 vUv;

  void main() {
    if (uGrowth <= 0.01 || vUv.x > uGrowth) discard;

    float tipFade = smoothstep(uGrowth, max(0.0, uGrowth - 0.14), vUv.x);
    float baseFade = smoothstep(0.0, 0.08, vUv.x);
    float bioPulse = pow(0.5 + 0.5 * sin(vUv.x * 28.0 - uTime * 3.2 + vUv.y * 6.28318), 2.5);

    vec3 color = mix(uPrimaryColor, uVeinColor, bioPulse * 0.82) * (1.05 + bioPulse * 0.55);
    float alpha = clamp((0.62 + bioPulse * 0.32) * tipFade * baseFade, 0.0, 0.92);

    gl_FragColor = vec4(color, alpha);
  }
`;

export class AnomaliesLayer {
  public readonly group = new THREE.Group();

  private readonly eyeMaterial: THREE.ShaderMaterial;
  private readonly maelstromMaterial: THREE.ShaderMaterial;
  private readonly riftTubeMaterial: THREE.ShaderMaterial;
  private readonly riftRibbonMaterial: THREE.ShaderMaterial;
  private readonly riftGroup = new THREE.Group();

  private readonly nachmundMaterial: THREE.ShaderMaterial;
  private readonly nachmundGroup = new THREE.Group();

  private readonly easternTendrilMaterials: THREE.ShaderMaterial[] = [];
  private readonly easternTendrilsGroup = new THREE.Group();

  private readonly leviathanTendrilMaterials: THREE.ShaderMaterial[] = [];
  private readonly leviathanTendrilsGroup = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  constructor() {
    this.group.name = 'AnomaliesLayer';

    // 1. Eye of Terror (-28, -22)
    this.eyeMaterial = this.createVortex(
      new THREE.Vector3(-28, 0.25, -22),
      15.5,
      new THREE.Color(0x9b1844),
      new THREE.Color(0xff5298),
      'EYE OF TERROR // 恐懼之眼'
    );

    // 2. The Maelstrom (10, -10)
    this.maelstromMaterial = this.createVortex(
      new THREE.Vector3(10, 0.2, -9.8),
      11.5,
      new THREE.Color(0x8c1628),
      new THREE.Color(0xe63c4b),
      'THE MAELSTROM // 大漩渦'
    );

    // 3. Great Rift (Cicatrix Maledictum): 3D twisted energy TubeGeometry + miasma ribbon along shared getRiftZ(x)
    const riftPoints: THREE.Vector3[] = [];
    for (let i = 0; i <= 18; i++) {
      const x = -36 + (i / 18) * 92; // -36 -> +56
      const z = getRiftZ(x);
      const y = 0.42 + Math.sin(i * 0.7) * 0.35;
      riftPoints.push(new THREE.Vector3(x, y, z));
    }
    const riftCurve = new THREE.CatmullRomCurve3(riftPoints);

    const riftTubeGeom = new THREE.TubeGeometry(riftCurve, 128, 1.35, 12, false);
    this.riftTubeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uRiftIntensity: { value: 0 },
      },
      vertexShader: RIFT_TUBE_VERTEX_SHADER,
      fragmentShader: RIFT_TUBE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const riftTubeMesh = new THREE.Mesh(riftTubeGeom, this.riftTubeMaterial);
    riftTubeMesh.renderOrder = 3;
    this.riftGroup.add(riftTubeMesh);
    this.geometries.push(riftTubeGeom);
    this.materials.push(this.riftTubeMaterial);

    const riftRibbonGeom = this.buildRibbonGeometry(riftCurve, 96, 13.5);
    this.riftRibbonMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uRiftIntensity: { value: 0 },
      },
      vertexShader: RIFT_RIBBON_VERTEX_SHADER,
      fragmentShader: RIFT_RIBBON_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const riftRibbonMesh = new THREE.Mesh(riftRibbonGeom, this.riftRibbonMaterial);
    riftRibbonMesh.renderOrder = 3;
    this.riftGroup.add(riftRibbonMesh);
    this.geometries.push(riftRibbonGeom);
    this.materials.push(this.riftRibbonMaterial);

    this.riftGroup.visible = false;
    this.group.add(this.riftGroup);

    // 4. Nachmund Gauntlet: thin flickering golden corridor bridging Sanctus (-14.5, -8.5) <-> Nihilus (-10.5, -26.5)
    const nachmundCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-15, 0.5, -6),
      new THREE.Vector3(-13.8, 1.05, -14),
      new THREE.Vector3(-12.5, 1.2, -19.2),
      new THREE.Vector3(-10.5, 0.6, -26.5),
    ]);
    const nachmundGeom = new THREE.TubeGeometry(nachmundCurve, 48, 0.28, 8, false);
    this.nachmundMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      vertexShader: RIFT_RIBBON_VERTEX_SHADER,
      fragmentShader: NACHMUND_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const nachmundMesh = new THREE.Mesh(nachmundGeom, this.nachmundMaterial);
    nachmundMesh.renderOrder = 4;
    this.nachmundGroup.add(nachmundMesh);
    this.geometries.push(nachmundGeom);
    this.materials.push(this.nachmundMaterial);

    const nachmundLabel = this.createAnomalyLabel('NACHMUND GAUNTLET // 納克蒙德走廊', '#F0D290');
    nachmundLabel.position.set(-13, 3.1, -18.5);
    nachmundLabel.scale.set(11.5, 1.65, 1);
    this.nachmundGroup.add(nachmundLabel);
    this.nachmundGroup.visible = false;
    this.group.add(this.nachmundGroup);

    // 5. Tyranid 3D TubeGeometry Tendrils (Eastern Fringe, Era 05+)
    this.createEasternTyranidTendrils();

    // 6. Leviathan Under-Plane 3D TubeGeometry Tendrils rising from -Y / -Z abyss (Era 08+)
    this.createLeviathanUnderPlaneTendrils();
  }

  private createEasternTyranidTendrils(): void {
    const curves = [
      // Behemoth -> Macragge
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(68, -2.5, 16),
        new THREE.Vector3(56, 0.8, 19),
        new THREE.Vector3(41, 1.4, 21),
        new THREE.Vector3(25, 0.6, 23),
      ]),
      // Kraken -> Iyanden / South-East
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(66, -1.8, 42),
        new THREE.Vector3(52, 0.9, 39),
        new THREE.Vector3(39, 1.2, 36),
        new THREE.Vector3(29, 0.5, 34),
      ]),
      // Leviathan Eastern arm -> Baal
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(67, -2.2, -4),
        new THREE.Vector3(53, 1.0, -9),
        new THREE.Vector3(36, 1.5, -18),
        new THREE.Vector3(21, 0.6, -23),
      ]),
    ];

    curves.forEach((curve, idx) => {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uGrowth: { value: 0 },
          uPrimaryColor: { value: new THREE.Color(0x7c20c9) },
          uVeinColor: { value: new THREE.Color(0xdc8cff) },
        },
        vertexShader: TYRANID_TENDRIL_VERTEX,
        fragmentShader: TYRANID_TENDRIL_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      const geom = new THREE.TubeGeometry(curve, 64, idx === 0 ? 0.62 : 0.48, 10, false);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.renderOrder = 3;
      this.easternTendrilsGroup.add(mesh);
      this.easternTendrilMaterials.push(mat);
      this.geometries.push(geom);
      this.materials.push(mat);
    });

    this.easternTendrilsGroup.visible = false;
    this.group.add(this.easternTendrilsGroup);
  }

  private createLeviathanUnderPlaneTendrils(): void {
    // Sweeping from deep below the galactic plane (-Y) and curving up through the southern/western rim
    const curves = [
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-48, -28, 48),
        new THREE.Vector3(-46, -15, 41),
        new THREE.Vector3(-43, -4.2, 32),
        new THREE.Vector3(-39, 0.8, 22),
        new THREE.Vector3(-32, 1.4, 13),
      ]),
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-24, -26, 54),
        new THREE.Vector3(-28, -13, 45),
        new THREE.Vector3(-31, -3.5, 34),
        new THREE.Vector3(-28, 0.7, 23),
      ]),
    ];

    curves.forEach((curve, idx) => {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uGrowth: { value: 0 },
          uPrimaryColor: { value: new THREE.Color(0x9a24e8) },
          uVeinColor: { value: new THREE.Color(0xff9eff) },
        },
        vertexShader: TYRANID_TENDRIL_VERTEX,
        fragmentShader: TYRANID_TENDRIL_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      const geom = new THREE.TubeGeometry(curve, 72, idx === 0 ? 0.78 : 0.56, 10, false);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.renderOrder = 3;
      this.leviathanTendrilsGroup.add(mesh);
      this.leviathanTendrilMaterials.push(mat);
      this.geometries.push(geom);
      this.materials.push(mat);
    });

    const leviathanLabel = this.createAnomalyLabel(
      'HIVE FLEET LEVIATHAN // 銀河下層包抄',
      '#D68CFF'
    );
    leviathanLabel.position.set(-41, -2.5, 31);
    leviathanLabel.scale.set(12.5, 1.75, 1);
    this.leviathanTendrilsGroup.add(leviathanLabel);

    this.leviathanTendrilsGroup.visible = false;
    this.group.add(this.leviathanTendrilsGroup);
  }

  private createVortex(
    pos: THREE.Vector3,
    size: number,
    primaryColor: THREE.Color,
    secondaryColor: THREE.Color,
    labelText: string
  ): THREE.ShaderMaterial {
    const geom = new THREE.PlaneGeometry(size, size);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0.4 },
        uPrimaryColor: { value: primaryColor },
        uSecondaryColor: { value: secondaryColor },
      },
      vertexShader: VORTEX_VERTEX_SHADER,
      fragmentShader: VORTEX_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const mesh = new THREE.Mesh(geom, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(pos);
    mesh.renderOrder = 3;
    this.group.add(mesh);
    this.geometries.push(geom);
    this.materials.push(mat);

    const labelSprite = this.createAnomalyLabel(labelText, '#FF6B9C');
    labelSprite.position.set(pos.x, pos.y + 2.3, pos.z);
    this.group.add(labelSprite);

    return mat;
  }

  private createAnomalyLabel(text: string, color: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 72;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 22px "Share Tech Mono", "JetBrains Mono", "Noto Sans TC", monospace';
      ctx.fillStyle = color;
      ctx.fillText(text, 256, 36);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 4;
    this.textures.push(texture);

    const mat = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.materials.push(mat);

    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(12.5, 1.75, 1);
    sprite.renderOrder = 4;
    return sprite;
  }

  private buildRibbonGeometry(
    curve: THREE.CatmullRomCurve3,
    segments: number,
    width: number
  ): THREE.BufferGeometry {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const up = new THREE.Vector3(0, 1, 0);
    const tangent = new THREE.Vector3();
    const binormal = new THREE.Vector3();

    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      const point = curve.getPointAt(u);
      curve.getTangentAt(u, tangent);
      binormal.crossVectors(tangent, up).normalize();

      const taper = Math.sin(u * Math.PI) * 0.55 + 0.45;
      const halfW = width * 0.5 * taper;

      const left = point.clone().addScaledVector(binormal, -halfW);
      const right = point.clone().addScaledVector(binormal, halfW);

      positions.push(left.x, left.y, left.z);
      positions.push(right.x, right.y, right.z);

      uvs.push(u, 0);
      uvs.push(u, 1);

      if (i < segments) {
        const a = i * 2;
        const b = i * 2 + 1;
        const c = (i + 1) * 2;
        const d = (i + 1) * 2 + 1;
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    return geometry;
  }

  public applyEraState(state: InterpolatedEraState): void {
    const rift = state.mood.riftIntensity;
    const warpPulse = Math.min(1, 0.35 + state.mood.interference * 0.65 + rift * 0.4);

    this.eyeMaterial.uniforms.uIntensity.value = warpPulse;
    this.maelstromMaterial.uniforms.uIntensity.value = warpPulse * 0.92;

    this.riftTubeMaterial.uniforms.uRiftIntensity.value = rift;
    this.riftRibbonMaterial.uniforms.uRiftIntensity.value = rift;
    this.riftGroup.visible = rift > 0.01;

    // Nachmund Gauntlet appears once Great Rift splits the galaxy (especially Era 07–09)
    const nachmundOpacity = THREE.MathUtils.clamp((rift - 0.15) * 1.15, 0, 1);
    this.nachmundMaterial.uniforms.uOpacity.value = nachmundOpacity;
    this.nachmundGroup.visible = nachmundOpacity > 0.02;

    // Eastern Tyranid tendrils emerge at Era 05 (progress >= 4)
    const easternGrowth = THREE.MathUtils.clamp((state.progress - 3.35) / 0.85, 0, 1);
    this.easternTendrilsGroup.visible = easternGrowth > 0.01;
    for (const mat of this.easternTendrilMaterials) {
      mat.uniforms.uGrowth.value = easternGrowth;
    }

    // Leviathan under-plane tendrils erupt upward at Era 08 (progress >= 7)
    const leviathanGrowth = THREE.MathUtils.clamp((state.progress - 6.35) / 0.85, 0, 1);
    this.leviathanTendrilsGroup.visible = leviathanGrowth > 0.01;
    for (const mat of this.leviathanTendrilMaterials) {
      mat.uniforms.uGrowth.value = leviathanGrowth;
    }
  }

  public update(elapsed: number): void {
    this.eyeMaterial.uniforms.uTime.value = elapsed;
    this.maelstromMaterial.uniforms.uTime.value = elapsed * 1.15;
    this.riftTubeMaterial.uniforms.uTime.value = elapsed;
    this.riftRibbonMaterial.uniforms.uTime.value = elapsed;
    this.nachmundMaterial.uniforms.uTime.value = elapsed;

    for (const mat of this.easternTendrilMaterials) {
      mat.uniforms.uTime.value = elapsed;
    }
    for (const mat of this.leviathanTendrilMaterials) {
      mat.uniforms.uTime.value = elapsed;
    }
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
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
