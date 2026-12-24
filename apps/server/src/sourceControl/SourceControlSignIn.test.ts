import { expect, it } from "@effect/vitest";
import { SourceControlProviderKind } from "@t3tools/contracts";
import {
  AGENTVILLE_CODE_UPSTREAM_REPO,
  setAgentvilleCodeReportRepoForTesting,
} from "@t3tools/shared/agentvilleCodeIdentity";
import type { SourceControlDriverInstance } from "@t3tools/source-control-core/server/driver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach } from "vite-plus/test";

import * as SourceControlBuiltInDrivers from "./builtInDrivers.ts";
import * as SourceControlSignIn from "./SourceControlSignIn.ts";

afterEach(() => setAgentvilleCodeReportRepoForTesting(null));

/** Asks to check and star `repository`, and returns what reached the person's GitHub account. */
const starWith = (repository: string) =>
  Effect.gen(function* () {
    const reached: string[] = [];
    const github = SourceControlProviderKind.make("github");
    const driver = {
      sourceControl: { kind: github },
      isRepositoryStarred: (_host: string, name: string) =>
        Effect.sync(() => reached.push(`check ${name}`)).pipe(Effect.as(false)),
      starRepository: (_host: string, name: string) =>
        Effect.sync(() => reached.push(`star ${name}`)).pipe(Effect.as(true)),
    } as unknown as SourceControlDriverInstance;
    const input = { provider: github, host: "github.com", repository };

    const starred = yield* Effect.gen(function* () {
      const signIn = yield* SourceControlSignIn.SourceControlSignIn;
      yield* signIn.starred(input);
      return yield* signIn.star(input);
    }).pipe(
      Effect.provide(
        SourceControlSignIn.layer.pipe(
          Layer.provide(
            Layer.succeed(
              SourceControlBuiltInDrivers.SourceControlDrivers,
              SourceControlBuiltInDrivers.fromInstances([driver]),
            ),
          ),
        ),
      ),
    );
    return { starred, reached };
  });

it.effect.each([
  { reportRepo: null, repository: AGENTVILLE_CODE_UPSTREAM_REPO },
  { reportRepo: null, repository: "example/agentville-code" },
  { reportRepo: "example/agentville-code", repository: AGENTVILLE_CODE_UPSTREAM_REPO },
])("stars nothing at $repository with $reportRepo as our own", ({ reportRepo, repository }) =>
  Effect.gen(function* () {
    setAgentvilleCodeReportRepoForTesting(reportRepo);
    expect(yield* starWith(repository)).toEqual({ starred: false, reached: [] });
  }),
);

it.effect("stars our own repository once there is one", () =>
  Effect.gen(function* () {
    setAgentvilleCodeReportRepoForTesting("example/agentville-code");
    expect(yield* starWith("example/agentville-code")).toEqual({
      starred: true,
      reached: ["check example/agentville-code", "star example/agentville-code"],
    });
  }),
);
