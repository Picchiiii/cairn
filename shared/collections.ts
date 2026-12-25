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
  // v2
  'focus',          // focus / pomodoro sessions
  'goals',          // goals with milestones
  'reviews',        // weekly reviews, id = week start date
  'sleep',          // id = date of waking
  'cycles',         // period / cycle logs
  'recipes',
  'journal',        // id = date
  'media',          // books, films, shows, podcasts, games
  'countdowns',
  'people',         // birthdays & anniversaries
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
  /** Whether the account uses end-to-end encryption (records then carry only { $e }). */
  vault: boolean;
}

/** An end-to-end encrypted payload: base64(iv ‖ AES-GCM ciphertext). */
export const isSealed = (data: Record<string, unknown>) => typeof data.$e === 'string' && Object.keys(data).length === 1;

export const MAX_RECORD_BYTES = 1_500_000;
export const MAX_PUSH = 500;
