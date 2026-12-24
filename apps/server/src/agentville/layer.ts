/**
 * Agentville's server routes (`/api/agentville/_status`, the `/api/agentville/*` engine proxy,
 * `/artifact-view/*`) and the engine bridge. `server.ts` merges this one layer into its routes.
 */
import * as Layer from "effect/Layer";

import * as ProjectionStoreV2 from "../orchestration-v2/ProjectionStore.ts";
import * as PortHolder from "../process/portHolder.ts";
import * as AgentvilleBridge from "./AgentvilleBridge.ts";
import * as AgentvilleEngine from "./AgentvilleEngine.ts";
import * as AgentvilleProxy from "./AgentvilleProxy.ts";

export const layer = Layer.merge(
  AgentvilleProxy.routesLayer,
  AgentvilleBridge.layer.pipe(Layer.provide(ProjectionStoreV2.layer)),
).pipe(Layer.provide(PortHolder.layer), Layer.provideMerge(AgentvilleEngine.layer));
