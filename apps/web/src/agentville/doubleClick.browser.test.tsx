/** Where a click replaces its own button by one that acts, a slow double click must not act twice. */
import { AGENTS_VISIBLE_POLL_MS } from "@t3tools/agentville-client";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { fakeTimers, render } from "../../test/render";
import { clickAt, middle, opened, passes, until, type Point } from "./clicks.fixture";
import Fleet from "./fleet/Fleet";
import { GatewayHost } from "./gateway/GatewayHost";
import { incoming, mockEngine, outgoing, START } from "./gateway/mockEngine.fixture";
import { usePopup } from "./gateway/popup";
import { GatewaySettings } from "./gateway/Settings";
import { HandoffList } from "./handoffs/HandoffList";
import { useLaunch } from "./launch/actions";
import LaunchDialog from "./launch/LaunchDialog";
import { replaySnapshot } from "./village/replay.fixture";
import { villageStore } from "./village/store";
import { TownConflict } from "./worlds/town";
import "../index.css";

const GAPS = [0, 250, 300, 450];
const button = (name: string | RegExp) => page.getByRole("button", { name }).first();

/** The pop-up stands on the window's bottom edge: when the last message goes, the one above slides
 * down to its place. */
async function gateway(mail: Parameters<typeof mockEngine>[0]) {
  await page.viewport(1000, 1300);
  // Stores outlive a test's page.
  usePopup.setState({ decided: [], collapsed: false, settings: false });
  const engine = mockEngine(mail);
  const screen = await render(<GatewayHost />);
  await expect.element(page.getByRole("dialog").first()).toBeVisible();
  // They show once the browser has told that the text is in view.
  await until(() => sends().length === cards());
  await passes(600);
  return {
    ...engine,
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      engine[Symbol.dispose]();
    },
  };
}
const cards = () => page.getByRole("dialog").elements().length;
const sends = () =>
  page.getByRole("button", { name: /^(Approve and send|Send to agent)$/ }).elements();
/** The last message went out by itself: the next answer comes without it. */
async function gone({ state }: ReturnType<typeof mockEngine>) {
  state.outbox = state.outbox.slice(0, 1);
  // In small steps: what is timed after this starts when the message goes, not up to a poll later.
  for (let waited = 0; cards() > 1 && waited <= AGENTS_VISIBLE_POLL_MS; waited += 20)
    await passes(20);
  expect(cards()).toBe(1);
}

describe("messages that wait for a decision", () => {
  describe.each([
    ["Approve and send", "approve", () => ({ outbox: ["a", "b"].map((id) => outgoing(id, 900)) })],
    ["Reject", "reject", () => ({ outbox: ["a", "b"].map((id) => outgoing(id, 900)) })],
    ["Send to agent", "send", () => ({ awaiting: ["a", "b"].map(incoming) })],
    ["Keep", "keep", () => ({ awaiting: ["a", "b"].map(incoming) })],
  ] as const)("%s", (name, decision, mail) => {
    it.each(GAPS)(
      "[parity:H4] finding M7: a second click after %i ms leaves the next message alone",
      async (gap) => {
        await using engine = await gateway(mail());
        const at = press(page.getByRole("button", { name }).last().element());
        await until(() => cards() === 1);
        await passes(gap);
        expect(clickAt(at, 2)?.textContent).toBe(name);
        await passes(100);
        expect(engine.decisions).toEqual([decision + " b"]);
      },
    );
  });

  it.each([
    [0, false],
    [250, false],
    [300, false],
    [450, false],
    [600, true],
  ])(
    "[parity:H4] a single click %i ms after the message there went out by itself counts: %s",
    async (gap, counts) => {
      await using engine = await gateway({
        outbox: ["a", "b"].map((id) => outgoing(id, 900)),
      });
      const at = middle(page.getByRole("button", { name: "Approve and send" }).last().element());
      await gone(engine);
      await passes(gap);
      expect(clickAt(at)?.textContent).toBe("Approve and send");
      await passes(0);
      expect(engine.decisions).toEqual(counts ? ["approve a"] : []);
    },
  );

  it.each(GAPS)(
    "[parity:H4] a second click %i ms after Hold does not reject the message",
    async (gap) => {
      await using engine = await gateway({ outbox: [outgoing("a", 900)] });
      const at = middle(button("Hold").element());
      const reject = middle(button("Reject").element());
      clickAt(at);
      await expect.element(page.getByText("Held: waits for you")).toBeVisible();
      await passes(gap);
      clickAt(at, 2);
      clickAt(at);
      await passes(0);
      expect(engine.decisions).toEqual(["hold a"]);
      // Reject has not moved, so it works at once.
      expect(clickAt(reject)?.textContent).toBe("Reject");
      await passes(0);
      expect(engine.decisions).toEqual(["hold a", "reject a"]);
    },
  );

  it("[parity:H4] Hold works at once, but not as the second click on the message before it", async () => {
    await using engine = await gateway({
      outbox: ["a", "b"].map((id) => outgoing(id, 900)),
    });
    const at = middle(page.getByRole("button", { name: "Hold" }).last().element());
    await gone(engine);
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    expect(clickAt(at, 2)?.textContent).toBe("Hold");
    await passes(0);
    expect(engine.decisions).toEqual([]);
    clickAt(at);
    await passes(0);
    expect(engine.decisions).toEqual(["hold a"]);
  });

  it("[parity:H4] Enter held down decides one message", async () => {
    await using engine = await gateway({ outbox: ["a", "b"].map((id) => outgoing(id, 900)) });
    (button("Approve and send").element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter>20}");
    await vi.waitFor(() => expect(cards()).toBe(1));
    await userEvent.keyboard("{Enter>5}");
    expect(engine.decisions).toEqual(["approve a"]);
  });
});

