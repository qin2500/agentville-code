/** Agentville's agents in the command palette, in their own group below T3's results. */
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BotIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

import { type CommandPaletteGroup, ITEM_ICON_CLASS } from "../../components/CommandPalette.logic";
import { openAgentNotice } from "../notify/noticeStore";
import { usePanelStore } from "../panel/panelStore";
import { useAgentStatus } from "../panel/useAgentStatus";
import { villageAvailable } from "../prefs";
import { villageStore } from "../village/store";
import { searchAgents } from "./agentSearch";

const idle = () => () => {};
const none = () => null;

export function useAgentGroup(
  query: string,
  available = villageAvailable(),
): ReadonlyArray<CommandPaletteGroup> {
  const gt = useGT();
  const status = useAgentStatus();
  const navigate = useNavigate();
  const searching = query.trim() !== "" && available;
  // The app's notifier already keeps this store polling, so searching asks the engine for nothing.
  const snapshot = useSyncExternalStore(
    searching ? villageStore.subscribe : idle,
    searching ? () => villageStore.getState().snapshot : none,
  );
  const showHidden = usePanelStore((state) => state.filters.showHidden);
  const agents = searchAgents(snapshot?.agents ?? [], query, showHidden);
  if (agents.length === 0) return [];

  // The same selection as a click in the tree, wherever the palette was opened.
  const select = async (id: string) => {
    usePanelStore.getState().selectAgent(id);
    openAgentNotice(id);
    await navigate({ to: "/village", hash: `agent=${encodeURIComponent(id)}` });
    // The router changes the address silently; the open village follows this event.
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };

  return [
    {
      value: "agentville-agents",
      label: gt`Agents`,
      items: agents.map((agent) => ({
        kind: "action",
        value: `agentville-agent:${agent.id}`,
        searchTerms: [],
        title: agent.name,
        description: [agent.project, status(agent)].filter(Boolean).join(" · "),
        icon: <BotIcon className={ITEM_ICON_CLASS} />,
        run: () => select(agent.id),
      })),
    },
  ];
}
