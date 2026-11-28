/**
 * When to remind someone to download a backup. Work lives only in this browser, so the
 * reminder is about the one thing that matters: is there work that no backup file holds?
 * Only a full backup counts; a single-project backup does not cover everything.
 */
export const REMIND_AFTER_DAYS = 30;
export const SNOOZE_DAYS = 7;
const DAY = 86_400_000;

const LAST_FULL = "vizora-last-full-backup";
const SNOOZED_UNTIL = "vizora-backup-reminder-snoozed-until";

export interface ReminderInput {
  lastFullBackup?: string;
  snoozedUntil?: string;
  now: number;
  /** Visualisations that exist, with when each last changed. Empty means nothing to protect. */
  newestEdit?: string;
  /** When the oldest project was created: how long this person has had work here. */
  oldestProject?: string;
}

export type Reminder = { due: false } | { due: true; never: boolean; days: number };

const ms = (iso?: string): number | undefined => {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? undefined : t;
};

export function backupReminder(i: ReminderInput): Reminder {
  const edit = ms(i.newestEdit);
  if (edit === undefined) return { due: false }; // nothing saved, nothing to lose
  const snoozed = ms(i.snoozedUntil);
  if (snoozed !== undefined && snoozed > i.now) return { due: false };
  const last = ms(i.lastFullBackup);
  // Nothing has changed since the last full backup: it still holds everything.
  if (last !== undefined && edit <= last) return { due: false };
  // A new user is not nagged: the clock starts at their oldest project until they take a first backup.
  const since = last ?? ms(i.oldestProject) ?? edit;
  const days = Math.floor((i.now - since) / DAY);
  if (days < REMIND_AFTER_DAYS) return { due: false };
  return { due: true, never: last === undefined, days };
}

const read = (key: string): string | undefined => {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* blocked: the reminder simply cannot be remembered */
  }
};

export const lastFullBackup = () => read(LAST_FULL);
export const snoozedUntil = () => read(SNOOZED_UNTIL);

/** Called when a full backup file has been handed to the browser. */
export function recordFullBackup(now = Date.now()): void {
  write(LAST_FULL, new Date(now).toISOString());
  write(SNOOZED_UNTIL, null);
}

export function snoozeReminder(now = Date.now()): void {
  write(SNOOZED_UNTIL, new Date(now + SNOOZE_DAYS * DAY).toISOString());
}

/** "3 weeks ago" style, for settings and the banner. */
export function describeAge(days: number): string {
  if (days < 1) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return `${Math.floor(days / 30)} months ago`;
}
