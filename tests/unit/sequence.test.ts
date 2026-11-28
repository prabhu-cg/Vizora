import { describe, expect, it } from "vitest";
import {
  SEQ, addMessage, addNode, canMoveParticipant, deleteEdges, deleteNodes, documentFromInterpretation, interpret, isReply, moveMessage, moveParticipant, planConversion, sequenceGeometry, setMessageEnds, setReply, updateEdge,
} from "@/lib/engine";
import { parseMessage } from "@/lib/engine/interpret/sequence";
import { renderDiagramSvg } from "@/lib/export";
import { parseVisualisation } from "@/lib/visualisation/migrations";
import type { VisualisationIR } from "@/types/visualisation";

const TEXT = "Customer -> Shop: place order\nShop -> Shop: check stock\nShop -> Warehouse: reserve the items\nWarehouse --> Shop: items reserved\nShop --> Customer: order confirmed";
const make = (text = TEXT): VisualisationIR => documentFromInterpretation(text, interpret(text, { type: "sequence" }));
const label = (d: VisualisationIR, id: string) => d.nodes.find((n) => n.id === id)!.label;
const msgs = (d: VisualisationIR) => d.edges.map((e) => `${label(d, e.source)}>${label(d, e.target)}:${e.label ?? ""}${isReply(e) ? "(reply)" : ""}`);

describe("reading messages", () => {
  it("understands the arrow styles, with and without text", () => {
    expect(parseMessage("A -> B: hello")).toEqual({ from: "A", to: "B", text: "hello", reply: false });
    expect(parseMessage("A --> B: back")).toEqual({ from: "A", to: "B", text: "back", reply: true });
    expect(parseMessage("A ->> B: async")).toMatchObject({ reply: false });
    expect(parseMessage("A => B: x")).toMatchObject({ from: "A", to: "B" });
    expect(parseMessage("A → B: x")).toMatchObject({ from: "A", to: "B" });
    expect(parseMessage("Customer -> Shop")).toEqual({ from: "Customer", to: "Shop", text: "", reply: false });
    expect(parseMessage("Just a sentence")).toBeUndefined();
    expect(parseMessage("-> B: x")).toBeUndefined();
  });
  it("participants appear in order of first mention, and messages keep the order written", () => {
    const d = make();
    expect(d.type).toBe("sequence");
    expect(d.nodes.map((n) => n.label)).toEqual(["Customer", "Shop", "Warehouse"]);
    expect(msgs(d)).toEqual(["Customer>Shop:place order", "Shop>Shop:check stock", "Shop>Warehouse:reserve the items", "Warehouse>Shop:items reserved(reply)", "Shop>Customer:order confirmed(reply)"]);
  });
  it("the same pair can exchange many messages, each its own step in time", () => {
    const d = make("A -> B: one\nA -> B: two\nA -> B: three");
    expect(d.edges).toHaveLength(3);
  });
  it("names match regardless of case, and a line that is not a message is left out with an explanation", () => {
    const it = interpret("shop -> customer: hi\nCustomer -> Shop: hello\nThis is a note", { type: "sequence" });
    const d = documentFromInterpretation("x", it);
    expect(d.nodes).toHaveLength(2);
    expect(it.warnings.map((w) => w.code)).toContain("not-a-message");
  });
  it("nothing readable gives an empty diagram and says why", () => {
    const it = interpret("just some words\nand more", { type: "sequence" });
    expect(it.graph.items).toHaveLength(0);
    expect(it.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(["no-messages"]));
  });
  it("is detected from 'Sender -> Receiver: text' lines, but plain arrows stay a flowchart", () => {
    expect(interpret(TEXT).detection.type).toBe("sequence");
    expect(interpret("Draw a sequence diagram\nA -> B: hi").detection.type).toBe("sequence");
    expect(interpret("1. Sign up -> Verify email -> Activate\n2. If verified, welcome the user").detection.type).not.toBe("sequence");
    expect(interpret("Start -> Review -> Publish").detection.type).not.toBe("sequence");
  });
});

