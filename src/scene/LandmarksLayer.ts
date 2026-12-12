import * as THREE from 'three';
import { InterpolatedEraState } from '../data/eras';
import { PALETTE, TERRA_POS } from './constants';
import { ModelLoader } from './ModelLoader';

const CADIA_POS = new THREE.Vector3(-26, 1.45, -21);
const THE_ROCK_POS = new THREE.Vector3(-10, 1.45, -29);

export class LandmarksLayer {
  public readonly group = new THREE.Group();

  private readonly terraRoot = new THREE.Group();
  private readonly terraFallback = new THREE.Group();
  private terraLoaded: THREE.Group | null = null;

  private readonly cadiaRoot = new THREE.Group();
  private readonly cadiaIntactGroup = new THREE.Group();
  private readonly cadiaShatteredGroup = new THREE.Group();
  private cadiaIntactLoaded: THREE.Group | null = null;
  private cadiaShatteredLoaded: THREE.Group | null = null;
  private cadiaShatteredChunks: THREE.Object3D[] = [];
  private cadiaAlertLight!: THREE.PointLight;
  private cadiaAlarmRing!: THREE.Mesh;
  private cadiaAlarmMaterial!: THREE.MeshBasicMaterial;
  private cadiaIntactLabel!: THREE.Sprite;
  private cadiaShatteredLabel!: THREE.Sprite;

  private readonly rockRoot = new THREE.Group();
  private readonly rockFallback = new THREE.Group();
  private rockLoaded: THREE.Group | null = null;
  private rockAuraMaterial!: THREE.MeshBasicMaterial;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private isCadiaShattered = false;
  private lionRise = 0;
  private disposed = false;

  constructor(modelLoader: ModelLoader) {
    this.group.name = 'LandmarksLayer';

    this.buildTerraLandmark();
    this.buildCadiaLandmarks();
    this.buildTheRockLandmark();

    void this.loadOptionalModels(modelLoader);
  }

  private createLandmarkLabel(text: string, color: string, borderColor: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 84;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(7, 9, 11, 0.8)';
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(46, 16);
      ctx.lineTo(466, 16);
      ctx.lineTo(480, 30);
      ctx.lineTo(480, 54);
      ctx.lineTo(466, 68);
      ctx.lineTo(46, 68);
      ctx.lineTo(32, 54);
      ctx.lineTo(32, 30);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 24px "Share Tech Mono", "JetBrains Mono", "Noto Sans TC", monospace';
      ctx.fillStyle = color;
      ctx.fillText(text, 256, 43);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 4;
    this.textures.push(texture);

    const mat = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.materials.push(mat);

    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(10.5, 1.72, 1);
    sprite.renderOrder = 6;
    return sprite;
  }

