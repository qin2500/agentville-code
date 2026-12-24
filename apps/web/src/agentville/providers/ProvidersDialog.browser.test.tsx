import { page, userEvent } from "vite-plus/test/browser";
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
  const spy = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).replace("/api/agentville/", "");
    if (init?.body) {
      writes.push([path, init.method, JSON.parse(String(init.body))]);
      return Response.json({});
    }
    if (!(path in fixtures)) throw new Error(path);
    return Response.json(fixtures[path]);
  });
  return { fixtures, writes, [Symbol.dispose]: () => spy.mockRestore() };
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
