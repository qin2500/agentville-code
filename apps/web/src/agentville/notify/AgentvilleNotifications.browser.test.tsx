// The legacy `e2e/notify-ui.spec.mjs` on a fixture: title, dot, desktop notification, clear on open.
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";

import { render, stubGlobal } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { getClientSettings, updateClientSettings } from "../../hooks/useSettings";
import { MuxStage } from "../mux/MuxStage";
import {
  closeAgentTerminal,
  focusPane,
  openAgentTerminal,
  resetMux,
  splitPane,
} from "../mux/store";
import { AgentvillePanel } from "../panel/AgentvillePanel";
import { usePanelStore } from "../panel/panelStore";
import { configureTerminals, resetTerminals } from "../terminal/registry";
import { createFakeEngine } from "../terminal/testing/fakeEngine";
import { replaySnapshot } from "../village/replay.fixture";
import { AgentvilleNotifications } from "./AgentvilleNotifications";
import { openAgentNotice, useNoticeStore } from "./noticeStore";
import { useNotifyPrefs } from "./prefs";
import { hideAgent } from "./hideUndo";
import { showAgentvilleToast } from "./toast";

it("shows a pushed notice, clears it on open and raises a desktop notification", async () => {
  const payload = replaySnapshot();
  const agent = {
    ...payload.agents[0]!,
    id: "claude-code:n",
    harness: "claude-code",
    owner: undefined,
    notice: { message: "Deploy finished", title: "Deploy finished", at: 1, count: 2 },
  };
  payload.agents = [agent] as unknown as typeof payload.agents;
  const sent: { title: string; tag: string | undefined }[] = [];
  const shown: Notification[] = [];
  class FakeNotification extends EventTarget {
    static permission = "granted";
    constructor(title: string, options?: NotificationOptions) {
      super();
      sent.push({ title, tag: options?.tag });
      shown.push(this as unknown as Notification);
    }
    close() {}
  }
  using _notification = stubGlobal("Notification", FakeNotification);
  useNotifyPrefs.getState().set({ click: true });
  const clears: unknown[] = [];
  const original = window.fetch.bind(window);
  using _fetch = vi.spyOn(window, "fetch").mockImplementation((url, options) => {
    if (String(url) === "/api/agentville/agents") return Promise.resolve(Response.json(payload));
    if (String(url) === "/api/agentville/notify/clear") {
      clears.push(JSON.parse(String(options?.body)));
      return Promise.resolve(Response.json({ ok: true }));
    }
    return original(url, options);
  });
  const root = createRootRoute({ component: AgentvilleNotifications });
  const router = createRouter({ routeTree: root, history: createMemoryHistory() });
  await router.load();
  const title = document.title;
  {
    await using _screen = await render(<RouterProvider router={router} />, { router: false });
    await vi.waitFor(() => expect(document.title).toBe(`(\u2709 1) ${title}`));
    // A rewrite of the title, as T3 does when a thread opens, keeps the prefix.
    document.title = "Other";
    await vi.waitFor(() => expect(document.title).toBe("(\u2709 1) Other"));
    expect(sent).toEqual([]);

    payload.agents = [
      { ...agent, bucket: "stalled", prompt: "permission" },
    ] as unknown as typeof payload.agents;
    payload.counts = { ...payload.counts, stalled: 1, prompts: 1 };
    await vi.waitFor(
      () =>
        expect(sent).toEqual([{ title: "Replay needs a click", tag: "va-prompt:claude-code:n" }]),
      { timeout: 5000 },
    );
    await vi.waitFor(() =>
      expect(document.querySelector("link[data-agentville-dot=prompt]")).toBeTruthy(),
    );

    // A click on it opens the agent, also in a village that is already on screen.
    shown[0]!.dispatchEvent(new Event("click"));
    expect(usePanelStore.getState().selectedId).toBe(agent.id);
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/village"));
    expect(router.state.location.hash).toBe("agent=" + encodeURIComponent(agent.id));
    openAgentNotice(agent.id);
    await vi.waitFor(() => expect(document.title).toBe("(1 to click) Other"));
    expect(clears).toEqual([{ id: agent.id }]);
    expect(useNoticeStore.getState().held?.notice.message).toBe("Deploy finished");
  }
  expect(document.title).toBe("Other");
  expect(document.querySelector("link[data-agentville-dot]")).toBeNull();
  document.title = title;
});