/** Everything the engine is asked to do, with answers for each. */
function engine() {
  const timers = fakeTimers({ now: START });
  const base = replaySnapshot();
  const agents = Array.from({ length: 18 }, (_, i) => ({
    ...base.agents[0]!,
    id: "agent-" + i,
    name: "Agent " + i,
    owner: "engine",
    t3: null,
    harness: "claude-code",
    kind: "job",
    role: "solo",
    jobId: "deadbee" + i.toString(16),
    messageWhy: "",
  }));
  const fleet = {
    mode: "send",
    blocked: "",
    last: null,
    pending: null,
    restore: { lost: 1, sessions: 0, boot: 10, at: 1, dismissed: false },
  };
  let routes: object[] = ["one", "two"].map((id) => ({
    id,
    agentId: "lead",
    agentName: id,
    about: id,
  }));
  const gateway = {
    configured: true,
    name: "Example",
    unread: 0,
    pending: 0,
    awaiting: [],
    outbox: [],
    recent: [],
    agents: [],
  };
  const acted: string[] = [];
  const request = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).replace("/api/agentville/", "");
    const body = JSON.parse(String(init?.body ?? "{}"));
    const common = {
      text: body.text,
      sent: `<cross-session-message from-name="Agentville">\n${body.text}\n</cross-session-message>`,
      confirm: "ok",
      blocked: "",
    };
    switch (path) {
      case "agents":
        return Response.json({ ...base, agents, fleet, gateway });
      case "restore":
        return Response.json({
          crashBoot: 10,
          boot: 10,
          jobs: [{ id: "lost", name: "Lost" }],
          sessions: [],
          codex: [],
          excluded: {},
        });
      case "restore/preview":
        return Response.json({
          confirm: "ok",
          jobs: [{ id: "lost", name: "Lost", command: "restart", fallback: {} }],
        });
      case "broadcast/preview":
        return Response.json({
          ...common,
          recipients: body.ids.map((id: string) => ({ id, name: id })),
        });
      case "act/preview":
        return Response.json({ ...common, command: "claude stop", cwd: "/", provider: "claude" });
      case "gateway/status":
        return Response.json({ live: true, unread: 0, autoMinutes: 5, autoSendSeconds: 15 });
      case "gateway/outbox":
        return Response.json({ items: [] });
      case "gateway/routes":
        if (!init?.body) return Response.json({ routes });
        acted.push("routes " + body.routes.length);
        routes = body.routes;
        return Response.json({ routes });
      case "broadcast/send":
      case "restore/run":
      case "act/run":
        acted.push(path);
        return Response.json({ ok: true, results: [], messages: [] });
      default:
        return Response.json({ error: "Not in this test: " + path }, { status: 404 });
    }
  });
  return {
    acted,
    agents,
    [Symbol.dispose]() {
      request.mockRestore();
      timers[Symbol.dispose]();
    },
  };
}

/** Clicks what the person sees, so it is scrolled to first. */
function press(element: Element, detail = 1) {
  element.scrollIntoView({ block: "nearest" });
  const at = middle(element);
  expect(clickAt(at, detail)).toBe(element);
  return at;
}
const enabled = (name: string | RegExp) => () =>
  button(name)
    .elements()
    .some((element) => element.matches(":enabled"));
/** The second click lands on `name`, wherever that button came up. */
async function secondClick(name: string | RegExp, gap: number, detail: number) {
  await until(enabled(name));
  await passes(gap);
  press(button(name).element(), detail);
  await passes(100);
}

