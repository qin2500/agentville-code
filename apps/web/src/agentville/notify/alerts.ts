/**
 * Turns successive snapshots into what legacy did on each poll: desktop notifications, the chime,
 * the screen-reader announcement, and what the title and tab icon show. No DOM.
 */

import type { AgentsState } from "@t3tools/agentville-client";

import { hasNotice } from "./notice";
import { transitions, type Alert, type NotifyKinds } from "./transitions";

type AgentsSnapshot = NonNullable<AgentsState["snapshot"]>;

export interface AlertPrefs {
  /** Desktop notification when an agent needs a click. */
  readonly click: boolean;
  readonly kinds: NotifyKinds;
}

export interface Badge {
  /** Agents with an unread pushed notice. */
  readonly notes: number;
  readonly clicks: number;
  readonly stalled: number;
  readonly dot: "prompt" | "error" | "stalled" | null;
}

export interface AlertStep {
  readonly notify: ReadonlyArray<Alert>;
  readonly chime: boolean;
  /** Agents that newly need a click. */
  readonly newClicks: ReadonlyArray<string>;
  /** The stalled count, when it changed. */
  readonly stalledChanged: number | null;
  readonly badge: Badge;
}

export function badgeOf({ agents, counts }: AgentsSnapshot): Badge {
  const notes = agents.filter((a) => hasNotice(a) && !a.hidden).length;
  const { stalled, errors, prompts } = counts;
  const dot = prompts > 0 ? "prompt" : errors > 0 ? "error" : stalled > 0 ? "stalled" : null;
  return { notes, clicks: prompts, stalled, dot };
}

/** The window title's prefix: pushed notices first, then clicks, then stalled. */
export function titlePrefix({ notes, clicks, stalled }: Badge, clickWord: string) {
  if (notes) return `(\u2709 ${notes}) `;
  if (clicks) return `(${clicks} ${clickWord}) `;
  return stalled > 0 ? `(${stalled}) ` : "";
}

export function createAlerts() {
  let previous: AgentsSnapshot | null = null;
  let promptIds = new Set<string>();
  const fired = new Set<string>();

  return function step(snapshot: AgentsSnapshot, prefs: AlertPrefs): AlertStep {
    const agents = snapshot.agents.filter((a) => !a.hidden);
    const prompting = agents.filter(
      (a) => a.bucket === "stalled" && a.prompt && a.severity !== "error",
    );
    const fresh = previous === null ? [] : prompting.filter((a) => !promptIds.has(a.id));
    promptIds = new Set(prompting.map((a) => a.id));

    const clicks: Alert[] = prefs.click
      ? fresh.slice(0, 3).map((a) => ({
          kind: "click",
          id: a.id,
          key: `click:${a.id}:${a.since}`,
          tag: `va-prompt:${a.id}`,
          name: a.name,
          project: a.project,
          prompt: a.prompt ?? "dialog",
        }))
      : [];

    const changes = transitions(previous?.agents ?? null, snapshot.agents, prefs.kinds).filter(
      (alert) => !fired.has(alert.key),
    );
    for (const alert of changes) fired.add(alert.key);
    if (fired.size > 2000) for (const key of [...fired].slice(0, 1000)) fired.delete(key);

    const stalled = snapshot.counts.stalled;
    const was = previous?.counts.stalled;
    previous = snapshot;
    return {
      notify: [...clicks, ...changes.slice(0, 3)],
      chime: fresh.length > 0 || (was !== undefined && stalled > was),
      newClicks: fresh.map((a) => a.name),
      stalledChanged: was !== undefined && stalled !== was ? stalled : null,
      badge: badgeOf(snapshot),
    };
  };
}
