"use client";

import { Wand2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { TYPE_META } from "@/components/visualisations/type-meta";
import { Spinner } from "@/components/shared/loading-state";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerBody, DrawerContent, DrawerFooter, DrawerHeader } from "@/components/ui/drawer";
import { Input, Select } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRequiredStorage } from "@/hooks/use-storage";
import { FROM_TABLE_FIELDS, FROM_TABLE_TYPES, planFromTable, suggestMapping, suggestTypes, type FromTableType, type Mapping } from "@/lib/engine";
import { errorMessage, notify } from "@/lib/notify";
import type { Dataset } from "@/types/visualisation";

/**
 * Turn the rows of a table into a diagram: pick the kind, point each part of it at a column,
 * see what you will get, and create it as a new visualisation in this project.
 * The diagram is a separate copy; it does not change when the table does.
 */
export function MakeDiagramDrawer({ open, onOpenChange, datasets, projectId }: { open: boolean; onOpenChange: (o: boolean) => void; datasets: Dataset[]; projectId: string }) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent size="lg">
        {open && <Body datasets={datasets} projectId={projectId} onClose={() => onOpenChange(false)} />}
      </DrawerContent>
    </Drawer>
  );
}

function Body({ datasets, projectId, onClose }: { datasets: Dataset[]; projectId: string; onClose: () => void }) {
  const id = useId();
  const storage = useRequiredStorage();
  const router = useRouter();
  const [datasetId, setDatasetId] = useState(datasets[0]!.id);
  const dataset = datasets.find((d) => d.id === datasetId) ?? datasets[0]!;
  const suggestions = useMemo(() => suggestTypes(dataset), [dataset]);
  const [type, setType] = useState<FromTableType>(suggestions[0]!.type);
  const [overrides, setOverrides] = useState<Partial<Record<FromTableType, Mapping>>>({});
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const mapping = overrides[type] ?? suggestMapping(dataset, type);
  const plan = useMemo(() => planFromTable(dataset, type, mapping, title), [dataset, type, mapping, title]);
  const fields = FROM_TABLE_FIELDS[type];
  const reason = suggestions.find((s) => s.type === type)?.reason;

  const create = async () => {
    if (!plan.doc) return;
    setBusy(true);
    try {
      const record = await storage.visualisations.create(projectId, plan.doc);
      notify.success("Diagram created", record.document.title);
      onClose();
      router.push(`/app/workspace/${record.id}`);
    } catch (e) {
      notify.error("Could not create the diagram", errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <>
      <DrawerHeader title="Make a diagram from this table" description="Each row becomes part of the diagram. It is a separate copy, so changing the table later does not change it." />
      <DrawerBody className="grid content-start gap-5">
        {datasets.length > 1 && (
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-ds`}>Table</Label>
            <Select id={`${id}-ds`} value={dataset.id} onChange={(e) => { setDatasetId(e.target.value); const next = suggestTypes(datasets.find((d) => d.id === e.target.value)!); setType(next[0]!.type); setOverrides({}); }}>
              {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </div>
        )}

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-foreground">What kind of diagram</legend>
          <div className="flex flex-wrap gap-2">
            {FROM_TABLE_TYPES.map((t) => {
              const s = suggestions.find((x) => x.type === t)!;
              return (
                <label key={t} title={s.reason || undefined} className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring ${type === t ? "border-primary bg-accent font-semibold text-accent-foreground" : "border-border-strong bg-background hover:bg-muted"}`}>
                  <input type="radio" name={`${id}-type`} className="sr-only" checked={type === t} onChange={() => setType(t)} />
                  {TYPE_META[t].label}
                  {s.reason && suggestions[0]!.type === t && <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-primary-text">Suggested</span>}
                </label>
              );
            })}
          </div>
          {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
        </fieldset>

        <section aria-label="Columns" className="grid gap-3 sm:grid-cols-2">
          {fields.map((f) => (
            <div key={f.key} className="grid gap-1.5">
              <Label htmlFor={`${id}-${f.key}`}>{f.label}{f.required ? "" : " (optional)"}</Label>
              <Select id={`${id}-${f.key}`} value={mapping[f.key] ?? ""} onChange={(e) => setOverrides((o) => ({ ...o, [type]: { ...mapping, [f.key]: e.target.value || undefined } }))}>
                <option value="">{f.required ? "Choose a column" : "None"}</option>
                {dataset.columns.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </Select>
              <p className="text-xs text-muted-foreground">{f.hint}</p>
            </div>
          ))}
        </section>

        <div className="grid gap-1.5 sm:max-w-sm">
          <Label htmlFor={`${id}-t`}>Name of the new diagram</Label>
          <Input id={`${id}-t`} value={title} maxLength={200} placeholder={`${dataset.name} (${TYPE_META[type].label.toLowerCase()})`} onChange={(e) => setTitle(e.target.value)} />
        </div>

        <section aria-label="What you will get" aria-live="polite" className="grid gap-2 rounded-card border border-border bg-surface p-4">
          <h3 className="text-[15px] font-semibold">What you will get</h3>
          <p className="text-sm text-body">{plan.summary}</p>
          {plan.warnings.length > 0 && (
            <ul className="grid gap-1 text-sm text-body" aria-label="Things to know">
              {plan.warnings.slice(0, 8).map((w, i) => <li key={i} className="flex gap-2"><span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-primary-hover" />{w.message}</li>)}
              {plan.warnings.length > 8 && <li className="text-muted-foreground">…and {plan.warnings.length - 8} more.</li>}
            </ul>
          )}
        </section>
      </DrawerBody>
      <DrawerFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={create} disabled={!plan.doc || busy}>{busy ? <Spinner /> : <Wand2 aria-hidden="true" />} Create diagram</Button>
      </DrawerFooter>
    </>
  );
}
