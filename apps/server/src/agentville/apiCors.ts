import {
  AGENTVILLE_API_PREFIX,
  AGENTVILLE_PAGE_HEADERS,
} from "@t3tools/shared/agentvilleHumanActions";
import * as Effect from "effect/Effect";
import { HttpMiddleware, HttpServerRequest, type HttpServerResponse } from "effect/http";

import { DESKTOP_RENDERER_ORIGINS } from "../httpCors.ts";
import { ARTIFACT_VIEW_PREFIX } from "./config.ts";

const PREFIXES = [AGENTVILLE_API_PREFIX, ARTIFACT_VIEW_PREFIX];

const corsFor = (allowedOrigins: ReadonlyArray<string>) =>
  HttpMiddleware.cors({
    allowedOrigins,
    allowedMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: AGENTVILLE_PAGE_HEADERS,
    maxAge: 600,
  });

/**
 * Names the app's own pages, never `*`, and leaves out the person-only header. The packaged desktop
 * app removes its page's Origin, so a request without one gets that page's name; any other page
 * sends its Origin, even if only `null`.
 */
export const agentvilleApiCors = (devOrigins: ReadonlyArray<string>) => {
  const named = corsFor([...DESKTOP_RENDERER_ORIGINS, ...devOrigins]);
  const unnamed = corsFor([DESKTOP_RENDERER_ORIGINS[0]]);
  return <E, R>(httpApp: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) => {
    const whenNamed = named(httpApp);
    const whenUnnamed = unnamed(httpApp);
    return Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
      request.headers.origin === undefined ? whenUnnamed : whenNamed,
    );
  };
};

/** Of the path as sent: the router never resolves dots, so all of these reach the proxy. */
export const isAgentvillePath = (path: string | undefined) =>
  PREFIXES.some((prefix) => path === prefix || path?.startsWith(`${prefix}/`));
