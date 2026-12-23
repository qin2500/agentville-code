/**
 * T3's own Claude sign-in and sign-out are fenced while an Agentville engine with saved accounts
 * runs (PLAN 1.6): that engine switches the default Claude login, and T3 signing it in or out
 * would change it from under the switcher. Instances with their own Claude home are not affected.
 */
import * as NodeOS from "node:os";
import { ENGINE_API_VERSION } from "@t3tools/agentville-contracts";
import * as Effect from "effect/Effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  AGENTVILLE_VIA,
  AGENTVILLE_VIA_HEADER,
  DEFAULT_AGENTVILLE_ENGINE_URL,
  engineUrlSetting,
  parseEngineBaseUrl,
} from "./config.ts";

export const MANAGED_BY_AGENTVILLE =
  "Agentville manages this Claude login. Sign in or out from the Account menu in Agentville.";
export const UNCHECKED =
  "Agentville is running, but its saved accounts couldn't be checked. Sign in or out from the Account menu in Agentville.";

const PROBE_TIMEOUT = "2 seconds";

const EngineProbe = Schema.Struct({
  engine: Schema.Literal("agentville"),
  state: Schema.String,
  apiVersion: Schema.Number,
});
const SavedAccounts = Schema.Struct({ accounts: Schema.Array(Schema.Unknown) });
const decodeProbe = Schema.decodeUnknownOption(EngineProbe);
const decodeAccounts = Schema.decodeUnknownOption(SavedAccounts);

const withoutTrailingSlash = (path: string) => path.replace(/\/+$/u, "");

/**
 * Whether a `claude` run with this environment uses the user's default Claude home (`~/.claude`
 * for this user), the one the engine switches. `home` is the user's home directory.
 */
export function usesDefaultClaudeHome(environment: NodeJS.ProcessEnv, home: string) {
  const configured = environment.CLAUDE_CONFIG_DIR?.trim() ?? "";
  const claudeHome =
    configured !== ""
      ? configured
      : `${withoutTrailingSlash(environment.HOME?.trim() || home)}/.claude`;
  return withoutTrailingSlash(claudeHome) === `${withoutTrailingSlash(home)}/.claude`;
}

/**
 * Why T3 must not sign the default Claude login in or out now, or undefined when it may: no
 * engine answers, the engine keeps no saved accounts, or the instance has its own Claude home.
 */
export const claudeSignInRefusal = Effect.fn("AgentvilleBridge.claudeSignInRefusal")(
  function* (input: {
    readonly environment: NodeJS.ProcessEnv;
    /** This user's home; the server's own by default. */
    readonly home?: string;
    /** The engine's origin; the configured one when absent. */
    readonly baseUrl?: string;
  }) {
    if (!usesDefaultClaudeHome(input.environment, input.home ?? NodeOS.homedir())) return undefined;
    const baseUrl =
      input.baseUrl ??
      parseEngineBaseUrl(
        yield* engineUrlSetting.pipe(Effect.orElseSucceed(() => DEFAULT_AGENTVILLE_ENGINE_URL)),
      ) ??
      DEFAULT_AGENTVILLE_ENGINE_URL;
    const client = yield* HttpClient.HttpClient;
    const get = (path: string) =>
      client
        .execute(
          HttpClientRequest.get(`${baseUrl}${path}`).pipe(
            HttpClientRequest.setHeaders({
              accept: "application/json",
              origin: baseUrl,
              [AGENTVILLE_VIA_HEADER]: AGENTVILLE_VIA,
            }),
          ),
        )
        .pipe(
          Effect.flatMap((response) =>
            response.json.pipe(
              Effect.map((body) => ({ status: response.status, body })),
              Effect.orElseSucceed(() => ({ status: response.status, body: null as unknown })),
            ),
          ),
          Effect.scoped,
          Effect.timeout(PROBE_TIMEOUT),
          Effect.option,
        );
    const probe = yield* get("/api/engine");
    const engine = Option.flatMap(probe, (answer) =>
      answer.status === 200 ? decodeProbe(answer.body) : Option.none(),
    );
    // Nothing, or something other than a running engine of this API, answers: T3 may go ahead.
    if (
      Option.isNone(engine) ||
      engine.value.state !== "running" ||
      engine.value.apiVersion !== ENGINE_API_VERSION
    ) {
      return undefined;
    }
    const saved = yield* get("/api/accounts");
    if (Option.isNone(saved)) return UNCHECKED;
    // 501: this engine keeps no accounts at all (tests, platforms without account switching).
    if (saved.value.status === 501) return undefined;
    const accounts = saved.value.status === 200 ? decodeAccounts(saved.value.body) : Option.none();
    if (Option.isNone(accounts)) return UNCHECKED;
    return accounts.value.accounts.length > 0 ? MANAGED_BY_AGENTVILLE : undefined;
  },
  (effect) =>
    effect.pipe(
      // Whatever answers on the port must not send the probe elsewhere.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.provide(FetchHttpClient.layer),
    ),
);
