import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";

import { BOOT_SERVICE_LAUNCHD_LABEL } from "./cloud/bootService.ts";
import {
  agentApprovalAppUrlConfig,
  hostedAppUrlConfig,
  relayUrlConfig,
} from "./cloud/publicConfig.ts";
import * as ServerConfig from "./config.ts";
import { DESKTOP_RENDERER_ORIGINS } from "./httpCors.ts";
import { resolveBaseDir } from "./os-jank.ts";
import * as ManagedPolicy from "./policy/ManagedPolicy.ts";
import * as ServerSettings from "./serverSettings.ts";
import * as AnalyticsService from "./telemetry/AnalyticsService.ts";

describe("Server isolation and outbound defaults", () => {
  it.effect("resolves default server home under ~/.agentville-code, never ~/.t3", () =>
    Effect.gen(function* () {
      const baseDir = yield* resolveBaseDir(undefined);
      assert.equal(baseDir, "/home/developer/.agentville-code");
      assert.notInclude(baseDir, "/.t3");
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          NodeServices.layer,
          Layer.succeed(HostProcess.HomeDirectory, "/home/developer"),
        ),
      ),
    ),
  );

  it("uses fork schemes and launchd label with no upstream defaults", () => {
    assert.deepEqual(DESKTOP_RENDERER_ORIGINS, [
      "agentville-code://app",
      "agentville-code-dev://app",
    ]);
    assert.equal(BOOT_SERVICE_LAUNCHD_LABEL, "dev.agentville.code.service");
    assert.equal(AnalyticsService.DEFAULT_TELEMETRY_INGEST_HOST, "");
    assert.notMatch(AnalyticsService.DEFAULT_TELEMETRY_INGEST_HOST, /t3\.codes/i);
  });

  it.effect("leaves hosted app and relay URL configs unset by default", () =>
    Effect.gen(function* () {
      const emptyProvider = ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }));
      const hosted = yield* Effect.exit(hostedAppUrlConfig.pipe(Effect.provide(emptyProvider)));
      const approval = yield* Effect.exit(
        agentApprovalAppUrlConfig.pipe(Effect.provide(emptyProvider)),
      );
      const relay = yield* Effect.exit(relayUrlConfig.pipe(Effect.provide(emptyProvider)));

      assert.isTrue(Exit.isFailure(hosted));
      assert.isTrue(Exit.isFailure(approval));
      assert.isTrue(Exit.isFailure(relay));
    }),
  );

  it.effect(
    "sends zero analytics HTTP requests by default even if tier is raised without an ingest host",
    () =>
      Effect.gen(function* () {
        let requestCount = 0;
        const client = HttpClient.make((request) => {
          requestCount += 1;
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response(null, { status: 204 })),
          );
        });

        yield* Effect.flatMap(AnalyticsService.AnalyticsService, (analytics) =>
          Effect.gen(function* () {
            const status = yield* analytics.status;
            assert.equal(status.effectiveTier, "off");
            const queued = yield* analytics.record("app.started");
            assert.isFalse(queued);
            yield* analytics.flush;
          }),
        ).pipe(
          Effect.provide(
            AnalyticsService.layer.pipe(
              Layer.provide(
                Layer.mergeAll(
                  ServerConfig.ServerConfig.layerTest(process.cwd(), {
                    prefix: "avcode-telemetry-",
                  }),
                  ConfigProvider.layer(ConfigProvider.fromUnknown({})),
                  Layer.succeed(HostProcess.Environment, {}),
                  Layer.succeed(HostProcess.Platform, "darwin"),
                  Layer.succeed(HostProcess.Architecture, "arm64"),
                  Layer.succeed(HttpClient.HttpClient, client),
                  ManagedPolicy.layerTest(undefined),
                  ServerSettings.layerTest({}),
                ),
              ),
            ),
          ),
        );

        assert.equal(requestCount, 0);
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );
});
