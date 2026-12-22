/**
 * The Agentville engine, attach-only. launchd (`local.agentville.server`) is the engine's only
 * supervisor, so this service probes whatever answers at the configured loopback URL and reports
 * it. It never spawns, restarts or signals a process.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { ENGINE_API_VERSION, EngineInfo, type EngineStatus } from "@t3tools/agentville-contracts";

import {
  AGENTVILLE_VIA,
  AGENTVILLE_VIA_HEADER,
  DEFAULT_AGENTVILLE_ENGINE_URL,
  AGENTVILLE_ENGINE_URL_ENV,
  engineUrlSetting,
  parseEngineBaseUrl,
} from "./config.ts";

/**
 * `ok`: an Agentville engine with this API version is running. `refused`: something answers on
 * the port but cannot be attached to (a refused engine, another program, a newer API). `down`:
 * nothing answers.
 */
export type EngineHealth = EngineStatus["health"];

export class AgentvilleEngine extends Context.Service<
  AgentvilleEngine,
  {
    /** The engine's loopback origin, such as `http://127.0.0.1:5275`. */
    readonly baseUrl: string;
    /** Probes `GET /api/engine` once. Never fails. */
    readonly status: Effect.Effect<EngineStatus>;
  }
>()("t3/agentville/AgentvilleEngine") {}

const PROBE_TIMEOUT = "2 seconds";

const decodeEngineInfo = Schema.decodeUnknownOption(EngineInfo);

export const classifyEngineInfo = (info: EngineInfo): EngineHealth =>
  info.engine === "agentville" && info.state === "running" && info.apiVersion === ENGINE_API_VERSION
    ? "ok"
    : "refused";

export const make = Effect.fn("AgentvilleEngine.make")(function* (baseUrl: string) {
  const client = yield* HttpClient.HttpClient;
  const status: Effect.Effect<EngineStatus> = Effect.gen(function* () {
    const response = yield* client.execute(
      HttpClientRequest.get(`${baseUrl}/api/engine`).pipe(
        // The engine's local guard compares Origin with its own origin.
        HttpClientRequest.setHeaders({
          accept: "application/json",
          origin: baseUrl,
          [AGENTVILLE_VIA_HEADER]: AGENTVILLE_VIA,
        }),
      ),
    );
    const body = yield* response.json.pipe(Effect.option);
    const engine = Option.flatMap(body, decodeEngineInfo);
    if (Option.isNone(engine)) return { engine: null, health: "refused" } as const;
    // A refused engine answers /api/engine with 200 and `state: 'refused'`.
    const health = response.status === 200 ? classifyEngineInfo(engine.value) : "refused";
    return { engine: engine.value, health };
  }).pipe(
    Effect.scoped,
    // Whatever answers on the port must not send the probe elsewhere.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.timeout(PROBE_TIMEOUT),
    Effect.orElseSucceed((): EngineStatus => ({ engine: null, health: "down" })),
  );
  return AgentvilleEngine.of({ baseUrl, status });
});

/** Reads `AGENTVILLE_ENGINE_URL`; a value that is not a loopback HTTP origin falls back to the default. */
export const layer = Layer.effect(
  AgentvilleEngine,
  Effect.gen(function* () {
    const raw = yield* engineUrlSetting.pipe(
      Effect.orElseSucceed(() => DEFAULT_AGENTVILLE_ENGINE_URL),
    );
    const parsed = parseEngineBaseUrl(raw);
    if (parsed === undefined) {
      yield* Effect.logWarning(
        `${AGENTVILLE_ENGINE_URL_ENV} must be a loopback http origin; using ${DEFAULT_AGENTVILLE_ENGINE_URL}.`,
      );
    }
    return yield* make(parsed ?? DEFAULT_AGENTVILLE_ENGINE_URL);
  }),
);

/** A fixed engine URL, for tests. */
export const layerWithBaseUrl = (baseUrl: string) => Layer.effect(AgentvilleEngine, make(baseUrl));
