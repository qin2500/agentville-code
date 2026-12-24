/** Ports legacy `ctxmenu.js` (PR chips, star, colour row) and the `main.js` keyboard. */
import type { Agent } from "@t3tools/agentville-client";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { BrowserPanel } from "../browser/BrowserPanel";
import { useBrowser } from "../browser/browserStore";
import { closeAgentTerminal, useMux } from "../mux/store";
import { AgentvillePanel } from "../panel/AgentvillePanel";
import { inTheme, lowestContrast } from "../panel/contrast.fixture";
import {
  createMockAgentsStore,
  FIXTURE_NOW,
  makeAgent,
  makeSnapshot,
  resetPanelState,
} from "../panel/fixtures";
import { AgentsStoreContext, usePanelStore } from "../panel/panelStore";
import { villageStore } from "../village/store";
import { AgentMenu } from "./AgentMenu";
import { openAgentMenu, openAgentSheet } from "./events";
import "../../index.css";

const url = "https://github.com/example/demo/pull/";
const agents = [
  makeAgent({
    id: "prs",
    name: "Reviewer",
    bucket: "stalled",
    prs: [
      {
        id: "1",
        href: `${url}1`,
        state: "open",
        checks: { passed: 2, failed: 1, pending: 0 },
        review: "changes",
      },
      {
        id: "2",
        href: `${url}2`,
        state: "open",
        checks: { passed: 0, failed: 0, pending: 3 },
        review: "required",
      },
      { id: "3", href: `${url}3`, state: "merged", review: "approved" },
      { id: "4", href: "javascript:alert(1)", state: "closed" },
    ],
  }),
  makeAgent({ id: "kept", name: "Kept", important: true, live: false, bucket: "resting" }),
  makeAgent({ id: "idle", name: "Idle", bucket: "resting", live: false }),
];

async function renderPanel(list: ReadonlyArray<Agent> = agents, { keepHash = false } = {}) {
  const snapshot = makeSnapshot(list, {
    term: { available: true, running: [], plain: [] },
    open: { terminal: "kitty" },
  });
  const store = createMockAgentsStore({ snapshot, error: null, updatedAt: FIXTURE_NOW });
  const spy = vi.spyOn(villageStore, "getState").mockReturnValue(store.getState());
  useBrowser.setState(useBrowser.getInitialState(), true);
  const screen = await render(
    <AgentsStoreContext value={store}>
      <div className="flex h-screen">
        <AgentvillePanel />
        <AgentMenu />
        <BrowserPanel covered={false} />
      </div>
    </AgentsStoreContext>,
    { router: false },
  );
  return {
    container: screen.container,
    async [Symbol.asyncDispose]() {
      await screen.unmount();
      spy.mockRestore();
      closeAgentTerminal();
      if (!keepHash) history.replaceState(null, "", location.pathname + location.search);
    },
  };
}

const row = (container: Element, id: string) =>
  container.querySelector<HTMLElement>(`[data-av-row][data-id="${id}"]`);
const menu = () => document.querySelector<HTMLDialogElement>("dialog[data-av-menu]")!;
const onScreen = () => (useMux.getState().open ? useMux.getState().focus : null);

