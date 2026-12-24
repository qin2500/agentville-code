import { page, userEvent, type Locator } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { LOOKED } from "../clicks.fixture";
import { ToastProvider } from "../../components/ui/toast";
import { useHandoffs } from "../handoffs/waiting";
import { EngineNotices } from "../notices/EngineNotices";
import { replaySnapshot } from "../village/replay.fixture";
import ProvidersDialog from "./ProvidersDialog";

const id = "0123456789abcdef";

/** An engine that keeps what it is asked to change, and answers with `fixtures`. */
function engine() {
  useHandoffs.setState({}, true);
  const writes: unknown[] = [];
  const snapshot = replaySnapshot();
  Object.assign(snapshot.agents[0]!, {
    provider: "gemini",
    harness: "gemini-cli",
    name: "Hand-run",
  });
  const fixtures: Record<string, unknown> = {
    agents: snapshot,
    providers: {
      defaultProvider: "claude",
      providerOrder: ["claude", "gemini"],
      handoff: { mode: "off", minWaitMs: 1800000 },
      agentStarts: { enabled: false, perHour: 20, maxDepth: 3 },
      providers: ["claude", "gemini", "codex"].map((id) => ({
        id,
        label: id,
        available: true,
        why: "",
        exhausted: id === "gemini" ? { until: null } : null,
      })),
    },
    accounts: {
      byProvider: {
        claude: { accounts: [{ id: "c", label: "Primary" }] },
        gemini: { accounts: [{ id: "g", label: "Secondary" }] },
      },
    },
    handoffs: {
      handoffs: [
        {
          id,
          state: "planned",
          from: { name: "Builder", provider: "claude" },
          to: { provider: "gemini" },
        },
      ],
    },
  };
  /** While `failing` is set, every change fails once it has resolved; else it gets `answer`. */
  const fault: { failing?: Promise<void> | undefined; answer?: object } = {};
  const spy = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).replace("/api/agentville/", "");
    if (init?.body) {
      writes.push([path, init.method, JSON.parse(String(init.body))]);
      if (!fault.failing) return Response.json(fault.answer ?? {});
      await fault.failing;
      return Response.json({ error: "disk is full" }, { status: 500 });
    }
    if (!(path in fixtures)) throw new Error(path);
    return Response.json(fixtures[path]);
  });
  return { fixtures, writes, fault, [Symbol.dispose]: () => spy.mockRestore() };
}

it("[parity:G1] [parity:G3] [parity:G4] [parity:G6] [parity:G9] shows accounts and waits for explicit actions", async () => {
  using state = engine();
  const { writes } = state;
  await using _screen = await render(<ProvidersDialog />);
  await page.getByRole("button", { name: "Providers" }).click();
  await vi.waitFor(() => {
    for (const name of [
      "Primary",
      "Secondary",
      "Hand-run",
      "Quota exhausted",
      "Automatic Gemini handoff is off",
    ])
      expect(document.body.textContent).toContain(name);
  });
  expect(writes).toEqual([]);
  await page.getByRole("button", { name: "Sign in again" }).click();
  await vi.waitFor(() =>
    expect(writes).toEqual([["accounts/add/start", "POST", { provider: "gemini" }]]),
  );
  document.querySelector("summary")!.click();
  await page.getByRole("button", { name: "Approve" }).click(LOOKED);
  await vi.waitFor(() => expect(writes[1]).toEqual(["handoffs/" + id + "/approve", "POST", {}]));
  await page.getByRole("combobox", { name: "Default provider" }).selectOptions("gemini");
  await vi.waitFor(() =>
    expect(writes[2]).toEqual([
      "providers/settings",
      "PUT",
      { defaultProvider: "gemini", providerOrder: ["gemini", "claude"] },
    ]),
  );
});

