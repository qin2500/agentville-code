/**
 * A notice an agent pushed for the user (`agent.notice`) is a display state above the bucket: it
 * beats stalled, errors and prompts in the panel, and never changes `agent.bucket`. Pure helpers,
 * ported from the legacy `web/src/ui.js`.
 */
import type { Agent, AgentsState } from "@t3tools/agentville-client";

type AgentsSnapshot = NonNullable<AgentsState["snapshot"]>;
type NoticedAgent = Pick<Agent, "bucket" | "notice">;

export const hasNotice = (agent: Pick<Agent, "notice">) => !!agent.notice;

/** The notice's one line on a row: its title, else the first non-empty line of its message. */
export const noticeLine = (notice: NonNullable<Agent["notice"]>) =>
  String(notice.title || notice.message || "")
    .split("\n")
    .find((line) => line.trim())
    ?.trim() ?? "";

const BUCKET_RANK = { stalled: 0, waiting: 1, building: 2, resting: 3 } as const;

/** @public What a row or villager shows. For the panel. */
export const displayState = (agent: NoticedAgent) => (hasNotice(agent) ? "notice" : agent.bucket);

/** Sort rank: a notice sits above stalled. */
const displayRank = (agent: NoticedAgent) => (hasNotice(agent) ? -1 : BUCKET_RANK[agent.bucket]);

/** @public Comparator: notice agents first, then the bucket order. For the panel. */
export const byDisplayRank = (a: NoticedAgent, b: NoticedAgent) => displayRank(a) - displayRank(b);

/**
 * Hides notices the user has cleared here until the server stops sending them: a poll can race the
 * clear request. A newer notice (another `at`) shows again. Forgets ids the server no longer flags.
 */
export function maskClearedNotices(
  snapshot: AgentsSnapshot,
  cleared: Map<string, number>,
): AgentsSnapshot {
  let changed = false;
  const agents = snapshot.agents.map((agent) => {
    if (!agent.notice) cleared.delete(agent.id);
    else if (cleared.get(agent.id) === agent.notice.at) {
      changed = true;
      return { ...agent, notice: null };
    }
    return agent;
  });
  return changed ? { ...snapshot, agents } : snapshot;
}

/** Set on the agent whose notice is being read, for the vendored tree too. */
export interface NoticeOpen {
  readonly noticeOpen?: boolean;
}

/** Marks the agent whose notice is being read (`held`), as long as that agent is the open one. */
export const keepOpenNotice = (
  agents: ReadonlyArray<Agent>,
  held: { readonly id: string } | null,
  openId: string | null | undefined,
): ReadonlyArray<Agent & NoticeOpen> =>
  held && held.id === openId
    ? agents.map((agent) => (agent.id === openId ? { ...agent, noticeOpen: true } : agent))
    : agents;

/**
 * @public How a panel row shows a notice, in legacy's teal, which beats every status colour (hence
 * the `!`). Unread: the tinted row and one line. Just read and still open (`held`): the message in
 * full under the row, as `body`. Otherwise null and the row keeps its status.
 */
export function noticeRow(
  agent: Pick<Agent, "id" | "notice">,
  held: { readonly id: string; readonly notice: NonNullable<Agent["notice"]> } | null,
) {
  const notice = agent.notice;
  if (notice) {
    const times = notice.count > 1 ? ` (×${notice.count})` : "";
    return {
      className:
        "border-l-[#3fe0d6]! bg-[#0b2e31]! text-[#e6fffd]! font-semibold ring-1 ring-inset ring-[#3fe0d6]/55",
      lineClassName: "text-[#3fe0d6]!",
      line: `${noticeLine(notice)}${times}`,
      body: null,
    };
  }
  if (held?.id !== agent.id) return null;
  return { className: "", lineClassName: "", line: null, body: held.notice.message };
}