describe("agent menu", () => {
  it("[parity:A10] shows each PR's state, checks and review, and links only web addresses", async () => {
    resetPanelState("docked");
    await using _screen = await renderPanel();
    openAgentMenu("prs", { x: 10, y: 10 });
    await vi.waitFor(() => expect(menu()?.querySelectorAll("[data-av-pr]")).toHaveLength(4));
    const chips = [...menu().querySelectorAll<HTMLElement>("[data-av-pr]")];
    expect(chips.map((c) => c.title)).toEqual([
      "Open PR #1 (Open, 1 check failing, Changes requested) in a new tab",
      "Open PR #2 (Open, checks running, Review required) in a new tab",
      "Open PR #3 (Merged, Approved) in a new tab",
      "PR #4 (Closed)",
    ]);
    expect(chips.map((c) => c.tagName)).toEqual(["A", "A", "A", "SPAN"]);
    const colorOf = (i: number) => getComputedStyle(chips[i]!).color;
    // Failing checks, open and merged each look different.
    expect(new Set([colorOf(0), colorOf(1), colorOf(2)]).size).toBe(3);
  });

  it("[parity:D5] opens above a pointer near the bottom, and shows every item where they fit", async () => {
    resetPanelState("docked");
    const [width, height] = [innerWidth, innerHeight];
    await using _size = {
      [Symbol.asyncDispose]: () => page.viewport(width, height),
    };
    await page.viewport(1200, 1300);
    await using _screen = await renderPanel();
    openAgentMenu("prs", { x: 300, y: 1200 });
    await vi.waitFor(() => expect(menu()?.querySelector('[data-cm="hide"]')).toBeTruthy());
    const box = () => menu().getBoundingClientRect();
    expect(box().bottom).toBeLessThanOrEqual(1200);
    expect(menu().scrollHeight).toBeLessThanOrEqual(menu().clientHeight);

    await page.viewport(1200, 420);
    openAgentMenu("kept", { x: 300, y: 200 });
    await vi.waitFor(() => expect(menu().getAttribute("aria-label")).toBe("Kept"));
    await vi.waitFor(() => expect(box().top).toBe(8));
    expect(box().bottom).toBeLessThanOrEqual(412);
  });

  it.each([
    { surface: "menu", width: 1440 },
    { surface: "sheet", width: 1440 },
    { surface: "menu", width: 800 },
  ])(
    "[parity:A10] finding V30: a chip in the $surface opens its page in view at $width px, not behind it",
    async ({ surface, width }) => {
      await page.viewport(width, 900);
      resetPanelState("docked");
      const href = `${location.origin}/favicon.ico`;
      await using screen = await renderPanel([
        makeAgent({ id: "local", prs: [{ id: "5", href, state: "open" }] }),
      ]);
      const opener = row(screen.container, "local")!;
      opener.focus();
      if (surface === "menu") openAgentMenu("local", { x: 10, y: 10 });
      else openAgentSheet("local");
      await vi.waitFor(() => expect(menu()?.querySelector("[data-av-pr]")).toBeTruthy());
      await userEvent.click(menu().querySelector("[data-av-pr]")!);
      await vi.waitFor(() =>
        expect(document.querySelector<HTMLIFrameElement>("aside iframe")?.src).toBe(href),
      );
      await vi.waitFor(() => expect(menu()).toBeNull());
      // At 800 px the list has given way to the page: the button that brings it back has the focus.
      const back = () => document.querySelector("#btn-expand");
      await vi.waitFor(() => expect(document.activeElement).toBe(width === 800 ? back() : opener));
    },
  );

  it.each(["light", "dark"] as const)(
    "[parity:A10] finding V30: every PR chip is readable in the %s theme",
    async (theme) => {
      resetPanelState("docked");
      using _theme = inTheme(theme);
      await using _screen = await renderPanel();
      openAgentMenu("prs", { x: 10, y: 10 });
      await vi.waitFor(() => expect(menu()?.querySelectorAll("[data-av-pr]")).toHaveLength(4));
      for (const chip of menu().querySelectorAll("[data-av-pr]")) {
        const { ratio, text } = await lowestContrast(chip);
        expect(ratio, text!).toBeGreaterThan(4.5);
      }
    },
  );

  it("[parity:D7] picks a swatch without closing: arrows move, Enter picks, the header tints", async () => {
    resetPanelState("docked");
    const bodies: unknown[] = [];
    using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (_url, init) => {
      if (init?.method === "PATCH") bodies.push(JSON.parse(String(init.body)));
      return Response.json({});
    });
    await using _screen = await renderPanel();
    openAgentMenu("kept", { x: 10, y: 10 });
    const radios = () => [...menu().querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    await vi.waitFor(() => expect(radios()).toHaveLength(9));
    expect(radios().map((r) => r.getAttribute("aria-label"))).toEqual([
      "None",
      "Red",
      "Orange",
      "Yellow",
      "Green",
      "Cyan",
      "Blue",
      "Purple",
      "Pink",
    ]);
    // The actions load after the swatches, and then take the focus.
    await vi.waitFor(() => expect((document.activeElement as HTMLElement).dataset.cm).toBe("term"));
    radios()[0]!.focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(document.activeElement).toBe(radios()[2]);
    expect(bodies).toEqual([]);
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(bodies).toEqual([{ color: "orange" }]));
    expect(menu().open).toBe(true);
    expect(radios()[2]!.getAttribute("aria-checked")).toBe("true");
    expect(menu().style.borderColor).toBe("rgb(245, 135, 58)");
    // The colour row is one stop on the way down and back up, on the swatch the arrows reached.
    await userEvent.keyboard("{ArrowRight}{ArrowDown}");
    expect((document.activeElement as HTMLElement).dataset.cm).toBe("important");
    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(radios()[3]);
  });

  it("[parity:D7] washes coloured rows and tree nodes from the right", async () => {
    resetPanelState("docked");
    await using screen = await renderPanel([
      makeAgent({ id: "red", color: "red" }),
      makeAgent({ id: "plain" }),
    ]);
    const wash = (element: Element) => getComputedStyle(element, "::after").backgroundImage;
    await vi.waitFor(() => expect(row(screen.container, "red")).toBeTruthy());
    expect(wash(row(screen.container, "red")!)).toContain("linear-gradient");
    expect(wash(row(screen.container, "plain")!)).toBe("none");
    await userEvent.keyboard("v");
    const node = (id: string) =>
      screen.container.querySelector(`[data-av-tnode][data-agent-id="${id}"]`)!;
    await vi.waitFor(() => expect(node("red")).toBeTruthy());
    expect(wash(node("red"))).toContain("linear-gradient");
    expect(wash(node("plain"))).toBe("none");
  });

  it("[parity:D6] keeps an Important stopped agent in view, starred, and says why", async () => {
    resetPanelState("full");
    await using screen = await renderPanel();
    await vi.waitFor(() => expect(row(screen.container, "kept")).toBeTruthy());
    expect(row(screen.container, "idle")).toBeNull();
    expect(row(screen.container, "kept")!.textContent).toContain("★");
    openAgentMenu("kept", { x: 10, y: 10 });
    await vi.waitFor(() => expect(menu()?.textContent).toContain("it stays in view"));
    expect(menu().textContent).toContain("★");
    await vi.waitFor(() =>
      expect(menu().querySelector<HTMLElement>('[data-cm="important"]')?.title).toContain(
        "never folded away",
      ),
    );
    await userEvent.keyboard("{Escape}");
    usePanelStore.getState().setView("tree");
    await vi.waitFor(() =>
      expect(
        screen.container.querySelector('[data-av-tnode][data-agent-id="kept"]')?.textContent,
      ).toContain("★"),
    );
  });
});

