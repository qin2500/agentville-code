/**
 * Each test gets its own engine, on the port the app is attached to. `test.use({ engineHome })`
 * picks its fixture home and `engineEnv` adds engine settings.
 */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";

import { type BrowserContextOptions, expect, type Page, test as base } from "playwright/test";

import {
  FAKE_STARTS,
  fakePeers,
  type SandboxEngine,
  type SandboxOptions,
  startedArgs,
  startSandboxEngine,
  upstreamModule,
} from "../../../../../packages/agentville-engine/testing/sandbox.ts";
import { bridgeTokenFile, signInFile } from "./ports.ts";

type Env = Record<string, string>;
const helpers = await upstreamModule<{
  readonly IDS: Record<string, string>;
  readonly EXPECTED: Record<string, { bucket: string; role: string; reason?: string }>;
  readonly SECRET: string;
  readonly prepareHome: (dir: string) => Env;
  readonly prepareBigHome: (dir: string, extra?: number) => Env;
  readonly prepareEdgeHome: (dir: string) => { env: Env; ids: Record<string, string> };
}>("e2e/helpers.mjs");

/** Session ids of the fixture home's agents, by role: `boss`, `leadBuilding`, `soloTurn`, … */
export const IDS = helpers.IDS;
export const EXPECTED = helpers.EXPECTED;
/** Looks like a credential and sits in a transcript; it must never reach a page or a log. */
export const SECRET = helpers.SECRET;
export const claudeId = (name: string) => `claude-code:${IDS[name]}`;

const HOMES = {
  /** Eleven Claude and Codex agents in every state, with garbage files beside them. */
  default: helpers.prepareHome,
  /** The same plus 160 solos over 12 projects. */
  big: (dir: string) => helpers.prepareBigHome(dir),
  /** The same plus long, right-to-left, CJK and duplicate names. */
  edge: (dir: string) => helpers.prepareEdgeHome(dir).env,
} satisfies Record<string, NonNullable<SandboxOptions["home"]>>;

type Options = {
  // Wrapped, because Playwright takes a bare function for a fixture.
  engineHome: keyof typeof HOMES | { readonly make: NonNullable<SandboxOptions["home"]> };
  engineEnv: Env;
};
type Session = Exclude<NonNullable<BrowserContextOptions["storageState"]>, string>;

export const test = base.extend<Options & { engine: SandboxEngine }, { session: Session }>({
  engineHome: ["default", { option: true }],
  engineEnv: [{}, { option: true }],
  engine: [
    async ({ engineHome, engineEnv }, use, info) => {
      const engine = await startSandboxEngine({
        home: typeof engineHome === "string" ? HOMES[engineHome] : engineHome.make,
        env: {
          AGENTVILLE_ENGINE_BRIDGE: "1",
          AGENTVILLE_ENGINE_BRIDGE_TOKEN: bridgeTokenFile(process.env.AVC_E2E_WEB_PORT!),
          ...engineEnv,
        },
        port: Number(process.env.AVC_E2E_ENGINE_PORT),
      });
      await use(engine);
      if (info.status !== info.expectedStatus) {
        await info.attach("engine.log", { body: engine.output(), contentType: "text/plain" });
      }
      await engine.dispose();
    },
    { auto: true },
  ],
  session: [
    async ({ playwright }, use) => {
      const port = process.env.AVC_E2E_WEB_PORT!;
      const origin = `http://127.0.0.1:${port}`;
      const credential = NodeFS.readFileSync(NodeFS.readFileSync(signInFile(port), "utf8"), "utf8");
      const request = await playwright.request.newContext({ baseURL: origin });
      const response = await request.post("/api/auth/browser-session", {
        data: { credential },
        headers: { origin },
      });
      if (!response.ok()) throw new Error(`Could not sign in: ${await response.text()}`);
      const session = await request.storageState();
      await request.dispose();
      await use(session);
    },
    { scope: "worker" },
  ],
  storageState: async ({ session }, use) => use(session),
});
export { expect, FAKE_STARTS, fakePeers, startedArgs, upstreamModule };

/** An engine route as the page calls it: through Agentville Code, signed in, from its own origin. */
export function api(page: Page) {
  const headers = { origin: `http://127.0.0.1:${process.env.AVC_E2E_WEB_PORT}` };
  const url = (path: string) => `/api/agentville${path}`;
  return {
    get: (path: string) => page.request.get(url(path)),
    post: (path: string, data: unknown = {}) => page.request.post(url(path), { data, headers }),
    put: (path: string, data: unknown) => page.request.put(url(path), { data, headers }),
    patch: (path: string, data: unknown) => page.request.patch(url(path), { data, headers }),
  };
}

/** `click(LOOKED)`: somebody sees the button first. One that acts takes no click before that. */
export const LOOKED = { delay: 600 };

/** A test server loads the app file by file: 5 s here, and a multiple of it on a busy machine. */
const loaded = (page: Page) =>
  expect(page.locator("[data-agent-id]").first()).toBeVisible({ timeout: 90_000 });

/** Opens the village page and waits for the engine's agents to be listed. */
export async function openVillage(page: Page, path = "/village") {
  await page.goto(path);
  await loaded(page);
}

/** Loads the page again and waits as `openVillage` does; what a test checks keeps its own limit. */
export async function reload(page: Page) {
  await page.reload();
  await loaded(page);
}

/** An agent's row in the Team panel. */
export const row = (page: Page, id: string) => page.locator(`[data-av-row][data-id="${id}"]`);
