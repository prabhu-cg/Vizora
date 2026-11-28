import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BackupReminder } from "@/components/dashboard/backup-reminder";
import { StorageProvider } from "@/hooks/use-storage";
import { lastFullBackup, snoozedUntil } from "@/lib/library/backup-reminder";
import { createTestStorage, sampleDoc } from "../helpers";

const download = vi.fn();
vi.mock("@/lib/export", async (orig) => ({ ...(await orig<typeof import("@/lib/export")>()), downloadBlob: (...a: unknown[]) => download(...a) }));

const DAY = 86_400_000;
beforeEach(() => { localStorage.clear(); download.mockClear(); });

async function show(opts: { projectAgeDays: number; lastBackupDaysAgo?: number }) {
  const storage = createTestStorage();
  const project = await storage.projects.create({ name: "P" });
  await storage.visualisations.create(project.id, sampleDoc("V"));
  const projects = [{ ...(await storage.projects.get(project.id))!, createdAt: new Date(Date.now() - opts.projectAgeDays * DAY).toISOString() }];
  const visualisations = await storage.visualisations.listAll();
  if (opts.lastBackupDaysAgo !== undefined) localStorage.setItem("vizora-last-full-backup", new Date(Date.now() - opts.lastBackupDaysAgo * DAY).toISOString());
  render(
    <StorageProvider storage={storage}>
      <BackupReminder projects={projects} visualisations={visualisations} />
    </StorageProvider>,
  );
}

describe("Backup reminder banner", () => {
  it("is not shown to someone new", async () => {
    await show({ projectAgeDays: 3 });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("region", { name: "Backup reminder" })).toBeNull();
  });

  it("is shown after 30 days with no backup, and says why it matters", async () => {
    await show({ projectAgeDays: 45 });
    const banner = await screen.findByRole("region", { name: "Backup reminder" });
    expect(banner).toHaveTextContent("You have not downloaded a backup yet.");
    expect(banner).toHaveTextContent(/only in this browser/);
  });

  it("says how long ago the last backup was", async () => {
    await show({ projectAgeDays: 300, lastBackupDaysAgo: 45 });
    expect(await screen.findByText(/Your last full backup was 6 weeks ago\./)).toBeInTheDocument();
  });

  it("downloading a backup records it and hides the banner", async () => {
    await show({ projectAgeDays: 45 });
    await userEvent.click(await screen.findByRole("button", { name: "Download a backup" }));
    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(lastFullBackup()).toBeDefined();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Backup reminder" })).toBeNull());
  });

  it("'Remind me in a week' hides it and remembers", async () => {
    await show({ projectAgeDays: 45 });
    await userEvent.click(await screen.findByRole("button", { name: "Remind me in a week" }));
    expect(screen.queryByRole("region", { name: "Backup reminder" })).toBeNull();
    expect(Date.parse(snoozedUntil()!)).toBeGreaterThan(Date.now() + 6 * DAY);
    expect(download).not.toHaveBeenCalled();
  });
});
