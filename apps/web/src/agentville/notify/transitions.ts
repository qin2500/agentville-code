/**
 * Which desktop notifications a new snapshot calls for, compared with the last one. A port of the
 * legacy `web/src/notify.js`: `tag` is per agent (the OS replaces, never stacks, one tag) and `key`
 * names the exact transition, so the same event never fires twice even if an agent flaps.
 */
import type { Agent } from "@t3tools/agentville-client";

export interface NotifyKinds {
  readonly input: boolean;
  readonly finished: boolean;
  readonly checks: boolean;
}

interface AlertBase {
  readonly id: string;
  readonly key: string;
  readonly tag: string;
  readonly name: string;
  readonly project: string;
}

export type Alert =
  | (AlertBase & { readonly kind: "input"; readonly needs: string })
  | (AlertBase & { readonly kind: "finished"; readonly done: boolean })
  | (AlertBase & { readonly kind: "checks"; readonly pr: string; readonly failed: number })
  | (AlertBase & { readonly kind: "click"; readonly prompt: string });

const TURN = /^Turn finished/;
const needsInput = (a: Agent) =>
  a.bucket === "stalled" &&
  a.severity !== "error" &&
  !a.prompt &&
  (!!a.ask || /^Needs your/.test(a.reason) || /send "continue"/.test(a.reason));
const finished = (a: Agent) =>
  (a.bucket === "stalled" && TURN.test(a.reason)) ||
  (a.bucket === "resting" && a.reason === "Done");
const failingPrs = (a: Agent) =>
  a.prs.filter((p) => (p.checks?.failed ?? 0) > 0 && ["open", "draft"].includes(p.state ?? ""));

/** Agents absent from `prev` never notify (nothing fires for what was true at page load). */
export function transitions(
  prev: ReadonlyArray<Agent> | null,
  next: ReadonlyArray<Agent>,
  on: Partial<NotifyKinds>,
): Alert[] {
  const before = new Map((prev ?? []).map((a) => [a.id, a]));
  const out: Alert[] = [];
  for (const a of next) {
    const p = before.get(a.id);
    if (!p || a.hidden) continue;
    const base = { id: a.id, name: a.name, project: a.project };
    if (on.input && needsInput(a) && !needsInput(p)) {
      out.push({
        ...base,
        kind: "input",
        key: `input:${a.id}:${a.since}`,
        tag: `va-input:${a.id}`,
        needs: a.ask?.needs || a.reason,
      });
    }
    if (on.finished && finished(a) && p.bucket === "building") {
      out.push({
        ...base,
        kind: "finished",
        key: `finished:${a.id}:${a.since}`,
        tag: `va-finished:${a.id}`,
        done: a.bucket === "resting",
      });
    }
    if (on.checks) {
      const was = new Map(p.prs.map((pr) => [pr.href, pr]));
      for (const pr of failingPrs(a)) {
        const old = was.get(pr.href);
        // Unknown before, or already failing.
        if (!old?.checks || old.checks.failed > 0) continue;
        const failed = pr.checks?.failed ?? 0;
        out.push({
          ...base,
          kind: "checks",
          key: `checks:${pr.href}:${failed}`,
          tag: `va-checks:${pr.href}`,
          pr: pr.id,
          failed,
        });
      }
    }
  }
  return out;
}
