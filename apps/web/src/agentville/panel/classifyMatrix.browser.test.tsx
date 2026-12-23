/**
 * Browser port of `packages/agentville-engine/upstream/e2e/classify-matrix.spec.mjs` on fixture
 * snapshots: verifies every Claude Code (17) and Codex (4) classification case renders with its
 * exact bucket, severity/prompt styling, reason, top-bar counters, and bucket counter filtering.
 */
import type { Agent } from "@t3tools/agentville-client";
import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import TopbarCounters from "../topbar/counters";
import { AgentvillePanel } from "./AgentvillePanel";
import {
  createMockAgentsStore,
  FIXTURE_NOW,
  makeAgent,
  makeSnapshot,
  MIN_MS,
  resetPanelState,
} from "./fixtures";
import { AgentsStoreContext } from "./panelStore";
import "../../index.css";

interface MatrixCase {
  readonly label: string;
  readonly agent: Partial<Agent>;
  readonly expected: {
    readonly bucket: Agent["bucket"];
    readonly reason?: string;
    readonly notBucket?: Agent["bucket"];
    readonly notReason?: string;
    readonly severity?: "error" | "prompt";
  };
}

const CLAUDE_MATRIX: ReadonlyArray<MatrixCase> = [
  {
    label: "live, turn finished 2 h ago",
    agent: {
      bucket: "stalled",
      severity: "attention",
      reason: "Turn finished — awaiting your reply",
      live: true,
      since: FIXTURE_NOW - 120 * MIN_MS,
    },
    expected: { bucket: "stalled" },
  },
  {
    label: "live, AskUserQuestion pending 10 min",
    agent: {
      bucket: "stalled",
      severity: "attention",
      prompt: "question",
      reason: "Needs a click: pick an option",
      live: true,
      since: FIXTURE_NOW - 10 * MIN_MS,
    },
    expected: {
      bucket: "stalled",
      reason: "Needs a click: pick an option",
      severity: "prompt",
    },
  },
  {
    label: "live, ExitPlanMode (plan approval) pending 10 min",
    agent: {
      bucket: "stalled",
      severity: "attention",
      prompt: "plan",
      reason: "Needs a click: approve the plan",
      live: true,
      since: FIXTURE_NOW - 10 * MIN_MS,
    },
    expected: {
      bucket: "stalled",
      reason: "Needs a click: approve the plan",
      severity: "prompt",
    },
  },
  {
    label: "live, Bash pending 45 min (permission prompt or long command)",
    agent: {
      bucket: "stalled",
      severity: "attention",
      prompt: "permission",
      reason: "Needs a click: permission prompt",
      live: true,
      since: FIXTURE_NOW - 45 * MIN_MS,
    },
    expected: {
      bucket: "stalled",
      reason: "Needs a click: permission prompt",
      severity: "prompt",
    },
  },
  {
    label: "live, interrupted by user 5 min ago",
    agent: {
      bucket: "stalled",
      severity: "attention",
      reason: "Turn finished — awaiting your reply",
      live: true,
      since: FIXTURE_NOW - 5 * MIN_MS,
    },
    expected: { bucket: "stalled" },
  },
  {
    label: "crashed (dead pid) mid tool call 5 min ago",
    agent: {
      bucket: "stalled",
      severity: "error",
      reason: "Stopped unexpectedly",
      live: false,
      since: FIXTURE_NOW - 5 * MIN_MS,
    },
    expected: { bucket: "stalled", reason: "Stopped unexpectedly", severity: "error" },
  },
  {
    label: "crashed (dead pid) right after a tool result",
    agent: {
      bucket: "stalled",
      severity: "error",
      reason: "Stopped unexpectedly",
      live: false,
      since: FIXTURE_NOW - 5 * MIN_MS,
    },
    expected: { bucket: "stalled", reason: "Stopped unexpectedly", severity: "error" },
  },
  {
    label: "crashed (no registry) right after the user prompt",
    agent: {
      bucket: "stalled",
      severity: "error",
      reason: "Stopped unexpectedly",
      live: false,
      since: FIXTURE_NOW - 5 * MIN_MS,
    },
    expected: { bucket: "stalled", reason: "Stopped unexpectedly", severity: "error" },
  },
  {
    label: "API error, process gone",
    agent: {
      bucket: "stalled",
      severity: "error",
      reason: "API error",
      live: false,
      since: FIXTURE_NOW - 5 * MIN_MS,
    },
    expected: { bucket: "stalled", reason: "API error", severity: "error" },
  },
  {
    label: "registry busy, Bash pending 45 min (long command)",
    agent: {
      bucket: "building",
      severity: null,
      reason: "",
      live: true,
      since: FIXTURE_NOW - 45 * MIN_MS,
    },
    expected: { bucket: "building" },
  },
  {
    label: "registry waiting, turn finished",
    agent: {
      bucket: "stalled",
      severity: "attention",
      reason: "Needs your input",
      live: true,
      since: FIXTURE_NOW - 2 * MIN_MS,
    },
    expected: { bucket: "stalled", reason: "Needs your input" },
  },
  {
    label: "registry idle, foreground subagent pending",
    agent: {
      bucket: "waiting",
      severity: null,
      reason: "Waiting on 1 agent",
      live: true,
      since: FIXTURE_NOW - 5 * MIN_MS,
    },
    expected: { bucket: "waiting" },
  },
  {
    label: "registry idle, blocking TaskOutput pending",
    agent: {
      bucket: "waiting",
      severity: null,
      reason: "Waiting for background work to finish",
      live: true,
      since: FIXTURE_NOW - 5 * MIN_MS,
    },
    expected: { bucket: "waiting" },
  },
  {
    label: "registry shell (unknown), Bash pending 45 min",
    agent: {
      bucket: "stalled",
      severity: "attention",
      reason: "No progress for 30 min",
      live: true,
      since: FIXTURE_NOW - 45 * MIN_MS,
    },
    expected: { bucket: "stalled", notReason: "Stopped unexpectedly" },
  },
  {
    label: "no registry status (older CLI), Bash pending 5 min",
    agent: {
      bucket: "building",
      severity: null,
      reason: "",
      live: true,
      since: FIXTURE_NOW - 5 * MIN_MS,
    },
    expected: { bucket: "building" },
  },
  {
    label: "dead pid whose registry still says busy",
    agent: {
      bucket: "stalled",
      severity: "error",
      reason: "Stopped unexpectedly",
      live: false,
      since: FIXTURE_NOW - 5 * MIN_MS,
    },
    expected: { bucket: "stalled", reason: "Stopped unexpectedly", severity: "error" },
  },
  {
    label: "exited cleanly after a finished turn",
    agent: {
      bucket: "resting",
      severity: null,
      reason: "Closed",
      live: false,
      since: FIXTURE_NOW - 5 * MIN_MS,
    },
    expected: { bucket: "resting" },
  },
];

