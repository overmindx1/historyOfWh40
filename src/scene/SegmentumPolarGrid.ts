import * as THREE from 'three';
import { PALETTE, POLAR_GRID_MAX_RADIUS, POLAR_GRID_Y, TERRA_POS } from './constants';

const RADAR_VERTEX_SHADER = /* glsl */ `
  varying vec2 vLocalPos;
  varying vec2 vWorldXZ;

  void main() {
    vLocalPos = position.xy;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldXZ = worldPos.xz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const RADAR_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uMaxRadius;
  uniform vec3 uMoodColor;
  uniform float uInterference;
  uniform float uRiftIntensity;
  varying vec2 vLocalPos;
  varying vec2 vWorldXZ;

  float getRiftZ(float x) {
    return -14.0 + 4.2 * sin(x * 0.07) + x * 0.14;
  }

  void main() {
    float r = length(vLocalPos) / uMaxRadius;
    if (r > 1.0) discard;

    float angle = atan(vLocalPos.y, vLocalPos.x);
    float sweepAngle = mod(-uTime * 0.38, 6.2831853);
    float diff = mod(angle - sweepAngle + 6.2831853, 6.2831853);

    // Subtle trailing phosphor-green radar sector
    float sweepTrail = exp(-diff * 4.2) * (1.0 - smoothstep(0.85, 1.0, r));
    // Expanding hololith pulse ring
    float pulseWave = fract(uTime * 0.14);
    float ringDist = abs(r - pulseWave);
    float pulseRing = smoothstep(0.016, 0.0, ringDist) * (1.0 - pulseWave) * 0.45;

    float baseGlow = (1.0 - r) * 0.03;

    // Truncate Astronomican scan wave north of the Great Rift during Era 07+
    float riftZ = getRiftZ(vWorldXZ.x);
    float nihilusMask = smoothstep(riftZ + 1.0, riftZ - 3.0, vWorldXZ.y);
    float riftCutoff = 1.0 - uRiftIntensity * 0.85 * nihilusMask;

    vec3 phosphor = vec3(0.20, 1.0, 0.60);
    vec3 gold = vec3(0.77, 0.63, 0.35);
    vec3 baseTone = mix(mix(gold, phosphor, 0.72), uMoodColor, 0.32 + uInterference * 0.25);
    vec3 color = baseTone * (sweepTrail * 0.22 + pulseRing) * riftCutoff + gold * baseGlow * riftCutoff;
    float alpha = clamp((sweepTrail * 0.16 + pulseRing * 0.35 + baseGlow) * riftCutoff, 0.0, 0.38);

    gl_FragColor = vec4(color, alpha);
  }
`;

const ASTRONOMICAN_HALO_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec2 vWorldXZ;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldXZ = worldPos.xz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const ASTRONOMICAN_HALO_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uBass;
  uniform float uAstronomicanScale;
  uniform float uRiftIntensity;
  varying vec2 vUv;
  varying vec2 vWorldXZ;

  float getRiftZ(float x) {
    return -14.0 + 4.2 * sin(x * 0.07) + x * 0.14;
  }

  void main() {
    vec2 centered = (vUv - vec2(0.5)) * 2.0;
    float dist = length(centered);
    if (dist > 1.0) discard;

    float idleBreath = 0.5 + 0.5 * sin(uTime * 1.9);
    float energy = (0.72 + idleBreath * 0.1 + uBass * 0.45) * uAstronomicanScale;

    float core = exp(-dist * dist * 160.0) * 1.05;
    float aura = exp(-dist * 7.5) * 0.22;
    // Expanding Astronomican lighthouse waves truncated by the Great Rift
    float wavePhase = fract(dist * 3.0 - uTime * 0.36);
    float beaconWave = smoothstep(0.045, 0.0, abs(wavePhase - 0.5)) * (1.0 - dist) * 0.22;

    float riftZ = getRiftZ(vWorldXZ.x);
    float nihilusMask = smoothstep(riftZ + 1.2, riftZ - 1.8, vWorldXZ.y);
    float riftBarrier = 1.0 - uRiftIntensity * 0.96 * nihilusMask;

    float edgeFade = smoothstep(1.0, 0.15, dist);

    vec3 whiteGold = vec3(1.0, 0.96, 0.82);
    vec3 imperialGold = vec3(0.85, 0.68, 0.35);
    vec3 color = mix(imperialGold, whiteGold, clamp(core, 0.0, 1.0)) * energy * riftBarrier;

    float alpha = clamp((core + aura + beaconWave) * edgeFade * riftBarrier * (0.55 + uBass * 0.2) * min(1.05, uAstronomicanScale + 0.12), 0.0, 0.85);
    gl_FragColor = vec4(color, alpha);
  }
