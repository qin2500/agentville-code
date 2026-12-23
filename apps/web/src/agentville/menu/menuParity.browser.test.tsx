/** Ports legacy `ctxmenu.js` (PR chips, star, colour row) and the `main.js` keyboard. */
import type { Agent } from "@t3tools/agentville-client";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { closeAgentTerminal, useMux } from "../mux/store";
import { AgentvillePanel } from "../panel/AgentvillePanel";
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
import { openAgentMenu } from "./events";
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
  const snapshot = makeSnapshot(list, { term: { available: true, running: [], plain: [] } });
  const store = createMockAgentsStore({ snapshot, error: null, updatedAt: FIXTURE_NOW });
  const spy = vi.spyOn(villageStore, "getState").mockReturnValue(store.getState());
  const screen = await render(
    <AgentsStoreContext value={store}>
      <div className="flex h-screen">
        <AgentvillePanel />
        <AgentMenu />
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
    radios()[0]!.focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(document.activeElement).toBe(radios()[2]);
    expect(bodies).toEqual([]);
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(bodies).toEqual([{ color: "orange" }]));
    expect(menu().open).toBe(true);
    expect(radios()[2]!.getAttribute("aria-checked")).toBe("true");
    expect(menu().style.borderColor).toBe("rgb(245, 135, 58)");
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

describe("keyboard and deep links [parity:D13]", () => {
  it("opens the focused or selected agent with O, and never from a field or a terminal", async () => {
    resetPanelState("docked");
    await using screen = await renderPanel();
    await userEvent.keyboard("o");
    expect(onScreen()).toBeNull();

    await userEvent.keyboard("j");
    await userEvent.keyboard("o");
    expect(onScreen()).toBe("prs");
    closeAgentTerminal();

    const search = screen.container.querySelector<HTMLInputElement>("#q")!;
    search.focus();
    await userEvent.keyboard("o");
    expect(search.value).toBe("o");
    expect(onScreen()).toBeNull();
    usePanelStore.getState().setQuery("");
    search.blur();

    const terminal = document.body.appendChild(document.createElement("div"));
    terminal.dataset.agentvilleTerminalPane = "";
    terminal.tabIndex = 0;
    terminal.focus();
    await userEvent.keyboard("ofv");
    expect(onScreen()).toBeNull();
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
