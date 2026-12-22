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
import { HttpClient, HttpClientRequest } from "effect/http";

import {
  DEFAULT_AGENTVILLE_ENGINE_URL,
  AGENTVILLE_ENGINE_URL_ENV,
  engineUrlSetting,
  parseEngineBaseUrl,
} from "./config.ts";

/* oxlint-disable t3code/no-low-value-comments -- seam marker; the orchestrator removes it at merge. */
// TODO(seam): use ENGINE_API_VERSION and EngineInfo from @t3tools/agentville-contracts once C0 merges.
/* oxlint-enable t3code/no-low-value-comments */
export const ENGINE_API_VERSION = 1;
export const EngineInfo = Schema.Struct({
  engine: Schema.String,
  state: Schema.String,
  apiVersion: Schema.Number,
  version: Schema.optionalKey(Schema.String),
  owner: Schema.optionalKey(Schema.NullOr(Schema.String)),
  pid: Schema.optionalKey(Schema.Number),
  port: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  startedAt: Schema.optionalKey(Schema.Number),
  features: Schema.optionalKey(Schema.Array(Schema.String)),
  bridge: Schema.optionalKey(Schema.Unknown),
  owners: Schema.optionalKey(Schema.Unknown),
  refusal: Schema.optionalKey(Schema.Unknown),
});
export type EngineInfo = typeof EngineInfo.Type;

/**
 * `ok`: an Agentville engine with this API version is running. `refused`: something answers on
 * the port but cannot be attached to (a refused engine, another program, a newer API). `down`:
 * nothing answers.
 */
export type EngineHealth = "ok" | "refused" | "down";

export interface EngineStatus {
  readonly engine: EngineInfo | null;
  readonly health: EngineHealth;
}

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
        HttpClientRequest.setHeaders({ accept: "application/json", origin: baseUrl }),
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
