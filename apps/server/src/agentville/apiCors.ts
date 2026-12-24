import {
  AGENTVILLE_API_PREFIX,
  AGENTVILLE_PAGE_HEADERS,
} from "@t3tools/shared/agentvilleHumanActions";
import { HttpMiddleware } from "effect/http";

import { DESKTOP_RENDERER_ORIGINS } from "../httpCors.ts";

/**
 * The CORS answer for the engine's routes, whose edits use methods the shared answer leaves out.
 * It names the app's own pages, never `*`, and leaves out the person-only header, which only the
 * desktop app's main process may send.
 */
export const agentvilleApiCors = (devOrigins: ReadonlyArray<string>) =>
  HttpMiddleware.cors({
    allowedOrigins: [...DESKTOP_RENDERER_ORIGINS, ...devOrigins],
    allowedMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: AGENTVILLE_PAGE_HEADERS,
    maxAge: 600,
  });

/** Of the path as sent: the router never resolves dots, so all of these reach the proxy. */
export const isAgentvilleApiPath = (path: string | undefined) =>
  path === AGENTVILLE_API_PREFIX || path?.startsWith(`${AGENTVILLE_API_PREFIX}/`) === true;
