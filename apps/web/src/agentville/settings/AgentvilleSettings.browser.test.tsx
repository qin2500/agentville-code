import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { LOOKED } from "../clicks.fixture";
import { useNotifyPrefs } from "../notify/prefs";
import type { SettingsAccess } from "./access";
import { AgentvilleSettingsPage } from "./AgentvilleSettings";
import { snapshotFixture } from "./snapshot.fixture";
import { expectReadable } from "../panel/contrast.fixture";
import "../../index.css";

const settings = (access: Partial<SettingsAccess> = {}) => (
  <AgentvilleSettingsPage
    access={{
      local: true,
      settingsDenied: false,
      accountsDenied: false,
      desktop: false,
      ...access,
    }}
  />
);

const totals = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, tokens: 0 };

/** A stateful engine: what is saved is what the next load returns. No passthrough. */
function engine() {
  const state = {
    autoswitch: true,
    helper: false,
    "usage-pause": true,
    "sub-limit": false,
    "switch-compact": false,
    work: false,
    vpn: false,
    account: {
      id: "abcdefgh.12345678",
      label: "Fixture",
      orgKind: "personal",
      weeklyReserve: 0,
      lowPriority: false,
      quarantine: false,
    },
    routes: [{ id: "r1", agentId: "a", agentName: "Orchid", about: "billing" }],
    autoMinutes: 5,
    autoSendSeconds: 15,
  };
  const writes: [string, unknown][] = [];
  const failing = new Set<string>();
  const power = { off: false };
  const snapshot = snapshotFixture();
  const fetch = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).split("/api/agentville/")[1] ?? "";
    // What the server answers for the engine then.
    if (power.off)
      return Response.json(
        { error: "The Agentville engine is not running or did not answer.", health: "down" },
        { status: 503 },
      );
    if (path === "agents") return Response.json(snapshot);
    const write = init?.method && init.method !== "GET";
    const body = write ? JSON.parse(String(init.body)) : undefined;
    if (write) {
      writes.push([path, body]);
      if (failing.has(path)) return Response.json({ error: "Disk is full" }, { status: 500 });
    }
    if (path === "autoswitch") state.autoswitch = body.enabled;
    if (path === "helper" && write) state.helper = body.enabled;
    for (const key of ["usage-pause", "sub-limit", "switch-compact"] as const)
      if (path === key && write) state[key] = body.enabled;
    if (path === "network/work") state.work = body.work;
    if (path === "vpn/enabled") state.vpn = body.enabled;
    if (path === "accounts/" + state.account.id) Object.assign(state.account, body);
    if (path === "gateway/routes" && write) state.routes = body.routes;
    if (path === "gateway/route/settings") Object.assign(state, body);

    if (path.startsWith("spend?"))
      return Response.json({
        spend: {
          minutes: 60,
          step: 1,
          recent: [0],
          series: [],
          catchingUp: false,
          last60: totals,
          day: totals,
          week: totals,
          codex: totals,
          dayCodex: totals,
          weekCodex: totals,
        },
        projection: null,
        autoSwitch: { enabled: state.autoswitch, last: null },
      });
    if (path === "autoswitch") return Response.json({});
    if (path === "helper")
      return Response.json({
        enabled: state.helper,
        callsToday: 2,
        lastError: null,
        lastOkAt: null,
      });
    if (path === "usage-pause")
      return Response.json({
        state: "idle",
        enabled: state["usage-pause"],
        until: null,
        agents: [],
      });
    if (path === "sub-limit" || path === "switch-compact")
      return Response.json({ enabled: state[path] });
    if (path.startsWith("network"))
      return Response.json({ current: { id: "fixture", work: state.work } });
    if (path.startsWith("vpn"))
      return Response.json({
        supported: true,
        app: "nordvpn",
        enabled: state.vpn,
        tunnel: "down",
        helper: { trusted: true },
        setup: { state: "idle", error: null },
        last: null,
      });
    if (path.startsWith("accounts"))
      return Response.json({
        active: "pool",
        pool: { available: true },
        accounts: [state.account],
      });
    if (path === "gateway/status")
      return Response.json({
        live: true,
        unread: 0,
        autoMinutes: state.autoMinutes,
        autoSendSeconds: state.autoSendSeconds,
      });
    if (path === "gateway/routes") return Response.json({ routes: state.routes });
    if (path === "gateway/route/settings") return Response.json(state);
    if (path === "gateway/outbox") return Response.json({ items: [] });
    return Response.json({ error: "Not in this fixture" }, { status: 404 });
  });
  return {
    state,
    writes,
    failing,
    power,
    [Symbol.dispose]() {
      fetch.mockRestore();
    },
  };
}