const CODEX_MATRIX: ReadonlyArray<MatrixCase> = [
  {
    label: "Codex turn open 40 min, no completion (crash or hang)",
    agent: {
      harness: "codex",
      provider: "codex",
      kind: "thread",
      project: "matrix-codex",
      bucket: "stalled",
      severity: "attention",
      reason: "No progress for 30 min",
      live: false,
      since: FIXTURE_NOW - 40 * MIN_MS,
    },
    expected: { bucket: "stalled", notBucket: "resting" },
  },
  {
    label: "Codex turn finished 1 h ago",
    agent: {
      harness: "codex",
      provider: "codex",
      kind: "thread",
      project: "matrix-codex",
      bucket: "stalled",
      severity: "attention",
      reason: "Turn finished — awaiting your reply",
      live: false,
      since: FIXTURE_NOW - 60 * MIN_MS,
    },
    expected: { bucket: "stalled" },
  },
  {
    label: "Codex turn finished 7 h ago",
    agent: {
      harness: "codex",
      provider: "codex",
      kind: "thread",
      project: "matrix-codex",
      bucket: "resting",
      severity: null,
      reason: "Closed",
      live: false,
      since: FIXTURE_NOW - 7 * 60 * MIN_MS,
    },
    expected: { bucket: "resting" },
  },
  {
    label: "Codex error 10 min ago",
    agent: {
      harness: "codex",
      provider: "codex",
      kind: "thread",
      project: "matrix-codex",
      bucket: "stalled",
      severity: "error",
      reason: "Hit an error",
      live: false,
      since: FIXTURE_NOW - 10 * MIN_MS,
    },
    expected: { bucket: "stalled", reason: "Hit an error", severity: "error" },
  },
];

