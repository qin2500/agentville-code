/**
 * Sends the Agentville decisions only a person may make. The page signs in with a bearer token,
 * which the server refuses for these, so the main process adds the secret it shares with its own
 * server. The page never sees the secret, and only the app's own top page may ask.
 */
import {
  AgentvilleHumanActionRequest,
  AgentvilleHumanActionResponse,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
} from "@t3tools/contracts";
import {
  AGENTVILLE_API_PREFIX,
  AGENTVILLE_HUMAN_HEADER,
  isAgentvilleHumanAction,
} from "@t3tools/shared/agentvilleHumanActions";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as DesktopCustomFrontend from "../app/DesktopCustomFrontend.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";
import { getDesktopUrl } from "../electron/ElectronProtocol.ts";
import * as IpcChannels from "../ipc/channels.ts";
import { type DesktopIpcInvokeEvent, makeIpcMethod } from "../ipc/DesktopIpc.ts";
import { sameOrigin } from "./permissionGuards.ts";

export class AgentvilleHumanActionRefusedError extends Schema.TaggedError<AgentvilleHumanActionRefusedError>()(
  "AgentvilleHumanActionRefusedError",
  { reason: Schema.Literals(["sender", "route", "server"]) },
) {
  override get message(): string {
    switch (this.reason) {
      case "sender":
        return "Only Agentville Code's own page may do this.";
      case "route":
        return "This is not an action the page may ask for.";
      case "server":
        return "Agentville needs this app's own local server.";
    }
  }
}

/** Carries no cause: an HTTP client error prints its request, and the secret with it. */
export class AgentvilleHumanActionFailedError extends Schema.TaggedError<AgentvilleHumanActionFailedError>()(
  "AgentvilleHumanActionFailedError",
  {},
) {
  override get message(): string {
    return "The local server did not answer.";
  }
}

const isTopFrameOf = (event: DesktopIpcInvokeEvent | undefined, applicationUrl: string) => {
  const frame = event?.senderFrame as
    | { readonly url?: unknown; readonly parent?: unknown }
    | null
    | undefined;
  return (
    frame !== null &&
    frame !== undefined &&
    frame.parent === null &&
    typeof frame.url === "string" &&
    sameOrigin(frame.url, applicationUrl)
  );
};

export const humanAction = makeIpcMethod({
  channel: IpcChannels.AGENTVILLE_HUMAN_ACTION_CHANNEL,
  payload: AgentvilleHumanActionRequest,
  result: AgentvilleHumanActionResponse,
  handler: Effect.fn("desktop.agentville.humanAction")(function* (request, event) {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const customFrontend = yield* DesktopCustomFrontend.DesktopCustomFrontend;
    // A custom frontend is served from the app's origin, but it is not the app's own page.
    if (
      customFrontend.current() !== undefined ||
      !isTopFrameOf(event, getDesktopUrl(environment.isDevelopment))
    ) {
      return yield* new AgentvilleHumanActionRefusedError({ reason: "sender" });
    }
    if (!isAgentvilleHumanAction(request.method, request.path)) {
      return yield* new AgentvilleHumanActionRefusedError({ reason: "route" });
    }

    const auth = yield* DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth;
    const token = yield* auth.getBearerToken;
    const pool = yield* DesktopBackendPool.DesktopBackendPool;
    const primary = (yield* pool.list).find(
      (instance) => instance.id === PRIMARY_LOCAL_ENVIRONMENT_ID,
    );
    const config = primary === undefined ? Option.none() : yield* primary.currentConfig;
    if (Option.isNone(config)) {
      return yield* new AgentvilleHumanActionRefusedError({ reason: "server" });
    }
    const { bootstrap, httpBaseUrl } = config.value;
    const secret = bootstrap.desktopHumanSecret;
    if (secret === undefined || httpBaseUrl.hostname !== "127.0.0.1") {
      return yield* new AgentvilleHumanActionRefusedError({ reason: "server" });
    }

    const httpClient = yield* HttpClient.HttpClient;
    const sent = HttpClientRequest.make(request.method)(
      new URL(`${AGENTVILLE_API_PREFIX}${request.path}`, httpBaseUrl),
    ).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.setHeader(AGENTVILLE_HUMAN_HEADER, secret),
      request.body === undefined
        ? (self) => self
        : HttpClientRequest.bodyText(request.body, "application/json"),
    );
    return yield* Effect.gen(function* () {
      const response = yield* httpClient.execute(sent);
      return {
        status: response.status,
        contentType: response.headers["content-type"] ?? null,
        body: yield* response.text,
      };
    }).pipe(
      Effect.scoped,
      Effect.tapError(({ reason }) =>
        Effect.logWarning("agentville decision was not sent", { reason: reason._tag }),
      ),
      Effect.mapError(() => new AgentvilleHumanActionFailedError()),
    );
  }),
});
