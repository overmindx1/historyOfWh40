import * as THREE from 'three';
import erasRaw from './eras.json';
import { FACTIONS, FactionId } from './factions';

export type EraThreatLevel = 'nominal' | 'caution' | 'critical';

export interface EraEventEntry {
  titleZh: string;
  date: string;
  detailZh: string;
}

export interface EraMoodConfig {
  ambientTint: string;
  backgroundTint: string;
  bloomStrength: number;
  bloomThreshold: number;
  astronomicanBrightness: number;
  interference: number;
  riftIntensity: number;
  necronAwaken: number;
  lionRise: number;
}

export interface EraControlNodeState {
  radius: number;
  weight: number;
}

export interface EraRouteSpec {
  id: string;
  labelZh: string;
  factionId: FactionId;
  from: [number, number];
  to: [number, number];
  arcHeight: number;
}

export interface EraDefinition {
  id: string;
  index: number;
  code: string;
  nameZh: string;
  nameEn: string;
  imperialDate: string;
  summaryZh: string;
  threatLevel: EraThreatLevel;
  statusTag: string;
  events: EraEventEntry[];
  mood: EraMoodConfig;
  factionShares: Record<FactionId, number>;
  controlNodes: Record<string, EraControlNodeState>;
  routes: EraRouteSpec[];
}

export interface ControlSeed {
  id: number;
  factionId: FactionId;
  factionIndex: number;
  x: number;
  z: number;
  label: string;
}

export const MAX_CONTROL_NODES = 28;

// 28 canonical galactic territory seeds mapped in XZ galactic plane (GALAXY_RADIUS = 64)
export const CONTROL_SEEDS: readonly ControlSeed[] = [
  // 0..5 Imperium
  { id: 0, factionId: 'imperium', factionIndex: 0, x: -15, z: 3, label: 'Holy Terra / Solar' },
  { id: 1, factionId: 'imperium', factionIndex: 0, x: -34, z: 8, label: 'Segmentum Pacificus' },
  { id: 2, factionId: 'imperium', factionIndex: 0, x: -12, z: 32, label: 'Segmentum Tempestus' },
  { id: 3, factionId: 'imperium', factionIndex: 0, x: 22, z: 24, label: 'Ultramar / Sanctus East' },
  { id: 4, factionId: 'imperium', factionIndex: 0, x: -4, z: -26, label: 'Obscurus Frontier' },
  { id: 5, factionId: 'imperium', factionIndex: 0, x: 20, z: -24, label: 'Baal / Northern Fringe' },

  // 6..10 Chaos
  { id: 6, factionId: 'chaos', factionIndex: 1, x: -28, z: -22, label: 'Eye of Terror' },
  { id: 7, factionId: 'chaos', factionIndex: 1, x: 10, z: -4, label: 'The Maelstrom' },
  { id: 8, factionId: 'chaos', factionIndex: 1, x: -14, z: -4, label: 'Siege Thrust' },
  { id: 9, factionId: 'chaos', factionIndex: 1, x: -4, z: -18, label: 'Rift West' },
  { id: 10, factionId: 'chaos', factionIndex: 1, x: 30, z: -16, label: 'Rift East' },

  // 11..14 Orks
  { id: 11, factionId: 'orks', factionIndex: 2, x: 34, z: 4, label: 'Charadon / Octarius' },
  { id: 12, factionId: 'orks', factionIndex: 2, x: -22, z: -38, label: 'Ullanor Cluster' },
  { id: 13, factionId: 'orks', factionIndex: 2, x: -38, z: 28, label: 'Pacificus Waaagh!' },
  { id: 14, factionId: 'orks', factionIndex: 2, x: 12, z: 44, label: 'Southern Rim Waaagh!' },

  // 15..17 Aeldari
  { id: 15, factionId: 'aeldari', factionIndex: 3, x: -44, z: -8, label: 'Western Craftworlds' },
  { id: 16, factionId: 'aeldari', factionIndex: 3, x: 14, z: -38, label: 'Northern Webway' },
  { id: 17, factionId: 'aeldari', factionIndex: 3, x: 28, z: 36, label: 'Iyanden Sector' },

  // 18..21 Necrons
  { id: 18, factionId: 'necrons', factionIndex: 4, x: 38, z: -26, label: 'Sautekh Core' },
  { id: 19, factionId: 'necrons', factionIndex: 4, x: 18, z: 12, label: 'Sanctus Tomb Cluster' },
  { id: 20, factionId: 'necrons', factionIndex: 4, x: -24, z: 18, label: 'Solar-Tempestus Tomb' },
  { id: 21, factionId: 'necrons', factionIndex: 4, x: -8, z: -32, label: 'Nihilus Tomb Cluster' },

  // 22..24 Tyranids
  { id: 22, factionId: 'tyranids', factionIndex: 5, x: 50, z: 14, label: 'Behemoth / Kraken East' },
  { id: 23, factionId: 'tyranids', factionIndex: 5, x: 46, z: 36, label: 'South-East Tendril' },
  { id: 24, factionId: 'tyranids', factionIndex: 5, x: -46, z: 34, label: 'Leviathan West Tendril' },

  // 25 T'au Empire
  { id: 25, factionId: 'tau', factionIndex: 6, x: 46, z: 22, label: "T'au Eastern Sphere" },

  // 26..27 Lion's Protectorate (Imperium Nihilus North)
  { id: 26, factionId: 'lion', factionIndex: 7, x: -6, z: -28, label: "Lion's Bastion West" },
  { id: 27, factionId: 'lion', factionIndex: 7, x: 12, z: -32, label: "Lion's Bastion East" },
];

