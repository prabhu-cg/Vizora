import type { PlanId } from "./plans";

/**
 * The single catalogue of gated capabilities. To add a feature: add it here
 * with its minimum plan, then check it via the entitlement service. Never
 * compare plan names anywhere else in the app.
 *
 * `released: false` marks capabilities that are reserved but not built; they
 * are denied for every plan until implemented.
 */
export const FEATURE_CATALOGUE = {
  "projects.manage": { label: "Projects", minPlan: "FREE", released: true },
  "visualisation.flowchart": { label: "Flowcharts", minPlan: "FREE", released: true },
  "visualisation.chart": { label: "Charts", minPlan: "FREE", released: true },
  "data.import.csv": { label: "CSV import", minPlan: "FREE", released: true },
  "data.import.xlsx": { label: "Excel import", minPlan: "FREE", released: true },
  "data.import.paste": { label: "Pasted data", minPlan: "FREE", released: true },
  "data.manual": { label: "Manual data entry", minPlan: "FREE", released: true },
  "visualisation.dashboard": { label: "Dashboards", minPlan: "FREE", released: true },
  "data.import.json": { label: "JSON import", minPlan: "FREE", released: true },
  "export.json": { label: "JSON export", minPlan: "FREE", released: true },
  "export.csv": { label: "CSV export", minPlan: "FREE", released: true },
  "export.pdf": { label: "PDF export", minPlan: "FREE", released: true },
  "export.interactive": { label: "Interactive HTML export", minPlan: "FREE", released: true },
  "export.svg": { label: "SVG export", minPlan: "FREE", released: true },
  "export.png": { label: "PNG export", minPlan: "FREE", released: true },
  "engine.interpret": { label: "Text-to-visual (rule-based)", minPlan: "FREE", released: true },
  "visualisation.mindmap": { label: "Mind maps", minPlan: "FREE", released: true },
  "visualisation.orgchart": { label: "Org charts", minPlan: "FREE", released: true },
  "visualisation.sequence": { label: "Sequence diagrams", minPlan: "FREE", released: true },
  "visualisation.conceptmap": { label: "Concept maps", minPlan: "FREE", released: true },
  "visualisation.timeline": { label: "Timelines", minPlan: "FREE", released: true },
  "backup.local": { label: "Local backup & restore", minPlan: "FREE", released: true },

  "sync.cloud": { label: "Cloud synchronisation", minPlan: "PRO", released: false },
  "ai.assist": { label: "AI assistance", minPlan: "PRO", released: false },
  "workspace.team": { label: "Team workspaces", minPlan: "TEAM", released: false },
} as const satisfies Record<string, { label: string; minPlan: PlanId; released: boolean }>;

export type FeatureId = keyof typeof FEATURE_CATALOGUE;

export const FEATURE_IDS = Object.keys(FEATURE_CATALOGUE) as FeatureId[];
