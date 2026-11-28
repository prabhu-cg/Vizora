import { describe, expect, it } from "vitest";
import { FROM_TABLE_TYPES, getExtras, mindTree, planFromTable, readLanes, sequenceGeometry, suggestMapping, suggestTypes, missingFields, type FromTableType } from "@/lib/engine";
import { buildDataset, readText } from "@/lib/data";
import { renderDiagramSvg } from "@/lib/export";
import { parseVisualisation } from "@/lib/visualisation/migrations";

const ds = (csv: string, name = "Sheet") => buildDataset(readText(csv), { name }, () => "d").dataset;
const plan = (csv: string, type: FromTableType, mapping?: Record<string, string>) => {
  const d = ds(csv);
  return planFromTable(d, type, mapping ?? suggestMapping(d, type));
};
const labels = (p: ReturnType<typeof plan>) => p.doc!.nodes.map((n) => n.label);
const byLabel = (p: ReturnType<typeof plan>, l: string) => p.doc!.nodes.find((n) => n.label === l)!;
const codes = (p: ReturnType<typeof plan>) => p.warnings.map((w) => w.code);

describe("org chart from a table", () => {
  const CSV = "Name,Manager,Title\nAda Lovelace,,CEO\nBo Chen,Ada Lovelace,CTO\nCy Diaz,Bo Chen,Engineer\nDi Evans,Ada Lovelace,COO";
  it("finds the columns by their headers", () => {
    expect(suggestMapping(ds(CSV), "orgchart")).toEqual({ name: "Name", parent: "Manager", role: "Title" });
  });
  it("builds the hierarchy from who reports to whom, with roles under names", () => {
    const p = plan(CSV, "orgchart");
    expect(p.doc!.type).toBe("orgchart");
    const t = mindTree(p.doc!);
    expect(p.doc!.nodes.find((n) => n.id === t.rootId)!.label).toBe("Ada Lovelace");
    expect(t.children.get(byLabel(p, "Ada Lovelace").id)!.map((id) => t.byId.get(id)!.label)).toEqual(["Bo Chen", "Di Evans"]);
    expect(getExtras(byLabel(p, "Bo Chen")).description).toBe("CTO");
    expect(p.warnings).toEqual([]);
    expect(p.summary).toBe("An org chart of 4 people.");
  });
  it("matches managers regardless of case and spacing", () => {
    const p = plan("Name,Manager\nAda,\nBo,  ADA ", "orgchart");
    expect(mindTree(p.doc!).parent.get(byLabel(p, "Bo").id)).toBe(byLabel(p, "Ada").id);
  });
  it("adds a box for a manager who has no row, and says so", () => {
    const p = plan("Name,Manager\nBo,Zed Zimmer\nCy,Zed Zimmer", "orgchart");
    expect(labels(p)).toContain("Zed Zimmer");
    expect(codes(p)).toContain("missing-manager");
    expect(mindTree(p.doc!).children.get(byLabel(p, "Zed Zimmer").id)).toHaveLength(2);
  });
  it("breaks a reporting loop instead of failing, and says so", () => {
    const p = plan("Name,Manager\nA,B\nB,C\nC,A\nD,A", "orgchart");
    expect(p.doc!.nodes).toHaveLength(4);
    expect(codes(p)).toContain("loop");
    expect(mindTree(p.doc!).rootId).toBeDefined();
  });
  it("several people with nobody on top get an Organisation box above them", () => {
    const p = plan("Name,Manager\nAda,\nBo,", "orgchart");
    expect(labels(p)).toContain("Organisation");
    expect(codes(p)).toContain("no-head");
  });
  it("treats someone who reports to themselves as the top, and skips repeated names and blank rows", () => {
    const p = plan("Name,Manager\nAda,Ada\nAda,\n,Ada\nBo,Ada", "orgchart");
    expect(labels(p).sort()).toEqual(["Ada", "Bo"]);
    expect(codes(p)).toEqual(expect.arrayContaining(["self-report", "repeated-name", "blank-name"]));
  });
  it("lays out without overlap and exports as SVG", () => {
    const p = plan(CSV, "orgchart");
    const { svg } = renderDiagramSvg(p.doc!);
    expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
    for (const t of ["Ada Lovelace", "CTO"]) expect(svg).toContain(t);
  });
  it("remembers where it came from, and round-trips through the schema", () => {
    const p = plan(CSV, "orgchart");
    expect(p.doc!.title).toBe("Sheet (org chart)");
    expect(p.doc!.configuration.options.derivedFrom).toMatchObject({ dataset: "Sheet", rows: 4 });
    expect(parseVisualisation(JSON.parse(JSON.stringify(p.doc))).type).toBe("orgchart");
  });
});

