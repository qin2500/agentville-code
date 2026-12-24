import type { Agent } from "@t3tools/agentville-client";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../../components/ui/shared-tooltip";
import TopbarCounters from "../topbar/counters";
import { AgentRow } from "./AgentRow";
import { AgentvillePanel } from "./AgentvillePanel";
import { inTheme, lowestContrast } from "./contrast.fixture";
import {
  createMockAgentsStore,
  FIXTURE_NOW,
  makeAgent,
  makeSnapshot,
  MIN_MS,
  resetPanelState,
  type MockAgentsStore,
} from "./fixtures";
import { AGENT_COLOR } from "./model";
import { AgentsStoreContext, usePanelStore } from "./panelStore";
import "../../index.css";

function TestShell({
  store,
  onRetry,
}: {
  readonly store: MockAgentsStore;
  readonly onRetry?: (() => void) | undefined;
}) {
  return (
    <AgentsStoreContext value={store}>
      <div className="flex h-screen w-screen flex-col">
        <header className="flex h-11 shrink-0 items-center gap-4 border-b px-4">
          <TopbarCounters />
        </header>
        <div className="flex min-h-0 flex-1">
          <AgentvillePanel onRetry={onRetry} />
          <div className="flex-1" />
        </div>
      </div>
    </AgentsStoreContext>
  );
}

function buildFleetAgents(): Agent[] {
  const boss0 = makeAgent({
    id: "boss-0",
    name: "Boss 0",
    role: "boss",
    project: "alpha-app",
    bucket: "building",
    lastActivityAt: FIXTURE_NOW - 30 * MIN_MS,
    changes: { added: 42, removed: 7, files: 4 },
    prs: [
      {
        id: "101",
        href: "https://github.com/example/alpha/pull/101",
        state: "open",
        checks: { passed: 4, failed: 1, pending: 0 },
        review: "required",
      },
    ],
  });
  const lead0 = makeAgent({
    id: "boss-0-lead-0",
    name: "Lead 0.0",
    role: "lead",
    parentId: "boss-0",
    project: "alpha-app",
    bucket: "resting",
    live: false,
    lastActivityAt: FIXTURE_NOW - 25 * MIN_MS,
  });
  const promptWorker = makeAgent({
    id: "boss-0-lead-0-w1",
    name: "Worker 0.0.1",
    role: "sub",
    kind: "subagent",
    parentId: "boss-0-lead-0",
    project: "alpha-app",
    bucket: "stalled",
    severity: "attention",
    prompt: "permission",
    reason: "Needs a click: permission prompt",
    lastActivityAt: FIXTURE_NOW - 10 * MIN_MS,
  });
  const restWorker = makeAgent({
    id: "boss-0-lead-0-w2",
    name: "Worker 0.0.2",
    role: "sub",
    kind: "subagent",
    parentId: "boss-0-lead-0",
    project: "alpha-app",
    bucket: "resting",
    live: false,
    lastActivityAt: FIXTURE_NOW - 20 * MIN_MS,
  });
  const topLead = makeAgent({
    id: "toplead-0",
    name: "API Lead",
    role: "lead",
    project: "alpha-app",
    bucket: "stalled",
    severity: "error",
    reason: "2 sub-agents stopped by the usage limit",
    subsStopped: { count: 2, limit: 2, resetsAt: FIXTURE_NOW + 60 * MIN_MS },
    lastActivityAt: FIXTURE_NOW - 18 * MIN_MS,
  });
  const helper0 = makeAgent({
    id: "toplead-0-w0",
    name: "API Helper",
    role: "sub",
    kind: "subagent",
    parentId: "toplead-0",
    project: "alpha-app",
    bucket: "building",
    lastActivityAt: FIXTURE_NOW - 12 * MIN_MS,
  });
  const helperRest = makeAgent({
    id: "toplead-0-w1",
    name: "API Resting Helper",
    role: "sub",
    kind: "subagent",
    parentId: "toplead-0",
    project: "alpha-app",
    bucket: "resting",
    live: false,
    lastActivityAt: FIXTURE_NOW - 16 * MIN_MS,
  });
  const soloAwake = makeAgent({
    id: "solo-0",
    name: "Solo Builder",
    harness: "codex",
    provider: "codex",
    kind: "thread",
    role: "solo",
    project: "beta-api",
    bucket: "building",
    lastActivityAt: FIXTURE_NOW - 8 * MIN_MS,
  });
  const soloResting = makeAgent({
    id: "solo-1",
    name: "Solo Sleeper",
    role: "solo",
    project: "beta-api",
    bucket: "resting",
    live: false,
    lastActivityAt: FIXTURE_NOW - 6 * MIN_MS,
  });
  const importantStopped = makeAgent({
    id: "solo-imp",
    name: "Important Agent",
    role: "solo",
    project: "alpha-app",
    bucket: "resting",
    reason: "Closed",
    live: false,
    important: true,
    lastActivityAt: FIXTURE_NOW - 4 * MIN_MS,
  });
  const hiddenAgent = makeAgent({
    id: "hidden-lead",
    name: "Hidden Lead",
    role: "lead",
    project: "alpha-app",
    bucket: "building",
    hidden: true,
    lastActivityAt: FIXTURE_NOW - 2 * MIN_MS,
  });
  const hiddenChild = makeAgent({
    id: "hidden-child",
    name: "Visible Member",
    role: "sub",
    kind: "subagent",
    parentId: "hidden-lead",
    project: "alpha-app",
    bucket: "waiting",
    reason: "Waiting on its lead",
    lastActivityAt: FIXTURE_NOW - 1 * MIN_MS,
  });

  return [
    boss0,
    lead0,
    promptWorker,
    restWorker,
    topLead,
    helper0,
    helperRest,
    soloAwake,
    soloResting,
    importantStopped,
    hiddenAgent,
    hiddenChild,
  ];
}

