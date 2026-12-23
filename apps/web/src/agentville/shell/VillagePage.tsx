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
      {/* Full panel: no box of its own, so the peek column can sit beside the panel. */}
      <div className={panelMode === "full" ? "contents" : "flex min-w-0 flex-1"}>
        <VillageCanvas covered={panelMode === "full"} />
      </div>
      <AgentMenu />
    </AgentvilleLayout>
  );
}