  private buildTerraLandmark(): void {
    this.terraRoot.position.set(TERRA_POS.x, 0.85, TERRA_POS.z);

    const matObsidian = new THREE.MeshStandardMaterial({
      color: 0x0d1015,
      metalness: 0.82,
      roughness: 0.42,
    });
    const matGold = new THREE.MeshStandardMaterial({
      color: PALETTE.goldBright,
      emissive: 0x8a6422,
      emissiveIntensity: 0.45,
      metalness: 0.94,
      roughness: 0.22,
    });
    this.materials.push(matObsidian, matGold);

    // Stepped Golden Throne dais
    const step1 = new THREE.CylinderGeometry(1.65, 1.85, 0.35, 8);
    const step2 = new THREE.CylinderGeometry(1.15, 1.35, 0.35, 8);
    const dais1 = new THREE.Mesh(step1, matObsidian);
    const dais2 = new THREE.Mesh(step2, matGold);
    dais2.position.y = 0.35;
    this.terraFallback.add(dais1, dais2);
    this.geometries.push(step1, step2);

    // Stylized Low-Poly Imperial Aquila
    const aquilaGroup = new THREE.Group();
    aquilaGroup.position.y = 1.25;

    const torsoGeom = new THREE.BoxGeometry(0.45, 1.0, 0.28);
    const torso = new THREE.Mesh(torsoGeom, matGold);
    aquilaGroup.add(torso);
    this.geometries.push(torsoGeom);

    const wingGeom = new THREE.BoxGeometry(1.35, 0.16, 0.14);
    const headGeom = new THREE.ConeGeometry(0.16, 0.5, 5);
    this.geometries.push(wingGeom, headGeom);

    for (const side of [-1, 1]) {
      const head = new THREE.Mesh(headGeom, matGold);
      head.position.set(side * 0.28, 0.65, 0);
      head.rotation.z = side * -1.05;
      aquilaGroup.add(head);

      for (let f = 0; f < 3; f++) {
        const feather = new THREE.Mesh(wingGeom, matGold);
        feather.scale.set(1.0 - f * 0.18, 1, 1);
        feather.position.set(side * (0.78 - f * 0.12), 0.34 - f * 0.22, 0);
        feather.rotation.z = side * 0.24;
        aquilaGroup.add(feather);
      }
    }

    this.terraFallback.add(aquilaGroup);
    this.terraRoot.add(this.terraFallback);
    this.group.add(this.terraRoot);
  }

  private buildCadiaLandmarks(): void {
    this.cadiaRoot.position.copy(CADIA_POS);

    // --- Intact Cadia ---
    const matArmor = new THREE.MeshStandardMaterial({
      color: 0x3b444f,
      metalness: 0.78,
      roughness: 0.38,
    });
    const matBrass = new THREE.MeshStandardMaterial({
      color: PALETTE.gold,
      metalness: 0.88,
      roughness: 0.28,
    });
    const matPylon = new THREE.MeshStandardMaterial({
      color: PALETTE.phosphor,
      emissive: PALETTE.phosphor,
      emissiveIntensity: 1.5,
      metalness: 0.3,
      roughness: 0.25,
    });
    this.materials.push(matArmor, matBrass, matPylon);

    const coreGeom = new THREE.IcosahedronGeometry(1.25, 1);
    const core = new THREE.Mesh(coreGeom, matArmor);
    this.cadiaIntactGroup.add(core);
    this.geometries.push(coreGeom);

    const ringGeom = new THREE.TorusGeometry(1.48, 0.16, 6, 12);
    const ring = new THREE.Mesh(ringGeom, matBrass);
    ring.rotation.x = Math.PI / 2;
    this.cadiaIntactGroup.add(ring);
    this.geometries.push(ringGeom);

    const pylonGeom = new THREE.ConeGeometry(0.16, 1.25, 4);
    this.geometries.push(pylonGeom);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const pylon = new THREE.Mesh(pylonGeom, matPylon);
      pylon.position.set(Math.cos(ang) * 1.15, 0.72, Math.sin(ang) * 1.15);
      pylon.rotation.z = -Math.cos(ang) * 0.35;
      pylon.rotation.x = Math.sin(ang) * 0.35;
      this.cadiaIntactGroup.add(pylon);
    }

    // --- Shattered Cadia ---
    const matShatteredRock = new THREE.MeshStandardMaterial({
      color: 0x453d4c,
      emissive: 0x22080e,
      emissiveIntensity: 0.45,
      metalness: 0.55,
      roughness: 0.5,
    });
    const matRuptureCore = new THREE.MeshStandardMaterial({
      color: 0xff2948,
      emissive: 0xff1c3d,
      emissiveIntensity: 1.8,
      metalness: 0.1,
      roughness: 0.2,
    });
    this.materials.push(matShatteredRock, matRuptureCore);

    const ruptureGeom = new THREE.OctahedronGeometry(0.75, 1);
    const ruptureCore = new THREE.Mesh(ruptureGeom, matRuptureCore);
    this.cadiaShatteredGroup.add(ruptureCore);
    this.geometries.push(ruptureGeom);