const box = (name: string | RegExp) => page.getByRole("checkbox", { name });
const button = (name: string) => page.getByRole("button", { name, exact: true });

/** A failure says what went wrong in words, and stands out from the quiet notes around it. */
async function failureShown(text: string) {
  const alert = page.getByRole("alert").first();
  await expect.element(alert).toHaveTextContent(text);
  const red = document.createElement("i");
  red.className = "text-destructive-foreground";
  document.body.append(red);
  expect(getComputedStyle(alert.element()).color).toBe(getComputedStyle(red).color);
  red.remove();
}

describe("Agentville settings page", () => {
  it.each([
    ["Helper (Haiku)", "helper", "helper", { enabled: true }],
    ["Pause agents when all accounts are out", "usage-pause", "usage-pause", { enabled: false }],
    [
      "Tell parents to resume subagents stopped by limits",
      "sub-limit",
      "sub-limit",
      { enabled: true },
    ],
    [
      "Compact large idle jobs when switching",
      "switch-compact",
      "switch-compact",
      { enabled: true },
    ],
  ] as const)(
    "[parity:J2] loads, saves, reports a failed save and reloads: %s",
    async (name, path, key, body) => {
      using fake = engine();
      const before = fake.state[key];
      {
        await using _screen = await render(settings());
        await expect.element(box(name)).toBeEnabled();
        expect((box(name).element() as HTMLInputElement).checked).toBe(before);
        fake.failing.add(path);
        await box(name).click();
        await failureShown(
          `Couldn't save ${path === "helper" ? "the helper" : "this"}: Disk is full`,
        );
        expect((box(name).element() as HTMLInputElement).checked).toBe(before);
        fake.failing.clear();
        await box(name).click();
        await vi.waitFor(() => expect(fake.state[key]).toBe(body.enabled));
        expect(fake.writes.at(-1)).toEqual([path, body]);
      }
      await using _reloaded = await render(settings());
      await expect.element(box(name)).toBeEnabled();
      await vi.waitFor(() =>
        expect((box(name).element() as HTMLInputElement).checked).toBe(body.enabled),
      );
    },
  );

  it("says once in each section that the engine is off, and fills them in when it is back", async () => {
    using fake = engine();
    fake.power.off = true;
    await using screen = await render(settings());
    const text = (id: string) => screen.container.querySelector("#" + id)!.textContent!;
    const alerts = (id: string) =>
      [...screen.container.querySelectorAll(`#${id} [role="alert"]`)].map((alert) => [
        alert.closest("section section, section")!.querySelector("h3, label")?.textContent?.trim(),
        alert.textContent,
      ]);
    const away = "Couldn't reach the Agentville engine.";
    await vi.waitFor(() => {
      expect(alerts("agentville-helper")).toEqual([["Helper (Haiku)", away]]);
      expect(alerts("agentville-usage")).toEqual(
        ["Auto-switch", "Work Wi-Fi", "Pool and account limits", "Usage limits", "NordVPN"].map(
          (name) => [name, away],
        ),
      );
    });
    await expect.element(box("Helper (Haiku)")).toBeDisabled();

    fake.power.off = false;
    // Looking at the page again asks at once; otherwise it is asked every 15 seconds.
    document.dispatchEvent(new Event("visibilitychange"));
    await expect.element(box("Helper (Haiku)")).toBeEnabled();
    await expect.element(button("Turn on")).toBeVisible();
    await vi.waitFor(() => {
      expect(alerts("agentville-helper")).toEqual([]);
      expect(alerts("agentville-usage")).toEqual([]);
    });
    expect(text("agentville-helper")).toContain("Calls today: 2");
  });

  it("asks for the gateway again after the engine was off", async () => {
    using fake = engine();
    using timers = vi.spyOn(window, "setTimeout");
    {
      // The snapshot outlives the page, so the gateway is asked for as soon as it is opened again.
      await using _screen = await render(settings());
      await expect.element(button("Remove")).toBeVisible();
    }
    fake.power.off = true;
    await using screen = await render(settings());
    const section = () => screen.container.querySelector("#agentville-gateway")!;
    await vi.waitFor(() =>
      expect(section().querySelector('[role="alert"]')?.textContent).toBe(
        "Couldn't reach the Agentville engine.",
      ),
    );
    fake.power.off = false;
    for (const [again, ms] of timers.mock.calls) if (ms === 15_000) (again as () => void)();
    await expect.element(button("Remove")).toBeVisible();
    expect(section().querySelector('[role="alert"]')).toBeNull();
  });

  it("[parity:F27] saves auto-switch, VPN and the work network, and shows why a save failed", async () => {
    using fake = engine();
    {
      await using _screen = await render(settings());
      const auto = page.getByRole("switch", { name: "Auto-switch" });
      await expect.element(auto).toBeChecked();
      fake.failing.add("autoswitch");
      await auto.click();
      await failureShown("Couldn't save auto-switch: Disk is full");
      await expect.element(auto).toBeChecked();
      fake.failing.clear();
      await auto.click();
      await expect.element(auto).not.toBeChecked();
      await button("Mark this network as work Wi-Fi").click();
      await expect.element(button("Unmark this network")).toBeVisible();
      fake.failing.add("vpn/enabled");
      await button("Turn on").click();
      await failureShown("Couldn't save NordVPN: Disk is full");
      fake.failing.clear();
      await button("Turn on").click();
      await expect.element(button("Turn off")).toBeVisible();
    }
    await using _reloaded = await render(settings());
    await expect.element(page.getByRole("switch", { name: "Auto-switch" })).not.toBeChecked();
    await expect.element(button("Unmark this network")).toBeVisible();
    await expect.element(button("Turn off")).toBeVisible();
  });

  it("saves the account limits and reloads them", async () => {
    using fake = engine();
    const path = "accounts/abcdefgh.12345678";
    {
      await using _screen = await render(settings());
      fake.failing.add(path);
      await box("Low priority").click();
      await failureShown("Couldn't save low priority: Disk is full");
      // With the account it is about: there can be many of them.
      const account = page.getByRole("group", { name: "Fixture" });
      await expect.element(account.getByRole("alert")).toBeVisible();
      await expect.element(box("Low priority")).not.toBeChecked();
      fake.failing.clear();
      await box("Low priority").click();
      await expect.element(box("Low priority")).toBeChecked();
      await box("Quarantine").click();
      await expect.element(box("Quarantine")).toBeChecked();
      const reserve = page.getByRole("spinbutton", { name: "Weekly reserve (%)" });
      await reserve.fill("25");
      fake.failing.add(path);
      await reserve.element().closest("form")!.querySelector("button")!.click();
      // What was typed stays for another try, so the message says what counts.
      await failureShown("Couldn't save the weekly reserve, it is still 0%: Disk is full");
      await expect.element(reserve).toHaveValue(25);
      fake.failing.clear();
      await reserve.element().closest("form")!.querySelector("button")!.click();
      await vi.waitFor(() => expect(fake.state.account.weeklyReserve).toBe(25));
    }
    await using _reloaded = await render(settings());
    await expect.element(box("Low priority")).toBeChecked();
    await expect.element(box("Quarantine")).toBeChecked();
    await expect
      .element(page.getByRole("spinbutton", { name: "Weekly reserve (%)" }))
      .toHaveValue(25);
  });

  it("[parity:H1] edits gateway routes and deadlines, keeps them after a failure and reloads them", async () => {
    using fake = engine();
    const seconds = () =>
      page.getByRole("spinbutton", { name: /Seconds before outgoing|go out by themselves/ });
    {
      await using _screen = await render(settings());
      await expect.element(seconds()).toHaveValue(15);
      fake.failing.add("gateway/route/settings");
      await seconds().fill("60");
      seconds().element().closest("form")!.querySelector("button")!.click();
      await failureShown("Couldn't save the seconds, still 15: Disk is full");
      expect(seconds().element().closest("form")!.querySelector('[role="alert"]')).toBeTruthy();
      await expectReadable(page.getByRole("alert").first().element());
      fake.failing.clear();
      seconds().element().closest("form")!.querySelector("button")!.click();
      await vi.waitFor(() => expect(fake.state.autoSendSeconds).toBe(60));
      await button("Remove").click(LOOKED);
      await expect.element(page.getByText(/No routes yet/)).toBeVisible();
    }
    await using _reloaded = await render(settings());
    await expect.element(seconds()).toHaveValue(60);
    await expect.element(page.getByText(/No routes yet/)).toBeVisible();
  });

  it("[parity:C10] keeps notification and village choices on this device across a reload", async () => {
    using _fake = engine();
    using _permission = vi.spyOn(Notification, "requestPermission").mockResolvedValue("denied");
    localStorage.clear();
    const names = [
      "Chime when an agent stalls",
      "Desktop notification when an agent needs a click",
      "…when an agent needs your input",
      "…when an agent finishes (its turn or its job)",
      "…when a PR's checks start failing",
      "Still village",
      "Hide quiet projects",
    ];
    const read = () => names.map((name) => (box(name).element() as HTMLInputElement).checked);
    let changed: boolean[];
    {
      await using _screen = await render(settings());
      await expect.element(box("Still village")).toBeVisible();
      const before = read();
      for (const name of names) await box(name).click();
      changed = read();
      expect(changed).toEqual(before.map((on) => !on));
      const homes = page.getByRole("spinbutton", { name: /Homes per city/ });
      await homes.fill("501");
      expect(localStorage.getItem("va.cityCap")).toBeNull();
      await userEvent.keyboard("{Enter}");
      await expect
        .element(page.getByRole("alert"))
        .toHaveTextContent("Not saved. Use a whole number from 0 to 500.");
      expect(localStorage.getItem("va.cityCap")).toBeNull();
      await homes.fill("12");
      expect(localStorage.getItem("va.cityCap")).toBeNull();
      await userEvent.tab();
      await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    }
    await useNotifyPrefs.persist.rehydrate();
    expect(localStorage.getItem("agentville.still")).toBe("true");
    expect(localStorage.getItem("va.cityCap")).toBe("12");
    expect(localStorage.getItem("va.hideQuiet")).toBe("false");
    expect(JSON.parse(localStorage.getItem("agentville.notify")!).state.sound).toBe(changed[0]);
    await using _reloaded = await render(settings());
    await expect.element(box("Still village")).toBeVisible();
    expect(read()).toEqual(changed);
    localStorage.clear();
  });

  // The settings search reads labels.json. After a new label: `vp test run -u` on this file.
  it("keeps the words of the settings search the same as the labels on the page", async () => {
    using fake = engine();
    await using screen = await render(settings());
    for (const loaded of ["Providers", "Turn on", "Remove"])
      await expect.element(button(loaded)).toBeVisible();
    for (const loaded of ["Low priority", /^Pause/, /^Tell parents/, /^Compact/])
      await expect.element(box(loaded)).toBeVisible();
    await expect.element(page.getByRole("switch", { name: "Auto-switch" })).toBeVisible();
    const words = (label: Element) => {
      const copy = label.cloneNode(true) as Element;
      for (const choice of copy.querySelectorAll("option")) choice.remove();
      return copy.textContent!.replace(/\s+/g, " ").trim();
    };
    const labels = Object.fromEntries(
      [...screen.container.querySelectorAll('[id^="agentville-"]')].map((section) => [
        section.id,
        [...new Set([...section.querySelectorAll("h3, label, legend")].map(words))]
          .filter((label) => label && label !== fake.state.account.label)
          .join(" · "),
      ]),
    );
    await expect(JSON.stringify(labels, null, 2) + "\n").toMatchFileSnapshot("labels.json");
  });

  it("shows settings disabled, with the reason, when the session lacks the permission", async () => {
    using fake = engine();
    await using _screen = await render(settings({ settingsDenied: true, accountsDenied: true }));
    await expect.element(page.getByRole("switch", { name: "Auto-switch" })).toBeDisabled();
    for (const name of ["Helper (Haiku)", "Low priority", "Pause agents when all accounts are out"])
      await expect.element(box(name)).toBeDisabled();
    await expect.element(button("Providers")).toBeDisabled();
    await expect.element(button("Turn on")).toBeDisabled();
    await expect.element(button("Remove")).toBeDisabled();
    await expect.element(page.getByText(/doesn't have permission/).first()).toBeVisible();
    await expect.element(box("Chime when an agent stalls")).toBeEnabled();
    expect(fake.writes).toEqual([]);
  });

  it("changes account limits, providers and deadlines in the desktop app too", async () => {
    using fake = engine();
    await using _screen = await render(settings({ desktop: true }));
    await expect.element(button("Providers")).toBeEnabled();
    await box("Low priority").click();
    await vi.waitFor(() => expect(fake.state.account.lowPriority).toBe(true));
    const seconds = page.getByRole("spinbutton", {
      name: /Seconds before outgoing|go out by themselves/,
    });
    await seconds.fill("60");
    seconds.element().closest("form")!.querySelector("button")!.click();
    await vi.waitFor(() => expect(fake.state.autoSendSeconds).toBe(60));
    await expect.element(page.getByText(/in a browser/)).not.toBeInTheDocument();
  });

  it("says why nothing can be changed from another machine", async () => {
    using fake = engine();
    await using _screen = await render(settings({ local: false }));
    await expect
      .element(page.getByText("Agentville is available on this machine only.").first())
      .toBeVisible();
    await expect.element(box("Helper (Haiku)")).not.toBeInTheDocument();
    await expect.element(box("Still village")).toBeEnabled();
    expect(fake.writes).toEqual([]);
  });
});