describe("mind map from a table", () => {
  it("builds branches under their parents, colouring each top-level family", () => {
    const p = plan("Label,Parent\nLaunch,\nMarketing,Launch\nWebsite,Marketing\nProduct,Launch\nPricing,Product", "mindmap");
    expect(p.doc!.type).toBe("mindmap");
    const colour = (l: string) => byLabel(p, l).style?.color;
    expect(colour("Marketing")).toBeDefined();
    expect(colour("Website")).toBe(colour("Marketing"));
    expect(colour("Pricing")).toBe(colour("Product"));
    expect(colour("Marketing")).not.toBe(colour("Product"));
    expect(byLabel(p, "Launch").type).toBe("topic");
  });
});

describe("timeline from a table", () => {
  const CSV = "Event,Date,Notes,Team\nLaunch,2026-03-01,Public release,Eng\nKick-off,2026-01-05,,Ops\nBeta,2026-02-10,Invite only,Eng\nSomeday,,,Ops";
  it("puts events in date order, with description and a colour per category", () => {
    const p = plan(CSV, "timeline");
    expect(labels(p)).toEqual(["Kick-off", "Beta", "Launch", "Someday"]);
    expect(getExtras(byLabel(p, "Launch")).description).toBe("Public release");
    expect(getExtras(byLabel(p, "Beta")).date).toBe("2026-02-10");
    expect(byLabel(p, "Launch").style?.color).toBe(byLabel(p, "Beta").style?.color);
    expect(byLabel(p, "Launch").style?.color).not.toBe(byLabel(p, "Kick-off").style?.color);
  });
  it("puts events with no readable date at the end and says so", () => {
    const p = plan(CSV, "timeline");
    expect(codes(p)).toContain("undated");
    expect(getExtras(byLabel(p, "Someday")).date).toBeUndefined();
  });
  it("copes with year-only and month-only dates", () => {
    const p = plan("Event,Date\nB,2026-06\nA,2025\nC,2026", "timeline");
    expect(labels(p)).toEqual(["A", "C", "B"].sort((x, y) => ({ A: 0, C: 1, B: 2 } as Record<string, number>)[x]! - ({ A: 0, C: 1, B: 2 } as Record<string, number>)[y]!));
  });
});

describe("flowchart from a table", () => {
  const CSV = "Step,Next,Answer\nReceive order,Check stock,\nCheck stock,Pack,Yes\nCheck stock,Backorder,No\nPack,Ship,\nBackorder,Ship,";
  it("makes a step for each name, an arrow for each row, with labels", () => {
    const p = plan(CSV, "flowchart");
    expect(p.doc!.nodes).toHaveLength(5);
    expect(p.doc!.edges).toHaveLength(5);
    expect(p.doc!.edges.filter((e) => e.label).map((e) => e.label).sort()).toEqual(["No", "Yes"]);
  });
  it("shapes come from structure: a branching step is a decision, a lone entry is the start, a lone exit is the end", () => {
    const p = plan(CSV, "flowchart");
    expect(byLabel(p, "Check stock").type).toBe("decision");
    expect(byLabel(p, "Receive order").type).toBe("start");
    expect(byLabel(p, "Ship").type).toBe("end");
    expect(byLabel(p, "Pack").type).toBe("process");
    expect(p.summary).toMatch(/1 decision/);
  });
  it("skips rows that point at themselves or have no step, and says so", () => {
    const p = plan("Step,Next\nA,B\nB,B\n,C", "flowchart");
    expect(p.doc!.edges).toHaveLength(1);
    expect(codes(p)).toEqual(expect.arrayContaining(["self-link", "blank-step"]));
  });
});

describe("concept map and sequence from a table", () => {
  it("a concept map joins concepts with labelled links", () => {
    const p = plan("Concept,Related,Relationship\nRain,Floods,causes\nFloods,Damage,leads to", "conceptmap");
    expect(p.doc!.type).toBe("conceptmap");
    expect(p.doc!.edges.map((e) => e.label)).toEqual(["causes", "leads to"]);
  });
  it("a sequence diagram keeps row order as time order, with participants in first-seen order and replies dashed", () => {
    const p = plan("Sender,Receiver,Message,Type\nCustomer,Shop,place order,call\nShop,Customer,confirmed,reply\nShop,Shop,check stock,call", "sequence");
    expect(p.doc!.nodes.map((n) => n.label)).toEqual(["Customer", "Shop"]);
    expect(p.doc!.edges.map((e) => [e.label, e.data?.reply === true])).toEqual([["place order", false], ["confirmed", true], ["check stock", false]]);
    expect(sequenceGeometry(p.doc!).messages[2]!.self).toBe(true);
    expect(p.summary).toMatch(/3 messages between 2 participants/);
  });
});

