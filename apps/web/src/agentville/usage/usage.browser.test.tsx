import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { LOOKED, strayClick } from "../clicks.fixture";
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
  await screen.getByRole("button", { name: "Turn on" }).click();
  await expect.element(screen.getByRole("button", { name: "Turn off" })).toBeVisible();
  expect(requests).toHaveBeenCalled();
  expect(writes).toEqual([
    ["PATCH", "accounts/" + a.id, { lowPriority: true }],
    ["PATCH", "accounts/" + a.id, { quarantine: true }],
    ["PATCH", "accounts/" + a.id, { weeklyReserve: 25 }],
    ["POST", "network/work", { work: true }],
    ["POST", "vpn/enabled", { enabled: true }],
  ]);
});

it("[parity:F9] announces each automatic switch once, says why, and offers Undo", async () => {
  const { useSwitchAnnouncement } = await import("./announce");
  const { AnchoredToastProvider, ToastProvider } = await import("../../components/ui/toast");
  type Last = Parameters<typeof useSwitchAnnouncement>[0];
  const Announce = ({ last }: { last: Last }) => {
    useSwitchAnnouncement(last);
    return null;
  };
  const show = (last: Last) => (
    <ToastProvider>
      <AnchoredToastProvider>
        <Announce last={last} />
      </AnchoredToastProvider>
    </ToastProvider>
  );
  localStorage.removeItem("va.autoswitch.seen");
  const posts: string[] = [];
  using _requests = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    posts.push(String(url));
    return Response.json({ profile: "personal" });
  });
  const base = { fromLabel: "Main", toLabel: "Side", to: "b", restored: false };
  const at = 1_800_000_000_000;
  vi.setSystemTime(at);
  using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
  await using screen = await render(
    show({ ...base, at: at - 5000, why: "login_expired", respawned: 1 }),
  );
  await expect.element(page.getByText("Switched automatically to Side")).toBeVisible();
  await expect.element(page.getByText("Main: its login expired. 1 job restarted.")).toBeVisible();
  strayClick(page.getByRole("button", { name: "Undo" }).element());
  await expect.element(page.getByText("Switched automatically to Side")).toBeVisible();
  expect(posts).toEqual([]);
  await page.getByRole("button", { name: "Undo" }).click(LOOKED);
  await vi.waitFor(() => expect(posts).toEqual(["/api/agentville/account/undo"]));

  await screen.rerender(
    show({ ...base, at: at - 4000, why: "weekly", to: "pool", error: "Switch failed" }),
  );
  await expect.element(page.getByText("Auto-switch to the pool failed")).toBeVisible();
  await expect.element(page.getByText("Switch failed", { exact: true })).toBeVisible();

  // Old news (over an hour) is recorded as seen, not announced.
  localStorage.removeItem("va.autoswitch.seen");
  await screen.rerender(show({ ...base, at: at - 7200_000, toLabel: "Old", why: "weekly" }));
  await vi.waitFor(() =>
    expect(localStorage.getItem("va.autoswitch.seen")).toBe(String(at - 7200_000)),
  );
  await expect.element(page.getByText("Switched automatically to Old")).not.toBeInTheDocument();
});

it("[parity:F20] [parity:F21] turns sub-agent messages and switch compaction off separately", async () => {
  const { default: Pause } = await import("../registry/settingsSections/pause");
  const on: Record<string, boolean> = { "sub-limit": true, "switch-compact": true };
  const writes: unknown[] = [];
  using _requests = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).split("/api/agentville/")[1]!;
    if (init?.method === "POST") {
      on[path] = JSON.parse(String(init.body)).enabled;
      writes.push([path, on[path]]);
    }
    return Response.json({ enabled: on[path], history: [] });
  });
  const pause = {
    data: { enabled: true, state: "running", until: null, agents: [] },
    error: "",
    unsaved: "",
    saving: false,
    save: async () => {},
  };
  await using screen = await render(<Pause reading={pause} />);
  const sub = screen.getByRole("checkbox", { name: /Tell parents to resume/ });
  const compact = screen.getByRole("checkbox", { name: /Compact large idle jobs/ });
  await expect.element(compact).toBeChecked();
  await sub.click();
  await expect.element(sub).not.toBeChecked();
  await expect.element(compact).toBeChecked();
  await compact.click();
  await expect.element(compact).not.toBeChecked();
  expect(writes).toEqual([
    ["sub-limit", false],
    ["switch-compact", false],
  ]);
});

it("[parity:F27] follows the VPN setup to its end and reports a VPN that would not change", async () => {
  const { default: Vpn } = await import("../registry/settingsSections/vpn");
  const vpn = {
    supported: true,
    app: "nordvpn",
    enabled: false,
    tunnel: "up",
    helper: { trusted: false },
    setup: { state: "idle", error: null as string | null },
    last: null as null | { ok: boolean; action: string; detail: string },
  };
  using _requests = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    if (String(url).endsWith("vpn/setup")) vpn.setup.state = "waiting-permission";
    return Response.json(vpn);
  });
  await using screen = await render(<Vpn />);
  await expect
    .element(screen.getByText("Turn NordVPN off automatically while on the pool"))
    .toBeVisible();
  await screen.getByRole("button", { name: "Set up" }).click();
  await expect.element(screen.getByText(/switch on Agentville VPN Helper/)).toBeVisible();
  // The permission is given in System Settings; the page notices by itself.
  Object.assign(vpn, { enabled: true, helper: { trusted: true } });
  vpn.setup.state = "done";
  vpn.last = { ok: false, action: "disconnect", detail: "NordVPN stayed connected" };
  await expect
    .element(screen.getByText("Done. NordVPN will follow the pool from now on."))
    .toBeVisible();
  await expect.element(screen.getByText(/now Connected/)).toBeVisible();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Couldn't turn NordVPN off: NordVPN stayed connected");
  await expect.element(screen.getByRole("alert")).toHaveClass("text-destructive-foreground");
});

it("[parity:F29] shows stuck Anthropic lookups and the one-time command that lets the engine fix them", async () => {
  const { default: Dns } = await import("../registry/settingsSections/dns");
  const { villageStore } = await import("../village/store");
  const warning =
    "This Mac can't look up api.anthropic.com, so Claude agents can't reach Anthropic. Agentville can clear the DNS cache by itself once it is allowed to. Run once in Terminal: sudo bash tools/dns-heal-setup.sh";
  const state = villageStore.getState();
  const stuck = { ...state, snapshot: { warnings: [warning] } } as unknown as typeof state;
  using _state = vi.spyOn(villageStore, "getState").mockReturnValue(stuck);
  await using screen = await render(<Dns />);
  await expect.element(screen.getByRole("alert")).toHaveTextContent(warning.split(" Run once")[0]!);
  await expect.element(screen.getByRole("alert")).toHaveClass("text-destructive-foreground");
  await expect.element(screen.getByText("sudo bash tools/dns-heal-setup.sh")).toBeVisible();
});