describe("classify matrix on fixture snapshots [parity:A3] [parity:A4] [parity:A12] [parity:D10]", () => {
  it("renders all 21 Claude and Codex classify-matrix cases with matching buckets, severities, reasons, and counter filters", async () => {
    resetPanelState("docked");
    const allCases = [...CLAUDE_MATRIX, ...CODEX_MATRIX];
    const agents = allCases.map((entry, idx) =>
      makeAgent({
        id:
          entry.agent.harness === "codex"
            ? `codex:d${String(idx).padStart(7, "0")}`
            : `claude-code:c${String(idx).padStart(7, "0")}`,
        name: entry.label,
        project: entry.agent.project ?? "matrix",
        ...entry.agent,
      }),
    );

    const snapshot = makeSnapshot(agents);
    const store = createMockAgentsStore({ snapshot, error: null, updatedAt: FIXTURE_NOW });

    await using screen = await render(
      <AgentsStoreContext value={store}>
        <div className="flex h-screen flex-col">
          <header className="flex h-11 items-center border-b px-4">
            <TopbarCounters />
          </header>
          <div className="flex min-h-0 flex-1">
            <AgentvillePanel />
          </div>
        </div>
      </AgentsStoreContext>,
      { router: false }, // Panel matrix tests run without route navigation.
    );

    // Reveal resting solos so the 2 resting cases are also asserted in the DOM.
    const soloCaret = screen.container.querySelector<HTMLButtonElement>(
      '[data-av-chev][data-id="__solo"]',
    );
    expect(soloCaret).toBeTruthy();
    await userEvent.click(soloCaret!);

    for (let i = 0; i < allCases.length; i++) {
      const entry = allCases[i]!;
      const agent = agents[i]!;
      const row = screen.container.querySelector<HTMLElement>(
        `[data-av-row][data-id="${agent.id}"]`,
      );
      expect(row, `row rendered for "${entry.label}"`).toBeTruthy();
      expect(row!.dataset.bucket, entry.label).toBe(entry.expected.bucket);
      if (entry.expected.notBucket) {
        expect(row!.dataset.bucket, entry.label).not.toBe(entry.expected.notBucket);
      }
      if (entry.expected.reason) {
        expect(row!.textContent, entry.label).toContain(entry.expected.reason);
      }
      if (entry.expected.notReason) {
        expect(row!.textContent, entry.label).not.toContain(entry.expected.notReason);
      }
      if (entry.expected.severity) {
        expect(row!.dataset.severity, entry.label).toBe(entry.expected.severity);
      }
    }

    // Top-bar counters reflect the exact matrix totals: 15 stalled (6 errors, 3 prompts), 2 waiting, 2 building.
    const stalledBtn = screen.container.querySelector<HTMLButtonElement>(
      '#counters button[data-bucket="stalled"]',
    )!;
    const errorsBtn = screen.container.querySelector<HTMLButtonElement>(
      '#counters button[data-bucket="error"]',
    )!;
    const promptsBtn = screen.container.querySelector<HTMLButtonElement>(
      '#counters button[data-bucket="prompt"]',
    )!;
    const waitingBtn = screen.container.querySelector<HTMLButtonElement>(
      '#counters button[data-bucket="waiting"]',
    )!;
    const buildingBtn = screen.container.querySelector<HTMLButtonElement>(
      '#counters button[data-bucket="building"]',
    )!;

    expect(stalledBtn.textContent).toContain("15");
    expect(errorsBtn.textContent).toContain("6");
    expect(promptsBtn.textContent).toContain("3");
    expect(promptsBtn.textContent).toContain("Need a click");
    expect(waitingBtn.textContent).toContain("2");
    expect(buildingBtn.textContent).toContain("2");

    // Clicking "Need a click" filters down to the exact 3 prompt rows and toggles back.
    await userEvent.click(promptsBtn);
    expect(promptsBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.container.querySelectorAll("#list [data-av-row]")).toHaveLength(3);
    expect(
      screen.container.querySelectorAll('#list [data-av-row][data-severity="prompt"]'),
    ).toHaveLength(3);

    // Clicking "Errors" switches to the 6 red error rows.
    await userEvent.click(errorsBtn);
    expect(errorsBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.container.querySelectorAll("#list [data-av-row]")).toHaveLength(6);
    expect(
      screen.container.querySelectorAll('#list [data-av-row][data-severity="error"]'),
    ).toHaveLength(6);

    // Clicking "Errors" again clears the bucket filter.
    await userEvent.click(errorsBtn);
    expect(errorsBtn.getAttribute("aria-pressed")).toBe("false");
    expect(screen.container.querySelectorAll("#list [data-av-row]")).toHaveLength(allCases.length);
  });
});
