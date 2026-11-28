import type { BackupEnvelope, BackupPreview, ConflictPolicy, ImportReport, StorageStats } from "@/types/data";
import type { Project, ProjectInput } from "@/types/project";
import type {
  VisualisationIR,
  VisualisationRecord,
  VisualisationSummary,
  VisualisationType,
} from "@/types/visualisation";
import type { ChangeListener } from "./change-bus";

export type VersionReason = "auto" | "manual" | "before-restore";

/** One earlier saved state of a visualisation, without its document. */
export interface VersionMeta {
  id: string;
  visualisationId: string;
  /** The revision this state was saved as. */
  revision: number;
  /** When that state was last saved. */
  savedAt: string;
  /** When this version was kept (a later moment than savedAt). */
  keptAt: string;
  title: string;
  type: VisualisationType;
  /** Items on the canvas (nodes), and rows of data, so versions can be told apart at a glance. */
  items: number;
  rows: number;
  /** Approximate size of the stored document. */
  bytes: number;
  reason: VersionReason;
}

/**
 * Persistence contract. The app depends only on this interface, never on
 * IndexedDB, so a different backend (e.g. cloud sync in a later edition) can
 * be introduced without touching features.
 */
export interface VizoraStorage {
  projects: {
    list(): Promise<Project[]>;
    get(id: string): Promise<Project | undefined>;
    create(input: ProjectInput): Promise<Project>;
    update(id: string, patch: Partial<ProjectInput>): Promise<Project>;
    /** Copies a project and all of its visualisations (new ids, same order) in one atomic step. */
    duplicate(id: string): Promise<{ project: Project; visualisations: number }>;
    /** Deletes the project and all of its visualisations atomically. Callers must confirm with the user first. */
    delete(id: string): Promise<{ deletedVisualisations: number }>;
  };
  visualisations: {
    listByProject(projectId: string): Promise<VisualisationSummary[]>;
    listAll(): Promise<VisualisationSummary[]>;
    get(id: string): Promise<VisualisationRecord | undefined>;
    create(projectId: string, document: VisualisationIR): Promise<VisualisationRecord>;
    /**
     * Optimistic-concurrency save. Throws ConflictError if the stored revision
     * differs from `expectedRevision`, unless `overwrite` is explicitly set by
     * a user decision.
     */
    save(
      id: string,
      document: VisualisationIR,
      options: { expectedRevision: number; overwrite?: boolean },
    ): Promise<VisualisationRecord>;
    /** Copies a visualisation into the same project, directly after the original. */
    duplicate(id: string): Promise<VisualisationRecord>;
    /** Moves a visualisation to the end of another project. Its content and revision are untouched. */
    move(id: string, projectId: string): Promise<VisualisationRecord>;
    /**
     * Sets the order of every visualisation in a project. `ids` must be exactly the
     * project's current visualisations; if the list changed meanwhile this fails
     * instead of guessing, so nothing is silently dropped or reordered wrongly.
     */
    reorder(projectId: string, ids: string[]): Promise<void>;
    delete(id: string): Promise<void>;
  };
  /**
   * Version history, kept in this browser only (it is not part of backups). A version is saved
   * automatically when a save comes at least five minutes after the last one, so a long editing
   * session leaves a trail without a copy per keystroke; the newest 20 are kept, within a size limit.
   */
  versions: {
    /** Newest first. */
    list(visualisationId: string): Promise<VersionMeta[]>;
    get(id: string): Promise<{ meta: VersionMeta; document: VisualisationIR } | undefined>;
    /** Keep the visualisation as it is saved right now, whatever the five-minute rule says. */
    snapshot(visualisationId: string, reason: Exclude<VersionReason, "auto">): Promise<VersionMeta | undefined>;
    delete(id: string): Promise<void>;
  };
  backup: {
    export(): Promise<BackupEnvelope>;
    /** A backup containing just one project and its visualisations, in the same importable format. */
    exportProject(projectId: string): Promise<BackupEnvelope>;
    /** Validates and summarises a backup without writing anything. */
    preview(raw: unknown): Promise<BackupPreview>;
    import(raw: unknown, policy: ConflictPolicy): Promise<ImportReport>;
  };
  data: {
    stats(): Promise<StorageStats>;
    /** Deletes every project and visualisation. Callers must get explicit confirmation first. */
    clearAll(): Promise<void>;
  };
  subscribe(listener: ChangeListener): () => void;
  close(): void;
}
