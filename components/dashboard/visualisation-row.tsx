"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import Link from "next/link";
import { RecencyBadge } from "@/components/library/recency-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TYPE_META } from "@/components/visualisations/type-meta";
import { hasActions, VisualisationMenu, type RowActions } from "./visualisation-menu";
import type { VisualisationSummary } from "@/types/visualisation";

export type { RowActions };

export interface RowReorder {
  position: number;
  total: number;
  onUp: () => void;
  onDown: () => void;
}

/** One saved visualisation: a link to open it, how recently it changed, and everything you can do to it. */
export function VisualisationRow({ item, context, actions, reorder }: { item: VisualisationSummary; context?: string; actions?: RowActions; reorder?: RowReorder }) {
  const meta = TYPE_META[item.type];
  const Icon = meta.icon;
  const hasMenu = hasActions(actions);
  return (
    <li className={`relative flex items-center gap-3 rounded-card border border-border bg-card p-3 transition-colors hover:border-primary sm:p-4 ${hasMenu ? "pr-14 sm:pr-16" : ""}`}>
      {reorder && (
        <div className="relative z-10 flex flex-col" role="group" aria-label={`Order of ${item.title}`}>
          <Button variant="ghost" size="icon" className="size-7" aria-label={`Move “${item.title}” up`} disabled={reorder.position === 1} onClick={reorder.onUp}>
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon" className="size-7" aria-label={`Move “${item.title}” down`} disabled={reorder.position === reorder.total} onClick={reorder.onDown}>
            <ArrowDown aria-hidden="true" />
          </Button>
        </div>
      )}
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-text">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-sm font-semibold sm:text-base">
          <Link href={`/app/workspace/${item.id}`} className="rounded-sm after:absolute after:inset-0 after:content-['']">
            {item.title}
          </Link>
          {reorder && <span className="sr-only"> (position {reorder.position} of {reorder.total})</span>}
        </h3>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <Badge variant="soft">{meta.label}</Badge>
          {context && <span className="truncate">{context}</span>}
          <RecencyBadge iso={item.updatedAt} />
        </p>
      </div>
      {hasActions(actions) && (
        <div className="absolute right-2 top-1/2 z-10 -translate-y-1/2">
          <VisualisationMenu item={item} actions={actions} />
        </div>
      )}
    </li>
  );
}
