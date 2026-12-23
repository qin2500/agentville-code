import { createEngineClient } from "@t3tools/agentville-client";
import { EnvironmentId, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { canOpen, previewAction, runAction } from "./actions";
import { firstTurn } from "./thread";

const upstream = `${import.meta.dirname}/../../../../../packages/agentville-engine/upstream/server`;
const cwd = "/work/sample";
const fixtures = [
  { prompt: "hello" },
  {
    prompt: "--leading-flag\n  don't trim 🧰  ",
    name: "Review this",
    model: "opus[1m]",
    effort: "xhigh",
    permissionMode: "plan",
    worktree: true,
  },
  { prompt: '$(echo test) | %PATH% & "quoted"', model: "sonnet", permissionMode: "dontAsk" },
];

it("[parity:B1] preserves the legacy command byte for byte and sends only the confirmation and provider", async () => {
  const { startPlan, display } = await import(/* @vite-ignore */ `${upstream}/actions.mjs`);
  const projects = [{ dir: cwd, name: "sample" }];
  for (const fixture of fixtures) {
    const body = { kind: "start", provider: "claude", cwd, ...fixture };
    const expected = display(startPlan(body, projects));
    const requests: unknown[] = [];
    const client = createEngineClient({
      baseUrl: "/api/agentville",
      fetch: async (path, init) => {
        const sent = JSON.parse(String(init?.body));
        requests.push([path, sent]);
        return Response.json(
          requests.length === 1
            ? {
                cwd,
                command: display(startPlan(sent, projects)),
                confirm: "once",
                provider: "claude",
                blocked: "",
              }
            : { ok: true },
        );
      },
    });
    const preview = await previewAction(client, body);
    expect(preview.command).toBe(expected);
    await runAction(client, preview);
    expect(requests).toEqual([
      ["/api/agentville/act/preview", body],
      ["/api/agentville/act/run", { confirm: "once", provider: "claude" }],
    ]);
  }
});

it("[parity:B1] bootstraps the selected T3 project and its first user turn together", () => {
  const command = firstTurn(
    EnvironmentId.make("local"),
    ProjectId.make("sample"),
    ProviderInstanceId.make("devReplay"),
    "demo",
    "First turn",
    "Example",
  );
  expect(command.input.threadId).toBeTruthy();
  expect(command.input.bootstrap.createThread).toMatchObject({
    projectId: "sample",
    title: "Example",
    modelSelection: { instanceId: "devReplay", model: "demo" },
    runtimeMode: "approval-required",
  });
  expect(command.input.message).toMatchObject({ role: "user", text: "First turn" });
});

it("[parity:B6] never resumes a live session, including reopened jobs and Codex", () => {
  const session = {
    kind: "session",
    harness: "claude-code",
    live: true,
    neverStarted: false,
    reopened: null,
    jobId: null,
    replacedBy: null,
  };
  const job = { ...session, kind: "job", jobId: "deadbeef" };
  expect(canOpen(session)).toBe(false);
  expect(canOpen({ ...session, harness: "codex" })).toBe(false);
  expect(canOpen({ ...job, reopened: "terminal" })).toBe(false);
  expect(canOpen({ ...job, jobId: "invalid" })).toBe(false);
  expect(canOpen({ ...job, owner: "t3" })).toBe(false);
  expect(canOpen(job)).toBe(true);
  expect(canOpen({ ...session, live: false })).toBe(true);
});

it("[parity:B20] retains the engine CLI's child permission clamp and hard caps", async () => {
  const { parseAgentStart, clampMode, HARD_MAX_DEPTH, HARD_PER_HOUR_ALL } = await import(
    /* @vite-ignore */ `${upstream}/agent-start.mjs`
  );
  expect(
    parseAgentStart({ session: "test", prompt: "test", permissionMode: "bypassPermissions" }).ok,
  ).toBe(false);
  expect(clampMode("claude", "auto", "plan")).toEqual({ ok: true, mode: "plan", clamped: true });
  expect(HARD_MAX_DEPTH).toBe(3);
  expect(HARD_PER_HOUR_ALL).toBe(60);
});