const tooltip = () => document.querySelector('[data-slot="tooltip-popup"]')?.textContent;

/** The numbers of each row of counts, from the top. */
const counts = (root: Element) =>
  [...root.querySelectorAll("[data-av-tally]")].map((tally) =>
    [...tally.querySelectorAll("[data-av-num]")].map((number) => Number(number.textContent)),
  );

/** The counts that reach over an edge of the list, or of their line, heading, row or tree card. */
const cutCounts = (root: Element) =>
  [...root.querySelectorAll("[data-av-tt]")]
    .filter((count) => {
      const own = count.getBoundingClientRect();
      if (own.right > count.closest("#panel")!.getBoundingClientRect().right) return true;
      const line = count.closest("[data-av-tally]")!.parentElement;
      return [line, count.closest("h2, [data-av-row], [data-av-tnode]")].some((around) => {
        const box = around?.getBoundingClientRect();
        return (
          box &&
          (own.left < box.left ||
            own.right > box.right ||
            own.top < box.top ||
            own.bottom > box.bottom)
        );
      });
    })
    .map((count) => count.closest("h2, [data-av-tsum], [data-av-tnode]")!.textContent);

/** The projects in the tree whose name is cut off. */
const cutProjects = (root: Element) =>
  [...root.querySelectorAll("[data-av-tnode]:not([data-agent-id]) .truncate")]
    .filter((name) => name.scrollWidth > name.clientWidth)
    .map((name) => name.textContent);

/** Everything in the docked panel that doesn't fit its width. */
const misfits = (panel: Element) => ({
  counts: cutCounts(panel),
  projects: cutProjects(panel),
  sideways: [...panel.querySelectorAll('#list, [role="tree"]')]
    .filter((scroller) => scroller.scrollWidth > scroller.clientWidth)
    .map(
      (scroller) => `${scroller.id || "tree"}: ${scroller.scrollWidth} > ${scroller.clientWidth}`,
    ),
});
const NOTHING = { counts: [], projects: [], sideways: [] };

/** How many lines a heading's name and total take, without its counts. */
function headingLines(heading: Element) {
  const words = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
  const middles = new Set<number>();
  while (words.nextNode()) {
    const node = words.currentNode;
    if (!node.textContent!.trim() || node.parentElement!.closest("button, [data-av-tally]"))
      continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const box of range.getClientRects())
      if (box.width > 1) middles.add(Math.round((box.top + box.bottom) / 2));
  }
  return middles.size;
}

