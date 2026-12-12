export interface TrackDefinition {
  id: string;
  index: number;
  filename: string;
  title: string;
  source: string;
  displayTitle: string;
}

export const TRACKS: readonly TrackDefinition[] = [
  {
    id: 'angels-of-death',
    index: 0,
    filename: '01_angels_of_death.mp3',
    title: 'Angels Of Death',
    source: 'DoW II',
    displayTitle: 'DoW II - Angels Of Death',
  },
  {
    id: 'for-the-craftworld',
    index: 1,
    filename: '02_for_the_craftworld.mp3',
    title: 'For The Craftworld',
    source: 'DoW II',
    displayTitle: 'DoW II - For The Craftworld',
  },
  {
    id: 'brace-for-impact',
    index: 2,
    filename: '03_brace_for_impact.mp3',
    title: 'Brace for Impact',
    source: 'Armada II',
    displayTitle: 'Armada II - Brace for Impact',
  },
  {
    id: 'space-marines-theme',
    index: 3,
    filename: '04_space_marines_theme.mp3',
    title: 'Space Marines Theme',
    source: 'DoW',
    displayTitle: 'DoW - Space Marines Theme',
  },
  {
    id: 'children-of-the-omnissiah',
    index: 4,
    filename: '05_children_of_the_omnissiah.mp3',
    title: 'Children of the Omnissiah',
    source: 'Mechanicus',
    displayTitle: 'Mechanicus - Children of the Omnissiah',
  },
];

export const DEFAULT_TRACK_INDEX = 2;

export function getTrackUrl(track: TrackDefinition): string {
  const base = import.meta.env.BASE_URL ?? './';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}audio/${track.filename}`;
}