/** The first `done` of `total` have been approved. */
function ask(state: ReturnType<typeof engine>, total: number, done = 0) {
  const states = Array.from({ length: total }, (_, index) => ({
    id: String(index).padStart(16, "0"),
    ...(index < done ? { state: "started" } : { state: "planned", awaiting: "approval" }),
  }));
  const snapshot = replaySnapshot();
  const [agent] = snapshot.agents;
  state.fixtures.agents = {
    ...snapshot,
    agents: states.map((handoff, index) => ({
      ...agent,
      id: "agent-" + index,
      handoff: { ...handoff, toProvider: "gemini", toAgentId: null, at: total + done },
    })),
  };
  state.fixtures.handoffs = {
    handoffs: states.map((handoff, index) => ({
      ...handoff,
      episode: "claude-1",
      from: { name: "Builder " + index, provider: "claude" },
      to: { provider: "gemini" },
    })),
  };
}
const poll = () => act(() => vi.advanceTimersByTimeAsync(2100));

it("[parity:G9] handoffs that wait for an answer are counted, shown first and followed", async () => {
  using _timers = fakeTimers();
  using state = engine();
  localStorage.removeItem("agentville.handoffs.told");
  ask(state, 17);
  await using _screen = await render(
    <ToastProvider>
      <EngineNotices />
      <ProvidersDialog />
    </ToastProvider>,
  );
  await poll();
  const button = page.getByRole("button", { name: /^Providers/ });
  await expect.element(button).toHaveAccessibleName("Providers · 17 handoffs wait for your answer");
  await expect.element(button).toHaveTextContent("Providers17");

  await page.getByRole("button", { name: "Show" }).click();
  const dialog = page.getByRole("dialog", { name: "Providers and handoffs" });
  const rows = dialog.getByRole("group").getByRole("listitem");
  await expect.element(rows.nth(0)).toBeInViewport();
  expect(rows.elements()).toHaveLength(17);
  await expect.element(rows.nth(0)).toMatchTextContent("Waits for your answer");

  ask(state, 18, 1);
  await poll();
  await expect.element(rows.nth(0)).toMatchTextContent("Running");
  expect(rows.elements()).toHaveLength(18);
  await userEvent.keyboard("{Escape}");
  await expect.element(button).toHaveAccessibleName("Providers · 17 handoffs wait for your answer");
  ask(state, 18, 18);
  await poll();
  await expect.element(button).toHaveAccessibleName("Providers");
});

it("[parity:G9] the list unfolds when handoffs come while the dialog is open", async () => {
  using _timers = fakeTimers();
  using state = engine();
  ask(state, 0);
  await using _screen = await render(
    <>
      <EngineNotices />
      <ProvidersDialog />
    </>,
  );
  await page.getByRole("button", { name: "Providers" }).click();
  await expect.element(page.getByRole("button", { name: "Save limits" })).toBeInTheDocument();
  ask(state, 3);
  await poll();
  const rows = page
    .getByRole("dialog", { name: "Providers and handoffs" })
    .getByRole("group")
    .getByRole("listitem");
  await expect.element(rows.nth(0)).toBeVisible();
});

it("[parity:G4] [parity:G9] says when a provider is back, and what to do with a handoff that failed", async () => {
  using _timers = fakeTimers({ now: new Date(2030, 0, 1, 12) });
  using state = engine();
  const providers = state.fixtures.providers as { providers: Array<{ id: string }> };
  state.fixtures.providers = {
    ...providers,
    providers: providers.providers.map((provider) => ({
      ...provider,
      exhausted: provider.id === "claude" ? { until: new Date(2030, 0, 3, 7).getTime() } : null,
    })),
  };
  state.fixtures.handoffs = {
    handoffs: [
      {
        id,
        state: "failed",
        error: "start refused (400)",
        from: { name: "Builder", provider: "claude" },
        to: { provider: "gemini", agentId: "gemini:0123" },
      },
    ],
  };
  await using _screen = await render(<ProvidersDialog />);
  await page.getByRole("button", { name: "Providers" }).click();
  await expect.element(page.getByText(/^Quota exhausted until Thu,? 7:00\sAM$/)).toBeVisible();
  await page.getByText("Handoffs · 1").click();
  const row = page.getByRole("dialog").getByRole("listitem");
  await expect.element(row).toMatchTextContent("Builder (claude) → gemini");
  await expect.element(row).not.toMatchTextContent("gemini:0123");
  await expect
    .element(row)
    .toMatchTextContent(
      "The new agent didn't start. Retry, or dismiss it and go on with the old one.",
    );
});

