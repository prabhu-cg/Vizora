import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MakeDiagramDrawer } from "@/features/diagram-from-table/make-diagram-drawer";
import { StorageProvider } from "@/hooks/use-storage";
import { buildDataset, readText } from "@/lib/data";
import { createTestStorage } from "../helpers";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/app/workspace/x" }));
beforeEach(() => push.mockClear());

const ds = (csv: string, name: string) => buildDataset(readText(csv), { name }, () => name).dataset;
const PEOPLE = ds("Name,Manager,Title\nAda Lovelace,,CEO\nBo Chen,Ada Lovelace,CTO\nCy Diaz,Bo Chen,Engineer", "Team");
const EVENTS = ds("Event,Date\nKick-off,2026-01-05\nLaunch,2026-03-01", "Plan");

async function open(datasets = [PEOPLE]) {
  const storage = createTestStorage();
  const project = await storage.projects.create({ name: "P" });
  render(
    <StorageProvider storage={storage}>
      <MakeDiagramDrawer open onOpenChange={() => undefined} datasets={datasets} projectId={project.id} />
    </StorageProvider>,
  );
  return { storage, project, dialog: await screen.findByRole("dialog", { name: "Make a diagram from this table" }) };
}

describe("Make a diagram from a table", () => {
  it("suggests the diagram this table looks like, says why, and picks the columns by their headers", async () => {
    const { dialog } = await open();
    expect(within(dialog).getByRole("radio", { name: /Org chart/ })).toBeChecked();
    expect(within(dialog).getByText("Suggested")).toBeInTheDocument();
    expect(within(dialog).getByText(/name column and a “reports to” column/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Name");
    expect(within(dialog).getByLabelText("Reports to")).toHaveValue("Manager");
    expect(within(dialog).getByLabelText("Role or title (optional)")).toHaveValue("Title");
  });

  it("previews what you will get, before anything is created", async () => {
    const { dialog, storage, project } = await open();
    expect(within(dialog).getByText("An org chart of 3 people.")).toBeInTheDocument();
    expect(await storage.visualisations.listByProject(project.id)).toEqual([]);
  });

  it("changing a column changes the preview, and a missing required column is called out", async () => {
    const { dialog } = await open();
    await userEvent.selectOptions(within(dialog).getByLabelText("Reports to"), "");
    expect(within(dialog).getByText(/Choose a column for Reports to/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /Create diagram/ })).toBeDisabled();
    await userEvent.selectOptions(within(dialog).getByLabelText("Reports to"), "Manager");
    expect(within(dialog).getByRole("button", { name: /Create diagram/ })).toBeEnabled();
  });

  it("switching the kind shows that kind's own columns, remembered separately", async () => {
    const { dialog } = await open();
    await userEvent.click(within(dialog).getByRole("radio", { name: /Timeline/ }));
    expect(within(dialog).getByLabelText("Event")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Date")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Reports to")).toBeNull();
    await userEvent.click(within(dialog).getByRole("radio", { name: /Org chart/ }));
    expect(within(dialog).getByLabelText("Reports to")).toHaveValue("Manager");
  });

  it("shows notes about anything it had to fix, in plain words", async () => {
    const messy = ds("Name,Manager\nA,B\nB,A\nC,Zed", "Messy");
    const { dialog } = await open([messy]);
    const notes = within(dialog).getByRole("list", { name: "Things to know" });
    expect(notes).toHaveTextContent(/reporting loop/);
    expect(notes).toHaveTextContent(/A manager is named in the table but has no row of their own/);
  });

  it("creates the diagram in the project and opens it", async () => {
    const { dialog, storage, project } = await open();
    await userEvent.type(within(dialog).getByLabelText("Name of the new diagram"), "Our team");
    await userEvent.click(within(dialog).getByRole("button", { name: /Create diagram/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringMatching(/^\/app\/workspace\/.+/)));
    const items = await storage.visualisations.listByProject(project.id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: "Our team", type: "orgchart" });
    const rec = await storage.visualisations.get(items[0]!.id);
    expect(rec!.document.nodes.map((n) => n.label).sort()).toEqual(["Ada Lovelace", "Bo Chen", "Cy Diaz"]);
  });

  it("with several tables, you choose which, and the suggestion follows it", async () => {
    const { dialog } = await open([PEOPLE, EVENTS]);
    expect(within(dialog).getByRole("radio", { name: /Org chart/ })).toBeChecked();
    await userEvent.selectOptions(within(dialog).getByLabelText("Table"), EVENTS.id);
    expect(within(dialog).getByRole("radio", { name: /Timeline/ })).toBeChecked();
    expect(within(dialog).getByText("A timeline of 2 events.")).toBeInTheDocument();
  });

  it("every kind is always available, even when the table does not look like it", async () => {
    const { dialog } = await open();
    for (const kind of ["Org chart", "Mind map", "Timeline", "Flowchart", "Concept map", "Sequence diagram"]) expect(within(dialog).getByRole("radio", { name: new RegExp(kind) })).toBeInTheDocument();
  });

  it("says plainly that the diagram is a copy", async () => {
    const { dialog } = await open();
    expect(within(dialog).getByText(/separate copy, so changing the table later does not change it/)).toBeInTheDocument();
  });
});
