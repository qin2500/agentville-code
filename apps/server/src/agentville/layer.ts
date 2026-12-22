/**
 * Agentville's server routes: `/api/agentville/_status`, the `/api/agentville/*` engine proxy and
 * `/artifact-view/*`. `server.ts` merges this one layer into its routes.
 */
import * as Layer from "effect/Layer";

import * as AgentvilleEngine from "./AgentvilleEngine.ts";
import * as AgentvilleProxy from "./AgentvilleProxy.ts";

export const layer = AgentvilleProxy.routesLayer.pipe(Layer.provideMerge(AgentvilleEngine.layer));