describe("the row's own menu button [parity:D5]", () => {
  it("shows ⋯ on hover and keyboard focus, opens the menu under it and gets focus back", async () => {
    resetPanelState("docked");
    await using screen = await renderPanel();
    await vi.waitFor(() => expect(row(screen.container, "prs")).toBeTruthy());
    const more = screen.container.querySelector<HTMLElement>('[data-agent-menu="prs"]')!;
    expect(more.getAttribute("aria-label")).toBe("Actions for Reviewer");
    const seen = () => getComputedStyle(more).opacity;
    row(screen.container, "kept")!.focus();
    await userEvent.hover(row(screen.container, "kept")!);
    expect(seen()).toBe("0");
    await userEvent.hover(row(screen.container, "prs")!);
    expect(seen()).toBe("1");
    await userEvent.click(more);
    // Rendered first, then shown: it has no place on screen until it is open.
    await vi.waitFor(() => expect(menu()?.open).toBe(true));
    expect(menu().getAttribute("aria-label")).toBe("Reviewer");
    expect(menu().getBoundingClientRect().top).toBeGreaterThanOrEqual(
      more.getBoundingClientRect().bottom - 1,
    );
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(document.activeElement).toBe(more));
    // The button is not the row: it neither selected nor deselected the agent.
    expect(usePanelStore.getState().selectedId).toBeNull();
  });

  it("says where a hidden agent went, and Undo brings it back", async () => {
    resetPanelState("docked");
    const bodies: unknown[] = [];
    using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (_url, init) => {
      if (init?.method === "PATCH") bodies.push(JSON.parse(String(init.body)));
      return Response.json({});
    });
    // The app's own toasts, which show wherever the menu was opened.
    await using _toasts = await render(
      <ToastProvider>
        <span />
      </ToastProvider>,
    );
    await using screen = await renderPanel();
    await userEvent.click(row(screen.container, "prs")!);
    openAgentMenu("prs", { x: 10, y: 10 });
    await vi.waitFor(() => expect(menu()?.querySelector('[data-cm="hide"]')).toBeTruthy());
    menu().querySelector<HTMLElement>('[data-cm="hide"]')!.click();
    const toast = page.getByText(
      "Reviewer hidden. Find it under “1 hidden” at the top of the list.",
    );
    await expect.element(toast).toBeVisible();
    expect(usePanelStore.getState().selectedId).toBeNull();
    await page.getByRole("button", { name: "Undo" }).click();
    await vi.waitFor(() => expect(bodies).toEqual([{ hidden: true }, { hidden: false }]));
    await expect.element(toast).not.toBeInTheDocument();
  });

  it("shows an older copy again, which the engine hides until it is told not to", async () => {
    resetPanelState("docked");
    const bodies: unknown[] = [];
    using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (_url, init) => {
      if (init?.method === "PATCH") bodies.push(JSON.parse(String(init.body)));
      return Response.json({});
    });
    const older = makeAgent({ id: "older", live: false, hidden: true, replacedBy: "prs" });
    await using _screen = await renderPanel([...agents, older]);
    openAgentMenu("older", { x: 10, y: 10 });
    await vi.waitFor(() => expect(menu()?.querySelector('[data-cm="unhide"]')).toBeTruthy());
    menu().querySelector<HTMLElement>('[data-cm="unhide"]')!.click();
    await vi.waitFor(() => expect(bodies).toEqual([{ hidden: false }]));
  });
});