describe("choosing columns and types", () => {
  it("every type has required fields, and says which are missing", () => {
    for (const t of FROM_TABLE_TYPES) expect(missingFields(t, {}).length).toBeGreaterThan(0);
    expect(missingFields("orgchart", { name: "a", parent: "b" })).toEqual([]);
    const p = planFromTable(ds("a,b\n1,2"), "orgchart", {});
    expect(p.doc).toBeUndefined();
    expect(p.summary).toMatch(/Choose a column for Name and Reports to/);
  });
  it("with no matching headers it still offers the first columns as a starting point", () => {
    const m = suggestMapping(ds("alpha,beta\nx,y"), "flowchart");
    expect(m).toEqual({ step: "alpha", next: "beta" });
  });
  it("each column is used for one field only", () => {
    const m = suggestMapping(ds("Name,Manager,Name2\nA,B,C"), "orgchart");
    expect(new Set(Object.values(m)).size).toBe(Object.values(m).length);
  });
  it("suggests the types the table looks suited to, best first, with reasons", () => {
    const s = suggestTypes(ds("Name,Manager,Title\nA,,x\nB,A,y"));
    expect(s[0]).toMatchObject({ type: "orgchart" });
    expect(s[0]!.reason).toMatch(/reports to/);
    expect(suggestTypes(ds("Event,Date\nA,2026-01-01\nB,2026-02-01"))[0]!.type).toBe("timeline");
    expect(suggestTypes(ds("From,To,Message\nA,B,hi\nB,A,yo"))[0]!.type).toBe("sequence");
    expect(suggestTypes(ds("x,y\n1,2")).map((t) => t.type).sort()).toEqual([...FROM_TABLE_TYPES].sort()); // every type is still offered
  });
});

describe("limits and robustness", () => {
  it("returns nothing, with an explanation, when no row produces anything", () => {
    const d = ds("Name,Manager\nx,y");
    const p = planFromTable({ ...d, rows: [{ Name: "", Manager: "" }, { Name: null, Manager: null }] }, "orgchart", suggestMapping(d, "orgchart"));
    expect(p.doc).toBeUndefined();
    expect(p.summary).toMatch(/No rows could be turned/);
  });
  it("does not make lanes or other extras by accident", () => {
    expect(readLanes(plan("Step,Next\nA,B", "flowchart").doc!)).toEqual([]);
  });
  it("copes with a big table: reads the allowed number of rows and stays valid", () => {
    const rows = Array.from({ length: 400 }, (_, i) => `P${i},${i === 0 ? "" : `P${Math.floor((i - 1) / 3)}`}`);
    const p = plan(["Name,Manager", ...rows].join("\n"), "orgchart");
    expect(p.doc!.nodes.length).toBeLessThanOrEqual(300);
    expect(codes(p)).toContain("truncated");
  });
  it("is deterministic", () => {
    const csv = "Name,Manager\nA,\nB,A\nC,A";
    expect(plan(csv, "orgchart").doc!.nodes.map((n) => n.position)).toEqual(plan(csv, "orgchart").doc!.nodes.map((n) => n.position));
  });
});

describe("wording of the notes", () => {
  it("reads naturally for one and for several, and says people for an org chart", () => {
    const one = plan("Name,Manager\nBo,Zed", "orgchart");
    expect(one.warnings.find((w) => w.code === "missing-manager")!.message).toBe("A manager is named in the table but has no row of their own, so a box was added for them.");
    const many = plan("Name,Manager\nBo,Zed\nCy,Yan", "orgchart");
    expect(many.warnings.find((w) => w.code === "missing-manager")!.message).toMatch(/^2 managers are named in the table but have no row of their own, so boxes were added for them\.$/);
    expect(plan("Name,Manager\nAda,\nBo,", "orgchart").warnings.find((w) => w.code === "no-head")!.message).toMatch(/^2 people have no manager/);
    expect(plan("Label,Parent\nA,\nB,", "mindmap").warnings.find((w) => w.code === "no-head")!.message).toMatch(/^2 items have no parent/);
  });
});
