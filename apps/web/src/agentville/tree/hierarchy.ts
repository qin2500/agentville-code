import { useMemo, useSyncExternalStore } from "react";
import type { Agent, AgentsStore } from "@t3tools/agentville-client";
import { villageStore } from "../village/store";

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
  onActivate?: (agent: Agent) => void;
  onMenu?: (agent: Agent, point: { x: number; y: number }) => void;
  matches?: (agent: Agent) => boolean;
}

export function useFleet(store = villageStore) {
  const { snapshot, error } = useSyncExternalStore(store.subscribe, store.getState);
  const agents = useMemo(() => snapshot?.agents.filter((a) => !a.hidden) ?? [], [snapshot]);
  return { agents, snapshot, error };
}

export function toggle(ids: Set<string>, id: string) {
  const next = new Set(ids);
  if (!next.delete(id)) next.add(id);
  return next;
}