describe("an older, stopped copy of a relaunched job", () => {
  const current = makeAgent({
    id: "claude-code:aaaaaaa3",
    jobId: "aaaaaaa3",
    name: "DB Lead",
    permissionMode: "",
    olderCopies: 1,
  });
  // Shown because somebody asked for it: the engine hides it otherwise.
  const older = makeAgent({
    ...current,
    id: "claude-code:f00000bb",
    jobId: "f00000bb",
    live: false,
    bucket: "resting",
    olderCopies: 0,
    replacedBy: current.id,
  });
  const items = () =>
    [...menu().querySelectorAll<HTMLElement>("[data-cm]")].map((item) => item.dataset.cm);

  it("leads to the current copy, by keyboard too, and offers nothing that starts it again", async () => {
    resetPanelState("docked");
    usePanelStore.getState().selectAgent(older.id);
    await using screen = await renderPanel([current, older]);
    await vi.waitFor(() => expect(row(screen.container, older.id)).toBeTruthy());
    row(screen.container, older.id)!.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await vi.waitFor(() =>
      expect(document.activeElement?.textContent).toBe("Go to the current copy"),
    );
    expect(menu().textContent).toContain("Older copy. The current one is DB Lead (aaaaaaa3).");
    expect(items().slice(0, 2)).toEqual(["current", "term"]);
    expect(items()).toContain("hide");
    expect(items()).not.toContain("bypass");
    expect(items()).not.toContain("account.switch");

    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(menu()).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(row(screen.container, current.id)));
    expect(usePanelStore.getState().selectedId).toBe(current.id);
    expect(location.hash).toBe(`#agent=${encodeURIComponent(current.id)}`);

    // The current copy itself has both, and no line about copies.
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await vi.waitFor(() => expect(items()).toContain("bypass"));
    expect(items()).toContain("account.switch");
    expect(items()[0]).toBe("term");
    expect(menu().textContent).not.toContain("Older copy");
  });

  it.each([
    {
      where: "is hidden",
      agents: [{ ...current, hidden: true }, older],
      line: "Older copy. The current one, DB Lead (aaaaaaa3), is hidden.",
    },
    {
      where: "is gone",
      agents: [older],
      line: "Older copy. The current one isn't there any more.",
    },
  ])("says that the current copy $where, and doesn't offer to go there", async (test) => {
    resetPanelState("docked");
    await using _screen = await renderPanel(test.agents);
    openAgentMenu(older.id, { x: 10, y: 10 });
    await vi.waitFor(() => expect(menu()?.querySelector('[data-cm="hide"]')).toBeTruthy());
    expect(menu().textContent).toContain(test.line);
    expect(items()[0]).toBe("term");
    for (const id of ["current", "bypass", "account.switch"]) expect(items()).not.toContain(id);
  });
});

