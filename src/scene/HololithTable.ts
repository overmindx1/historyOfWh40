import * as THREE from 'three';
import { PALETTE, POLAR_GRID_MAX_RADIUS } from './constants';
import { ModelLoader } from './ModelLoader';

const TABLE_Y = -5.8;
const TABLE_OUTER_RADIUS = 91;

export class HololithTable {
  public readonly group = new THREE.Group();

  private readonly fallbackGroup = new THREE.Group();
  private loadedGroup: THREE.Group | null = null;
  private glowMaterials: THREE.MeshStandardMaterial[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly baseGlowColor = new THREE.Color(PALETTE.phosphor);
  private readonly goldGlowColor = new THREE.Color(PALETTE.goldBright);
  private readonly tmpColor = new THREE.Color();
  private smoothedBass = 0;
  private disposed = false;

  constructor(modelLoader: ModelLoader) {
    this.group.name = 'HololithTable';
    this.group.position.set(0, TABLE_Y, 0);

    this.buildProceduralFallback();
    this.group.add(this.fallbackGroup);

    void this.tryLoadGlb(modelLoader);
  }

  private buildProceduralFallback(): void {
    const matObsidian = new THREE.MeshStandardMaterial({
      color: 0x0b0e12,
      metalness: 0.84,
      roughness: 0.44,
    });
    const matGold = new THREE.MeshStandardMaterial({
      color: PALETTE.gold,
      metalness: 0.9,
      roughness: 0.28,
    });
    const matGlowOuter = new THREE.MeshStandardMaterial({
      color: PALETTE.phosphor,
      emissive: PALETTE.phosphor,
      emissiveIntensity: 0.72,
      metalness: 0.2,
      roughness: 0.25,
    });
    const matGlowInner = new THREE.MeshStandardMaterial({
      color: PALETTE.goldBright,
      emissive: PALETTE.goldBright,
      emissiveIntensity: 0.65,
      metalness: 0.2,
      roughness: 0.25,
    });

    this.materials.push(matObsidian, matGold, matGlowOuter, matGlowInner);
    this.glowMaterials.push(matGlowOuter, matGlowInner);

    // 1. Stepped octagonal dark obsidian-iron outer bezel & lower support ring
    const octTwist = Math.PI / 8;

    const upperRimGeom = new THREE.RingGeometry(75.5, TABLE_OUTER_RADIUS, 8, 1);
    const upperRim = new THREE.Mesh(upperRimGeom, matObsidian);
    upperRim.rotation.x = -Math.PI / 2;
    upperRim.rotation.z = octTwist;
    upperRim.position.y = 0.2;
    this.fallbackGroup.add(upperRim);
    this.geometries.push(upperRimGeom);

    const outerSkirtGeom = new THREE.CylinderGeometry(
      TABLE_OUTER_RADIUS,
      TABLE_OUTER_RADIUS * 0.9,
      4.2,
      8,
      1,
      true
    );
    const outerSkirt = new THREE.Mesh(outerSkirtGeom, matObsidian);
    outerSkirt.rotation.y = octTwist;
    outerSkirt.position.y = -1.9;
    this.fallbackGroup.add(outerSkirt);
    this.geometries.push(outerSkirtGeom);

    const lowerCollarGeom = new THREE.CylinderGeometry(72, 58, 3.6, 16, 1, true);
    const lowerCollar = new THREE.Mesh(lowerCollarGeom, matObsidian);
    lowerCollar.position.y = -5.8;
    this.fallbackGroup.add(lowerCollar);
    this.geometries.push(lowerCollarGeom);

    // Recessed projector well floor beneath the polar grid
    const wellFloorGeom = new THREE.CylinderGeometry(75.5, 75.5, 0.8, 8);
    const wellFloor = new THREE.Mesh(wellFloorGeom, matObsidian);
    wellFloor.rotation.y = octTwist;
    wellFloor.position.y = -3.8;
    this.fallbackGroup.add(wellFloor);
    this.geometries.push(wellFloorGeom);

    // 2. Imperial gold inner & outer octagonal trim flanges
    const outerTrimGeom = new THREE.RingGeometry(89.2, 91.6, 8);
    const outerTrim = new THREE.Mesh(outerTrimGeom, matGold);
    outerTrim.rotation.x = -Math.PI / 2;
    outerTrim.rotation.z = octTwist;
    outerTrim.position.y = 0.28;
    this.fallbackGroup.add(outerTrim);
    this.geometries.push(outerTrimGeom);

    const innerTrimGeom = new THREE.RingGeometry(74.2, 76.2, 8);
    const innerTrim = new THREE.Mesh(innerTrimGeom, matGold);
    innerTrim.rotation.x = -Math.PI / 2;
    innerTrim.rotation.z = octTwist;
    innerTrim.position.y = 0.28;
    this.fallbackGroup.add(innerTrim);
    this.geometries.push(innerTrimGeom);

    // 3. 8 corner gothic buttress pylons
    const pylonGeom = new THREE.BoxGeometry(6.8, 7.6, 4.8);
    this.geometries.push(pylonGeom);
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + octTwist;
      const pylon = new THREE.Mesh(pylonGeom, matGold);
      pylon.position.set(Math.cos(ang) * 86.5, -1.7, Math.sin(ang) * 86.5);
      pylon.rotation.y = -ang;
      this.fallbackGroup.add(pylon);
    }

    // 4. 36 perimeter degree ticks + 24 Adeptus Mechanicus cog-gear teeth
    const majorTickGeom = new THREE.BoxGeometry(2.6, 0.45, 0.72);
    const minorTickGeom = new THREE.BoxGeometry(1.4, 0.4, 0.42);
    this.geometries.push(majorTickGeom, minorTickGeom);
    for (let i = 0; i < 36; i++) {
      const ang = (i / 36) * Math.PI * 2;
      const isMajor = i % 3 === 0;
      const tick = new THREE.Mesh(isMajor ? majorTickGeom : minorTickGeom, matGold);
      tick.position.set(Math.cos(ang) * 84.5, 0.35, Math.sin(ang) * 84.5);
      tick.rotation.y = -ang;
      this.fallbackGroup.add(tick);
    }

    const cogToothGeom = new THREE.BoxGeometry(3.2, 2.0, 3.8);
    this.geometries.push(cogToothGeom);
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2;
      const tooth = new THREE.Mesh(cogToothGeom, matGold);
      tooth.position.set(Math.cos(ang) * 92.2, -1.6, Math.sin(ang) * 92.2);
      tooth.rotation.y = -ang;
      this.fallbackGroup.add(tooth);
    }

