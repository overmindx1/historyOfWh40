import * as THREE from 'three';
import factionsRaw from './factions.json';

export type FactionId =
  | 'imperium'
  | 'chaos'
  | 'orks'
  | 'aeldari'
  | 'necrons'
  | 'tyranids'
  | 'tau'
  | 'lion';

export interface FactionDefinition {
  id: FactionId;
  index: number;
  nameZh: string;
  nameEn: string;
  color: string;
  borderColor: string;
  expansionType: string;
  descriptionZh: string;
}

export const FACTIONS: readonly FactionDefinition[] = factionsRaw as FactionDefinition[];

export const FACTION_BY_ID: Record<FactionId, FactionDefinition> = FACTIONS.reduce(
  (acc, faction) => {
    acc[faction.id] = faction;
    return acc;
  },
  {} as Record<FactionId, FactionDefinition>
);

export const FACTION_COLORS_RGB: readonly THREE.Color[] = FACTIONS.map(
  (f) => new THREE.Color(f.color)
);

export const FACTION_BORDER_COLORS_RGB: readonly THREE.Color[] = FACTIONS.map(
  (f) => new THREE.Color(f.borderColor)
);