describe("keyboard and deep links [parity:D13]", () => {
  it("opens the focused or selected agent in the terminal app with O, never from a field or a terminal", async () => {
    resetPanelState("docked");
    const opened: string[] = [];
    let refuse = false;
    using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
      const path = String(url);
      if (!path.includes("/open/")) return Response.json({});
      opened.push(path.split("/").at(-1)!);
      return refuse
        ? Response.json({ error: "Allow Automation, then try again." }, { status: 502 })
        : Response.json({ ok: true });
    });
    const helper = makeAgent({ id: "helper", name: "Helper", kind: "subagent", bucket: "stalled" });
    await using screen = await renderPanel([...agents, helper]);
    const toast = () => screen.container.querySelector("#toast")?.textContent ?? "";
    await vi.waitFor(() => expect(row(screen.container, "prs")).toBeTruthy());
    await userEvent.keyboard("o");
    expect(opened).toEqual([]);

    row(screen.container, "prs")!.focus();
    await userEvent.keyboard("o");
    await vi.waitFor(() => expect(toast()).toContain("Opened Reviewer in Kitty"));
    expect(opened).toEqual(["prs"]);

    // The engine's reason is shown as it came, and nothing is tried twice.
    refuse = true;
    await userEvent.keyboard("o");
    await vi.waitFor(() => expect(toast()).toContain("Allow Automation, then try again."));
    expect(toast()).not.toContain("Engine request");
    expect(opened).toEqual(["prs", "prs"]);

    row(screen.container, "helper")!.focus();
    await userEvent.keyboard("o");
    await vi.waitFor(() => expect(toast()).toContain("Open its lead instead"));
    expect(opened).toHaveLength(2);
    // The built-in terminal is what double-click opens, not O.
    expect(onScreen()).toBeNull();

    const search = screen.container.querySelector<HTMLInputElement>("#q")!;
    search.focus();
    await userEvent.keyboard("o");
    expect(search.value).toBe("o");
    expect(opened).toHaveLength(2);
    usePanelStore.getState().setQuery("");
    search.blur();

    const terminal = document.body.appendChild(document.createElement("div"));
    terminal.dataset.agentvilleTerminalPane = "";
    terminal.tabIndex = 0;
    terminal.focus();
    await userEvent.keyboard("ofv");
    expect(opened).toHaveLength(2);
    expect(usePanelStore.getState().panelMode).toBe("docked");
    terminal.remove();
  });

  it("leaves T3's chords alone and keeps quiet under Village only", async () => {
    resetPanelState("docked");
    await using screen = await renderPanel();
    const seen: boolean[] = [];
    const watch = (event: KeyboardEvent) => seen.push(event.defaultPrevented);
    window.addEventListener("keydown", watch);
    await userEvent.keyboard("{Control>}ko{/Control}");
    await userEvent.keyboard("{Meta>}ko{/Meta}");
    window.removeEventListener("keydown", watch);
    expect(seen).not.toContain(true);
    expect(onScreen()).toBeNull();
    expect(document.activeElement).not.toBe(screen.container.querySelector("#q"));

    const zen = document.body.appendChild(document.createElement("div"));
    zen.dataset.zen = "true";
    await userEvent.keyboard("f");
    expect(usePanelStore.getState().panelMode).toBe("docked");
    zen.remove();
  });

  it("follows #agent= when the page opens and when it changes, and writes the selection", async () => {
    resetPanelState("docked");
    history.replaceState(null, "", "#agent=idle");
    await using screen = await renderPanel();
    // A resting solo is folded away until the link asks for it.
    await vi.waitFor(() => expect(row(screen.container, "idle")).toBeTruthy());
    expect(usePanelStore.getState().selectedId).toBe("idle");

    location.hash = "#agent=prs";
    await vi.waitFor(() => expect(usePanelStore.getState().selectedId).toBe("prs"));
    await page.getByText("Reviewer").click();
    await userEvent.keyboard("{Escape}");
    expect(location.hash).toBe("");
    await userEvent.keyboard("j");
    expect(location.hash).toBe("#agent=prs");
  });

  it("doesn't count a reload as reading the agent's notice", async () => {
    resetPanelState("docked");
    const posts: string[] = [];
    using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
      posts.push(String(url));
      return Response.json({ ok: true });
    });
    history.replaceState(null, "", "#agent=told");
    const told = makeAgent({
      id: "told",
      name: "Told",
      notice: { at: 1, count: 1, message: "Look here" },
    });
    await using screen = await renderPanel([told]);
    await vi.waitFor(() => expect(usePanelStore.getState().selectedId).toBe("told"));
    expect(posts.filter((path) => path.includes("notify/clear"))).toEqual([]);
    await userEvent.click(row(screen.container, "told")!);
    await userEvent.click(row(screen.container, "told")!);
    await vi.waitFor(() =>
      expect(posts.filter((path) => path.includes("notify/clear"))).toHaveLength(1),
    );
  });

  it("keeps the row picked in the list across a reload, the latest one winning", async () => {
    resetPanelState("docked");
    history.replaceState(null, "", location.pathname + location.search);
    const list = [makeAgent({ id: "a", name: "First" }), makeAgent({ id: "b", name: "Second" })];
    const current = (container: Element) =>
      container.querySelector<HTMLElement>('[data-av-row][aria-current="true"]')?.dataset.id;
    /** A reload keeps the address and loses the page's state. */
    async function reload(expected: string, then?: string) {
      resetPanelState("docked");
      await using screen = await renderPanel(list, { keepHash: true });
      await vi.waitFor(() => expect(current(screen.container)).toBe(expected));
      if (then) await userEvent.click(row(screen.container, then)!);
    }
    {
      await using screen = await renderPanel(list, { keepHash: true });
      await userEvent.click(row(screen.container, "a")!);
      expect(location.hash).toBe("#agent=a");
    }
    await reload("a", "b");
    expect(location.hash).toBe("#agent=b");
    await reload("b");
    history.replaceState(null, "", location.pathname + location.search);
  });
});
