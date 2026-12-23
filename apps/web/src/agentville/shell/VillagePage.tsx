import { TerminalStage } from "../terminal/TerminalStage";
import { VillageCanvas } from "../village/VillageCanvas";
import { AgentvilleLayout } from "./AgentvilleLayout";

export function VillagePage() {
  return (
    <AgentvilleLayout terminal={<TerminalStage />}>
      <VillageCanvas />
    </AgentvilleLayout>
  );
}