`;

interface SegmentumLabelSpec {
  title: string;
  subtitle: string;
  angleDeg: number;
  radius: number;
  color: string;
}

export class SegmentumPolarGrid {
  public readonly group = new THREE.Group();

  private readonly gridRoot = new THREE.Group();
  private readonly radarMaterial: THREE.ShaderMaterial;
  private readonly astronomicanHaloMaterial: THREE.ShaderMaterial;
  private readonly astronomicanHaloSprite: THREE.Sprite;
  private readonly astronomicanCoreMesh: THREE.Mesh;
  private readonly pulseRingMesh: THREE.Mesh;
  private readonly pulseRingMaterial: THREE.MeshBasicMaterial;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private smoothedBass = 0;
  private astronomicanBrightness = 1;

  constructor() {
    this.group.name = 'SegmentumPolarGrid';

    this.gridRoot.position.set(TERRA_POS.x, POLAR_GRID_Y, TERRA_POS.z);
    this.group.add(this.gridRoot);

    this.createConcentricRings(this.gridRoot);
    this.createDegreeTicks(this.gridRoot);
    this.createRadialSpokesAndBoundaries(this.gridRoot);
    this.radarMaterial = this.createRadarSweepDisc(this.gridRoot);
    this.createGridLabels(this.gridRoot);

    const beacon = this.createAstronomicanBeacon();
    this.astronomicanHaloMaterial = beacon.haloMaterial;
    this.astronomicanHaloSprite = beacon.haloSprite;
    this.astronomicanCoreMesh = beacon.coreMesh;
    this.pulseRingMesh = beacon.pulseRingMesh;
    this.pulseRingMaterial = beacon.pulseRingMaterial;
  }

  private createCirclePoints(radius: number, segments: number): THREE.Vector3[] {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(theta) * radius, 0, Math.sin(theta) * radius));
    }
    return pts;
  }

  private createConcentricRings(parent: THREE.Group): void {
    const rings: Array<{ radius: number; color: number; opacity: number; dashed?: boolean }> = [
      { radius: 12, color: PALETTE.gold, opacity: 0.72 }, // Segmentum Solar boundary
      { radius: 24, color: PALETTE.gold, opacity: 0.24, dashed: true },
      { radius: 38, color: PALETTE.gold, opacity: 0.34 },
      { radius: 52, color: PALETTE.phosphor, opacity: 0.22, dashed: true },
      { radius: 66, color: PALETTE.gold, opacity: 0.28 },
      { radius: POLAR_GRID_MAX_RADIUS, color: PALETTE.gold, opacity: 0.56 },
    ];

    for (const ring of rings) {
      const pts = this.createCirclePoints(ring.radius, 180);
      const geometry = new THREE.BufferGeometry().setFromPoints(pts);

      let material: THREE.LineBasicMaterial | THREE.LineDashedMaterial;
      if (ring.dashed) {
        material = new THREE.LineDashedMaterial({
          color: ring.color,
          transparent: true,
          opacity: ring.opacity,
          dashSize: 1.6,
          gapSize: 1.1,
          depthWrite: false,
        });
      } else {
        material = new THREE.LineBasicMaterial({
          color: ring.color,
          transparent: true,
          opacity: ring.opacity,
          depthWrite: false,
        });
      }

      const line = new THREE.Line(geometry, material);
      if (ring.dashed) {
        line.computeLineDistances();
      }
      parent.add(line);
      this.geometries.push(geometry);
      this.materials.push(material);
    }
  }

  private createDegreeTicks(parent: THREE.Group): void {
    const tickPositions: number[] = [];

    const addRingTicks = (radius: number, stepDeg: number, majorStepDeg: number, minorLen: number, majorLen: number) => {
      for (let deg = 0; deg < 360; deg += stepDeg) {
        const rad = THREE.MathUtils.degToRad(deg);
        const isMajor = deg % majorStepDeg === 0;
        const len = isMajor ? majorLen : minorLen;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);

        tickPositions.push(cos * radius, 0, sin * radius);
        tickPositions.push(cos * (radius + len), 0, sin * (radius + len));
      }
    };

    addRingTicks(12, 15, 45, 0.7, 1.35);
    addRingTicks(52, 10, 30, 0.85, 1.75);
    addRingTicks(POLAR_GRID_MAX_RADIUS, 5, 15, 1.1, 2.5);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(tickPositions, 3));

    const material = new THREE.LineBasicMaterial({
      color: PALETTE.gold,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });

    const ticks = new THREE.LineSegments(geometry, material);
    parent.add(ticks);
    this.geometries.push(geometry);
    this.materials.push(material);
  }

  private createRadialSpokesAndBoundaries(parent: THREE.Group): void {
    // Subtle 30-degree radial spokes from inner ring (12) to outer rim (80)
    const spokePositions: number[] = [];
    for (let deg = 0; deg < 360; deg += 30) {
      const rad = THREE.MathUtils.degToRad(deg);
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      spokePositions.push(cos * 12, 0, sin * 12);
      spokePositions.push(cos * POLAR_GRID_MAX_RADIUS, 0, sin * POLAR_GRID_MAX_RADIUS);
    }

    const spokeGeom = new THREE.BufferGeometry();
    spokeGeom.setAttribute('position', new THREE.Float32BufferAttribute(spokePositions, 3));
    const spokeMat = new THREE.LineBasicMaterial({
      color: PALETTE.gold,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    parent.add(new THREE.LineSegments(spokeGeom, spokeMat));
    this.geometries.push(spokeGeom);
    this.materials.push(spokeMat);

    // Highlighted Segmentum boundary rays separating Obscurus, Ultima, Tempestus, Pacificus
    // Angles in XZ plane (0° = +X Galactic East toward Galactic Core, -90° = -Z Galactic North)
    const boundaryAnglesDeg = [-135, -35, 60, 145];
    const boundaryPositions: number[] = [];
    for (const deg of boundaryAnglesDeg) {
      const rad = THREE.MathUtils.degToRad(deg);
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      boundaryPositions.push(cos * 12, 0.02, sin * 12);
      boundaryPositions.push(cos * (POLAR_GRID_MAX_RADIUS + 2), 0.02, sin * (POLAR_GRID_MAX_RADIUS + 2));
    }

    const boundaryGeom = new THREE.BufferGeometry();
    boundaryGeom.setAttribute('position', new THREE.Float32BufferAttribute(boundaryPositions, 3));
    const boundaryMat = new THREE.LineBasicMaterial({
      color: PALETTE.phosphor,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    parent.add(new THREE.LineSegments(boundaryGeom, boundaryMat));
    this.geometries.push(boundaryGeom);
    this.materials.push(boundaryMat);
  }

  private createRadarSweepDisc(parent: THREE.Group): THREE.ShaderMaterial {
    const geometry = new THREE.CircleGeometry(POLAR_GRID_MAX_RADIUS, 96);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uMaxRadius: { value: POLAR_GRID_MAX_RADIUS },
        uMoodColor: { value: new THREE.Color(0xc5a059) },
        uInterference: { value: 0 },
        uRiftIntensity: { value: 0 },
      },
      vertexShader: RADAR_VERTEX_SHADER,
      fragmentShader: RADAR_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const disc = new THREE.Mesh(geometry, material);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = -0.05;
    parent.add(disc);
    this.geometries.push(geometry);
    this.materials.push(material);
    return material;
  }

  private createTextPlane(
    textLines: string[],
    color: string,
    widthWorld: number,
    heightWorld: number,
    fontSizePx = 30
  ): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = Math.round(512 * (heightWorld / widthWorld));

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const lineCount = textLines.length;
      const lineSpacing = fontSizePx * 1.28;
      const startY = canvas.height / 2 - ((lineCount - 1) * lineSpacing) / 2;

      textLines.forEach((line, idx) => {
        const isPrimary = idx === 0;
        ctx.font = `${isPrimary ? '700' : '500'} ${isPrimary ? fontSizePx : Math.round(fontSizePx * 0.78)}px "Share Tech Mono", "JetBrains Mono", "Noto Sans TC", monospace`;
        ctx.fillStyle = color;
        ctx.globalAlpha = isPrimary ? 0.92 : 0.72;
        ctx.fillText(line, canvas.width / 2, startY + idx * lineSpacing);
      });
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 4;
    this.textures.push(texture);

    const geometry = new THREE.PlaneGeometry(widthWorld, heightWorld);
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const mesh = new THREE.Mesh(geometry, material);
    this.geometries.push(geometry);
    this.materials.push(material);
    return mesh;
  }

  private createGridLabels(parent: THREE.Group): void {
    const segmentums: SegmentumLabelSpec[] = [
      {
        title: 'SEGMENTUM SOLAR',
        subtitle: '太陽星域 // IMPERIAL CORE',
        angleDeg: 90,
        radius: 17.5,
        color: '#E8C57B',
      },
      {
        title: 'SEGMENTUM OBSCURUS',
        subtitle: '朦朧星域 // GALACTIC NORTH',
        angleDeg: -85,
        radius: 47,
        color: '#C5A059',
      },
      {
        title: 'ULTIMA SEGMENTUM',
        subtitle: '極限星域 // EASTERN FRINGE',
        angleDeg: 10,
        radius: 56,
        color: '#C5A059',
      },
      {
        title: 'SEGMENTUM TEMPESTUS',
        subtitle: '暴風星域 // GALACTIC SOUTH',
        angleDeg: 102,
        radius: 47,
        color: '#C5A059',
      },
      {
        title: 'SEGMENTUM PACIFICUS',
        subtitle: '太平星域 // GALACTIC WEST',
        angleDeg: 185,
        radius: 45,
        color: '#C5A059',
      },
    ];

    for (const seg of segmentums) {
      const rad = THREE.MathUtils.degToRad(seg.angleDeg);
      const plane = this.createTextPlane([seg.title, seg.subtitle], seg.color, 21, 5.2, 28);
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(Math.cos(rad) * seg.radius, 0.08, Math.sin(rad) * seg.radius);
      parent.add(plane);
    }

    // Cardinal bearing markers around outer rim
    const bearings: Array<{ label: string; angleDeg: number }> = [
      { label: '000° // COREWARD', angleDeg: 0 },
      { label: '090° // SPINWARD', angleDeg: 90 },
      { label: '180° // RIMWARD', angleDeg: 180 },
      { label: '270° // TRAILING', angleDeg: -90 },
    ];

    for (const b of bearings) {
      const rad = THREE.MathUtils.degToRad(b.angleDeg);
      const plane = this.createTextPlane([b.label], '#33FF99', 15, 3.2, 24);
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(Math.cos(rad) * (POLAR_GRID_MAX_RADIUS + 6.5), 0.08, Math.sin(rad) * (POLAR_GRID_MAX_RADIUS + 6.5));
      parent.add(plane);
    }

    // Radial kLY distance markers along 45 deg ray
    const distances = [
      { label: '10 kLY', radius: 12 },
      { label: '30 kLY', radius: 38 },
      { label: '50 kLY', radius: 52 },
      { label: '70 kLY', radius: 66 },
    ];
    const distRad = THREE.MathUtils.degToRad(45);
    for (const d of distances) {
      const plane = this.createTextPlane([d.label], '#8AA598', 8.5, 2.2, 24);
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(Math.cos(distRad) * d.radius, 0.08, Math.sin(distRad) * d.radius - 1.6);
      parent.add(plane);
    }
  }

  private createAstronomicanBeacon(): {
    haloMaterial: THREE.ShaderMaterial;
    haloSprite: THREE.Sprite;
    coreMesh: THREE.Mesh;
    pulseRingMesh: THREE.Mesh;
    pulseRingMaterial: THREE.MeshBasicMaterial;
  } {
    // Vertical projection beam from Polar Grid up to Holy Terra on galactic plane
    const beamGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(TERRA_POS.x, POLAR_GRID_Y, TERRA_POS.z),
      new THREE.Vector3(TERRA_POS.x, TERRA_POS.y + 0.15, TERRA_POS.z),
    ]);
    const beamMat = new THREE.LineDashedMaterial({
      color: PALETTE.goldBright,
      transparent: true,
      opacity: 0.78,
      dashSize: 0.35,
      gapSize: 0.25,
      depthWrite: false,
    });
    const beam = new THREE.Line(beamGeom, beamMat);
    beam.computeLineDistances();
    this.group.add(beam);
    this.geometries.push(beamGeom);
    this.materials.push(beamMat);

    // Core sphere
    const coreGeom = new THREE.SphereGeometry(0.48, 20, 20);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xfff8dc,
      transparent: true,
      opacity: 0.96,
    });
    const coreMesh = new THREE.Mesh(coreGeom, coreMat);
    coreMesh.position.set(TERRA_POS.x, TERRA_POS.y + 0.15, TERRA_POS.z);
    this.group.add(coreMesh);
    this.geometries.push(coreGeom);
    this.materials.push(coreMat);

    // Custom shader billboard halo reacting to audio bass & truncated by Great Rift
    const haloMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0 },
        uAstronomicanScale: { value: 1 },
        uRiftIntensity: { value: 0 },
      },
      vertexShader: ASTRONOMICAN_HALO_VERTEX,
      fragmentShader: ASTRONOMICAN_HALO_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const haloPlaneGeom = new THREE.PlaneGeometry(1, 1);

    const haloCanvas = document.createElement('canvas');
    haloCanvas.width = 256;
    haloCanvas.height = 256;
    const hctx = haloCanvas.getContext('2d');
    if (hctx) {
      const grad = hctx.createRadialGradient(128, 128, 2, 128, 128, 128);
      grad.addColorStop(0.0, 'rgba(255, 250, 224, 1.0)');
      grad.addColorStop(0.18, 'rgba(245, 210, 130, 0.92)');
      grad.addColorStop(0.45, 'rgba(197, 160, 89, 0.36)');
      grad.addColorStop(0.78, 'rgba(197, 160, 89, 0.08)');
      grad.addColorStop(1.0, 'rgba(197, 160, 89, 0.0)');
      hctx.fillStyle = grad;
      hctx.fillRect(0, 0, 256, 256);
    }
    const haloTex = new THREE.CanvasTexture(haloCanvas);
    this.textures.push(haloTex);

    const spriteMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: 0xffe8a6,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beaconSprite = new THREE.Sprite(spriteMat);
    beaconSprite.position.set(TERRA_POS.x, TERRA_POS.y + 0.15, TERRA_POS.z);
    beaconSprite.scale.set(7.5, 7.5, 1);
    this.group.add(beaconSprite);
    this.materials.push(spriteMat);

    // Horizontal shader-driven Astronomican radiance disc extending across galaxy (truncated by Great Rift)
    const haloDisc = new THREE.Mesh(haloPlaneGeom, haloMaterial);
    haloDisc.rotation.x = -Math.PI / 2;
    haloDisc.position.set(TERRA_POS.x, TERRA_POS.y + 0.08, TERRA_POS.z);
    haloDisc.scale.set(66.0, 66.0, 1);
    this.group.add(haloDisc);
    this.geometries.push(haloPlaneGeom);
    this.materials.push(haloMaterial);

    // Expanding horizontal Astronomican pulse ring
    const ringGeom = new THREE.RingGeometry(0.9, 1.0, 64);
    const pulseRingMaterial = new THREE.MeshBasicMaterial({
      color: PALETTE.goldBright,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pulseRingMesh = new THREE.Mesh(ringGeom, pulseRingMaterial);
    pulseRingMesh.rotation.x = -Math.PI / 2;
    pulseRingMesh.position.set(TERRA_POS.x, TERRA_POS.y + 0.16, TERRA_POS.z);
    this.group.add(pulseRingMesh);
    this.geometries.push(ringGeom);
    this.materials.push(pulseRingMaterial);

    // Crisp label sprite above Terra
    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 512;
    labelCanvas.height = 96;
    const lctx = labelCanvas.getContext('2d');
    if (lctx) {
      lctx.clearRect(0, 0, labelCanvas.width, labelCanvas.height);
      lctx.textAlign = 'center';
      lctx.textBaseline = 'middle';
      lctx.font = '700 26px "Share Tech Mono", "JetBrains Mono", monospace';
      lctx.fillStyle = '#FFF2C8';
      lctx.fillText('HOLY TERRA // 神聖泰拉', 256, 34);
      lctx.font = '500 20px "Share Tech Mono", "JetBrains Mono", monospace';
      lctx.fillStyle = '#33FF99';
      lctx.fillText('ASTRONOMICAN BEACON [000.000]', 256, 66);
    }
    const labelTex = new THREE.CanvasTexture(labelCanvas);
    labelTex.anisotropy = 4;
    this.textures.push(labelTex);

    const labelMat = new THREE.SpriteMaterial({
      map: labelTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const labelSprite = new THREE.Sprite(labelMat);
    labelSprite.position.set(TERRA_POS.x, TERRA_POS.y + 3.4, TERRA_POS.z);
    labelSprite.scale.set(13.5, 2.55, 1);
    this.group.add(labelSprite);
    this.materials.push(labelMat);

    return {
      haloMaterial,
      haloSprite: beaconSprite,
      coreMesh,
      pulseRingMesh,
      pulseRingMaterial,
    };
  }

  public setGridVisible(visible: boolean): void {
    this.gridRoot.visible = visible;
  }

  public setEraAtmosphere(
    astronomicanBrightness: number,
    moodColor: THREE.Color,
    interference: number,
    riftIntensity = 0
  ): void {
    this.astronomicanBrightness = astronomicanBrightness;
    this.astronomicanHaloMaterial.uniforms.uAstronomicanScale.value = astronomicanBrightness;
    this.astronomicanHaloMaterial.uniforms.uRiftIntensity.value = riftIntensity;
    this.radarMaterial.uniforms.uMoodColor.value.copy(moodColor);
    this.radarMaterial.uniforms.uInterference.value = interference;
    this.radarMaterial.uniforms.uRiftIntensity.value = riftIntensity;
  }

  public update(elapsed: number, bassLevel: number): void {
    this.radarMaterial.uniforms.uTime.value = elapsed;

    // Smoothly track bassLevel for silky Astronomican pulse
    const targetBass = THREE.MathUtils.clamp(bassLevel, 0, 1);
    this.smoothedBass += (targetBass - this.smoothedBass) * 0.24;

    const idleBreath = 0.5 + 0.5 * Math.sin(elapsed * 2.1);
    const pulseEnergy = idleBreath * 0.18 + this.smoothedBass * 1.15;
    const eraFactor = THREE.MathUtils.clamp(this.astronomicanBrightness, 0.25, 1.4);

    this.astronomicanHaloMaterial.uniforms.uTime.value = elapsed;
    this.astronomicanHaloMaterial.uniforms.uBass.value = this.smoothedBass;

    const haloScale = (6.8 + pulseEnergy * 5.2) * (0.55 + eraFactor * 0.48);
    this.astronomicanHaloSprite.scale.set(haloScale, haloScale, 1);
    (this.astronomicanHaloSprite.material as THREE.SpriteMaterial).opacity =
      THREE.MathUtils.clamp((0.72 + this.smoothedBass * 0.3) * eraFactor, 0.28, 1.0);

    const coreScale = (1.0 + idleBreath * 0.08 + this.smoothedBass * 0.42) * (0.7 + eraFactor * 0.32);
    this.astronomicanCoreMesh.scale.setScalar(coreScale);

    // Expanding Astronomican shockwave ring
    const ringPhase = (elapsed * 0.42) % 1;
    const ringScale = 1.4 + ringPhase * (6.2 + this.smoothedBass * 4.5) * (0.65 + eraFactor * 0.35);
    this.pulseRingMesh.scale.set(ringScale, ringScale, 1);
    this.pulseRingMaterial.opacity =
      (1.0 - ringPhase) * (0.28 + this.smoothedBass * 0.42) * Math.min(1.15, eraFactor);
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
