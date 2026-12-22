import { ORCHESTRATION_PROTOCOL_HEADER } from "@t3tools/contracts";
import {
  AGENTVILLE_CODE_DEV_URL_SCHEME_PREFIX,
  AGENTVILLE_CODE_URL_SCHEME_PREFIX,
} from "@t3tools/shared/agentvilleCodeIdentity";

export const browserApiCorsAllowedMethods = ["GET", "POST", "OPTIONS"] as const;
export const browserApiCorsAllowedHeaders = [
  "authorization",
  "b3",
  "traceparent",
  "content-type",
  "content-encoding",
  "dpop",
  "if-none-match",
  "if-modified-since",
  // Disk-image previews probe with a suffix range (`bytes=-512`), which is not CORS-safelisted.
  "range",
  ORCHESTRATION_PROTOCOL_HEADER,
] as const;
export const browserApiCorsExposedHeaders = ["etag", "content-range", "content-encoding"] as const;

export const DESKTOP_RENDERER_ORIGINS = [
  `${AGENTVILLE_CODE_URL_SCHEME_PREFIX}app`,
  `${AGENTVILLE_CODE_DEV_URL_SCHEME_PREFIX}app`,
] as const;

/** MCP refuses every browser Origin with 403, so the browser CORS layer must not answer for it. */
export const MCP_HTTP_PATH = "/mcp";