describe("sequence geometry", () => {
  it("places participants left to right in order, with room for the boxes", () => {
    const d = make();
    const g = sequenceGeometry(d);
    expect(g.participants.map((p) => p.id)).toEqual(d.nodes.map((n) => n.id));
    for (let i = 1; i < g.participants.length; i++) expect(g.participants[i]!.x - g.participants[i - 1]!.x).toBeGreaterThanOrEqual(SEQ.MIN_GAP);
  });
  it("messages run top to bottom in time order, and a loop makes the next row start lower", () => {
    const g = sequenceGeometry(make());
    const ys = g.messages.map((m) => m.y);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
    expect(ys[2]! - ys[1]!).toBe(SEQ.ROW + SEQ.SELF_DROP); // after the self-message
    expect(ys[1]! - ys[0]!).toBe(SEQ.ROW);
    expect(g.height).toBeGreaterThan(ys.at(-1)!);
  });
  it("a long message widens the gap it crosses; a self-message gets room beside its lifeline", () => {
    const short = sequenceGeometry(make("A -> B: hi\nB -> C: yo"));
    const long = sequenceGeometry(make("A -> B: " + "a very long message text ".repeat(4) + "\nB -> C: yo"));
    expect(long.participants[1]!.x - long.participants[0]!.x).toBeGreaterThan(short.participants[1]!.x - short.participants[0]!.x);
    const selfy = sequenceGeometry(make("A -> B: hi\nA -> A: " + "thinking about it a lot ".repeat(3)));
    expect(selfy.participants[1]!.x - selfy.participants[0]!.x).toBeGreaterThan(SEQ.SELF_OUT + 100);
  });
  it("lays out so participant boxes are as tall as the whole conversation", () => {
    const d = make();
    const g = sequenceGeometry(d);
    for (const n of d.nodes) expect(n.size!.height).toBe(g.height);
    expect(d.nodes.map((n) => n.position.y)).toEqual([0, 0, 0]);
    expect(d.nodes.map((n) => n.position.x)).toEqual([...d.nodes.map((n) => n.position.x)].sort((a, b) => a - b));
  });
  it("is deterministic and copes with no messages or no participants", () => {
    expect(sequenceGeometry(make())).toEqual(sequenceGeometry(make()));
    expect(sequenceGeometry({ nodes: [], edges: [] })).toMatchObject({ participants: [], messages: [] });
    const one = sequenceGeometry(make("A -> A: only me"));
    expect(one.participants).toHaveLength(1);
    expect(one.width).toBeGreaterThan(one.participants[0]!.width);
  });
  it("ignores a message whose participant is gone instead of failing", () => {
    const d = make();
    const broken = { ...d, edges: [...d.edges, { id: "stray", source: "nope", target: d.nodes[0]!.id }] };
    expect(sequenceGeometry(broken).messages).toHaveLength(d.edges.length);
  });
});

describe("editing a sequence diagram", () => {
  it("adds a message at the end, with default text, and refuses unknown participants", () => {
    const d = make();
    const r = addMessage(d, { from: d.nodes[0]!.id, to: d.nodes[2]!.id });
    expect(r.doc.edges.at(-1)).toMatchObject({ label: "Message", source: d.nodes[0]!.id, target: d.nodes[2]!.id });
    expect(addMessage(d, { from: "nope", to: d.nodes[0]!.id }).doc).toBe(d);
    expect(addMessage(make("A -> B: x"), { from: "x", to: "y" }).id).toBe("");
  });
  it("moves messages earlier and later, and stops at the ends", () => {
    const d = make();
    const second = d.edges[1]!.id;
    expect(moveMessage(d, second, -1).edges[0]!.id).toBe(second);
    expect(moveMessage(d, d.edges[0]!.id, -1)).toBe(d);
    expect(moveMessage(d, d.edges.at(-1)!.id, 1)).toBe(d);
  });
  it("switches a message between a call and a reply", () => {
    const d = make();
    const first = d.edges[0]!.id;
    const reply = setReply(d, first, true);
    expect(isReply(reply.edges[0]!)).toBe(true);
    expect(isReply(setReply(reply, first, false).edges[0]!)).toBe(false);
    expect(setReply(reply, first, true)).toBe(reply);
  });
  it("changes who sends and receives; sending to oneself becomes a loop", () => {
    const d = make();
    const e = d.edges[0]!;
    const same = setMessageEnds(d, e.id, { to: d.nodes[0]!.id });
    expect(sequenceGeometry(same).messages[0]!.self).toBe(true);
    expect(setMessageEnds(d, e.id, { to: "nope" })).toBe(d);
  });
  it("moves participants left and right, which reorders their lifelines", () => {
    const d = make();
    const shop = d.nodes[1]!.id;
    expect(canMoveParticipant(d, shop, -1)).toBe(true);
    expect(canMoveParticipant(d, d.nodes[0]!.id, -1)).toBe(false);
    expect(moveParticipant(d, shop, -1).nodes.map((n) => n.label)).toEqual(["Shop", "Customer", "Warehouse"]);
  });
  it("a new participant joins on the right; a longer message makes room", () => {
    const d = make();
    const r = addNode(d, { label: "Payments" });
    expect(r.doc.nodes.map((n) => n.label).at(-1)).toBe("Payments");
    const gap = (doc: VisualisationIR) => doc.nodes[1]!.position.x - doc.nodes[0]!.position.x;
    const longer = updateEdge(d, d.edges[0]!.id, { label: "a considerably longer description of the order being placed here" });
    expect(gap(longer)).toBeGreaterThan(gap(d));
  });
  it("deleting a participant removes their messages and closes the gap; deleting a message relayouts", () => {
    const d = make();
    const warehouse = d.nodes[2]!.id;
    const gone = deleteNodes(d, [warehouse]);
    expect(gone.nodes.map((n) => n.label)).toEqual(["Customer", "Shop"]);
    expect(gone.edges.every((e) => e.source !== warehouse && e.target !== warehouse)).toBe(true);
    const fewer = deleteEdges(d, [d.edges[0]!.id]);
    expect(fewer.edges).toHaveLength(d.edges.length - 1);
    expect(fewer.nodes[0]!.size!.height).toBeLessThan(d.nodes[0]!.size!.height);
  });
  it("cannot be converted to or from other diagram types, and says why", () => {
    const d = make();
    for (const to of ["flowchart", "mindmap", "orgchart", "conceptmap", "timeline"] as const) expect(planConversion(d, to).blocked).toMatch(/sequence diagram/);
    const flow = documentFromInterpretation("1. A\n2. B", interpret("1. A\n2. B", { type: "flowchart" }));
    expect(planConversion(flow, "sequence").blocked).toMatch(/who sends what to whom/);
  });
  it("round-trips through the document schema, including replies", () => {
    const back = parseVisualisation(JSON.parse(JSON.stringify(make())));
    expect(msgs(back)).toEqual(msgs(make()));
  });
});

