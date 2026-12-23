import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import Usage from "../registry/topbar/usage";

it("[parity:F9] [parity:F11] [parity:F19] [parity:F22] [parity:F23] shows spend, pause and only the engine's active switch plan", async () => {
  const totals = { input: 1200, output: 0, cacheRead: 5000, cacheCreation: 0, tokens: 6200 };
  const writes: unknown[] = [];
  let enabled = true;
  using requests = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).split("/api/agentville/")[1]!;
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      writes.push([path, body]);
      enabled = body.enabled;
      return Response.json({ enabled });
    }
    if (path.startsWith("spend?")) {
      const minutes = Number(path.split("=")[1]);
      return Response.json({
        spend: {
          minutes,
          step: 1,
          recent: [0, 6200],
          series: [
            { t: 1, tokens: 0 },
            { t: 2, tokens: 6200 },
          ],
          catchingUp: false,
          last60: totals,
          day: totals,
          week: totals,
          codex: totals,
          dayCodex: totals,
          weekCodex: totals,
        },
        projection: {
          fiveHour: { state: "runsOut", at: 1000, used: 62, perHour: 90 },
          weekly: { state: "lasts", used: 17, basis: "flatOut", ratio: 0.26 },
          binding: { window: "fiveHour", state: "runsOut", at: 1000 },
          next: { label: "Pool" },
        },
        autoSwitch: { enabled, last: null },
      });
    }
    if (path === "usage-pause")
      return Response.json({ state: "paused", enabled: true, until: null, agents: [{}] });
    if (path === "accounts")
      return Response.json({ active: "pool", pool: { available: true }, accounts: [] });
    if (path === "network") return Response.json({ current: { id: null, work: false } });
    if (path === "agents" || path === "vpn") return new Response(null, { status: 404 });
    return Response.json({ enabled: true });
  });
  await using screen = await render(<Usage />);
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent(
      "All accounts are out of usage. 1 agent paused. Resumes automatically when an account has room.",
    );
  await screen.getByRole("button", { name: /6.2k\/60m/ }).click();
  await expect.element(page.getByText(/Then auto-switches to Pool/)).toBeVisible();
  await page.getByText("Token breakdown").click();
  await expect
    .element(page.getByRole("row", { name: /Cache reads 5.0k/, exact: false }).first())
    .toBeVisible();
  await page.getByRole("button", { name: "5 h", exact: true }).click();
  await vi.waitFor(() =>
    expect(requests).toHaveBeenCalledWith("/api/agentville/spend?minutes=300", expect.anything()),
  );
  await page.getByRole("switch", { name: "Auto-switch" }).click();
  await expect.element(page.getByText(/Manual switches only/)).toBeVisible();
  await expect.element(page.getByText(/Then auto-switches/)).not.toBeInTheDocument();
  expect(writes).toEqual([["autoswitch", { enabled: false }]]);
});

it("[parity:F12] [parity:F13] [parity:F14] [parity:F15] [parity:F27] sends only the selected preference and never switches from the browser", async () => {
  const { default: Pool } = await import("../registry/settingsSections/pool");
  const { default: Network } = await import("../registry/settingsSections/network");
  const { default: Vpn } = await import("../registry/settingsSections/vpn");
  const a = {
    id: "abcdefgh.12345678",
    label: "Fixture",
    orgKind: "company",
    weeklyReserve: 0,
    lowPriority: false,
    quarantine: false,
  };
  const current = { id: "fixture", work: false };
  const vpn = {
    supported: true,
    app: "nordvpn",
    enabled: false,
    tunnel: "down",
    helper: { trusted: true },
    setup: { state: "idle", error: null },
    last: null,
  };
  const writes: unknown[] = [];
  using requests = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).split("/api/agentville/")[1];
    if (init?.body) {
      const change = JSON.parse(String(init.body));
      writes.push([init.method, path, change]);
      if (path === "accounts/" + a.id) Object.assign(a, change);
      if (path === "network/work") Object.assign(current, change);
      if (path === "vpn/enabled") Object.assign(vpn, change);
    }
    if (path?.startsWith("network")) return Response.json({ current });
    if (path?.startsWith("vpn")) return Response.json(vpn);
    return Response.json({ active: "pool", pool: { available: true }, accounts: [a] });
  });
  await using screen = await render(
    <>
      <Pool />
      <Network />
      <Vpn />
    </>,
  );
  await expect.element(screen.getByText(/Company rules/)).toBeVisible();
  const low = screen.getByRole("checkbox", { name: "Low priority" });
  await low.click();
  await expect.element(low).toBeChecked();
  await screen.getByRole("checkbox", { name: "Quarantine" }).click();
  await expect.element(screen.getByRole("checkbox", { name: "Quarantine" })).toBeChecked();
  const reserve = screen.getByRole("spinbutton");
  await reserve.fill("91");
  await screen.getByRole("button", { name: "Save" }).click();
  expect(writes).toHaveLength(2);
  await reserve.fill("25");
  await screen.getByRole("button", { name: "Save" }).click();
  await screen.getByRole("button", { name: "Mark this network as work Wi-Fi" }).click();
  await screen.getByRole("button", { name: "Turn automation on" }).click();
  await expect.element(screen.getByRole("button", { name: "Turn automation off" })).toBeVisible();
  expect(requests).toHaveBeenCalled();
  expect(writes).toEqual([
    ["PATCH", "accounts/" + a.id, { lowPriority: true }],
    ["PATCH", "accounts/" + a.id, { quarantine: true }],
    ["PATCH", "accounts/" + a.id, { weeklyReserve: 25 }],
    ["POST", "network/work", { work: true }],
    ["POST", "vpn/enabled", { enabled: true }],
  ]);
});