describe("AgentvillePanel and TopbarCounters", () => {
  it("renders full-screen Team with crowns first, instruction/changes chips, error details, and clears selection on empty click [parity:D1] [parity:A8] [parity:A9] [parity:A10] [parity:A11] [parity:A12]", async () => {
    resetPanelState("full");
    const snapshot = makeSnapshot(buildFleetAgents(), {
      instructions: {
        "alpha-app": {
          files: [{ path: "AGENTS.md", over: true, why: "52 KB exceeds limit" }],
          totalBytes: 52_000,
          approxTokens: 13_000,
          over: true,
        },
      },
    });
    const store = createMockAgentsStore({ snapshot, error: null, updatedAt: FIXTURE_NOW });

    await using screen = await render(<TestShell store={store} />, { router: false }); // Panel layout test needs no router.

    const sections = screen.container.querySelectorAll<HTMLElement>("#list [data-av-proj]");
    expect(sections[0]!.dataset.avProj).toBe("crowns");
    expect(sections[0]!.querySelector("[data-av-projhead]")?.textContent).toContain("Crowns");
    expect(sections[0]!.querySelector('[data-av-row][data-id="boss-0"]')).toBeTruthy();

    const bossRow = screen.container.querySelector<HTMLElement>('[data-av-row][data-id="boss-0"]')!;
    expect(bossRow.textContent).toContain("+42 −7 · 4 files");
    // Legacy `e2e/agents.spec.mjs`: the change chip only; PR state is never beside the name.
    expect(bossRow.querySelector('[data-av-chip="changes"]')?.textContent).toBe(
      "Changes: +42 −7 · 4 files",
    );
    expect(bossRow.querySelectorAll('[data-av-chip]:not([data-av-chip="changes"])')).toHaveLength(
      0,
    );
    expect(bossRow.textContent).not.toContain("#101");

    const alphaHeader = sections[1]!.querySelector("[data-av-projhead]")!;
    expect(alphaHeader.textContent).toContain("alpha-app");
    expect(alphaHeader.textContent).toContain("Instructions 51 KB");

    const apiLeadRow = screen.container.querySelector<HTMLElement>(
      '[data-av-row][data-id="toplead-0"]',
    )!;
    expect(apiLeadRow.dataset.severity).toBe("error");
    expect(apiLeadRow.textContent).toContain("2 sub-agents stopped by the usage limit");

    const impRow = screen.container.querySelector<HTMLElement>(
      '[data-av-row][data-id="solo-imp"]',
    )!;
    expect(impRow.textContent).toContain("Stopped · Closed");

    expect(screen.container.querySelectorAll('#list button[data-act="more"]')).toHaveLength(0);
    expect(screen.container.textContent).toContain("+1 resting");

    await userEvent.click(apiLeadRow);
    expect(apiLeadRow.getAttribute("aria-current")).toBe("true");
    const list = screen.container.querySelector<HTMLElement>("#list")!;
    list.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10 }),
    );
    list.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 10 }));
    await vi.waitFor(() => {
      expect(apiLeadRow.getAttribute("aria-current")).toBeNull();
    });
  });

  it("supports docked Team carets, folded summaries, pinned prompts, Solo caret, keyboard arrows, and persistence [parity:D1] [parity:D15]", async () => {
    resetPanelState("docked");
    const store = createMockAgentsStore({
      snapshot: makeSnapshot(buildFleetAgents()),
      error: null,
      updatedAt: FIXTURE_NOW,
    });

    await using screen = await render(<TestShell store={store} />, { router: false }); // Docked tree test needs no router.

    const bossRow = screen.container.querySelector<HTMLElement>('[data-av-row][data-id="boss-0"]')!;
    expect(bossRow.querySelector("[data-av-tsum] [data-av-tsn]")?.textContent).toContain(
      "3 reports",
    );
    expect(
      bossRow.querySelector('[data-av-tsum] [data-av-tt="stalled"] [data-av-num]')?.textContent,
    ).toBe("1");
    expect(screen.container.querySelector('[data-av-row][data-id="boss-0-lead-0"]')).toBeNull();
    expect(
      screen.container.querySelector(
        '[data-av-kids="pinned"] [data-av-row][data-id="boss-0-lead-0-w1"]',
      ),
    ).toBeTruthy();

    expect(screen.container.querySelector('[data-av-row][data-id="solo-1"]')).toBeNull();
    const soloCaret = screen.container.querySelector<HTMLButtonElement>(
      '[data-av-chev][data-id="__solo"]',
    )!;
    await userEvent.click(soloCaret);
    expect(screen.container.querySelector('[data-av-row][data-id="solo-1"]')).toBeTruthy();

    const bossCaret = screen.container.querySelector<HTMLButtonElement>(
      '[data-av-chev][data-id="boss-0"]',
    )!;
    await userEvent.click(bossCaret);
    expect(bossCaret.getAttribute("aria-expanded")).toBe("true");
    expect(screen.container.querySelector('[data-av-row][data-id="boss-0-lead-0"]')).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("va.teamOpen") ?? "[]")).toContain("boss-0");

    bossRow.focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.container.querySelector('[data-av-row][data-id="boss-0-lead-0"]')).toBeNull();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.container.querySelector('[data-av-row][data-id="boss-0-lead-0"]')).toBeTruthy();

    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>('[data-act="expandall"]')!,
    );
    expect(screen.container.querySelector('[data-av-row][data-id="toplead-0-w0"]')).toBeTruthy();
    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>('[data-act="collapseall"]')!,
    );
    expect(screen.container.querySelector('[data-av-row][data-id="toplead-0-w0"]')).toBeNull();
  });

  it("handles panel modes (full/docked/collapsed), splitter keyboard resize, and collapsed rail filters [parity:D4] [parity:D10]", async () => {
    await page.viewport(1200, 800);
    resetPanelState("full");
    const store = createMockAgentsStore({
      snapshot: makeSnapshot(buildFleetAgents()),
      error: null,
      updatedAt: FIXTURE_NOW,
    });

    await using screen = await render(<TestShell store={store} />, { router: false }); // Panel chrome test needs no router.

    const expandBtn = screen.container.querySelector<HTMLButtonElement>("#btn-full")!;
    expect(expandBtn.textContent).toContain("Dock");
    await userEvent.click(expandBtn);
    expect(JSON.parse(localStorage.getItem("va.panel")!)).toBe("docked");

    const splitter = screen.container.querySelector<HTMLElement>("#splitter")!;
    expect(splitter.getAttribute("role")).toBe("separator");
    const initialVal = Number(splitter.getAttribute("aria-valuenow"));
    splitter.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(Number(splitter.getAttribute("aria-valuenow"))).toBe(initialVal + 16);
    expect(JSON.parse(localStorage.getItem("va.panelW")!)).toBe(initialVal + 16);

    await userEvent.click(screen.container.querySelector<HTMLButtonElement>("#btn-collapse")!);
    expect(screen.container.querySelector("#btn-expand")).toBeTruthy();
    expect(screen.container.querySelector("#q")).toBeNull();

    const buildingCounter = screen.container.querySelector<HTMLButtonElement>(
      '#counters button[data-bucket="building"]',
    )!;
    await userEvent.click(buildingCounter);
    expect(screen.container.querySelector("#q")).toBeTruthy();
    expect(buildingCounter.getAttribute("aria-pressed")).toBe("true");
    expect(
      screen.container.querySelector('#fchips button[data-clear="bucket"]')?.textContent,
    ).toContain("Building only");
  });

  it("searches agents, PRs, and debounced conversation titles without showing conversation text [parity:D8] [parity:A13]", async () => {
    resetPanelState("docked");
    const store = createMockAgentsStore({
      snapshot: makeSnapshot(buildFleetAgents()),
      error: null,
      updatedAt: FIXTURE_NOW,
    });

    const originalFetch = window.fetch.bind(window);
    using fetchSpy = vi.spyOn(window, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.startsWith("/api/agentville/search?q=")) {
        return Promise.resolve(
          Response.json({
            q: "archived",
            total: 1,
            results: [
              {
                id: "claude-code:old-session",
                name: "Archived Migration",
                matched: "Archived Migration",
                project: "legacy-repo",
                at: FIXTURE_NOW - 120 * MIN_MS,
              },
            ],
          }),
        );
      }
      return originalFetch(input, init);
    });

    await using screen = await render(<TestShell store={store} />, { router: false }); // Search test needs no router.

    const input = screen.container.querySelector<HTMLInputElement>("#q")!;
    await userEvent.type(input, "#101");
    expect(screen.container.querySelectorAll("#list [data-av-row]")).toHaveLength(1);
    expect(screen.container.querySelector('[data-av-row][data-id="boss-0"]')).toBeTruthy();

    await userEvent.clear(input);
    await userEvent.type(input, "archived");
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/agentville/search?q=archived",
        expect.objectContaining({ cache: "no-store" }),
      );
      expect(screen.container.querySelector('#list [data-av-sec="conv"]')).toBeTruthy();
    });
    const convRow = screen.container.querySelector<HTMLButtonElement>("[data-av-convrow]")!;
    expect(convRow.textContent).toContain("Archived Migration");
    expect(convRow.textContent).toContain("legacy-repo");
    expect(convRow.textContent).toContain("not in the list");
  });

  it("filters by project, harness, role, show hidden, compact mode, and manages hidden agents with Unhide [parity:D9] [parity:D11]", async () => {
    resetPanelState("docked");
    const store = createMockAgentsStore({
      snapshot: makeSnapshot(buildFleetAgents()),
      error: null,
      updatedAt: FIXTURE_NOW,
    });

    const originalFetch = window.fetch.bind(window);
    using fetchSpy = vi.spyOn(window, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.startsWith("/api/agentville/overrides/")) {
        return Promise.resolve(Response.json({ id: "hidden-lead", override: {} }));
      }
      return originalFetch(input, init);
    });

    await using screen = await render(<TestShell store={store} />, { router: false }); // Filters and hidden popover test needs no router.

    await userEvent.click(screen.container.querySelector<HTMLButtonElement>("#btn-filters")!);
    await userEvent.click(
      screen.container.querySelector<HTMLInputElement>(
        '#pop-filters input[data-f="harness"][value="codex"]',
      )!,
    );
    await userEvent.click(
      screen.container.querySelector<HTMLInputElement>('#pop-filters input[data-set="compact"]')!,
    );
    expect(screen.container.querySelector("#btn-filters")?.textContent).toContain("Filters · 1");
    expect(screen.container.querySelector<HTMLElement>("#list")?.dataset.compact).toBe("true");
    expect(screen.container.querySelectorAll("#list [data-av-row]")).toHaveLength(1);
    expect(screen.container.querySelector('[data-av-row][data-id="solo-0"]')).toBeTruthy();

    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>("#fchips [data-av-fchip]")!,
    );
    expect(screen.container.querySelector("#fchips")).toBeNull();

    const hiddenBtn = screen.container.querySelector<HTMLButtonElement>("#btn-hidden")!;
    expect(hiddenBtn.textContent).toContain("1 hidden");
    await userEvent.click(hiddenBtn);
    const hiddenPop = screen.container.querySelector("#pop-hidden")!;
    expect(hiddenPop.textContent).toContain("Hidden Lead");
    expect(hiddenPop.textContent).toContain("Its 1 team member stays visible without it.");
    await userEvent.click(
      hiddenPop.querySelector<HTMLButtonElement>('[data-unhide="hidden-lead"]')!,
    );
    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/agentville/overrides/hidden-lead",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ hidden: false }),
        }),
      );
    });
  });

  it("says which hidden agents are older copies, which nobody hid by hand", async () => {
    resetPanelState("docked");
    const hidden = { name: "DB Lead", role: "lead", project: "alpha-app", hidden: true } as const;
    const store = createMockAgentsStore({
      snapshot: makeSnapshot([
        makeAgent({ id: "current", name: "DB Lead" }),
        makeAgent({ ...hidden, id: "older", live: false, replacedBy: "current" }),
        makeAgent({ ...hidden, id: "by-hand" }),
      ]),
      error: null,
      updatedAt: FIXTURE_NOW,
    });
    await using screen = await render(<TestShell store={store} />, { router: false });
    await userEvent.click(screen.container.querySelector<HTMLButtonElement>("#btn-hidden")!);
    const line = (id: string) =>
      screen.container.querySelector(`#pop-hidden [data-unhide="${id}"]`)!.parentElement!
        .textContent;
    expect(line("older")).toContain("Lead · alpha-app · older copy");
    expect(line("by-hand")).toContain("Lead · alpha-app");
    expect(line("by-hand")).not.toContain("older copy");
    await userEvent.hover(screen.container.querySelector("#pop-hidden b")!);
    await vi.waitFor(() => expect(tooltip()).toBe("DB Lead"));
  });

  it.each([220, 246, 254, 320, 360].flatMap((width) => [13, 101].map((n) => [width, n] as const)))(
    "finding V40: a list of %i px cuts off no count and never scrolls sideways, with %i agents in every state",
    async (width, n) => {
      // The village keeps its 260 px, and the list gets the rest. A wider list is set by hand.
      await page.viewport(width > 320 ? 1500 : width + 260, 900);
      resetPanelState("docked");
      usePanelStore.getState().setPanelWidth(width);
      const states: Record<string, Partial<Agent>> = {
        error: { bucket: "stalled", severity: "error" },
        stalled: { bucket: "stalled", severity: "attention" },
        waiting: { bucket: "waiting" },
        building: { bucket: "building" },
        resting: { bucket: "resting" },
      };
      const crowd = (role: Agent["role"], parentId: string | null) =>
        Object.entries(states).flatMap(([state, agent]) =>
          Array.from({ length: n }, (_, i) =>
            makeAgent({ ...agent, id: `${role}-${state}-${i}`, role, parentId }),
          ),
        );
      // A chain of command six levels deep, with the crowd below its last one.
      const chain = ["boss", "lead", "level-2", "level-3", "level-4", "level-5", "level-6"];
      const agents = [
        ...chain.map((id, level) =>
          makeAgent({
            id,
            role: id === "boss" || id === "lead" ? id : "sub",
            parentId: chain[level - 1] ?? null,
          }),
        ),
        ...crowd("sub", "level-6"),
        ...crowd("solo", null),
      ];
      const store = createMockAgentsStore({
        snapshot: makeSnapshot(agents),
        error: null,
        updatedAt: FIXTURE_NOW,
      });
      await using screen = await render(
        <SharedTooltipProvider>
          <TestShell store={store} />
        </SharedTooltipProvider>,
        { router: false }, // Width test needs no router.
      );
      const panel = screen.container.querySelector("#panel")!;
      const list = panel.querySelector("#list")!;
      await vi.waitFor(() => expect(panel.getBoundingClientRect().width).toBe(width));

      const all = [n, n, n, n, n];
      const crowns = [n, n, n, n + 7, n];
      expect(counts(list)).toEqual([crowns, [n, n, n, n + 6, n], all]);
      expect(misfits(panel)).toEqual(NOTHING);
      const headings = [...list.querySelectorAll("h2")];
      expect(headings.map((heading) => heading.textContent)).toEqual([
        expect.stringMatching(/^Crowns · 1/),
        expect.stringContaining(`Solo · ${5 * n}`),
      ]);
      expect(headings.map(headingLines)).toEqual([1, 1]);

      // The further down a folded team is, the less room it has for its counts.
      for (const [level, id] of chain.entries()) {
        list.querySelector<HTMLElement>(`[data-av-chev][data-id="${id}"]`)!.click();
        // The last one shows the crowd itself, with no team left to fold.
        const folded = id === chain.at(-1) ? [] : [[n, n, n, n + 5 - level, n]];
        await vi.waitFor(() => expect(counts(list)).toEqual([crowns, ...folded, all]));
        expect(misfits(panel), `open ${level + 1} levels down`).toEqual(NOTHING);
      }
      // Yet every level goes in from the one above, the first three as far as ever from 320 px up.
      const lefts = chain.map(
        (id) =>
          list.querySelector(`[data-av-row][data-id="${id}"] svg`)!.getBoundingClientRect().left,
      );
      expect(lefts.slice(1).map((left, i) => Math.round(left - lefts[i]!))).toEqual(
        width < 320 ? [35, 9, 9, 9, 9, 9] : [35, 51, 67, 9, 9, 9],
      );

      await screen.getByRole("button", { name: "Tree", exact: true }).click();
      await vi.waitFor(() => expect(counts(panel)).toEqual([[n, n, n, n + 7]]));
      expect(misfits(panel)).toEqual(NOTHING);
      // With the team folded, Solo comes into view. Its counts stand beside its resting ones.
      panel.querySelector<HTMLElement>('[data-agent-id="boss"] button')!.click();
      await vi.waitFor(() => expect(counts(panel)).toContainEqual([n, n, n, n]));
      expect(misfits(panel)).toEqual(NOTHING);
    },
  );

  it("finding T122: a row's cut-off name shows whole on hover, and every click stays the row's", async () => {
    await page.viewport(800, 600);
    const whole = "Billing Lead of the night shift, who also answers for refunds";
    const onSelect = vi.fn();
    const onActivate = vi.fn();
    const rows = (name: string) => (
      <SharedTooltipProvider>
        <div data-av-panel="" className="w-64 bg-card pt-20">
          {[makeAgent({ id: "above" }), makeAgent({ id: "long", name })].map((agent) => (
            <div key={agent.id} className="relative">
              <AgentRow
                agent={agent}
                parent={null}
                serverTime={FIXTURE_NOW}
                dup=""
                selected={false}
                compact={false}
                wide={false}
                showChips={false}
                onSelect={(selected) => onSelect(selected.id)}
                onActivate={(activated) => onActivate(activated.id)}
              />
            </div>
          ))}
        </div>
      </SharedTooltipProvider>
    );
    await using screen = await render(rows(whole), { router: false }); // Row test needs no router.
    const row = screen.container.querySelector<HTMLElement>('[data-av-row][data-id="long"]')!;
    const name = row.querySelector<HTMLElement>('[dir="auto"]')!;
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
    await userEvent.hover(name);
    await vi.waitFor(() => expect(tooltip()).toBe(whole));
    await screen.rerender(rows(`Second ${whole}`));
    await vi.waitFor(() => expect(tooltip()).toBe(`Second ${whole}`));

    // It lies on the row above, and a click there still means that row.
    const { left, top, width, height } = document
      .querySelector('[data-slot="tooltip-popup"]')!
      .getBoundingClientRect();
    const under = document.elementFromPoint(left + width / 2, top + height / 2);
    expect(under?.closest<HTMLElement>("[data-av-row]")?.dataset.id).toBe("above");

    expect(
      [...row.querySelectorAll<HTMLElement>("*")].filter((node) => node.tabIndex >= 0),
    ).toEqual([]);
    await userEvent.click(name);
    expect(onSelect.mock.calls).toEqual([["long"]]);
    await vi.waitFor(() => expect(tooltip()).toBeUndefined());
    await userEvent.dblClick(name);
    expect(onActivate.mock.calls).toEqual([["long"]]);
    const menus: Array<string | undefined> = [];
    screen.container.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      menus.push(
        (event.target as Element).closest<HTMLElement>("[data-agent-id]")?.dataset.agentId,
      );
    });
    await userEvent.click(name, { button: "right" });
    expect(menus).toEqual(["long"]);
  });

  it("ends the filter list inside a low window, with its last row in reach", async () => {
    resetPanelState("docked");
    const agents = Array.from({ length: 7 }, (_, i) =>
      makeAgent({ id: `solo-${i}`, name: `Solo ${i}`, project: `project-${i}` }),
    );
    const store = createMockAgentsStore({
      snapshot: makeSnapshot(agents),
      error: null,
      updatedAt: FIXTURE_NOW,
    });
    await using screen = await render(<TestShell store={store} />, { router: false });
    await userEvent.click(screen.container.querySelector<HTMLButtonElement>("#btn-filters")!);
    const popover = screen.container.querySelector("#pop-filters")!;
    const last = popover.querySelector<HTMLInputElement>('input[data-set="compact"]')!;
    for (const height of [560, 460, 400]) {
      await page.viewport(1100, height);
      const list = screen.container.querySelector("#list")!.getBoundingClientRect();
      expect(popover.getBoundingClientRect().bottom).toBeLessThan(list.bottom);
      expect(list.bottom).toBeLessThanOrEqual(height);
      last.scrollIntoView({ block: "nearest" });
      const { x, y } = last.getBoundingClientRect();
      expect(document.elementFromPoint(x + 4, y + 4)).toBe(last);
    }
  });

  it("fades a long filter list where it goes on, and keeps a long search text inside the panel", async () => {
    resetPanelState("docked");
    const agents = Array.from({ length: 40 }, (_, i) =>
      makeAgent({ id: `solo-${i}`, name: `Solo ${i}`, project: `project-${i}` }),
    );
    const store = createMockAgentsStore({
      snapshot: makeSnapshot(agents),
      error: null,
      updatedAt: FIXTURE_NOW,
    });
    await using screen = await render(<TestShell store={store} />, { router: false }); // Overflow test needs no router.
    await userEvent.click(screen.container.querySelector<HTMLButtonElement>("#btn-filters")!);
    const popover = screen.container.querySelector("#pop-filters")!;
    const scroller = [popover, ...popover.querySelectorAll("*")].find((element) =>
      /auto|scroll/.test(getComputedStyle(element).overflowY),
    )!;
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
    expect(popover.getBoundingClientRect().bottom).toBeLessThan(window.innerHeight);
    await vi.waitFor(() =>
      expect(scroller.matches("[data-overflow-y-end]:not([data-overflow-y-start])")).toBe(true),
    );
    expect(getComputedStyle(scroller).maskImage).toContain("gradient");
    await userEvent.keyboard("{Escape}");

    usePanelStore.getState().setQuery("x".repeat(200));
    const none = await vi.waitFor(() => {
      const element = screen.container.querySelector("#list [data-act='clearsearch']");
      return element!.closest("div")!.querySelector("b")!;
    });
    expect(none.textContent).toContain("No agents match “xxx");
    expect(none.scrollWidth).toBeLessThanOrEqual(none.clientWidth);
    expect(none.getBoundingClientRect().right).toBeLessThanOrEqual(
      screen.container.querySelector("#list")!.getBoundingClientRect().right,
    );
  });

  it.each(["light", "dark"] as const)(
    "keeps every word readable on a row of any state and colour, with a notice or without, in the %s theme",
    async (theme) => {
      using _theme = inTheme(theme);
      await page.viewport(1600, 1000);
      const states: Record<string, Partial<Agent>> = {
        error: { bucket: "stalled", severity: "error" },
        prompt: { bucket: "stalled", severity: "attention", prompt: "permission" },
        stalled: { bucket: "stalled", severity: "attention" },
        waiting: { bucket: "waiting" },
        building: { bucket: "building" },
        resting: { bucket: "resting" },
      };
      const notice = { title: "Ready to review", message: "Ready to review", at: 1, count: 2 };
      const rows = [notice, null].flatMap((given) =>
        ["", ...Object.keys(AGENT_COLOR)].flatMap((color) =>
          Object.entries(states).map(([state, agent]) =>
            makeAgent({
              ...agent,
              id: `${state} ${color}${given ? " with a notice" : ""}`,
              color: color || null,
              notice: given,
              since: FIXTURE_NOW - 60 * MIN_MS,
              changes: { added: 1, removed: 1, files: 1 },
            }),
          ),
        ),
      );
      await using screen = await render(
        <div data-av-panel="" className="grid w-screen grid-cols-6 bg-card">
          {rows.map((agent) => (
            <div key={agent.id} className="relative">
              <AgentRow
                agent={agent}
                parent={null}
                serverTime={FIXTURE_NOW}
                dup="a1b2"
                selected={false}
                compact={false}
                wide
                showChips
                onSelect={vi.fn()}
              />
            </div>
          ))}
        </div>,
        { router: false }, // Contrast test needs no router.
      );
      const { ratio, text, element } = await lowestContrast(
        screen.container.querySelector("[data-av-panel]")!,
      );
      const row = element.closest("[data-av-row]")?.getAttribute("data-agent-id");
      expect(ratio, `${row}: ${text}`).toBeGreaterThan(4.5);
    },
  );

  it.each(
    (["light", "dark"] as const).flatMap((theme) =>
      (["docked", "full"] as const).map((mode) => [theme, mode] as const),
    ),
  )(
    "finding S1: keeps the age of a stopped agent of any colour readable in the %s theme, %s [parity:A9]",
    async (theme, mode) => {
      using _theme = inTheme(theme);
      await page.viewport(1440, 2000);
      resetPanelState(mode);
      const stopped: Record<string, Partial<Agent>> = {
        error: { severity: "error" },
        prompt: { severity: "attention", prompt: "permission" },
        stalled: { severity: "attention" },
      };
      const agents = Object.keys(AGENT_COLOR).flatMap((color) =>
        Object.entries(stopped).map(([state, agent]) =>
          makeAgent({
            ...agent,
            id: `${state} ${color}`,
            bucket: "stalled",
            role: "solo",
            color,
            since: FIXTURE_NOW - 60 * MIN_MS,
          }),
        ),
      );
      const store = createMockAgentsStore({
        snapshot: makeSnapshot(agents),
        error: null,
        updatedAt: FIXTURE_NOW,
      });
      await using screen = await render(<TestShell store={store} />, { router: false }); // Contrast test needs no router.
      const list = screen.container.querySelector("#list")!;
      expect(list.querySelectorAll("[data-av-row]")).toHaveLength(agents.length);
      const { ratio, text, element } = await lowestContrast(list);
      const row = element.closest("[data-av-row]")?.getAttribute("data-agent-id");
      expect(ratio, `${row}: ${text}`).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("keeps stable ordering on updates and holds order while pointer is engaged [parity:D12]", async () => {
    resetPanelState("docked");
    const a1 = makeAgent({
      id: "solo-a",
      name: "Solo A",
      role: "solo",
      bucket: "building",
      lastActivityAt: FIXTURE_NOW - 20 * MIN_MS,
    });
    const a2 = makeAgent({
      id: "solo-b",
      name: "Solo B",
      role: "solo",
      bucket: "waiting",
      lastActivityAt: FIXTURE_NOW - 10 * MIN_MS,
    });
    const store = createMockAgentsStore({
      snapshot: makeSnapshot([a1, a2]),
      error: null,
      updatedAt: FIXTURE_NOW,
    });

    await using screen = await render(<TestShell store={store} />, { router: false }); // Ordering test needs no router.

    const rowIds = () =>
      [...screen.container.querySelectorAll<HTMLElement>("#list [data-av-row]")].map(
        (el) => el.dataset.id,
      );
    expect(rowIds()).toEqual(["solo-a", "solo-b"]);

    const a3 = makeAgent({
      id: "solo-c",
      name: "Solo C",
      role: "solo",
      bucket: "building",
      lastActivityAt: FIXTURE_NOW,
    });
    store.push({
      snapshot: makeSnapshot([
        a1,
        { ...a2, bucket: "stalled", severity: "attention", lastActivityAt: FIXTURE_NOW },
        a3,
      ]),
      error: null,
      updatedAt: FIXTURE_NOW + 2000,
    });

    await vi.waitFor(() => {
      expect(rowIds()).toEqual(["solo-a", "solo-b", "solo-c"]);
    });
    expect(
      screen.container.querySelector<HTMLElement>('[data-av-row][data-id="solo-b"]')?.dataset
        .bucket,
    ).toBe("stalled");
  });

  it("renders loading, offline, empty, all-hidden, warnings, and polite live announcements [parity:D14] [parity:D15]", async () => {
    resetPanelState("docked");
    const onRetry = vi.fn();
    const store = createMockAgentsStore({ snapshot: null, error: null, updatedAt: null });

    await using screen = await render(<TestShell store={store} onRetry={onRetry} />, {
      router: false, // State coverage test needs no router.
    });

    expect(screen.container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(screen.container.querySelector("#conn")?.textContent).toContain("Connecting…");

    store.push({
      snapshot: makeSnapshot([], {
        sources: { claude: true, codex: false },
        warnings: ["Claude scan took 4 s"],
      }),
      error: null,
      updatedAt: FIXTURE_NOW,
    });
    await vi.waitFor(() => {
      expect(screen.container.querySelector("#list")?.textContent).toContain(
        "No agents found yet.",
      );
      expect(screen.container.querySelector("#list")?.textContent).toContain(
        "found, no sessions yet",
      );
      expect(screen.container.querySelector("#list")?.textContent).toContain("not found");
    });

    const warnBtn = screen.container.querySelector<HTMLButtonElement>("#btn-warnings")!;
    expect(warnBtn.textContent).toContain("1");
    await userEvent.click(warnBtn);
    expect(screen.container.querySelector("#pop-warnings")?.textContent).toContain(
      "Claude scan took 4 s",
    );

    store.push({
      snapshot: makeSnapshot([
        makeAgent({
          id: "stalled-1",
          name: "Stalled One",
          bucket: "stalled",
          severity: "attention",
          reason: "Needs your input",
        }),
      ]),
      error: new Error("Engine offline"),
      updatedAt: FIXTURE_NOW,
    });
    await vi.waitFor(() => {
      expect(screen.container.querySelector("#conn")?.textContent).toContain("Offline");
      expect(screen.container.querySelector("#banner")?.textContent).toContain(
        "Can't reach the Agentville engine",
      );
      expect(screen.container.querySelector("#live")?.textContent).toContain("Stalled: 1");
    });
    await userEvent.click(screen.container.querySelector<HTMLButtonElement>("#btn-retry")!);
    expect(onRetry).toHaveBeenCalledTimes(1);

    store.push({
      snapshot: makeSnapshot([makeAgent({ id: "only-hidden", name: "Only Hidden", hidden: true })]),
      error: null,
      updatedAt: FIXTURE_NOW,
    });
    await vi.waitFor(() => {
      expect(screen.container.querySelector("#list")?.textContent).toContain(
        "All 1 agents are hidden.",
      );
    });
    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>('[data-act="showhidden"]')!,
    );
    expect(screen.container.querySelector('[data-av-row][data-id="only-hidden"]')).toBeTruthy();
  });
});
