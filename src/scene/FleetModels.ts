import * as THREE from 'three';
import { FleetMovementRole } from '../data/events';
import { FactionId } from '../data/factions';
import { ModelLoader } from './ModelLoader';

export interface FleetHoverInfo {
  id: string;
  labelZh: string;
  factionId: FactionId;
  role: FleetMovementRole | 'crusade';
}

export interface FleetFormationInstance {
  readonly root: THREE.Group;
  readonly hitMesh: THREE.Mesh;
  update(elapsed: number, opacity: number, phaseOffset: number): void;
  dispose(): void;
}

interface SharedGeometries {
  hitSphere: THREE.BufferGeometry;
  box: THREE.BufferGeometry;
  cyl4: THREE.BufferGeometry;
  cyl6: THREE.BufferGeometry;
  cone4: THREE.BufferGeometry;
  cone6: THREE.BufferGeometry;
  sphereLow: THREE.BufferGeometry;
  octa: THREE.BufferGeometry;
  dodeca: THREE.BufferGeometry;
  aeldariSail: THREE.BufferGeometry;
  necronCrescent: THREE.BufferGeometry;
  tauMantaWing: THREE.BufferGeometry;
}

function createAeldariSailGeometry(): THREE.BufferGeometry {
  // Tall swept-back crescent solar sail lying in the YZ plane (after extrusion & Y-axis centering)
  const shape = new THREE.Shape();
  shape.moveTo(0.0, 0.0);
  shape.quadraticCurveTo(0.28, 0.42, 0.05, 0.96);
  shape.quadraticCurveTo(-0.22, 0.56, -0.34, 0.05);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.04,
    bevelEnabled: false,
    curveSegments: 10,
  });
  // Rotate so X-curve extends along Z (fore/aft) and Y extends upward
  geom.rotateY(Math.PI * 0.5);
  geom.translate(0.02, 0, 0);
  return geom;
}

function createNecronCrescentGeometry(): THREE.BufferGeometry {
  // Horizontal forward-swept crescent wing in XZ plane (horns point toward +Z)
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.34);
  shape.quadraticCurveTo(0.75, -0.22, 0.92, 0.52);
  shape.quadraticCurveTo(0.45, 0.06, 0, 0.02);
  shape.quadraticCurveTo(-0.45, 0.06, -0.92, 0.52);
  shape.quadraticCurveTo(-0.75, -0.22, 0, -0.34);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.1,
    bevelEnabled: false,
    curveSegments: 12,
  });
  geom.rotateX(Math.PI * 0.5);
  geom.translate(0, 0.05, 0);
  return geom;
}

function createTauMantaWingGeometry(): THREE.BufferGeometry {
  // Sleek aerodynamic Manta ray hull in XZ plane, nose pointing +Z
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.72);
  shape.quadraticCurveTo(0.42, 0.46, 0.88, -0.14);
  shape.lineTo(0.56, -0.44);
  shape.lineTo(0.16, -0.34);
  shape.lineTo(0, -0.46);
  shape.lineTo(-0.16, -0.34);
  shape.lineTo(-0.56, -0.44);
  shape.lineTo(-0.88, -0.14);
  shape.quadraticCurveTo(-0.42, 0.46, 0, 0.72);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.14,
    bevelEnabled: false,
    curveSegments: 10,
  });
  geom.rotateX(-Math.PI * 0.5);
  geom.translate(0, -0.07, 0);
  return geom;
}

function normalizeOptionalGlb(glb: THREE.Group): THREE.Group {
  const wrapper = new THREE.Group();
  const clone = glb.clone(true);
  clone.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(clone);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const targetSpan = 2.4;
  const scale = targetSpan / maxDim;

  clone.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
  clone.scale.setScalar(scale);

  clone.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material) {
      const matList = Array.isArray(child.material) ? child.material : [child.material];
      const clonedMats = matList.map((m) => {
        const cloned = m.clone();
        cloned.transparent = true;
        cloned.depthWrite = false;
        return cloned;
      });
      child.material = Array.isArray(child.material) ? clonedMats : clonedMats[0];
    }
  });

  wrapper.add(clone);
  return wrapper;
}

