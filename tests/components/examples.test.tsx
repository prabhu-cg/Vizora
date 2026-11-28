import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { ExampleDrawer } from "@/features/samples/example-drawer";
import { StorageProvider } from "@/hooks/use-storage";
import { createTestStorage } from "../helpers";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/app/dashboard" }));
beforeEach(() => push.mockClear());

describe("Examples", () => {
  it("the drawer lists each example, says it is made up, and what is inside", async () => {
    render(<StorageProvider storage={createTestStorage()}><ExampleDrawer open onOpenChange={() => undefined} /></StorageProvider>);
    const dialog = await screen.findByRole("dialog", { name: "Start with an example" });
    expect(dialog).toHaveTextContent(/made up/);
    const list = within(dialog).getByRole("list", { name: "Examples" });
    expect(within(list).getByText("Product launch plan")).toBeInTheDocument();
    expect(within(list).getByText("Sales review")).toBeInTheDocument();
    expect(within(list).getByRole("list", { name: "Sales review contains" })).toHaveTextContent("Dashboard");
  });

  it("adding one creates a project and opens it", async () => {
    const storage = createTestStorage();
    render(<StorageProvider storage={storage}><ExampleDrawer open onOpenChange={() => undefined} /></StorageProvider>);
    await userEvent.click(await screen.findByRole("button", { name: "Add the Product launch plan example" }));
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const [project] = await storage.projects.list();
    expect(project!.name).toBe("Example: Product launch");
    expect(push).toHaveBeenCalledWith(`/app/dashboard/${project!.id}`);
    expect(await storage.visualisations.listByProject(project!.id)).toHaveLength(5);
  });

  it("a first-time dashboard offers an example next to creating a project", async () => {
    render(<StorageProvider storage={createTestStorage()}><DashboardView /></StorageProvider>);
    expect(await screen.findByText("Create your first project")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: "Try an example" });
    expect(buttons.length).toBe(2); // the header and the empty state
    await userEvent.click(buttons[1]!);
    expect(await screen.findByRole("dialog", { name: "Start with an example" })).toBeInTheDocument();
  });

  it("the dashboard still offers it once there are projects", async () => {
    const storage = createTestStorage();
    await storage.projects.create({ name: "Mine" });
    render(<StorageProvider storage={storage}><DashboardView /></StorageProvider>);
    expect(await screen.findByText("Mine")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try an example" })).toBeInTheDocument();
  });
});
