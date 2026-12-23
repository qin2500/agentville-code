import { MuxStage } from "../mux/MuxStage";
import { VillageCanvas } from "../village/VillageCanvas";
import { AgentvilleLayout } from "./AgentvilleLayout";

export function VillagePage() {
  return (
    <AgentvilleLayout terminal={<MuxStage />}>
      <VillageCanvas />
    </AgentvilleLayout>
  );
}