describe("exporting a sequence diagram", () => {
  it("is well-formed SVG with every participant, lifeline and message", () => {
    const { svg } = renderDiagramSvg(make());
    const xml = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(xml.querySelector("parsererror")).toBeNull();
    expect(xml.querySelectorAll("[data-node]")).toHaveLength(3);
    expect(xml.querySelectorAll("[data-edge]")).toHaveLength(5);
    expect(xml.querySelectorAll("line[stroke-dasharray='6 5']")).toHaveLength(3); // lifelines
    for (const t of ["Customer", "Shop", "Warehouse", "place order", "check stock", "order confirmed"]) expect(svg).toContain(t);
  });
  it("draws replies dashed, calls solid, and one arrowhead per message", () => {
    const xml = new DOMParser().parseFromString(renderDiagramSvg(make()).svg, "image/svg+xml");
    const edges = [...xml.querySelectorAll("[data-edge]")];
    expect(edges.filter((e) => e.querySelector("[stroke-dasharray='7 5']"))).toHaveLength(2);
    expect(edges.every((e) => e.querySelectorAll("polygon").length === 1)).toBe(true);
  });
  it("a self-message is a loop, and text is escaped", () => {
    const d = make("A -> A: <b>think</b> & \"plan\"");
    const { svg } = renderDiagramSvg(d);
    expect(svg).toMatch(/<path d="M[\d.]+ [\d.]+ h44 V/);
    expect(svg).not.toContain("<b>");
    expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
  });
  it("refuses an empty diagram with the usual explanation", () => {
    expect(() => renderDiagramSvg({ ...make(), nodes: [], edges: [] })).toThrow(/nothing to export/i);
  });
});

describe("typing a label", () => {
  it("keeps the spaces you type, so 'send ' can become 'send the order' (every keystroke is saved)", () => {
    const d = make("A -> B: x");
    const id = d.edges[0]!.id;
    let cur = d;
    for (const typed of ["send", "send ", "send t", "send the ", "send the order"]) cur = updateEdge(cur, id, { label: typed });
    expect(cur.edges[0]!.label).toBe("send the order");
    expect(updateEdge(d, id, { label: "send " }).edges[0]!.label).toBe("send ");
  });
  it("text that is only blanks removes the label", () => {
    const d = make("A -> B: x");
    expect(updateEdge(d, d.edges[0]!.id, { label: "   " }).edges[0]!.label).toBeUndefined();
  });
});