export const ERAS: readonly EraDefinition[] = erasRaw as unknown as EraDefinition[];

export interface InterpolatedMood {
  ambientTint: THREE.Color;
  backgroundTint: THREE.Color;
  bloomStrength: number;
  bloomThreshold: number;
  astronomicanBrightness: number;
  interference: number;
  riftIntensity: number;
  necronAwaken: number;
  lionRise: number;
}

export interface InterpolatedRoute {
  spec: EraRouteSpec;
  opacity: number;
}

export interface InterpolatedEraState {
  progress: number;
  lowerIndex: number;
  upperIndex: number;
  blend: number;
  nearestEra: EraDefinition;
  mood: InterpolatedMood;
  factionShares: Record<FactionId, number>;
  nodeRadii: Float32Array;
  nodeWeights: Float32Array;
  routes: InterpolatedRoute[];
}

const tmpColorA = new THREE.Color();
const tmpColorB = new THREE.Color();

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function interpolateEraState(rawProgress: number): InterpolatedEraState {
  const maxIndex = ERAS.length - 1;
  const progress = Math.min(maxIndex, Math.max(0, rawProgress));
  const lowerIndex = Math.floor(progress);
  const upperIndex = Math.min(maxIndex, lowerIndex + 1);
  const linearT = progress - lowerIndex;
  // Smoothstep curve for graceful territory and lighting transitions
  const t = linearT * linearT * (3 - 2 * linearT);

  const eraA = ERAS[lowerIndex];
  const eraB = ERAS[upperIndex];
  const nearestEra = ERAS[Math.round(progress)];

  const ambientTint = new THREE.Color(eraA.mood.ambientTint).lerp(
    tmpColorA.set(eraB.mood.ambientTint),
    t
  );
  const backgroundTint = new THREE.Color(eraA.mood.backgroundTint).lerp(
    tmpColorB.set(eraB.mood.backgroundTint),
    t
  );

  const mood: InterpolatedMood = {
    ambientTint,
    backgroundTint,
    bloomStrength: lerp(eraA.mood.bloomStrength, eraB.mood.bloomStrength, t),
    bloomThreshold: lerp(eraA.mood.bloomThreshold, eraB.mood.bloomThreshold, t),
    astronomicanBrightness: lerp(
      eraA.mood.astronomicanBrightness,
      eraB.mood.astronomicanBrightness,
      t
    ),
    interference: lerp(eraA.mood.interference, eraB.mood.interference, t),
    riftIntensity: lerp(eraA.mood.riftIntensity, eraB.mood.riftIntensity, t),
    necronAwaken: lerp(eraA.mood.necronAwaken, eraB.mood.necronAwaken, t),
    lionRise: lerp(eraA.mood.lionRise, eraB.mood.lionRise, t),
  };

  const factionShares = {} as Record<FactionId, number>;
  for (const faction of FACTIONS) {
    const shareA = eraA.factionShares[faction.id] ?? 0;
    const shareB = eraB.factionShares[faction.id] ?? 0;
    factionShares[faction.id] = lerp(shareA, shareB, t);
  }

  const nodeRadii = new Float32Array(MAX_CONTROL_NODES);
  const nodeWeights = new Float32Array(MAX_CONTROL_NODES);

  for (let i = 0; i < MAX_CONTROL_NODES; i++) {
    const key = String(i);
    const a = eraA.controlNodes[key];
    const b = eraB.controlNodes[key];
    const rA = a ? a.radius : b ? b.radius * 0.65 : 8;
    const rB = b ? b.radius : a ? a.radius * 0.65 : 8;
    const wA = a ? a.weight : 0;
    const wB = b ? b.weight : 0;

    nodeRadii[i] = lerp(rA, rB, t);
    nodeWeights[i] = lerp(wA, wB, t);
  }

  const routes: InterpolatedRoute[] = [];
  if (lowerIndex === upperIndex) {
    for (const spec of eraA.routes) {
      routes.push({ spec, opacity: 1 });
    }
  } else {
    const routeMap = new Map<string, InterpolatedRoute>();
    for (const spec of eraA.routes) {
      routeMap.set(spec.id, { spec, opacity: 1 - t });
    }
    for (const spec of eraB.routes) {
      const existing = routeMap.get(spec.id);
      if (existing) {
        existing.opacity = Math.min(1, existing.opacity + t);
      } else {
        routeMap.set(spec.id, { spec, opacity: t });
      }
    }
    for (const item of routeMap.values()) {
      if (item.opacity > 0.02) {
        routes.push(item);
      }
    }
  }

  return {
    progress,
    lowerIndex,
    upperIndex,
    blend: t,
    nearestEra,
    mood,
    factionShares,
    nodeRadii,
    nodeWeights,
    routes,
  };
}