    const chunkGeom = new THREE.DodecahedronGeometry(0.62, 0);
    this.geometries.push(chunkGeom);
    for (let i = 0; i < 7; i++) {
      const ang = (i / 7) * Math.PI * 2;
      const dist = 1.55 + (i % 2) * 0.52;
      const chunk = new THREE.Mesh(chunkGeom, matShatteredRock);
      chunk.position.set(
        Math.cos(ang) * dist,
        ((i % 3) - 1) * 0.55,
        Math.sin(ang) * dist
      );
      chunk.scale.set(1.25 - (i % 3) * 0.14, 0.95, 1.1);
      chunk.userData.basePos = chunk.position.clone();
      chunk.userData.phase = i * 1.1;
      this.cadiaShatteredGroup.add(chunk);
      this.cadiaShatteredChunks.push(chunk);
    }

    // Crimson red-alert PointLight & pulsing alarm ring for Shattered Cadia
    this.cadiaAlertLight = new THREE.PointLight(0xff2040, 0, 24, 1.6);
    this.cadiaAlertLight.position.set(0, 1.8, 0);
    this.cadiaShatteredGroup.add(this.cadiaAlertLight);

    const alarmGeom = new THREE.RingGeometry(1.7, 2.05, 32);
    this.cadiaAlarmMaterial = new THREE.MeshBasicMaterial({
      color: 0xff2b4a,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.cadiaAlarmRing = new THREE.Mesh(alarmGeom, this.cadiaAlarmMaterial);
    this.cadiaAlarmRing.rotation.x = -Math.PI / 2;
    this.cadiaAlarmRing.position.y = -0.35;
    this.cadiaShatteredGroup.add(this.cadiaAlarmRing);
    this.geometries.push(alarmGeom);
    this.materials.push(this.cadiaAlarmMaterial);

    this.cadiaShatteredGroup.visible = false;

    // Labels for Intact vs Shattered Cadia
    this.cadiaIntactLabel = this.createLandmarkLabel(
      'CADIA // 卡迪亞要塞',
      '#78FFD6',
      '#33FF99'
    );
    this.cadiaIntactLabel.position.set(0, 2.8, 0);

    this.cadiaShatteredLabel = this.createLandmarkLabel(
      'CADIA SHATTERED // 星球碎裂警報',
      '#FF6B80',
      '#B81D24'
    );
    this.cadiaShatteredLabel.position.set(0, 3.0, 0);
    this.cadiaShatteredLabel.visible = false;

    this.cadiaRoot.add(
      this.cadiaIntactGroup,
      this.cadiaShatteredGroup,
      this.cadiaIntactLabel,
      this.cadiaShatteredLabel
    );
    this.group.add(this.cadiaRoot);
  }

  private buildTheRockLandmark(): void {
    this.rockRoot.position.copy(THE_ROCK_POS);

    const matBasalt = new THREE.MeshStandardMaterial({
      color: 0x1c211f,
      metalness: 0.45,
      roughness: 0.72,
    });
    const matDarkAngels = new THREE.MeshStandardMaterial({
      color: 0x1d7a46,
      emissive: 0x0d3b21,
      emissiveIntensity: 0.55,
      metalness: 0.72,
      roughness: 0.35,
    });
    const matPlasma = new THREE.MeshStandardMaterial({
      color: PALETTE.phosphor,
      emissive: PALETTE.phosphor,
      emissiveIntensity: 1.6,
      metalness: 0.2,
      roughness: 0.2,
    });
    this.materials.push(matBasalt, matDarkAngels, matPlasma);

    // Jagged asteroid hull
    const rockGeom = new THREE.DodecahedronGeometry(1.55, 1);
    const asteroid = new THREE.Mesh(rockGeom, matBasalt);
    asteroid.scale.set(1.2, 0.72, 1.0);
    this.rockFallback.add(asteroid);
    this.geometries.push(rockGeom);

    // Central gothic cathedral keep & spire
    const keepGeom = new THREE.BoxGeometry(1.1, 0.95, 1.4);
    const keep = new THREE.Mesh(keepGeom, matDarkAngels);
    keep.position.y = 0.75;
    this.rockFallback.add(keep);
    this.geometries.push(keepGeom);

    const spireGeom = new THREE.ConeGeometry(0.42, 1.75, 6);
    const spire = new THREE.Mesh(spireGeom, matDarkAngels);
    spire.position.y = 1.9;
    this.rockFallback.add(spire);
    this.geometries.push(spireGeom);

    // 4 pointed watchtowers
    const towerGeom = new THREE.ConeGeometry(0.18, 1.1, 5);
    this.geometries.push(towerGeom);
    for (const sx of [-0.52, 0.52]) {
      for (const sz of [-0.58, 0.58]) {
        const tower = new THREE.Mesh(towerGeom, matDarkAngels);
        tower.position.set(sx, 1.45, sz);
        this.rockFallback.add(tower);
      }
    }

    // Plasma vents underneath
    const ventGeom = new THREE.ConeGeometry(0.26, 0.45, 6);
    this.geometries.push(ventGeom);
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * Math.PI * 2;
      const vent = new THREE.Mesh(ventGeom, matPlasma);
      vent.rotation.x = Math.PI;
      vent.position.set(Math.cos(ang) * 0.6, -1.05, Math.sin(ang) * 0.6);
      this.rockFallback.add(vent);
    }

    // Calibanite bastion ring aura (brightens when Lion rises in Era 09)
    const auraGeom = new THREE.RingGeometry(1.9, 2.25, 32);
    this.rockAuraMaterial = new THREE.MeshBasicMaterial({
      color: 0x3ed178,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const auraRing = new THREE.Mesh(auraGeom, this.rockAuraMaterial);
    auraRing.rotation.x = -Math.PI / 2;
    auraRing.position.y = -0.35;
    this.rockRoot.add(auraRing);
    this.geometries.push(auraGeom);
    this.materials.push(this.rockAuraMaterial);

    const rockLabel = this.createLandmarkLabel('THE ROCK // 巨石要塞', '#8AF0B8', '#1D7A46');
    rockLabel.position.set(0, 3.3, 0);

    this.rockRoot.add(this.rockFallback, rockLabel);
    this.group.add(this.rockRoot);
  }

  private normalizeAndAttachGlb(
    model: THREE.Group,
    targetMaxSize: number,
    parent: THREE.Group,
    fallback: THREE.Group
  ): THREE.Group {
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    model.scale.setScalar(targetMaxSize / maxDim);
    fallback.visible = false;
    parent.add(model);
    return model;
  }

  private async loadOptionalModels(modelLoader: ModelLoader): Promise<void> {
    const [terra, cadiaIntact, cadiaShattered, rock] = await Promise.all([
      modelLoader.loadOptionalGlb('landmark_terra.glb'),
      modelLoader.loadOptionalGlb('landmark_cadia_intact.glb'),
      modelLoader.loadOptionalGlb('landmark_cadia_shattered.glb'),
      modelLoader.loadOptionalGlb('landmark_the_rock.glb'),
    ]);

    if (this.disposed) return;

    if (terra) {
      this.terraLoaded = this.normalizeAndAttachGlb(terra, 3.6, this.terraRoot, this.terraFallback);
    }

    if (cadiaIntact) {
      for (const child of [...this.cadiaIntactGroup.children]) {
        child.visible = false;
      }
      this.cadiaIntactLoaded = cadiaIntact;
      const box = new THREE.Box3().setFromObject(cadiaIntact);
      const size = new THREE.Vector3();
      box.getSize(size);
      cadiaIntact.scale.setScalar(3.2 / Math.max(size.x, size.y, size.z, 0.001));
      this.cadiaIntactGroup.add(cadiaIntact);
    }

    if (cadiaShattered) {
      for (const child of [...this.cadiaShatteredGroup.children]) {
        if (child !== this.cadiaAlertLight && child !== this.cadiaAlarmRing) {
          child.visible = false;
        }
      }
      this.cadiaShatteredLoaded = cadiaShattered;
      const box = new THREE.Box3().setFromObject(cadiaShattered);
      const size = new THREE.Vector3();
      box.getSize(size);
      cadiaShattered.scale.setScalar(3.8 / Math.max(size.x, size.y, size.z, 0.001));
      this.cadiaShatteredGroup.add(cadiaShattered);

      const loadedChunks: THREE.Object3D[] = [];
      cadiaShattered.traverse((o) => {
        if (o instanceof THREE.Mesh && o.name.includes('Chunk')) {
          o.userData.basePos = o.position.clone();
          o.userData.phase = loadedChunks.length * 1.1;
          loadedChunks.push(o);
        }
      });
      if (loadedChunks.length > 0) {
        this.cadiaShatteredChunks = loadedChunks;
      }
    }

    if (rock) {
      this.rockLoaded = this.normalizeAndAttachGlb(rock, 3.8, this.rockRoot, this.rockFallback);
    }
  }

  public applyEraState(state: InterpolatedEraState): void {
    // Era 07 (index 6) onward: Cadia is shattered
    const shatteredNow = state.progress >= 5.85;
    if (shatteredNow !== this.isCadiaShattered) {
      this.isCadiaShattered = shatteredNow;
      this.cadiaIntactGroup.visible = !shatteredNow;
      this.cadiaShatteredGroup.visible = shatteredNow;
      this.cadiaIntactLabel.visible = !shatteredNow;
      this.cadiaShatteredLabel.visible = shatteredNow;
    }

    this.lionRise = state.mood.lionRise;
  }

  public update(elapsed: number, _delta: number, bassLevel: number): void {
    // Slow ceremonial rotation for Holy Terra Aquila
    const terraTarget = this.terraLoaded ?? this.terraFallback;
    terraTarget.rotation.y = elapsed * 0.35;

    // Gentle hover for The Rock
    const rockTarget = this.rockLoaded ?? this.rockFallback;
    rockTarget.position.y = Math.sin(elapsed * 1.4) * 0.16;
    rockTarget.rotation.y = Math.sin(elapsed * 0.25) * 0.22;
    this.rockAuraMaterial.opacity = 0.26 + this.lionRise * 0.54 + Math.sin(elapsed * 2.5) * 0.08;

    if (!this.isCadiaShattered) {
      this.cadiaIntactGroup.rotation.y = elapsed * 0.28;
      this.cadiaAlertLight.intensity = 0;
    } else {
      // Animate floating shattered chunks + crimson red-alert beacon
      for (const chunk of this.cadiaShatteredChunks) {
        const base = chunk.userData.basePos as THREE.Vector3 | undefined;
        const phase = (chunk.userData.phase as number | undefined) ?? 0;
        if (base) {
          chunk.position.y = base.y + Math.sin(elapsed * 1.8 + phase) * 0.18;
        }
        chunk.rotation.x += 0.004;
        chunk.rotation.y += 0.005;
      }

      const alarmWave = 0.5 + 0.5 * Math.sin(elapsed * 6.2);
      this.cadiaAlertLight.intensity = 2.0 + alarmWave * 3.0 + bassLevel * 1.5;

      const ringPhase = (elapsed * 0.75) % 1;
      const ringScale = 1.0 + ringPhase * 2.4;
      this.cadiaAlarmRing.scale.set(ringScale, ringScale, 1);
      this.cadiaAlarmMaterial.opacity = (1.0 - ringPhase) * (0.65 + alarmWave * 0.3);
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    for (const texture of this.textures) texture.dispose();

    for (const loaded of [
      this.terraLoaded,
      this.cadiaIntactLoaded,
      this.cadiaShatteredLoaded,
      this.rockLoaded,
    ]) {
      if (loaded) {
        loaded.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) m.dispose();
          }
        });
      }
    }
  }
}
