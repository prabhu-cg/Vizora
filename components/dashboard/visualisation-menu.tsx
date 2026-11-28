"use client";

import { Copy, FolderInput, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { ExportMenuItems } from "@/components/library/export-menu-items";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { VisualisationSummary } from "@/types/visualisation";

export interface RowActions {
  onRename?: (v: VisualisationSummary) => void;
  onDuplicate?: (v: VisualisationSummary) => void;
  onMove?: (v: VisualisationSummary) => void;
  onDelete?: (v: VisualisationSummary) => void;
  /** Include an export submenu that loads this visualisation on open. */
  exports?: boolean;
}

export const hasActions = (a?: RowActions): a is RowActions => Boolean(a && (a.onRename || a.onDuplicate || a.onMove || a.onDelete || a.exports));

/** The "…" menu for one saved visualisation: rename, duplicate, move, export, delete. Shared by rows and cards. */
export function VisualisationMenu({ item, actions }: { item: VisualisationSummary; actions: RowActions }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Actions for ${item.title}`}>
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {actions.onRename && <DropdownMenuItem onSelect={() => actions.onRename!(item)}><Pencil aria-hidden="true" /> Rename</DropdownMenuItem>}
        {actions.onDuplicate && <DropdownMenuItem onSelect={() => actions.onDuplicate!(item)}><Copy aria-hidden="true" /> Duplicate</DropdownMenuItem>}
        {actions.onMove && <DropdownMenuItem onSelect={() => actions.onMove!(item)}><FolderInput aria-hidden="true" /> Move to another project…</DropdownMenuItem>}
        {actions.exports && (
          <>
            <DropdownMenuSeparator />
            <ExportMenuItems visualisationId={item.id} />
          </>
        )}
        {actions.onDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={() => actions.onDelete!(item)}><Trash2 aria-hidden="true" /> Delete</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
