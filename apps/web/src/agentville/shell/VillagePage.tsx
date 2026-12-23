import { MuxStage } from "../mux/MuxStage";
import { AgentMenu } from "../menu/AgentMenu";
import { VillageCanvas } from "../village/VillageCanvas";
import { AgentvilleLayout } from "./AgentvilleLayout";

export function VillagePage() {
  return (
    <AgentvilleLayout terminal={<MuxStage />}>
      <VillageCanvas />
      <AgentMenu />
    </AgentvilleLayout>
  );
}