export class FleetModelFactory {
  private readonly shared: SharedGeometries;
  private readonly glbCache = new Map<FactionId, THREE.Group>();
  private readonly pendingRegistrations = new Map<
    FactionId,
    Array<(glb: THREE.Group) => void>
  >();
  private readonly transparentHitMaterial: THREE.MeshBasicMaterial;

  constructor(modelLoader: ModelLoader) {
    this.shared = {
      hitSphere: new THREE.SphereGeometry(1.75, 10, 10),
      box: new THREE.BoxGeometry(1, 1, 1),
      cyl4: new THREE.CylinderGeometry(0.5, 0.5, 1, 4),
      cyl6: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
      cone4: new THREE.ConeGeometry(0.5, 1, 4),
      cone6: new THREE.ConeGeometry(0.5, 1, 6),
      sphereLow: new THREE.SphereGeometry(0.5, 8, 6),
      octa: new THREE.OctahedronGeometry(0.5, 0),
      dodeca: new THREE.DodecahedronGeometry(0.5, 0),
      aeldariSail: createAeldariSailGeometry(),
      necronCrescent: createNecronCrescentGeometry(),
      tauMantaWing: createTauMantaWingGeometry(),
    };

    this.transparentHitMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });

    const factionIds: FactionId[] = [
      'imperium',
      'chaos',
      'orks',
      'aeldari',
      'necrons',
      'tyranids',
      'tau',
      'lion',
    ];

    for (const fid of factionIds) {
      void modelLoader.loadOptionalGlb(`fleet_${fid}.glb`).then((scene) => {
        if (!scene) return;
        this.glbCache.set(fid, scene);
        const callbacks = this.pendingRegistrations.get(fid);
        if (callbacks) {
          for (const cb of callbacks) {
            cb(scene);
          }
          this.pendingRegistrations.delete(fid);
        }
      });
    }
  }

  public createFormation(hoverInfo: FleetHoverInfo): FleetFormationInstance {
    const root = new THREE.Group();
    root.name = `Fleet_${hoverInfo.factionId}_${hoverInfo.id}`;

    const visualHolder = new THREE.Group();
    root.add(visualHolder);

    const hitMesh = new THREE.Mesh(this.shared.hitSphere, this.transparentHitMaterial);
    hitMesh.userData.fleetHoverInfo = hoverInfo;
    hitMesh.renderOrder = 1;
    root.add(hitMesh);

    const instanceMaterials: THREE.MeshStandardMaterial[] = [];
    const baseEmissive = new Map<THREE.MeshStandardMaterial, number>();

    const makeMat = (
      colorHex: number,
      metalness: number,
      roughness: number,
      emissiveHex?: number,
      emissiveIntensity = 0
    ): THREE.MeshStandardMaterial => {
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        metalness,
        roughness,
        emissive: emissiveHex !== undefined ? emissiveHex : 0x000000,
        emissiveIntensity,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      });
      instanceMaterials.push(mat);
      baseEmissive.set(mat, emissiveIntensity);
      return mat;
    };

    // Dynamic child handles for faction animations
    const swarmNodes: Array<{ mesh: THREE.Object3D; basePos: THREE.Vector3; phase: number }> = [];
    let orkRok: THREE.Object3D | null = null;
    let necronCore: THREE.Object3D | null = null;
    let engineGlowMat: THREE.MeshStandardMaterial | null = null;
    let customGlbMaterials: THREE.Material[] = [];

    const buildProcedural = (): void => {
      switch (hoverInfo.factionId) {
        case 'imperium': {
          const hullMat = makeMat(0x525a66, 0.78, 0.36, 0x222630, 0.16);
          const goldMat = makeMat(0xd8b048, 0.85, 0.28, 0xb88628, 0.35);
          const engMat = makeMat(0x88ddff, 0.2, 0.2, 0x55ccff, 1.05);
          engineGlowMat = engMat;

          const buildShip = (scale: number, isFlagship: boolean): THREE.Group => {
            const ship = new THREE.Group();
            // Elongated armored fuselage along Z
            const hull = new THREE.Mesh(this.shared.box, hullMat);
            hull.scale.set(0.32, 0.26, 1.55);
            ship.add(hull);

            // Armored prow wedge pointing +Z
            const prow = new THREE.Mesh(this.shared.cone4, goldMat);
            prow.rotation.x = Math.PI * 0.5;
            prow.rotation.y = Math.PI * 0.25;
            prow.scale.set(0.38, 0.52, 0.32);
            prow.position.set(0, -0.02, 1.02);
            ship.add(prow);

            // Cathedral dorsal spires
            const spireCount = isFlagship ? 3 : 1;
            for (let i = 0; i < spireCount; i++) {
              const spire = new THREE.Mesh(this.shared.cone4, goldMat);
              spire.scale.set(0.16, 0.48 - i * 0.08, 0.16);
              spire.position.set(0, 0.32 - i * 0.03, 0.25 - i * 0.42);
              ship.add(spire);
            }

            // Side broadside gold armor rails
            for (const sx of [-0.2, 0.2]) {
              const rail = new THREE.Mesh(this.shared.box, goldMat);
              rail.scale.set(0.06, 0.12, 1.05);
              rail.position.set(sx, 0.0, 0.05);
              ship.add(rail);
            }

            // Plasma drive exhaust cones at -Z
            const engOffsets = isFlagship ? [-0.11, 0, 0.11] : [0];
            for (const ex of engOffsets) {
              const eng = new THREE.Mesh(this.shared.cone6, engMat);
              eng.rotation.x = -Math.PI * 0.5;
              eng.scale.set(0.13, 0.28, 0.13);
              eng.position.set(ex, 0, -0.9);
              ship.add(eng);
            }

            ship.scale.setScalar(scale);
            return ship;
          };

          const flagship = buildShip(1.05, true);
          visualHolder.add(flagship);

          const escortL = buildShip(0.55, false);
          escortL.position.set(-1.02, -0.08, -0.78);
          visualHolder.add(escortL);

          const escortR = buildShip(0.55, false);
          escortR.position.set(1.02, -0.08, -0.78);
          visualHolder.add(escortR);
          break;
        }

        case 'chaos': {
          const hullMat = makeMat(0x2a1418, 0.72, 0.42, 0x3b0810, 0.22);
          const trimMat = makeMat(0xdc1e38, 0.65, 0.35, 0xa81028, 0.55);
          const warpMat = makeMat(0xff4260, 0.15, 0.2, 0xff2448, 1.15);
          engineGlowMat = warpMat;

          const buildChaosVessel = (scale: number, isFlagship: boolean): THREE.Group => {
            const ship = new THREE.Group();
            const hull = new THREE.Mesh(this.shared.box, hullMat);
            hull.scale.set(0.3, 0.22, 1.5);
            ship.add(hull);

            // Twin forward-swept prow horns pointing +Z
            for (const sx of [-0.17, 0.17]) {
              const horn = new THREE.Mesh(this.shared.cone4, trimMat);
              horn.rotation.x = Math.PI * 0.52;
              horn.rotation.z = sx > 0 ? -0.18 : 0.18;
              horn.scale.set(0.14, 0.75, 0.14);
              horn.position.set(sx, 0.02, 0.96);
              ship.add(horn);
            }

            // Jagged dorsal chaos spikes
            const spikeRows = isFlagship ? 3 : 2;
            for (let i = 0; i < spikeRows; i++) {
              const zPos = 0.28 - i * 0.38;
              const dorsal = new THREE.Mesh(this.shared.cone4, trimMat);
              dorsal.rotation.x = -0.35;
              dorsal.scale.set(0.14, 0.44, 0.14);
              dorsal.position.set(0, 0.26, zPos);
              ship.add(dorsal);
            }

            // Warp flame thruster
            const eng = new THREE.Mesh(this.shared.cone6, warpMat);
            eng.rotation.x = -Math.PI * 0.5;
            eng.scale.set(0.22, 0.36, 0.22);
            eng.position.set(0, 0, -0.92);
            ship.add(eng);

            ship.scale.setScalar(scale);
            return ship;
          };

          visualHolder.add(buildChaosVessel(1.05, true));
          const raiderL = buildChaosVessel(0.56, false);
          raiderL.position.set(-1.05, 0.06, -0.58);
          visualHolder.add(raiderL);
          const raiderR = buildChaosVessel(0.56, false);
          raiderR.position.set(1.05, 0.06, -0.58);
          visualHolder.add(raiderR);
          break;
        }

        case 'tyranids': {
          const chitinMat = makeMat(0x4b1e6e, 0.32, 0.55, 0x3b125c, 0.28);
          const sacMat = makeMat(0xdf9bff, 0.18, 0.28, 0xaa38f5, 1.0);
          engineGlowMat = sacMat;

          // Flagship Hive Ship
          const hiveShip = new THREE.Group();
          const segSpecs = [
            { z: 0.42, sx: 0.34, sy: 0.28, sz: 0.52 },
            { z: -0.05, sx: 0.42, sy: 0.34, sz: 0.58 },
            { z: -0.52, sx: 0.28, sy: 0.24, sz: 0.48 },
          ];
          for (const s of segSpecs) {
            const bodySeg = new THREE.Mesh(this.shared.sphereLow, chitinMat);
            bodySeg.scale.set(s.sx * 2, s.sy * 2, s.sz * 2);
            bodySeg.position.set(0, 0, s.z);
            hiveShip.add(bodySeg);
          }

          // Bioluminescent venom sacs along back
          for (const zSac of [0.18, -0.24]) {
            const sac = new THREE.Mesh(this.shared.sphereLow, sacMat);
            sac.scale.set(0.24, 0.2, 0.3);
            sac.position.set(0, 0.22, zSac);
            hiveShip.add(sac);
          }

          // 4 grasping bio-tentacle mandibles reaching +Z
          const mandibles: Array<[number, number, number]> = [
            [-0.22, 0.14, 0.18],
            [0.22, 0.14, -0.18],
            [-0.2, -0.14, 0.15],
            [0.2, -0.14, -0.15],
          ];
          for (const [mx, my, rotZ] of mandibles) {
            const claw = new THREE.Mesh(this.shared.cone6, chitinMat);
            claw.rotation.x = Math.PI * 0.48;
            claw.rotation.z = rotZ;
            claw.scale.set(0.11, 0.68, 0.11);
            claw.position.set(mx, my, 0.94);
            hiveShip.add(claw);
          }
          visualHolder.add(hiveShip);

          // 6 smaller organic bio-drones swarming around the Hive Ship
          const droneOffsets: Array<[number, number, number, number]> = [
            [-0.85, 0.22, 0.25, 0.55],
            [0.88, -0.16, 0.15, 0.52],
            [-0.72, -0.28, -0.65, 0.46],
            [0.75, 0.26, -0.7, 0.48],
            [-0.36, 0.42, -0.95, 0.42],
            [0.34, -0.35, -1.05, 0.44],
          ];
          droneOffsets.forEach(([dx, dy, dz, sc], idx) => {
            const drone = new THREE.Group();
            const body = new THREE.Mesh(this.shared.sphereLow, chitinMat);
            body.scale.set(0.32, 0.24, 0.75);
            drone.add(body);
            const beak = new THREE.Mesh(this.shared.cone4, sacMat);
            beak.rotation.x = Math.PI * 0.5;
            beak.scale.set(0.18, 0.4, 0.18);
            beak.position.set(0, 0, 0.46);
            drone.add(beak);

            drone.scale.setScalar(sc);
            drone.position.set(dx, dy, dz);
            visualHolder.add(drone);
            swarmNodes.push({
              mesh: drone,
              basePos: new THREE.Vector3(dx, dy, dz),
              phase: idx * 1.15,
            });
          });
          break;
        }

        case 'orks': {
          const scrapMat = makeMat(0x5c422c, 0.58, 0.65, 0x261508, 0.15);
          const plateMat = makeMat(0xf26419, 0.5, 0.45, 0xa83606, 0.35);
          const rokMat = makeMat(0x4b4642, 0.25, 0.85, 0x1a1410, 0.1);
          const burnMat = makeMat(0xff9436, 0.15, 0.25, 0xff5a14, 1.15);
          engineGlowMat = burnMat;

          // Flagship Asymmetric Scrap Kroozer
          const kroozer = new THREE.Group();
          const body = new THREE.Mesh(this.shared.box, scrapMat);
          body.scale.set(0.5, 0.34, 1.38);
          kroozer.add(body);

          // Asymmetric bolted red/orange armor plates
          const plateL = new THREE.Mesh(this.shared.box, plateMat);
          plateL.scale.set(0.18, 0.24, 0.92);
          plateL.position.set(-0.28, 0.05, 0.15);
          plateL.rotation.z = 0.18;
          kroozer.add(plateL);

          const jaw = new THREE.Mesh(this.shared.box, plateMat);
          jaw.scale.set(0.42, 0.18, 0.45);
          jaw.position.set(0.03, -0.08, 0.84);
          kroozer.add(jaw);

          // Crooked smokestack
          const stack = new THREE.Mesh(this.shared.cyl6, scrapMat);
          stack.scale.set(0.14, 0.38, 0.14);
          stack.position.set(-0.1, 0.32, -0.25);
          stack.rotation.z = -0.22;
          kroozer.add(stack);

          // Blazing rough thrusters
          for (const ex of [-0.14, 0.16]) {
            const eng = new THREE.Mesh(this.shared.cone6, burnMat);
            eng.rotation.x = -Math.PI * 0.5;
            eng.scale.set(0.18, 0.36, 0.18);
            eng.position.set(ex, 0, -0.82);
            kroozer.add(eng);
          }
          visualHolder.add(kroozer);

          // Rotating Attack Rok Asteroid escort
          const rok = new THREE.Group();
          const rockCore = new THREE.Mesh(this.shared.dodeca, rokMat);
          rockCore.scale.set(0.75, 0.65, 0.82);
          rok.add(rockCore);
          const rokFire = new THREE.Mesh(this.shared.cone6, burnMat);
          rokFire.rotation.x = -Math.PI * 0.5;
          rokFire.scale.set(0.24, 0.35, 0.24);
          rokFire.position.set(0, 0, -0.46);
          rok.add(rokFire);
          rok.position.set(0.95, 0.18, -0.45);
          visualHolder.add(rok);
          orkRok = rok;

          // Lopsided brute escorts
          const bruteL = new THREE.Mesh(this.shared.box, plateMat);
          bruteL.scale.set(0.28, 0.22, 0.72);
          bruteL.position.set(-0.92, -0.12, -0.72);
          bruteL.rotation.z = -0.25;
          visualHolder.add(bruteL);
          break;
        }

        case 'aeldari': {
          const wraithboneMat = makeMat(0xccdcf5, 0.38, 0.32, 0x3858a8, 0.28);
          const sailMat = makeMat(0x3370ff, 0.55, 0.24, 0x4488ff, 0.72);
          const starEngMat = makeMat(0xaad8ff, 0.15, 0.18, 0x70b8ff, 1.05);
          engineGlowMat = starEngMat;

          const buildCraftworldShip = (scale: number): THREE.Group => {
            const ship = new THREE.Group();
            // Sleek elongated needle fuselage
            const spineFwd = new THREE.Mesh(this.shared.cone6, wraithboneMat);
            spineFwd.rotation.x = Math.PI * 0.5;
            spineFwd.scale.set(0.2, 1.15, 0.16);
            spineFwd.position.set(0, 0, 0.45);
            ship.add(spineFwd);

            const spineAft = new THREE.Mesh(this.shared.cone6, wraithboneMat);
            spineAft.rotation.x = -Math.PI * 0.5;
            spineAft.scale.set(0.2, 0.75, 0.16);
            spineAft.position.set(0, 0, -0.48);
            ship.add(spineAft);

            // Dorsal and Ventral Crescent Solar Sails
            const dorsalSail = new THREE.Mesh(this.shared.aeldariSail, sailMat);
            dorsalSail.position.set(0, 0.04, -0.1);
            ship.add(dorsalSail);

            const ventralSail = new THREE.Mesh(this.shared.aeldariSail, sailMat);
            ventralSail.scale.set(1, 0.65, 0.85);
            ventralSail.rotation.x = Math.PI;
            ventralSail.position.set(0, -0.04, -0.1);
            ship.add(ventralSail);

            const eng = new THREE.Mesh(this.shared.cone6, starEngMat);
            eng.rotation.x = -Math.PI * 0.5;
            eng.scale.set(0.12, 0.28, 0.12);
            eng.position.set(0, 0, -0.9);
            ship.add(eng);

            ship.scale.setScalar(scale);
            return ship;
          };

          visualHolder.add(buildCraftworldShip(1.05));
          const escL = buildCraftworldShip(0.56);
          escL.position.set(-0.96, 0.02, -0.82);
          visualHolder.add(escL);
          const escR = buildCraftworldShip(0.56);
          escR.position.set(0.96, 0.02, -0.82);
          visualHolder.add(escR);
          break;
        }

        case 'necrons': {
          const necrodermisMat = makeMat(0x162426, 0.88, 0.24, 0x062022, 0.2);
          const gaussMat = makeMat(0x66fff5, 0.2, 0.15, 0x00e5d8, 1.2);
          engineGlowMat = gaussMat;

          const buildScytheShip = (scale: number, withCoreHandle: boolean): THREE.Group => {
            const ship = new THREE.Group();
            const crescent = new THREE.Mesh(this.shared.necronCrescent, necrodermisMat);
            crescent.scale.setScalar(1.0);
            ship.add(crescent);

            // Central dorsal spine
            const bridge = new THREE.Mesh(this.shared.box, necrodermisMat);
            bridge.scale.set(0.24, 0.18, 0.65);
            bridge.position.set(0, 0.06, -0.14);
            ship.add(bridge);

            // Floating Gauss core octahedron inside the crescent bay
            const core = new THREE.Mesh(this.shared.octa, gaussMat);
            core.scale.set(0.26, 0.26, 0.36);
            core.position.set(0, 0.05, 0.28);
            ship.add(core);
            if (withCoreHandle) {
              necronCore = core;
            }

            ship.scale.setScalar(scale);
            return ship;
          };

          visualHolder.add(buildScytheShip(1.05, true));
          const wingL = buildScytheShip(0.54, false);
          wingL.position.set(-1.12, 0, -0.85);
          visualHolder.add(wingL);
          const wingR = buildScytheShip(0.54, false);
          wingR.position.set(1.12, 0, -0.85);
          visualHolder.add(wingR);
          break;
        }

        case 'tau': {
          const ceramicMat = makeMat(0xdce8f2, 0.45, 0.34, 0x455866, 0.22);
          const sensorMat = makeMat(0x88a4b8, 0.62, 0.32, 0x203440, 0.2);
          const ionMat = makeMat(0x70f2ff, 0.18, 0.2, 0x35e0ff, 1.1);
          engineGlowMat = ionMat;

          const buildProtector = (scale: number): THREE.Group => {
            const ship = new THREE.Group();
            const wing = new THREE.Mesh(this.shared.tauMantaWing, ceramicMat);
            ship.add(wing);

            // Hammerhead forward sensor bar (+Z)
            const prowBar = new THREE.Mesh(this.shared.box, sensorMat);
            prowBar.scale.set(0.54, 0.1, 0.18);
            prowBar.position.set(0, 0.02, 0.72);
            ship.add(prowBar);

            // Clean flat stern ion thruster strip
            const ionBar = new THREE.Mesh(this.shared.box, ionMat);
            ionBar.scale.set(0.55, 0.08, 0.1);
            ionBar.position.set(0, 0, -0.44);
            ship.add(ionBar);

            ship.scale.setScalar(scale);
            return ship;
          };

          visualHolder.add(buildProtector(1.05));
          const escL = buildProtector(0.52);
          escL.position.set(-1.08, -0.02, -0.7);
          visualHolder.add(escL);
          const escR = buildProtector(0.52);
          escR.position.set(1.08, -0.02, -0.7);
          visualHolder.add(escR);

          // Twin flanking drone specks
          for (const dx of [-0.66, 0.66]) {
            const drone = new THREE.Mesh(this.shared.cyl6, ceramicMat);
            drone.scale.set(0.18, 0.06, 0.18);
            drone.position.set(dx, 0.14, 0.18);
            visualHolder.add(drone);
          }
          break;
        }

        case 'lion': {
          const calibanMat = makeMat(0x1a8f46, 0.72, 0.34, 0x0d4f25, 0.3);
          const wingGoldMat = makeMat(0xe5c266, 0.86, 0.26, 0xc5a059, 0.45);
          const emeraldMat = makeMat(0x66ffaa, 0.18, 0.2, 0x33ff88, 1.1);
          engineGlowMat = emeraldMat;

          const buildStrikeCruiser = (scale: number, isFlagship: boolean): THREE.Group => {
            const ship = new THREE.Group();
            const hull = new THREE.Mesh(this.shared.box, calibanMat);
            hull.scale.set(0.32, 0.24, 1.5);
            ship.add(hull);

            // Winged sword prow ornament pointing +Z
            const swordProw = new THREE.Mesh(this.shared.cone4, wingGoldMat);
            swordProw.rotation.x = Math.PI * 0.5;
            swordProw.rotation.y = Math.PI * 0.25;
            swordProw.scale.set(0.32, 0.68, 0.26);
            swordProw.position.set(0, 0, 1.0);
            ship.add(swordProw);

            for (const sx of [-0.22, 0.22]) {
              const wing = new THREE.Mesh(this.shared.box, wingGoldMat);
              wing.scale.set(0.28, 0.07, 0.36);
              wing.position.set(sx, 0.06, 0.46);
              wing.rotation.y = sx > 0 ? -0.45 : 0.45;
              ship.add(wing);
            }

            if (isFlagship) {
              const keep = new THREE.Mesh(this.shared.cone4, wingGoldMat);
              keep.scale.set(0.2, 0.42, 0.2);
              keep.position.set(0, 0.28, -0.05);
              ship.add(keep);
            }

            const eng = new THREE.Mesh(this.shared.cone6, emeraldMat);
            eng.rotation.x = -Math.PI * 0.5;
            eng.scale.set(0.16, 0.32, 0.16);
            eng.position.set(0, 0, -0.88);
            ship.add(eng);

            ship.scale.setScalar(scale);
            return ship;
          };

          visualHolder.add(buildStrikeCruiser(1.05, true));
          const vanguardL = buildStrikeCruiser(0.55, false);
          vanguardL.position.set(-0.92, -0.04, -0.68);
          visualHolder.add(vanguardL);
          const vanguardR = buildStrikeCruiser(0.55, false);
          vanguardR.position.set(0.92, -0.04, -0.68);
          visualHolder.add(vanguardR);
          break;
        }
      }
    };

    const cachedGlb = this.glbCache.get(hoverInfo.factionId);
    if (cachedGlb) {
      const normalized = normalizeOptionalGlb(cachedGlb);
      normalized.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          customGlbMaterials.push(...mats);
        }
      });
      visualHolder.add(normalized);
    } else {
      buildProcedural();
      // Swap in optional .glb automatically if it resolves shortly after construction
      const list = this.pendingRegistrations.get(hoverInfo.factionId) ?? [];
      list.push((scene) => {
        while (visualHolder.children.length > 0) {
          visualHolder.remove(visualHolder.children[0]);
        }
        swarmNodes.length = 0;
        orkRok = null;
        necronCore = null;
        engineGlowMat = null;
        const normalized = normalizeOptionalGlb(scene);
        customGlbMaterials = [];
        normalized.traverse((child) => {
          if (child instanceof THREE.Mesh && child.material) {
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            customGlbMaterials.push(...mats);
          }
        });
        visualHolder.add(normalized);
      });
      this.pendingRegistrations.set(hoverInfo.factionId, list);
    }

    const update = (elapsed: number, opacity: number, phaseOffset: number): void => {
      const clampedOpacity = THREE.MathUtils.clamp(opacity, 0, 1);
      for (const mat of instanceMaterials) {
        mat.opacity = clampedOpacity;
        const base = baseEmissive.get(mat) ?? 0;
        mat.emissiveIntensity = base * clampedOpacity;
      }
      for (const mat of customGlbMaterials) {
        if ('opacity' in mat) {
          (mat as THREE.MeshStandardMaterial).opacity = clampedOpacity;
        }
      }

      if (clampedOpacity <= 0.01) return;

      // Faction-distinct kinetic choreography
      const t = elapsed + phaseOffset * 6.0;
      if (hoverInfo.factionId === 'tyranids') {
        for (const node of swarmNodes) {
          const ph = t * 3.1 + node.phase;
          node.mesh.position.set(
            node.basePos.x + Math.sin(ph) * 0.13,
            node.basePos.y + Math.cos(ph * 1.25) * 0.11,
            node.basePos.z + Math.sin(ph * 0.85) * 0.09
          );
          node.mesh.rotation.y = Math.cos(ph) * 0.16;
          node.mesh.rotation.x = Math.sin(ph * 1.25) * 0.12;
        }
      } else if (hoverInfo.factionId === 'orks') {
        if (orkRok) {
          orkRok.rotation.z = t * 1.65;
          orkRok.rotation.x = Math.sin(t * 0.9) * 0.35;
        }
        visualHolder.rotation.z = Math.sin(t * 4.2) * 0.11;
        visualHolder.rotation.x = Math.cos(t * 3.4) * 0.05;
      } else if (hoverInfo.factionId === 'chaos') {
        visualHolder.rotation.z = Math.sin(t * 2.1) * 0.06;
        if (engineGlowMat) {
          const base = baseEmissive.get(engineGlowMat) ?? 1.0;
          engineGlowMat.emissiveIntensity =
            base * clampedOpacity * (0.78 + 0.35 * Math.sin(t * 8.5));
        }
      } else if (hoverInfo.factionId === 'necrons') {
        if (necronCore) {
          necronCore.rotation.y = t * 2.4;
          const pulse = 0.88 + 0.18 * Math.sin(t * 4.5);
          necronCore.scale.set(0.26 * pulse, 0.26 * pulse, 0.36 * pulse);
        }
      } else if (hoverInfo.factionId === 'imperium' || hoverInfo.factionId === 'lion') {
        visualHolder.rotation.z = Math.sin(t * 1.35) * 0.04;
      }
    };

    const dispose = (): void => {
      for (const mat of instanceMaterials) {
        mat.dispose();
      }
      for (const mat of customGlbMaterials) {
        mat.dispose();
      }
    };

    return { root, hitMesh, update, dispose };
  }

  public dispose(): void {
    Object.values(this.shared).forEach((geom) => geom.dispose());
    this.transparentHitMaterial.dispose();
    this.pendingRegistrations.clear();
  }
}
