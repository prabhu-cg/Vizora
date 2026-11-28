"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Spinner } from "@/components/shared/loading-state";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerBody, DrawerContent, DrawerFooter, DrawerHeader } from "@/components/ui/drawer";
import { useRequiredStorage } from "@/hooks/use-storage";
import { errorMessage, notify } from "@/lib/notify";
import { installSample, SAMPLES, type Sample } from "@/lib/samples";

/**
 * Add a ready-made example project: a quick way to see what Vizora does with something real.
 * It becomes a normal project in this browser, so it can be edited, exported or deleted.
 */
export function ExampleDrawer({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent size="md">
        {open && <Body onClose={() => onOpenChange(false)} />}
      </DrawerContent>
    </Drawer>
  );
}

function Body({ onClose }: { onClose: () => void }) {
  const storage = useRequiredStorage();
  const router = useRouter();
  const [busy, setBusy] = useState<Sample["id"]>();

  const add = async (sample: Sample) => {
    setBusy(sample.id);
    try {
      const { projectId, name, created } = await installSample(storage, sample.id);
      notify.success("Example added", `${created} visualisations in “${name}”.`);
      onClose();
      router.push(`/app/dashboard/${projectId}`);
    } catch (e) {
      notify.error("Could not add the example", errorMessage(e));
      setBusy(undefined);
    }
  };

  return (
    <>
      <DrawerHeader title="Start with an example" description="Each one is a small project you can open, change, export or delete. Everything in them is made up." />
      <DrawerBody className="grid content-start gap-3">
        <ul className="grid gap-3" aria-label="Examples">
          {SAMPLES.map((s) => (
            <li key={s.id} className="grid gap-3 rounded-card border border-border bg-card p-4">
              <div>
                <h3 className="text-base font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{s.description}</p>
              </div>
              <ul className="flex flex-wrap gap-1.5" aria-label={`${s.title} contains`}>
                {s.contains.map((c) => (
                  <li key={c} className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary-text">{c}</li>
                ))}
              </ul>
              <div>
                <Button size="sm" onClick={() => void add(s)} disabled={busy !== undefined} aria-label={`Add the ${s.title} example`}>
                  {busy === s.id ? <Spinner /> : <Plus aria-hidden="true" />} Add this example
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </DrawerBody>
      <DrawerFooter>
        <Button variant="outline" onClick={onClose} disabled={busy !== undefined}>Close</Button>
      </DrawerFooter>
    </>
  );
}