it("[parity:G6] keeps numbers that are typed but not saved when another setting changes", async () => {
  using state = engine();
  const providers = state.fixtures.providers as { agentStarts: object };
  await using _screen = await render(<ProvidersDialog />);
  await page.getByRole("button", { name: "Providers" }).click();
  const minutes = page.getByRole("spinbutton", { name: "Wait for a reset under (minutes)" });
  const perHour = page.getByRole("spinbutton", { name: "Starts per hour" });
  await minutes.fill("12");
  await perHour.fill("3");
  // The engine keeps the change, and with it a depth set elsewhere.
  state.fixtures.providers = {
    ...providers,
    agentStarts: { ...providers.agentStarts, enabled: true, maxDepth: 2 },
  };
  const allow = page.getByRole("checkbox", { name: "Allow agents to start agents" });
  await allow.click();
  await expect.element(allow).toBeChecked();
  await expect.element(page.getByRole("spinbutton", { name: "Maximum depth" })).toHaveValue(2);
  await expect.element(minutes).toHaveValue(12);
  await expect.element(perHour).toHaveValue(3);
  await page.getByRole("button", { name: "Save limits" }).click();
  await vi.waitFor(() =>
    expect(state.writes.at(-1)).toEqual([
      "providers/settings",
      "PUT",
      { handoff: { minWaitMs: 720000 }, agentStarts: { perHour: 3, maxDepth: 2 } },
    ]),
  );
});

const button = (name: string) => page.getByRole("button", { name });
const select = (name: string) => page.getByRole("combobox", { name });
const number = (name: string) => page.getByRole("spinbutton", { name });
const allow = page.getByRole("checkbox", { name: "Allow agents to start agents" });

it.each<[string, boolean, () => Promise<unknown>, () => Locator, string, () => Promise<unknown>]>([
  [
    "the default provider",
    false,
    () => select("Default provider").selectOptions("gemini"),
    () => select("Default provider"),
    "Couldn't save: disk is full",
    () => expect.element(select("Default provider")).toHaveValue("claude"),
  ],
  [
    "what happens when one is out",
    false,
    () => select("Handoff when out").selectOptions("auto"),
    () => select("Handoff when out"),
    "Couldn't save: disk is full",
    () => expect.element(select("Handoff when out")).toHaveValue("off"),
  ],
  [
    "whether agents start agents",
    false,
    () => allow.click(),
    () => allow,
    "Couldn't save: disk is full",
    () => expect.element(allow).not.toBeChecked(),
  ],
  [
    "the limits",
    false,
    async () => {
      await number("Wait for a reset under (minutes)").fill("45");
      await number("Starts per hour").fill("7");
      await number("Maximum depth").fill("1");
      await button("Save limits").click();
    },
    () => button("Save limits"),
    "Couldn't save: disk is full",
    async () => {
      await expect.element(number("Wait for a reset under (minutes)")).toHaveValue(30);
      await expect.element(number("Starts per hour")).toHaveValue(20);
      await expect.element(number("Maximum depth")).toHaveValue(3);
    },
  ],
  [
    "a new sign-in",
    false,
    () => button("Sign in again").click(),
    () => button("Sign in again"),
    "Couldn't start adding: disk is full",
    () => expect.element(button("Sign in again")).toBeEnabled(),
  ],
  [
    "the end of a sign-in",
    true,
    () => button("Finish sign-in").click(),
    () => button("Finish sign-in"),
    "Couldn't finish adding: disk is full",
    () => expect.element(button("Finish sign-in")).toBeEnabled(),
  ],
  [
    "a sign-in to be given up",
    true,
    () => button("Cancel").click(),
    () => button("Cancel"),
    "Couldn't cancel: disk is full",
    () => expect.element(button("Finish sign-in")).toBeEnabled(),
  ],
  [
    "an answer to a handoff",
    false,
    async () => {
      await expect.element(page.getByText("Handoffs · 1")).toBeInTheDocument();
      document.querySelector("details")!.open = true;
      await button("Approve").click(LOOKED);
    },
    () => button("Approve"),
    "disk is full",
    () => expect.element(button("Approve")).toBeEnabled(),
  ],
])(
  "[parity:G6] a failed change of %s is told beside it, until one works",
  async (_, adding, change, control, message, expectUnchanged) => {
    await page.viewport(1024, 700);
    using state = engine();
    state.fixtures.accounts = {
      byProvider: {
        claude: { accounts: Array.from({ length: 24 }, (_, i) => ({ id: "c" + i, label: null })) },
        gemini: { adding, accounts: [{ id: "g", label: "Secondary" }] },
      },
    };
    await using _screen = await render(<ProvidersDialog />);
    await button("Providers").click();
    state.fault.failing = Promise.resolve();
    await change();
    const alert = page.getByRole("dialog").getByRole("alert");
    await expect.element(alert).toHaveTextContent(message);
    await expect.element(alert).toBeInViewport({ ratio: 1 });
    const gap =
      alert.element().getBoundingClientRect().top -
      control().element().getBoundingClientRect().bottom;
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(24);
    await expectUnchanged();
    state.fault.failing = undefined;
    const before = state.writes.length;
    await change();
    await vi.waitFor(() => expect(state.writes.length).toBe(before + 1));
    await expect.element(alert).not.toBeInTheDocument();
  },
);

