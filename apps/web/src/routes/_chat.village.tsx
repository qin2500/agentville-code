import { createFileRoute, redirect } from "@tanstack/react-router";
import { villageAvailable } from "../agentville/prefs";
import { VillagePage } from "../agentville/shell/VillagePage";

export const Route = createFileRoute("/_chat/village")({
  beforeLoad: () => {
    if (!villageAvailable()) throw redirect({ to: "/" });
  },
  component: VillagePage,
});
