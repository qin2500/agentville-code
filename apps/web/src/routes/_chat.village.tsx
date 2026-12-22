import { createFileRoute, redirect } from "@tanstack/react-router";
import { villageAvailable } from "../agentville/prefs";
import { AgentvilleLayout } from "../agentville/shell/AgentvilleLayout";
import { VillageCanvas } from "../agentville/village/VillageCanvas";

export const Route = createFileRoute("/_chat/village")({
  beforeLoad: () => {
    if (!villageAvailable()) throw redirect({ to: "/" });
  },
  component: VillagePage,
});

export function VillagePage() {
  return (
    <AgentvilleLayout>
      <VillageCanvas />
    </AgentvilleLayout>
  );
}
