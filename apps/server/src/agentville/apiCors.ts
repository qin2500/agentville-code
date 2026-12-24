import { AGENTVILLE_API_PREFIX } from "@t3tools/shared/agentvilleHumanActions";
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
    allowedHeaders: ["authorization", "content-type"],
    maxAge: 600,
  });

/** The router also accepts other letter case, doubled slashes and escapes; this does not. */
export const isAgentvilleApiPath = (path: string | undefined) =>
  path !== undefined &&
  (path === AGENTVILLE_API_PREFIX || path.startsWith(`${AGENTVILLE_API_PREFIX}/`)) &&
  !/\/\/|%2f|%5c/i.test(path) &&
  new URL(path, "http://localhost").pathname === path;