/** The one handoff as the engine answers with it once it was put away, `error` and all. */
it.each([
  ["planned", "dismissed"],
  ["failed", "start refused (400)"],
])(
  "[parity:G9] a handoff that was %s is dismissed without an alert, though its record says %s",
  async (was, error) => {
    using state = engine();
    const { handoffs } = state.fixtures.handoffs as { handoffs: object[] };
    state.fixtures.handoffs = { handoffs: [{ ...handoffs[0], state: was }] };
    state.fault.answer = { ...handoffs[0], state: was, error, dismissed: true };
    await using _screen = await render(<ProvidersDialog />);
    await button("Providers").click();
    const list = page.getByText("Handoffs · 1");
    await list.click();
    const alerts: string[] = [];
    const watch = new MutationObserver(() => {
      const alert = document.querySelector('[role="dialog"] [role="alert"]');
      if (alert) alerts.push(alert.textContent);
    });
    watch.observe(document.body, { childList: true, subtree: true });
    state.fixtures.handoffs = { handoffs: [state.fault.answer] };
    await button("Dismiss").click(LOOKED);
    await expect.element(list).not.toBeInTheDocument();
    await expect.element(button("Save limits")).toBeEnabled();
    watch.disconnect();
    expect(alerts).toEqual([]);
    expect(state.writes).toEqual([["handoffs/" + id + "/dismiss", "POST", {}]]);
  },
);

it("[parity:G3] a sign-in that has begun without a terminal says so beside it", async () => {
  using state = engine();
  state.fault.answer = { opened: false, error: "agy CLI not found" };
  await using _screen = await render(<ProvidersDialog />);
  await button("Providers").click();
  await expect.element(button("Sign in again")).toBeInTheDocument();
  state.fixtures.accounts = {
    byProvider: { claude: { accounts: [] }, gemini: { adding: true, accounts: [] } },
  };
  await button("Sign in again").click();
  await expect.element(button("Finish sign-in")).toBeInTheDocument();
  await expect
    .element(page.getByRole("dialog").getByRole("alert"))
    .toHaveTextContent("agy CLI not found");
});

it("[parity:G6] a change that fails after the dialog was closed is told in a notice", async () => {
  using state = engine();
  const answer = Promise.withResolvers<void>();
  await using _screen = await render(
    <ToastProvider>
      <ProvidersDialog />
    </ToastProvider>,
  );
  await button("Providers").click();
  await expect.element(allow).toBeInTheDocument();
  state.fault.failing = answer.promise;
  await allow.click();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  answer.resolve();
  await expect.element(page.getByText("Couldn't save: disk is full")).toBeVisible();
});

it("[parity:G6] what can't be loaded is told at the top of the dialog", async () => {
  using state = engine();
  delete state.fixtures.accounts;
  await using _screen = await render(<ProvidersDialog />);
  await button("Providers").click();
  const alert = page.getByRole("dialog").getByRole("alert");
  await expect.element(alert).toHaveTextContent("accounts");
  await expect.element(select("Default provider")).toBeInTheDocument();
  expect(alert.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
    button("Refresh").element().getBoundingClientRect().top,
  );
});