    // 5. Twin audio-reactive emissive projector rings
    const outerGlowRingGeom = new THREE.TorusGeometry(POLAR_GRID_MAX_RADIUS + 3.2, 0.26, 10, 96);
    const outerGlowRing = new THREE.Mesh(outerGlowRingGeom, matGlowOuter);
    outerGlowRing.rotation.x = Math.PI / 2;
    outerGlowRing.position.y = 0.52;
    this.fallbackGroup.add(outerGlowRing);
    this.geometries.push(outerGlowRingGeom);

    const innerGlowRingGeom = new THREE.TorusGeometry(71.5, 0.22, 10, 96);
    const innerGlowRing = new THREE.Mesh(innerGlowRingGeom, matGlowInner);
    innerGlowRing.rotation.x = Math.PI / 2;
    innerGlowRing.position.y = -0.9;
    this.fallbackGroup.add(innerGlowRing);
    this.geometries.push(innerGlowRingGeom);
  }

  private async tryLoadGlb(modelLoader: ModelLoader): Promise<void> {
    const model = await modelLoader.loadOptionalGlb('hololith_table.glb');
    if (!model || this.disposed) return;

    // Auto-normalize scale so outer rim radius aligns cleanly around ~91 world units
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    box.getSize(size);
    const maxHoriz = Math.max(size.x, size.z, 0.001);
    const scaleFactor = (TABLE_OUTER_RADIUS * 2) / maxHoriz;
    model.scale.setScalar(scaleFactor);

    const extractedGlows: THREE.MeshStandardMaterial[] = [];
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (
            m instanceof THREE.MeshStandardMaterial &&
            (obj.name.includes('Glow') || m.emissiveIntensity > 0.5)
          ) {
            extractedGlows.push(m);
          }
        }
      }
    });

    this.fallbackGroup.visible = false;
    this.loadedGroup = model;
    this.group.add(model);

    if (extractedGlows.length > 0) {
      this.glowMaterials = extractedGlows;
    }
  }

  public update(elapsed: number, bassLevel: number, moodColor: THREE.Color): void {
    const clampedBass = THREE.MathUtils.clamp(bassLevel, 0, 1);
    this.smoothedBass += (clampedBass - this.smoothedBass) * 0.24;

    const idleBreath = 0.5 + 0.5 * Math.sin(elapsed * 1.7);
    const pulse = 0.62 + idleBreath * 0.14 + this.smoothedBass * 0.72;

    this.glowMaterials.forEach((mat, idx) => {
      const baseColor = idx % 2 === 0 ? this.baseGlowColor : this.goldGlowColor;
      this.tmpColor.copy(baseColor).lerp(moodColor, 0.35);
      mat.emissive.copy(this.tmpColor);
      mat.emissiveIntensity = (idx % 2 === 0 ? 0.85 : 0.72) * pulse;
    });

    if (this.loadedGroup) {
      this.loadedGroup.rotation.y = Math.sin(elapsed * 0.05) * 0.005;
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const geometry of this.geometries) {
      geometry.dispose();
    }
    for (const material of this.materials) {
      material.dispose();
    }
    if (this.loadedGroup) {
      this.loadedGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) m.dispose();
        }
      });
    }
  }
}
