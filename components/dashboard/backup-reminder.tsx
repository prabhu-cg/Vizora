"use client";

import { ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Spinner } from "@/components/shared/loading-state";
import { Button } from "@/components/ui/button";
import { useRequiredStorage } from "@/hooks/use-storage";
import { backupReminder, describeAge, lastFullBackup, snoozedUntil, snoozeReminder } from "@/lib/library/backup-reminder";
import { describeBackup, downloadFullBackup } from "@/lib/library/backup-actions";
import { errorMessage, notify } from "@/lib/notify";
import type { Project } from "@/types/project";
import type { VisualisationSummary } from "@/types/visualisation";

/**
 * A quiet nudge, only when it is true: there is work here and no full backup file holds it.
 * Everything is kept in this browser, so a backup is the only second copy there is.
 */
export function BackupReminder({ projects, visualisations }: { projects: Project[]; visualisations: VisualisationSummary[] }) {
  const storage = useRequiredStorage();
  // Read after mount so server and browser render the same thing first.
  const [now, setNow] = useState<number>();
  const [state, setState] = useState<{ last?: string; snoozed?: string }>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Reading browser-only state after hydration is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState({ last: lastFullBackup(), snoozed: snoozedUntil() });
    setNow(Date.now());
  }, []);

  if (now === undefined || visualisations.length === 0) return null;
  const newestEdit = visualisations.reduce((a, v) => (v.updatedAt > a ? v.updatedAt : a), "");
  const oldestProject = projects.reduce((a, p) => (a === "" || p.createdAt < a ? p.createdAt : a), "");
  const reminder = backupReminder({ lastFullBackup: state.last, snoozedUntil: state.snoozed, now, newestEdit, oldestProject: oldestProject || undefined });
  if (!reminder.due) return null;

  const backup = async () => {
    setBusy(true);
    try {
      const b = await downloadFullBackup(storage);
      notify.success("Backup downloaded", describeBackup(b));
      setState({ last: lastFullBackup(), snoozed: undefined });
    } catch (e) {
      notify.error("Backup failed", errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const later = () => {
    snoozeReminder();
    setState((s) => ({ ...s, snoozed: snoozedUntil() }));
  };

  return (
    <section aria-label="Backup reminder" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card border border-warning/40 bg-warning-soft p-4">
      <ShieldAlert className="size-5 shrink-0 text-warning" aria-hidden="true" />
      <p className="min-w-0 flex-1 basis-72 text-sm text-body">
        <strong className="text-foreground">{reminder.never ? "You have not downloaded a backup yet." : `Your last full backup was ${describeAge(reminder.days)}.`}</strong>{" "}
        Your work is stored only in this browser, and you have changed it since. A backup file is the only second copy.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={backup} disabled={busy}>{busy ? <Spinner /> : null} Download a backup</Button>
        <Button size="sm" variant="outline" onClick={later} disabled={busy}>Remind me in a week</Button>
      </div>
    </section>
  );
}
