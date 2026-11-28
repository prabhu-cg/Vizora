"use client";

import { History as HistoryIcon, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Spinner } from "@/components/shared/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerBody, DrawerContent, DrawerFooter, DrawerHeader } from "@/components/ui/drawer";
import { useRequiredStorage } from "@/hooks/use-storage";
import { errorMessage, notify } from "@/lib/notify";
import type { VersionMeta } from "@/lib/storage";
import { formatRelative } from "@/lib/utils/time";
import type { VisualisationIR } from "@/types/visualisation";

const REASON: Record<VersionMeta["reason"], string> = { auto: "Saved automatically", manual: "Kept by you", "before-restore": "Kept before a restore" };

const exact = (iso: string) => new Date(iso).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/**
 * Earlier saved states of this visualisation, newest first. Restoring one is an ordinary edit:
 * the state you are leaving is kept first, and Undo still works. Versions live in this browser only.
 */
export function VersionHistoryDrawer({
  open,
  onOpenChange,
  visualisationId,
  saveNow,
  onRestore,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  visualisationId: string;
  saveNow: () => Promise<void>;
  onRestore: (document: VisualisationIR) => void;
}) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent size="md">
        {open && <Body visualisationId={visualisationId} saveNow={saveNow} onRestore={onRestore} onClose={() => onOpenChange(false)} />}
      </DrawerContent>
    </Drawer>
  );
}

function Body({ visualisationId, saveNow, onRestore, onClose }: { visualisationId: string; saveNow: () => Promise<void>; onRestore: (d: VisualisationIR) => void; onClose: () => void }) {
  const storage = useRequiredStorage();
  const [versions, setVersions] = useState<VersionMeta[] | null>(null);
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState<string>();
  const [busy, setBusy] = useState<string>();

  const load = useCallback(async () => {
    try {
      setVersions(await storage.versions.list(visualisationId));
      setError(undefined);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [storage, visualisationId]);

  useEffect(() => {
    void (async () => {
      await saveNow().catch(() => undefined); // so "now" is what is stored
      await load();
    })();
  }, [saveNow, load]);

  const keepNow = async () => {
    setBusy("keep");
    try {
      await saveNow();
      await storage.versions.snapshot(visualisationId, "manual");
      notify.success("Version kept", "This is how it looks right now.");
      await load();
    } catch (e) {
      notify.error("Could not keep a version", errorMessage(e));
    } finally {
      setBusy(undefined);
    }
  };

  const restore = async (meta: VersionMeta) => {
    setBusy(meta.id);
    try {
      await saveNow();
      const found = await storage.versions.get(meta.id);
      if (!found) throw new Error("That version is no longer available.");
      await storage.versions.snapshot(visualisationId, "before-restore");
      onRestore(found.document);
      notify.success("Version restored", "The version you left is kept in History, and Undo works too.");
      onClose();
    } catch (e) {
      notify.error("Could not restore", errorMessage(e));
      setBusy(undefined);
    }
  };

  return (
    <>
      <DrawerHeader title="Version history" description="Earlier saved states of this visualisation, kept in this browser only. They are not part of a backup." />
      <DrawerBody className="grid content-start gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface p-4">
          <p className="min-w-0 flex-1 basis-56 text-sm text-body">Vizora keeps a version about every five minutes while you edit, and the newest 20. Keep one now before a big change.</p>
          <Button variant="outline" size="sm" onClick={keepNow} disabled={busy !== undefined}>
            {busy === "keep" ? <Spinner /> : <HistoryIcon aria-hidden="true" />} Keep a version now
          </Button>
        </div>

        {error && <p role="alert" className="text-sm text-destructive">Could not load versions: {error}</p>}
        {!error && versions === null && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Loading…</p>}
        {versions?.length === 0 && <p className="text-sm text-muted-foreground">No earlier versions yet. They appear as you keep editing.</p>}

        {versions && versions.length > 0 && (
          <ol className="grid gap-2" aria-label="Versions, newest first">
            {versions.map((v, i) => (
              <li key={v.id} className="grid gap-2 rounded-card border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{v.title}</p>
                    <p className="text-xs text-muted-foreground">
                      <time dateTime={v.savedAt} title={exact(v.savedAt)}>{formatRelative(v.savedAt)}</time> · {exact(v.savedAt)}
                    </p>
                  </div>
                  {i === 0 && <Badge variant="soft">Newest</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">
                  {REASON[v.reason]} · {v.items > 0 ? `${v.items} ${v.items === 1 ? "item" : "items"}` : null}
                  {v.items > 0 && v.rows > 0 ? " · " : null}
                  {v.rows > 0 ? `${v.rows.toLocaleString("en")} ${v.rows === 1 ? "row" : "rows"}` : null}
                  {v.items === 0 && v.rows === 0 ? "Empty" : null} · {size(v.bytes)}
                </p>
                {confirming === v.id ? (
                  <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Confirm restoring the version from ${exact(v.savedAt)}`}>
                    <p className="text-sm text-body">Replace what you have now with this version? Your current one is kept first.</p>
                    <Button size="sm" onClick={() => void restore(v)} disabled={busy !== undefined}>{busy === v.id ? <Spinner /> : null} Restore</Button>
                    <Button size="sm" variant="outline" onClick={() => setConfirming(undefined)} disabled={busy !== undefined}>Cancel</Button>
                  </div>
                ) : (
                  <div>
                    <Button size="sm" variant="outline" onClick={() => setConfirming(v.id)} disabled={busy !== undefined} aria-label={`Restore the version from ${exact(v.savedAt)}`}>
                      <RotateCcw aria-hidden="true" /> Restore this version
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </DrawerBody>
      <DrawerFooter>
        <Button variant="outline" onClick={onClose}>Close</Button>
      </DrawerFooter>
    </>
  );
}