it("keeps the in-app notice for a T3 thread and skips only its OS notification", async () => {
  const payload = replaySnapshot();
  const agent = {
    ...payload.agents[0]!,
    notice: { message: "Review ready", title: "", at: 2, count: 1 },
  };
  payload.agents = [agent] as unknown as typeof payload.agents;
  const sent: string[] = [];
  class FakeNotification extends EventTarget {
    static permission = "granted";
    constructor(title: string) {
      super();
      sent.push(title);
    }
    close() {}
  }
  using _notification = stubGlobal("Notification", FakeNotification);
  const before = getClientSettings().notificationMode;
  await updateClientSettings({ notificationMode: "notifications" });
  useNotifyPrefs.getState().set({ click: true });
  const original = window.fetch.bind(window);
  using _fetch = vi.spyOn(window, "fetch").mockImplementation((url, options) => {
    if (String(url) === "/api/agentville/agents") return Promise.resolve(Response.json(payload));
    if (String(url) === "/api/agentville/notify/clear")
      return Promise.resolve(Response.json({ ok: true }));
    return original(url, options);
  });
  const root = createRootRoute({ component: AgentvilleNotifications });
  const router = createRouter({ routeTree: root, history: createMemoryHistory() });
  await router.load();
  await using _screen = await render(<RouterProvider router={router} />, { router: false });
  await vi.waitFor(() => expect(document.title).toMatch(/^\(\u2709 1\) /), { timeout: 5000 });

  payload.agents = [
    { ...agent, bucket: "stalled", prompt: "permission" },
  ] as unknown as typeof payload.agents;
  payload.counts = { ...payload.counts, stalled: 1, prompts: 1 };
  await vi.waitFor(
    () => expect(document.querySelector("link[data-agentville-dot=prompt]")).toBeTruthy(),
    { timeout: 5000 },
  );
  expect(sent).toEqual([]);

  // Opening its terminal opens the agent, which clears the notice.
  openAgentTerminal(agent.id);
  await vi.waitFor(() => expect(useNoticeStore.getState().held?.id).toBe(agent.id));
  closeAgentTerminal();
  await updateClientSettings({ notificationMode: before });
});

it("clears a split pane's notice when its terminal opens or its pane gets focus", async () => {
  const payload = replaySnapshot();
  const base = { ...payload.agents[0]!, harness: "claude-code", owner: undefined };
  const notice = (at: number) => ({ message: "Ready", title: "Ready", at, count: 1 });
  const first = { ...base, id: "claude-code:a", notice: notice(10) };
  const second = { ...base, id: "claude-code:b", notice: null };
  payload.agents = [first, second] as unknown as typeof payload.agents;
  const clears: unknown[] = [];
  const original = window.fetch.bind(window);
  using _fetch = vi.spyOn(window, "fetch").mockImplementation((url, options) => {
    if (String(url) === "/api/agentville/agents") return Promise.resolve(Response.json(payload));
    if (String(url) === "/api/agentville/notify/clear") {
      clears.push(JSON.parse(String(options?.body)));
      return Promise.resolve(Response.json({ ok: true }));
    }
    return original(url, options);
  });
  const root = createRootRoute({ component: AgentvilleNotifications });
  const router = createRouter({ routeTree: root, history: createMemoryHistory() });
  await router.load();
  await using _screen = await render(<RouterProvider router={router} />, { router: false });
  await vi.waitFor(() => expect(document.title).toMatch(/^\(\u2709 1\) /), { timeout: 5000 });

  openAgentTerminal(first.id);
  await vi.waitFor(() => expect(clears).toEqual([{ id: first.id }]));

  // The second agent shares the screen; focus goes back to the first before its notice arrives.
  expect(splitPane(second.id, first.id, "right")).toBe(true);
  focusPane(first.id);
  payload.agents = [
    { ...first, notice: null },
    { ...second, notice: notice(11) },
  ] as unknown as typeof payload.agents;
  await vi.waitFor(() => expect(document.title).toMatch(/^\(\u2709 1\) /), { timeout: 5000 });
  expect(clears).toEqual([{ id: first.id }]);

  focusPane(second.id);
  await vi.waitFor(() => expect(clears).toEqual([{ id: first.id }, { id: second.id }]));
  closeAgentTerminal();
});