/** A handoff that moved on puts its next action where the last one was. */
it.each(GAPS)(
  "[parity:G9] a second click %i ms after Approve does not undo the handoff",
  async (gap) => {
    using _timers = fakeTimers();
    const run = vi.fn();
    const list = (state: string) => (
      <HandoffList
        records={[{ id: "0".repeat(16), state, from: { provider: "a" }, to: { provider: "b" } }]}
        run={run}
      />
    );
    await using screen = await render(list("planned"));
    document.querySelector("details")!.open = true;
    await passes(600);
    const at = press(button("Approve").element());
    await screen.rerender(list("started"));
    await until(enabled("Undo"));
    await passes(gap);
    expect(clickAt(at, 2)?.textContent).toBe("Undo");
    clickAt(at);
    expect(run).toHaveBeenCalledTimes(1);
  },
);

it.each([...GAPS, 600])(
  "[parity:C18] a click %i ms after the question about another window's town came up",
  async (gap) => {
    using _timers = fakeTimers();
    const sync = { adopt: vi.fn(), keep: vi.fn(async () => true) };
    await using _screen = await render(
      <TownConflict sync={sync as never} beforeKeep={() => undefined} />,
    );
    await passes(gap);
    press(button("Use the other town").element());
    press(button("Keep this town").element());
    const calls = gap === 600 ? 1 : 0;
    expect(sync.adopt).toHaveBeenCalledTimes(calls);
    expect(sync.keep).toHaveBeenCalledTimes(calls);
  },
);

describe.each([
  ["a double click", 2],
  ["a click", 1],
])("the button that acts takes no second click: %s", (_, detail) => {
  it.each(GAPS)(
    "[parity:B17] finding M21: %i ms after Review, 18 agents get nothing",
    async (gap) => {
      using asked = engine();
      await page.viewport(1280, 900);
      await using _screen = await render(<Fleet />);
      await button("Message agents…").click();
      await expect.element(page.getByText("18 agents will get it")).toBeVisible();
      await page.getByRole("textbox").fill("Line\n".repeat(8));
      await passes(600);
      await opened();
      const at = press(button("Review").element());
      await until(enabled("Send to 18 agents"));
      await passes(gap);
      expect(clickAt(at, detail)?.textContent).toBe("Send to 18 agents");
      await passes(100);
      expect(asked.acted).toEqual([]);
      await secondClick("Send to 18 agents", 600, 1);
      expect(asked.acted).toEqual(["broadcast/send"]);
    },
  );

  it.each(GAPS)("[parity:B19] %i ms after Review, no job restarts", async (gap) => {
    using asked = engine();
    await using _screen = await render(<Fleet />);
    await button(/^Fleet/).click();
    await button(/^Restore after crash/).click();
    await expect.element(button(/^Review/)).toBeEnabled();
    press(button(/^Review/).element());
    await secondClick(/^Restart/, gap, detail);
    expect(asked.acted).toEqual([]);
    await secondClick(/^Restart/, 600, 1);
    expect(asked.acted).toEqual(["restore/run"]);
  });

  it.each(GAPS)("[parity:B3] %i ms after the question comes up, no job stops", async (gap) => {
    using asked = engine();
    const stop = () =>
      useLaunch.setState({ request: { kind: "stop", agent: asked.agents[0] as never } });
    await using _screen = await render(
      <>
        <button onClick={stop}>Menu item</button>
        <LaunchDialog />
      </>,
    );
    await vi.waitFor(() => expect(villageStore.getState()).toBeTruthy());
    press(button("Menu item").element());
    await secondClick("Stop job", gap, detail);
    expect(asked.acted).toEqual([]);
    await secondClick("Stop job", 600, 1);
    expect(asked.acted).toEqual(["act/run"]);
    useLaunch.setState({ request: null });
  });

  it.each(GAPS)("[parity:B3] %i ms after Stop job, the message about it stays", async (gap) => {
    using asked = engine();
    await using _screen = await render(<LaunchDialog />);
    useLaunch.setState({ request: { kind: "stop", agent: asked.agents[0] as never } });
    await until(enabled("Stop job"));
    await passes(600);
    press(button("Stop job").element());
    await secondClick("Done", gap, detail);
    expect(useLaunch.getState().request).not.toBeNull();
    await secondClick("Done", 600, 1);
    expect(useLaunch.getState().request).toBeNull();
  });

  it.each(GAPS)("[parity:H3] %i ms after removing a route, the next one stays", async (gap) => {
    using asked = engine();
    await using _screen = await render(<GatewaySettings />);
    await expect.element(page.getByRole("button", { name: "Remove" }).nth(1)).toBeVisible();
    await passes(600);
    const at: Point = middle(button("Remove").element());
    clickAt(at);
    await until(() => page.getByRole("button", { name: "Remove" }).elements().length === 1);
    await until(enabled("Remove"));
    await passes(gap);
    expect(clickAt(at, detail)?.textContent).toBe("Remove");
    await passes(100);
    expect(asked.acted).toEqual(["routes 1"]);
  });
});
