import { createFileRoute } from "@tanstack/react-router";

import { AgentvilleSettings } from "../agentville/settings/AgentvilleSettings";

export const Route = createFileRoute("/_chat/settings/agentville")({
  component: AgentvilleSettings,
});
