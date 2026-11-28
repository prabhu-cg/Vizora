import { beforeEach, describe, expect, it } from "vitest";
import { backupReminder, describeAge, lastFullBackup, recordFullBackup, REMIND_AFTER_DAYS, snoozedUntil, snoozeReminder } from "@/lib/library/backup-reminder";

const DAY = 86_400_000;
const NOW = Date.parse("2026-06-30T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

describe("when to remind about a backup", () => {
  it("never reminds when there is nothing saved", () => {
    expect(backupReminder({ now: NOW, oldestProject: ago(200) })).toEqual({ due: false });
  });

  it("does not nag someone new: the clock starts at their oldest project", () => {
    expect(backupReminder({ now: NOW, newestEdit: ago(0), oldestProject: ago(5) })).toEqual({ due: false });
    expect(backupReminder({ now: NOW, newestEdit: ago(0), oldestProject: ago(REMIND_AFTER_DAYS - 1) })).toEqual({ due: false });
  });

  it("reminds after 30 days with no backup ever, and says so", () => {
    expect(backupReminder({ now: NOW, newestEdit: ago(0), oldestProject: ago(40) })).toEqual({ due: true, never: true, days: 40 });
  });

  it("reminds 30 days after the last full backup if work changed since", () => {
    expect(backupReminder({ now: NOW, lastFullBackup: ago(45), newestEdit: ago(2), oldestProject: ago(300) })).toEqual({ due: true, never: false, days: 45 });
    expect(backupReminder({ now: NOW, lastFullBackup: ago(10), newestEdit: ago(2), oldestProject: ago(300) })).toEqual({ due: false });
  });

  it("stays quiet when nothing changed since the last backup", () => {
    expect(backupReminder({ now: NOW, lastFullBackup: ago(90), newestEdit: ago(120), oldestProject: ago(300) })).toEqual({ due: false });
  });

  it("is silenced while snoozed, and returns after", () => {
    const due = { now: NOW, lastFullBackup: ago(45), newestEdit: ago(2), oldestProject: ago(300) };
    expect(backupReminder({ ...due, snoozedUntil: new Date(NOW + DAY).toISOString() })).toEqual({ due: false });
    expect(backupReminder({ ...due, snoozedUntil: new Date(NOW - DAY).toISOString() }).due).toBe(true);
  });

  it("ignores unreadable dates instead of guessing", () => {
    expect(backupReminder({ now: NOW, newestEdit: "nonsense" })).toEqual({ due: false });
    expect(backupReminder({ now: NOW, lastFullBackup: "nonsense", newestEdit: ago(1), oldestProject: ago(50) })).toEqual({ due: true, never: true, days: 50 });
  });

  it("describes ages in plain words", () => {
    expect([0, 1, 5, 14, 30, 59, 61, 400].map(describeAge)).toEqual(["today", "yesterday", "5 days ago", "2 weeks ago", "4 weeks ago", "8 weeks ago", "2 months ago", "13 months ago"]);
  });
});

describe("remembering backups in this browser", () => {
  beforeEach(() => localStorage.clear());

  it("records a full backup and clears a snooze", () => {
    snoozeReminder(NOW);
    expect(snoozedUntil()).toBe(new Date(NOW + 7 * DAY).toISOString());
    recordFullBackup(NOW);
    expect(lastFullBackup()).toBe(new Date(NOW).toISOString());
    expect(snoozedUntil()).toBeUndefined();
  });

  it("works when storage is blocked", () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new Error("blocked"); };
    try {
      expect(() => recordFullBackup(NOW)).not.toThrow();
      expect(() => snoozeReminder(NOW)).not.toThrow();
    } finally {
      Storage.prototype.setItem = original;
    }
  });
});
