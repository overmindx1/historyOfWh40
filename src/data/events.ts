import eventsRaw from './events.json';
import { FactionId } from './factions';

export type EventPreviewMode = 'before' | 'after';
export type EventScope = 'system' | 'subsector' | 'sector' | 'galactic';
export type FleetMovementPhase = 'before' | 'after' | 'both';
export type FleetMovementRole = 'assault' | 'defense' | 'reinforce' | 'retreat';

export interface EventFleetMovement {
  id: string;
  labelZh: string;
  factionId: FactionId;
  from: [number, number];
  to: [number, number];
  arcHeight: number;
  phase: FleetMovementPhase;
  role: FleetMovementRole;
  fleetCount?: number;
}

export interface EventTerritoryPreview {
  localFactionId: FactionId;
  radius: number;
  weight: number;
  seedMultipliers?: Record<string, number>;
}

export interface HistoricalEvent {
  id: string;
  eraIndex: number;
  isPrimary: boolean;
  scope: EventScope;
  scopeLabelZh: string;
  titleZh: string;
  titleEn: string;
  date: string;
  sectorZh: string;
  factionId: FactionId;
  coords: [number, number, number];
  cameraOffset: [number, number, number];
  epicSubtitleZh: string;
  loreZh: string;
  beforeNoteZh: string;
  afterNoteZh: string;
  beforePreview: EventTerritoryPreview;
  afterPreview: EventTerritoryPreview;
  movements?: EventFleetMovement[];
}

export const EVENTS: readonly HistoricalEvent[] = eventsRaw as unknown as HistoricalEvent[];

export const EVENT_BY_ID: Record<string, HistoricalEvent> = EVENTS.reduce(
  (acc, ev) => {
    acc[ev.id] = ev;
    return acc;
  },
  {} as Record<string, HistoricalEvent>
);

export function getEventsByEra(eraIndex: number): HistoricalEvent[] {
  return EVENTS.filter((ev) => ev.eraIndex === eraIndex);
}

export function getPrimaryEventForEra(eraIndex: number): HistoricalEvent {
  const eraEvents = getEventsByEra(eraIndex);
  return eraEvents.find((ev) => ev.isPrimary) ?? eraEvents[0] ?? EVENTS[0];
}

const SCOPE_ZOOM_MULTIPLIER: Record<EventScope, number> = {
  system: 2.25,
  subsector: 1.85,
  sector: 1.55,
  galactic: 1.38,
};

/**
 * Returns a camera target blended toward the galactic center for wider scopes
 * so sector & galactic events frame the big picture cleanly.
 */
export function getEventCameraTarget(event: HistoricalEvent): [number, number, number] {
  const [x, y, z] = event.coords;
  const centerBlend =
    event.scope === 'galactic' ? 0.75 : event.scope === 'sector' ? 0.35 : 0.0;
  const keep = 1 - centerBlend;
  return [x * keep, y * keep, z * keep];
}

/**
 * Returns a camera offset tailored to both the event's geographic scope
 * (system -> galactic) and the before/after impact radius expansion.
 */
export function getEventCameraOffset(
  event: HistoricalEvent,
  mode: EventPreviewMode
): [number, number, number] {
  const [ox, oy, oz] = event.cameraOffset;
  const baseMult = SCOPE_ZOOM_MULTIPLIER[event.scope] ?? 1.6;

  let modeScale = 1.0;
  if (mode === 'after') {
    const rBefore = Math.max(1, event.beforePreview.radius);
    const rAfter = Math.max(1, event.afterPreview.radius);
    const ratio = rAfter / rBefore;
    modeScale = Math.min(1.22, Math.max(0.92, 1 + (ratio - 1) * 0.45));
  }

  const totalScale = baseMult * modeScale;
  return [ox * totalScale, oy * totalScale, oz * totalScale];
}