it("[parity:E4] finding M115: a notice for the agent in whose terminal somebody types counts as read", async () => {
  const payload = replaySnapshot();
  const base = { ...payload.agents[0]!, harness: "claude-code", owner: undefined };
  const names = ["claude-code:typed", "claude-code:beside"] as const;
  const [typed, beside] = names;
  const notices: Record<string, number | undefined> = {};
  const clears: string[] = [];
  const agents = () =>
    names.map((id) => {
      const at = notices[id];
      const notice = at ? { message: `Ready ${at}`, title: "Ready", at, count: 1 } : null;
      return { ...base, id, notice };
    }) as unknown as typeof payload.agents;
  const original = window.fetch.bind(window);
  using _fetch = vi.spyOn(window, "fetch").mockImplementation((url, options) => {
    if (String(url) === "/api/agentville/agents")
      return Promise.resolve(Response.json({ ...payload, agents: agents() }));
    if (String(url) === "/api/agentville/notify/clear") {
      const { id } = JSON.parse(String(options?.body));
      clears.push(id);
      delete notices[id];
      return Promise.resolve(Response.json({ ok: true }));
    }
    return original(url, options);
  });
  configureTerminals({ transport: createFakeEngine().transport });
  using _terminals = {
    [Symbol.dispose]: () => {
      resetMux();
      resetTerminals();
    },
  };
  let atWindow = true;
  using _focus = vi.spyOn(document, "hasFocus").mockImplementation(() => atWindow);
  const root = createRootRoute({
    component: () => (
      <div style={{ display: "flex", flexDirection: "column", width: 900, height: 500 }}>
        <AgentvilleNotifications />
        <input aria-label="Elsewhere" />
        <MuxStage />
        <AgentvillePanel />
      </div>
    ),
  });
  const router = createRouter({ routeTree: root, history: createMemoryHistory() });
  await router.load();
  await using screen = await render(<RouterProvider router={router} />, { router: false });
  const told = (count: number) =>
    vi.waitFor(
      () => expect(/^\(\u2709 (\d)\) /.exec(document.title)?.[1] ?? "0").toBe(String(count)),
      { timeout: 5000 },
    );
  const keyboardIn = () => document.activeElement?.closest("[data-mux-pane]");
  openAgentTerminal(beside);
  expect(splitPane(typed, beside, "right")).toBe(true);
  await vi.waitFor(() => expect(keyboardIn()?.getAttribute("data-mux-pane")).toBe(typed), {
    timeout: 5000,
  });
  const terminal = document.activeElement as HTMLElement;

  // The one beside it is on screen too, but nobody is in it.
  notices[beside] = 1;
  await told(1);
  expect(clears).toEqual([]);
  notices[typed] = 2;
  await vi.waitFor(() => expect(clears).toEqual([typed]), { timeout: 5000 });
  await told(1);
  // Nobody chose its row, but it says what was read, while the terminal is open.
  const row = document.querySelector(`[data-av-row]:has(+ [data-agent-menu="${typed}"])`);
  await vi.waitFor(() => expect(row?.textContent).toContain("Notice: Ready 2"));

  // Open, with the keyboard elsewhere on the page: it is news until somebody comes back to it.
  await screen.getByRole("textbox", { name: "Elsewhere" }).click();
  notices[typed] = 3;
  await told(2);
  expect(clears).toEqual([typed]);
  terminal.focus();
  await vi.waitFor(() => expect(clears).toEqual([typed, typed]));
  await told(1);

  // And with the keyboard there, but in another window.
  atWindow = false;
  notices[typed] = 4;
  await told(2);
  expect(clears).toEqual([typed, typed]);
  atWindow = true;
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(clears).toEqual([typed, typed, typed]));
  await told(1);
  expect(notices[beside]).toBe(1);
});

it("[parity:E5] hiding an agent offers Undo, which shows it again", async () => {
  const patches: unknown[] = [];
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url, options) => {
    expect(String(url)).toBe("/api/agentville/overrides/claude-code%3Aa");
    patches.push(JSON.parse(String(options?.body)));
    return Response.json({ ok: true });
  });
  await using screen = await render(
    <ToastProvider>
      <span />
    </ToastProvider>,
  );
  await hideAgent({ id: "claude-code:a", name: "Orchid" });
  await expect
    .element(screen.getByText("Orchid hidden. Find it under “1 hidden” at the top of the list."))
    .toBeVisible();
  await screen.getByRole("button", { name: "Undo" }).click();
  await vi.waitFor(() => expect(patches).toEqual([{ hidden: true }, { hidden: false }]));
});

it("[parity:E5] runs a toast's action once", async () => {
  const run = vi.fn();
  await using screen = await render(
    <ToastProvider>
      <span />
    </ToastProvider>,
  );
  showAgentvilleToast("Agent hidden", { label: "Undo", run });
  await screen.getByRole("button", { name: "Undo" }).click();
  expect(run).toHaveBeenCalledOnce();
});
