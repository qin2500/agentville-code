import { useSyncExternalStore } from "react";
import type { Agent, AgentsStore } from "@t3tools/agentville-client";
import { keepOpenNotice } from "../notify/notice";
import { useNoticeStore } from "../notify/noticeStore";
import { ancestorsOf } from "../panel/teamLayout";
import { villageStore } from "../village/store";
import { buildTree } from "../../../../../packages/agentville-engine/upstream/web/src/tree-model.js";
import { observe } from "./order";

export {
  buildTree,
  family,
  layout,
  outline,
} from "../../../../../packages/agentville-engine/upstream/web/src/tree-model.js";

export interface PanelProps {
  store?: AgentsStore;
  selectedId?: string;
  onSelect?: (agent: Agent) => void;
  onActivate?: (agent: Agent, at: { x: number; y: number }) => void;
  onMenu?: (agent: Agent, point: { x: number; y: number }) => void;
  matches?: (agent: Agent) => boolean;
  /** An agent selected elsewhere, for the tree to open the way to and scroll to. */
  revealId?: string | null;
  onRevealed?: () => void;
}

export function useFleet(store = villageStore, openId?: string) {
  const { snapshot, error } = useSyncExternalStore(store.subscribe, store.getState);
  const held = useNoticeStore((s) => s.held);
  const shown = snapshot?.agents.filter((a) => !a.hidden) ?? [];
  const agents = keepOpenNotice(shown, held, openId);
  const rank = observe(agents);
  return { agents, rank, snapshot, error };
}

interface TreeNode {
  readonly a: Agent;
  readonly kids: ReadonlyArray<TreeNode>;
}

/** Everyone in these branches of the tree who isn't resting. */
export const awake = (nodes: ReadonlyArray<TreeNode>): Agent[] =>
  nodes.flatMap(({ a, kids }) => [...(a.bucket === "resting" ? [] : [a]), ...awake(kids)]);

/** The nodes above an agent, and the "+N resting" pills it can sit behind. */
export function wayTo(agents: ReadonlyArray<Agent>, id: string) {
  const byId = new Map(agents.map((a) => [a.id, a]));
  const above = ancestorsOf(id, byId);
  // Someone awake keeps the whole branch awake, so only a resting agent sits behind pills.
  if (byId.get(id)?.bucket !== "resting") return { above, pills: [] };
  const top = above.at(-1) ?? id;
  const { groups } = buildTree(agents, { allOpen: true });
  const group = groups.find(({ roots }) => roots.some(({ a }) => a.id === top));
  return { above, pills: group ? [...above, group.key] : above };
}

export function toggle(ids: Set<string>, id: string) {
  const next = new Set(ids);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** Upstream ui.js `ago`: compact age, e.g. "5m". */
export function ago(ms: number) {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  return m < 1
    ? "<1m"
    : m < 60
      ? `${m}m`
      : m < 1440
        ? `${Math.floor(m / 60)}h`
        : `${Math.floor(m / 1440)}d`;
}
