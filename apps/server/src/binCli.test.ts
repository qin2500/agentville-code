import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  setAgentvilleCodeReleaseRepoForTesting,
  setAgentvilleCodeReportRepoForTesting,
} from "@t3tools/shared/agentvilleCodeIdentity";
import * as NetService from "@t3tools/shared/Net";
import * as Effect from "effect/Effect";
import type { Command } from "effect/cli";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";

import { makeCli, runCliWith } from "./binCli.ts";

const CliTestLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
);

it.effect("root help stubs describe each subcommand like the subcommand itself", () =>
  Effect.gen(function* () {
    const describe = (cli: Command.Command.Any) =>
      cli.subcommands
        .flatMap((group) => group.commands)
        .map(({ name, description, shortDescription }) => ({
          name,
          description,
          shortDescription,
        }));
    const stubs = describe(yield* makeCli({ args: [], cloudEnabled: true }));
    const loaded = describe(yield* makeCli({ cloudEnabled: true }));
    assert.deepStrictEqual(stubs, loaded);
  }),
);

it.effect.each([
  { reportRepo: null, names: [] },
  { reportRepo: "example/agentville-code", names: ["feedback", "triage"] },
])("has the report commands $names with $reportRepo as the report repository", (input) =>
  Effect.gen(function* () {
    setAgentvilleCodeReportRepoForTesting(input.reportRepo);
    const cli = yield* makeCli();
    const names = cli.subcommands.flatMap((group) => group.commands.map(({ name }) => name));
    assert.deepEqual(
      names.filter((name) => name === "feedback" || name === "triage"),
      input.names,
    );
    assert.include(names, "doctor");
  }).pipe(Effect.ensuring(Effect.sync(() => setAgentvilleCodeReportRepoForTesting(null)))),
);

it.effect.each([
  { releaseRepo: null, names: [] },
  { releaseRepo: "example/agentville-code", names: ["up", "service", "update"] },
])("offers $names in the help with $releaseRepo as the release repository", (input) =>
  Effect.gen(function* () {
    setAgentvilleCodeReleaseRepoForTesting(input.releaseRepo);
    yield* runCliWith(["--help"], { version: "0.0.0" });
    const output = (yield* TestConsole.logLines).map(String).join("\n");
    const listed = ["up", "service", "update", "serve"].filter((name) =>
      new RegExp(`^ *${name}\\b`, "mu").test(output),
    );
    assert.deepEqual(listed, [...input.names, "serve"]);
  }).pipe(
    Effect.ensuring(Effect.sync(() => setAgentvilleCodeReleaseRepoForTesting(null))),
    Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer))),
  ),
);

it.effect("makeCli eagerly loads real subcommands for --wizard=true", () =>
  Effect.gen(function* () {
    const cli = yield* makeCli({ args: ["--wizard=true"] });
    const serviceSubcommand = cli.subcommands
      .flatMap((group) => group.commands)
      .find((command) => command.name === "service");
    assert.isDefined(serviceSubcommand);
    const nestedNames = serviceSubcommand.subcommands.flatMap((group) =>
      group.commands.map((command) => command.name),
    );
    assert.include(nestedNames, "status");
    assert.include(nestedNames, "install");
  }),
);

it.effect("runCliWith renders full subcommand help for `avcode --help true service`", () =>
  Effect.gen(function* () {
    yield* runCliWith(["--help", "true", "service"], { version: "0.0.0" });
    const output = (yield* TestConsole.logLines).map(String).join("\n");

    assert.include(output, "avcode service");
    assert.include(output, "Agentville Code background service");
    assert.notInclude(output, "T3 Code");
    assert.include(output, "install");
    assert.include(output, "status");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);
