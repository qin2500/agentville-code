import { useNavigate } from "@tanstack/react-router";
import { AgentMenu } from "../menu/AgentMenu";
import { MuxStage } from "../mux/MuxStage";
import { AgentvillePanel } from "../panel/AgentvillePanel";
import { usePanelStore } from "../panel/panelStore";
import { VillageCanvas } from "../village/VillageCanvas";
import { AgentvilleLayout } from "./AgentvilleLayout";

export function VillagePage() {
  const navigate = useNavigate();
  const panelMode = usePanelStore((s) => s.panelMode);

  return (
    <AgentvilleLayout
      panel={
        <AgentvillePanel
          onOpenThread={(params) => void navigate({ to: "/$environmentId/$threadId", params })}
        />
      }
      terminal={<MuxStage />}
    >
      <div className={panelMode === "full" ? "hidden" : "flex min-w-0 flex-1"}>
        <VillageCanvas covered={panelMode === "full"} />
      </div>
      <AgentMenu />
    </AgentvilleLayout>
  );
}
