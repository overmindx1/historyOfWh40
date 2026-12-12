import * as THREE from 'three';
import { EVENTS, HistoricalEvent } from '../data/events';
import { FACTION_BY_ID } from '../data/factions';

interface MarkerRig {
  event: HistoricalEvent;
  root: THREE.Group;
  beacon: THREE.Mesh;
  ring: THREE.Mesh;
  labelSprite: THREE.Sprite;
  hitMesh: THREE.Mesh;
  beaconMaterial: THREE.MeshBasicMaterial;
  ringMaterial: THREE.MeshBasicMaterial;
  pinMaterial: THREE.LineBasicMaterial;
  labelMaterial: THREE.SpriteMaterial;
  currentScale: number;
  targetScale: number;
}

export class EventMarkersLayer {
  public readonly group = new THREE.Group();

  private readonly rigs: MarkerRig[] = [];
  private readonly hitMeshes: THREE.Object3D[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private activeEraIndex = 0;
  private hoveredEventId: string | null = null;
  private selectedEventId: string | null = null;

  constructor() {
    this.group.name = 'EventMarkersLayer';

    // Shared geometries across all 27 markers for efficiency
    const beaconGeom = new THREE.OctahedronGeometry(0.95, 0);
    const ringGeom = new THREE.RingGeometry(1.45, 1.85, 28);
    const hitGeom = new THREE.SphereGeometry(2.9, 10, 10);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.geometries.push(beaconGeom, ringGeom, hitGeom);
    this.materials.push(hitMat);

    for (const ev of EVENTS) {
      const faction = FACTION_BY_ID[ev.factionId];
      const baseColor = new THREE.Color(faction ? faction.borderColor : '#F0D290');

      const root = new THREE.Group();
      root.position.set(ev.coords[0], ev.coords[1], ev.coords[2]);
      root.visible = ev.eraIndex === 0;

      // Vertical hololith pin down to galactic plane (y = -0.35)
      const pinGeom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, -0.35 - ev.coords[1], 0),
        new THREE.Vector3(0, 2.2, 0),
      ]);
      const pinMaterial = new THREE.LineBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      const pin = new THREE.Line(pinGeom, pinMaterial);
      pin.renderOrder = 4;
      root.add(pin);
      this.geometries.push(pinGeom);
      this.materials.push(pinMaterial);

      // Diamond beacon floating at y = +2.4
      const beaconMaterial = new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0.95,
      });
      const beacon = new THREE.Mesh(beaconGeom, beaconMaterial);
      beacon.position.y = 2.4;
      beacon.scale.set(1, 1.35, 1);
      beacon.renderOrder = 5;
      root.add(beacon);
      this.materials.push(beaconMaterial);

      // Tactical reticle ring on galactic plane
      const ringMaterial = new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(ringGeom, ringMaterial);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.05;
      ring.renderOrder = 4;
      root.add(ring);
      this.materials.push(ringMaterial);

      // Label sprite
      const labelTex = this.createLabelTexture(
        ev.titleZh,
        ev.isPrimary ? '#FFF2C8' : '#D8E8E0',
        faction ? faction.borderColor : '#C5A059'
      );
      this.textures.push(labelTex);
      const labelMaterial = new THREE.SpriteMaterial({
        map: labelTex,
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
      });
      this.materials.push(labelMaterial);

      const labelSprite = new THREE.Sprite(labelMaterial);
      labelSprite.position.set(0, 4.7, 0);
      labelSprite.scale.set(11.2, 2.1, 1);
      labelSprite.renderOrder = 6;
      root.add(labelSprite);

      // Raycast hit sphere centered on beacon
      const hitMesh = new THREE.Mesh(hitGeom, hitMat);
      hitMesh.position.y = 2.1;
      hitMesh.userData.eventId = ev.id;
      hitMesh.visible = ev.eraIndex === 0;
      root.add(hitMesh);
      this.hitMeshes.push(hitMesh);

      this.group.add(root);
      this.rigs.push({
        event: ev,
        root,
        beacon,
        ring,
        labelSprite,
        hitMesh,
        beaconMaterial,
        ringMaterial,
        pinMaterial,
        labelMaterial,
        currentScale: ev.eraIndex === 0 ? 1 : 0,
        targetScale: ev.eraIndex === 0 ? 1 : 0,
      });
    }
  }

  private createLabelTexture(title: string, textColor: string, accentColor: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Chamfered dark backdrop pill for crisp readability against bright stars
      ctx.fillStyle = 'rgba(7, 9, 11, 0.78)';
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(42, 16);
      ctx.lineTo(470, 16);
      ctx.lineTo(486, 32);
      ctx.lineTo(486, 64);
      ctx.lineTo(470, 80);
      ctx.lineTo(42, 80);
      ctx.lineTo(26, 64);
      ctx.lineTo(26, 32);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 30px "Share Tech Mono", "JetBrains Mono", "Noto Sans TC", monospace';
      ctx.fillStyle = textColor;
      ctx.fillText(title, 256, 49);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 4;
    return texture;
  }

  public setActiveEra(eraIndex: number): void {
    if (this.activeEraIndex === eraIndex) return;
    this.activeEraIndex = eraIndex;

    for (const rig of this.rigs) {
      const isMatch = rig.event.eraIndex === eraIndex;
      rig.targetScale = isMatch ? 1 : 0;
      rig.hitMesh.visible = isMatch;
    }
  }

  public setHoveredEvent(eventId: string | null): void {
    this.hoveredEventId = eventId;
  }

  public setSelectedEvent(eventId: string | null): void {
    this.selectedEventId = eventId;
  }

  public getInteractiveHitMeshes(): THREE.Object3D[] {
    return this.hitMeshes;
  }

  public update(elapsed: number, delta: number): void {
    const smooth = 1 - Math.exp(-delta * 10);

    for (const rig of this.rigs) {
      rig.currentScale += (rig.targetScale - rig.currentScale) * smooth;
      const visible = rig.currentScale > 0.02;
      rig.root.visible = visible;
      if (!visible) continue;

      const isSelected = rig.event.id === this.selectedEventId;
      const isHovered = rig.event.id === this.hoveredEventId;
      const emphasis = isSelected ? 1.38 : isHovered ? 1.24 : 1.0;

      rig.root.scale.setScalar(rig.currentScale);

      // Gentle levitation + spin on diamond beacon
      rig.beacon.position.y = 2.35 + Math.sin(elapsed * 2.4 + rig.event.coords[0]) * 0.25;
      rig.beacon.rotation.y = elapsed * (isHovered || isSelected ? 2.6 : 1.1);
      rig.beacon.scale.set(emphasis, 1.35 * emphasis, emphasis);

      // Pulse reticle ring
      const ringPulse = (1.0 + 0.14 * Math.sin(elapsed * 3.2 + rig.event.coords[2])) * emphasis;
      rig.ring.scale.setScalar(ringPulse);
      rig.ring.rotation.z = elapsed * 0.65;

      rig.ringMaterial.opacity = isSelected ? 0.96 : isHovered ? 0.88 : 0.62;
      rig.labelMaterial.opacity = isSelected || isHovered ? 1.0 : 0.86;
      rig.labelSprite.scale.set(11.2 * (isSelected ? 1.12 : 1), 2.1 * (isSelected ? 1.12 : 1), 1);
    }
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
