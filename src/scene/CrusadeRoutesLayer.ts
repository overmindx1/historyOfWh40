import * as THREE from 'three';
import { ERAS, EraRouteSpec, InterpolatedEraState } from '../data/eras';
import { FACTION_BY_ID } from '../data/factions';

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

  varying float vProgress;

  void main() {
    if (uOpacity <= 0.01) discard;

    // Flowing dashed trail + luminous convoy pulse dots along the arc
    float dashPattern = fract(vProgress * 18.0 - uTime * 1.1 + uPhaseOffset * 6.0);
    float dashMask = step(0.38, dashPattern);

    float flow = fract(vProgress * 3.0 - uTime * 0.45 + uPhaseOffset);
    float pulse = smoothstep(0.72, 1.0, flow) * 1.2;
    float baseTrack = 0.22 + 0.14 * sin(vProgress * 3.14159265);

    vec3 color = uColor * (0.95 + pulse * 1.15);
    float alpha = (baseTrack * dashMask + pulse) * uOpacity;

    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

interface RouteVisual {
  spec: EraRouteSpec;
  curve: THREE.QuadraticBezierCurve3;
  line: THREE.Line;
  material: THREE.ShaderMaterial;
  headMesh: THREE.Mesh;
  headMaterial: THREE.MeshBasicMaterial;
  phaseOffset: number;
}

export class CrusadeRoutesLayer {
  public readonly group = new THREE.Group();

  private readonly routesById = new Map<string, RouteVisual>();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor() {
    this.group.name = 'CrusadeRoutesLayer';

    let phaseIdx = 0;
    for (const era of ERAS) {
      for (const spec of era.routes) {
        if (!this.routesById.has(spec.id)) {
          this.routesById.set(spec.id, this.createRouteVisual(spec, phaseIdx * 0.27));
          phaseIdx++;
        }
      }
    }
  }

  private createRouteVisual(spec: EraRouteSpec, phaseOffset: number): RouteVisual {
    const start = new THREE.Vector3(spec.from[0], 0.3, spec.from[1]);
    const end = new THREE.Vector3(spec.to[0], 0.3, spec.to[1]);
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

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uPhaseOffset: { value: phaseOffset },
        uColor: { value: routeColor },
      },
      vertexShader: ROUTE_LINE_VERTEX,
      fragmentShader: ROUTE_LINE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const line = new THREE.Line(geometry, material);
    line.renderOrder = 3;
    line.visible = false;
    this.group.add(line);
    this.geometries.push(geometry);
    this.materials.push(material);

    // Moving fleet / vanguard beacon travelling along the Bezier curve
    const headGeom = new THREE.SphereGeometry(0.45, 10, 10);
    const headMaterial = new THREE.MeshBasicMaterial({
      color: routeColor,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const headMesh = new THREE.Mesh(headGeom, headMaterial);
    headMesh.renderOrder = 4;
    headMesh.visible = false;
    this.group.add(headMesh);
    this.geometries.push(headGeom);
    this.materials.push(headMaterial);

    return {
      spec,
      curve,
      line,
      material,
      headMesh,
      headMaterial,
      phaseOffset,
    };
  }

  public applyEraState(state: InterpolatedEraState): void {
    const activeOpacityMap = new Map<string, number>();
    for (const r of state.routes) {
      activeOpacityMap.set(r.spec.id, r.opacity);
    }

    for (const [id, visual] of this.routesById) {
      const opacity = activeOpacityMap.get(id) ?? 0;
      const isVisible = opacity > 0.015;
      visual.line.visible = isVisible;
      visual.headMesh.visible = isVisible;
      visual.material.uniforms.uOpacity.value = opacity;
      visual.headMaterial.opacity = opacity * 0.92;
    }
  }

  public update(elapsed: number): void {
    for (const visual of this.routesById.values()) {
      if (!visual.line.visible) continue;
      visual.material.uniforms.uTime.value = elapsed;

      const t = (elapsed * 0.24 + visual.phaseOffset) % 1;
      visual.curve.getPointAt(t, visual.headMesh.position);
      const pulse = 0.85 + 0.35 * Math.sin(elapsed * 5.0 + visual.phaseOffset * 6.0);
      visual.headMesh.scale.setScalar(pulse);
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
  }
}
