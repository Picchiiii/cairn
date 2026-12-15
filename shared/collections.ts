/**
 * Every synced collection. The server stores all of them in one `records` table
 * (user_id, collection, id) → JSON, so adding a collection never needs a migration.
 */
export const COLLECTIONS = [
  'settings',       // singletons: profile, notifications, fitness, money …
  'checks',         // done-marks for recurring things, id = kind:refId:date
  'schedule',       // recurring time-blocked schedule items
  'dayLogs',        // per-date mood, energy, water, notes, label
  'trackers',       // daily trackers (supplements, reading …)
  'habits',         // weekly habits
  'reminders',      // persist until checked off
  'tasks',          // work / to-do items
  'events',         // calendar events (local + imported)
  'groceryLists',
  'groceryItems',
  'meals',
  'selfcareDays',   // per-weekday routine names (e.g. "Retinol night")
  'selfcareSteps',
  'products',
  'workoutTypes',
  'workouts',
  'pages',          // notebook
  'expenses',
  'incomes',
  'bills',
  'moneyCategories',
  'rules',
] as const;

export type CollectionName = (typeof COLLECTIONS)[number];

export function isCollection(name: string): name is CollectionName {
  return (COLLECTIONS as readonly string[]).includes(name);
}

/** Wire format of one change in either direction. */
export interface WireRecord {
  collection: CollectionName;
  id: string;
  data: Record<string, unknown>;
  updatedAt: number;
  deleted: boolean;
  seq?: number;
}

export interface SyncRequest {
  since: number;
  deviceId: string;
  changes: WireRecord[];
}

export interface SyncResponse {
  now: number;
  cursor: number;
  hasMore: boolean;
  changes: WireRecord[];
  /** Server's current version of every pushed record (lets the client resolve LWW losses). */
  authoritative: WireRecord[];
}

export const MAX_RECORD_BYTES = 1_500_000;
export const MAX_PUSH = 500;
