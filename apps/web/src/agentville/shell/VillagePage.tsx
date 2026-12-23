import type { Agent } from "@t3tools/agentville-client";
import { useNavigate } from "@tanstack/react-router";
import { AgentvillePanel } from "../panel/AgentvillePanel";
import { usePanelStore } from "../panel/panelStore";
import { TerminalStage } from "../terminal/TerminalStage";
import { VillageCanvas } from "../village/VillageCanvas";
import { AgentvilleLayout } from "./AgentvilleLayout";

export function VillagePage() {
  const navigate = useNavigate();
  const panelMode = usePanelStore((s) => s.panelMode);

  const handleActivateAgent = (agent: Agent) => {
    const target = agent.t3;
    if (agent.owner === "t3" && target?.environmentId && target.threadId) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: target.environmentId, threadId: target.threadId },
      });
    }
  };

  return (
    <AgentvilleLayout
      panel={<AgentvillePanel onActivateAgent={handleActivateAgent} />}
      terminal={<TerminalStage />}
    >
      <div className={panelMode === "full" ? "hidden" : "flex min-w-0 flex-1"}>
        <VillageCanvas covered={panelMode === "full"} />
      </div>
    </AgentvilleLayout>
  );
}
