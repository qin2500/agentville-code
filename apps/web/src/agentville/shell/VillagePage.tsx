import { AgentMenu } from "../menu/AgentMenu";
import { VillageCanvas } from "../village/VillageCanvas";
import { AgentvilleLayout } from "./AgentvilleLayout";

export function VillagePage() {
  return (
    <AgentvilleLayout>
      <VillageCanvas />
      <AgentMenu />
    </AgentvilleLayout>
  );
}
