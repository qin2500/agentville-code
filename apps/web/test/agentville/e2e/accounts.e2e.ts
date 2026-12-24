/**
 * Accounts and spend against the engine's fake Claude home, fake `claude` and fake Anthropic API
 * (ports of the legacy account and spend specs). Never the real login, Keychain or network.
 */
// oxlint-disable effecttsgo/node-builtin-import, t3code/no-global-process-runtime -- Playwright test code runs in plain Node.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Locator, Page } from "playwright/test";

import type { SandboxEngine } from "../../../../../packages/agentville-engine/testing/sandbox.ts";
import { api, expect, test, upstreamModule, LOOKED } from "./fixtures.ts";
import { addGateway, card, sent, waiting } from "./gatewayHome.ts";

interface Account {
  readonly email: string;
  readonly five: number;
  readonly week: number;
  readonly fiveResetsIn?: number;
}
interface FakeAnthropic {
  readonly env: Record<string, string>;
  readonly cred: (key: string) => string;
  readonly close: () => Promise<void>;
}
const home = await upstreamModule<{
  readonly TOKEN: string;
  readonly makeAccountHome: (dir: string) => { env: Record<string, string> };
}>("test/fixtures/account-home.mjs");
const fake = await upstreamModule<{
  readonly TOKEN_MARK: string;
  readonly UUID: Record<string, string>;
  readonly fakeAnthropic: (accounts: Record<string, Account>) => Promise<FakeAnthropic>;
}>("test/fixtures/fake-anthropic.mjs");

let anthropic: FakeAnthropic;
const accountsHome = (accounts: Record<string, Account>) => ({
  make: async (dir: string) => {
    anthropic = await fake.fakeAnthropic(accounts);
    const made = home.makeAccountHome(dir);
    // The first job is mid-turn, which a switch queues; settle it so both restart inside it.
    const file = NodePath.join(made.env.AGENTVILLE_CLAUDE_HOME!, "jobs/aaaa0001/state.json");
    const job = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Record<string, unknown>;
    NodeFS.writeFileSync(file, JSON.stringify({ ...job, state: "blocked", tempo: "blocked" }));
    return { ...made.env, ...anthropic.env };
  },
});
test.afterEach(async () => {
  await anthropic?.close();
});
test.skip(process.platform === "win32", "account switching is not supported on Windows");

const claudeHome = (engine: SandboxEngine) => engine.env.AGENTVILLE_CLAUDE_HOME!;
const credFile = (engine: SandboxEngine) => NodePath.join(claudeHome(engine), ".credentials.json");
const signIn = (engine: SandboxEngine, credential: string) =>
  NodeFS.writeFileSync(credFile(engine), credential, { mode: 0o600 });
const respawns = (engine: SandboxEngine) => {
  const log = NodePath.join(engine.dir, "claude.log");
  if (!NodeFS.existsSync(log)) return 0;
  return NodeFS.readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line.includes('"respawn"')).length;
};

const trigger = (page: Page) => page.locator("[data-acct-trigger]");
const menu = (page: Page) => page.locator("[data-acct-menu-pop]");
const dialog = (page: Page) => page.locator("[data-acct-dialog]");
const heading = (page: Page) => dialog(page).getByRole("heading", { level: 2 });
const accountRow = (page: Page, text: string) =>
  menu(page).locator("[data-acct-row]", { hasText: text });

async function open(page: Page) {
  await page.goto("/village");
  await expect(trigger(page)).toBeVisible({ timeout: 90_000 });
}

/** A row's Switch button floats over it and takes clicks once the row is hovered. */
async function switchFrom(rowLocator: Locator, name: string) {
  await rowLocator.hover();
  await rowLocator.getByRole("button", { name }).click();
}

async function noTokens(page: Page, engine: SandboxEngine) {
  const seen = [await page.content(), engine.output()];
  for (const path of ["/accounts", "/accounts/usage", "/account", "/agents"]) {
    const response = await api(page).get(path);
    expect(response.ok(), path).toBe(true);
    seen.push(await response.text());
  }
  for (const text of seen) {
    for (const secret of [fake.TOKEN_MARK, home.TOKEN, "gateway.example"]) {
      expect(text.includes(secret), `a response or page holds ${secret}`).toBe(false);
    }
  }
}

test.describe("the pool and the stored login", () => {
  test.use({
    engineHome: accountsHome({ A: { email: "work@example.com", five: 12, week: 40 } }),
    engineEnv: { FAKE_REPLY: "ok" },
  });

  test("[parity:F6] [parity:F7] switching confirms what will happen, restarts the running jobs, and Undo restores the pool", async ({
    page,
    engine,
  }) => {
    signIn(engine, anthropic.cred("A")); // The stored login the pool stands in for.
    const settings = NodePath.join(claudeHome(engine), "settings.json");
    await open(page);
    await expect(trigger(page)).toContainText("Pool");
    await trigger(page).click();
    await switchFrom(
      menu(page).locator('[data-row="personal"]'),
      "Switch to your personal account",
    );

    await expect(heading(page)).toHaveText("Switch to your personal account");
    await expect(dialog(page)).toContainText(
      "2 background jobs restart with full context on your personal account",
    );
    await expect(dialog(page)).toContainText("aaaa0001");
    await expect(dialog(page)).not.toContainText("aaaa0003");
    expect(respawns(engine)).toBe(0);
    expect(NodeFS.readFileSync(settings, "utf8")).toContain(home.TOKEN);

    await dialog(page).getByRole("button", { name: "Switch to Personal" }).click(LOOKED);
    await expect(heading(page)).toHaveText("Now on your personal account", { timeout: 30_000 });
    await expect(dialog(page).locator('li[data-status="respawned"]')).toHaveCount(2);
    await expect(trigger(page)).toContainText("Personal");
    expect(respawns(engine)).toBe(2);
    expect(NodeFS.readFileSync(settings, "utf8")).not.toContain(home.TOKEN);
    await noTokens(page, engine);

    await dialog(page).getByRole("button", { name: "Undo" }).click(LOOKED);
    await expect(heading(page)).toHaveText("Settings restored: Pool");
    await expect(trigger(page)).toContainText("Pool");
    expect(NodeFS.readFileSync(settings, "utf8")).toContain(home.TOKEN);
    await dialog(page).getByRole("button", { name: "Done" }).click();
    await expect(dialog(page)).toHaveCount(0);
  });
});

test.describe("while a message waits", () => {
  const accounts = accountsHome({ A: { email: "work@example.com", five: 12, week: 40 } });
  test.use({
    engineHome: {
      make: async (dir: string) => {
        const env = await accounts.make(dir);
        addGateway(dir, 0);
        return env;
      },
    },
    engineEnv: { FAKE_REPLY: "ok" },
    viewport: { width: 1100, height: 780 }, // the window the desktop app starts with
  });

  test("[parity:H2] [parity:F6] finding D30: a click on Switch switches the account and sends nothing", async ({
    page,
    engine,
  }) => {
    signIn(engine, anthropic.cred("A"));
    await waiting(engine, ["First", "Second", "Third"]);
    await open(page);
    await expect(card(page)).toHaveCount(3, { timeout: 30_000 });
    await trigger(page).click();
    await switchFrom(
      menu(page).locator('[data-row="personal"]'),
      "Switch to your personal account",
    );
    await expect(dialog(page)).toContainText("2 background jobs restart with full context");
    // The mouse itself, on the right part of the button: whatever lies on top takes the click.
    const button = dialog(page).getByRole("button", { name: "Switch to Personal" });
    let box = { x: 0, y: 0, width: 0, height: 0 };
    const stands = async () => {
      const before = box;
      box = (await button.boundingBox())!;
      return box.x === before.x && box.y === before.y;
    };
    await expect.poll(stands).toBe(true);
    await page.mouse.click(box.x + box.width - 10, box.y + box.height / 2, LOOKED);
    await expect
      .poll(async () => ({ title: await heading(page).textContent(), sent: sent(engine) }), {
        timeout: 30_000,
      })
      .toEqual({ title: "Now on your personal account", sent: [] });
    await expect(card(page)).toHaveCount(3);
  });
});

test.describe("saved accounts", () => {
  test.use({
    engineHome: accountsHome({
      A: { email: "work@example.com", five: 12, week: 40 },
      B: { email: "side@example.com", five: 75, week: 93 },
    }),
    engineEnv: { FAKE_REPLY: "ok" },
  });

  test("[parity:F1] [parity:F3] [parity:F4] [parity:F6] capture a login, add another, see usage, rename, and switch between them", async ({
    page,
    engine,
  }) => {
    const a = anthropic.cred("A");
    const b = anthropic.cred("B");
    signIn(engine, a);
    await open(page);
    await trigger(page).click();
    await menu(page).getByRole("button", { name: "Save", exact: true }).click();
    const work = accountRow(page, "work@example.com");
    await expect(work.locator("[data-usage-bar]")).toHaveCount(2);
    await expect(work.locator("[data-usage-bar]").first()).toContainText(/12% · resets in [12]h/);
    await expect(work.getByRole("meter").nth(1)).toHaveAttribute("aria-valuenow", "40");

    await menu(page)
      .getByRole("button", { name: /Add account/ })
      .click();
    await expect(menu(page).locator("[data-acct-add]")).toContainText("claude auth login");
    await expect(menu(page).locator("#acct-add-label")).toBeFocused();
    signIn(engine, b);
    await menu(page).locator("#acct-add-label").fill("Side");
    await menu(page).getByRole("button", { name: "I've logged in" }).click();
    const side = menu(page).locator(`[data-row="${fake.UUID.B}"]`);
    await expect(side).toContainText("Side");
    await expect(side.locator('[data-usage-bar][data-level="hi"]')).toHaveCount(1);
    // Adding an account never changes Claude's own login.
    expect(NodeFS.readFileSync(credFile(engine), "utf8")).toBe(a);

    await side.click({ button: "right" });
    await page.locator("[data-acct-ctx]").getByRole("menuitem", { name: "Rename" }).click();
    await menu(page).locator("#acct-rename").fill("Side job");
    await menu(page).locator("#acct-rename").press("Enter");
    await expect(side).toContainText("Side job");

    await switchFrom(side, "Switch to Side job");
    await expect(heading(page)).toHaveText("Switch to Side job");
    await expect(dialog(page)).toContainText("Claude Code's login becomes Side job");
    await dialog(page).getByRole("button", { name: "Switch to Side job" }).click(LOOKED);
    await expect(heading(page)).toHaveText("Now on Side job", { timeout: 30_000 });
    await expect(trigger(page)).toContainText("Side job");
    expect(NodeFS.readFileSync(credFile(engine), "utf8")).toBe(b);
    expect(respawns(engine)).toBe(2);
    await dialog(page).getByRole("button", { name: "Done" }).click();
    await noTokens(page, engine);
  });

  test("[parity:F1] [parity:F4] Add account without saving first keeps the stored login and shows its usage", async ({
    page,
    engine,
  }) => {
    signIn(engine, anthropic.cred("A"));
    await open(page);
    await trigger(page).click();
    await menu(page)
      .getByRole("button", { name: /Add account/ })
      .click();
    const work = accountRow(page, "work@example.com");
    await expect(work.locator("[data-usage-bar]")).toHaveCount(2);
    await expect(work).not.toContainText("Usage not checked");
  });
});

test.describe("automatic switching", () => {
  test.use({
    engineHome: accountsHome({
      A: { email: "a@example.com", five: 99, week: 10 },
      B: { email: "b@example.com", five: 10, week: 10, fiveResetsIn: 3 * 3_600_000 },
      C: { email: "c@example.com", five: 20, week: 10, fiveResetsIn: 3_600_000 },
    }),
    engineEnv: { AGENTVILLE_SAMPLE_MS: "1000" },
  });

  /** Signs in to all three accounts, then switches to the one that is about to run out. */
  async function runOut(page: Page, engine: SandboxEngine) {
    const creds = { A: anthropic.cred("A"), B: anthropic.cred("B"), C: anthropic.cred("C") };
    await open(page);
    const post = async (path: string, data: unknown = {}) => {
      const response = await api(page).post(path, data);
      expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    };
    // Off while the accounts are set up: the home starts on the pool, which it would leave itself.
    await post("/autoswitch", { enabled: false });
    signIn(engine, creds.A);
    await post("/accounts/capture");
    for (const key of ["B", "C"] as const) {
      await post("/accounts/add/start");
      signIn(engine, creds[key]);
      await post("/accounts/add/finish");
    }
    const { confirm } = (await (await api(page).get("/account")).json()) as { confirm: string };
    await post("/account/switch", { to: fake.UUID.A, confirm });
    await post("/autoswitch", { enabled: true });
    await expect(page.getByText("Switched automatically to c@example.com")).toBeVisible({
      timeout: 30_000,
    });
    return creds;
  }

  test("[parity:F9] [parity:F7] an account that runs out is switched away from, with a notice and Undo", async ({
    page,
    engine,
  }) => {
    const creds = await runOut(page, engine);
    expect(NodeFS.readFileSync(credFile(engine), "utf8")).toBe(creds.C);
    // Left on, it would switch away again at once: the first account is still out.
    await trigger(page).click();
    const auto = menu(page).getByRole("switch", { name: "Auto-switch" });
    await auto.click();
    await expect(auto).not.toBeChecked();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Undo" }).click(LOOKED);
    await expect(page.getByText("Account settings restored")).toBeVisible();
    await expect.poll(() => NodeFS.readFileSync(credFile(engine), "utf8")).toBe(creds.A);
    await noTokens(page, engine);
  });

  test("[parity:F9] the account button names the new account at once", async ({ page, engine }) => {
    await runOut(page, engine);
    await expect(trigger(page)).toContainText("c@example.com");
  });
});

test.describe("token spend", () => {
  test.use({ engineHome: accountsHome({}) });

  let replies = 0;
  /** One reply with usage, stamped now, in a fixture transcript. */
  const spend = (engine: SandboxEngine, input: number) =>
    NodeFS.appendFileSync(
      NodePath.join(claudeHome(engine), "projects/-w/aaaa0001-0000-4000-8000-000000000000.jsonl"),
      `${JSON.stringify({
        type: "assistant",
        timestamp: new Date().toISOString(),
        message: {
          id: `msg_e2e_${++replies}`,
          usage: {
            input_tokens: input,
            output_tokens: 0,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 5000,
          },
          content: [],
        },
      })}\n`,
    );

  test("[parity:F22] the top bar follows new transcript usage and the breakdown splits it by kind", async ({
    page,
    engine,
  }) => {
    spend(engine, 1200);
    await open(page);
    const button = page.getByRole("button", { name: /\/60m/ });
    await expect(button).toContainText("6.2k/60m", { timeout: 30_000 });
    spend(engine, 3400);
    await expect(button).toContainText("15k/60m", { timeout: 30_000 });

    await button.click();
    await expect(page.getByText("Token spend", { exact: true })).toBeVisible();
    await expect(page.getByText("On the pool or waiting for the first reading.")).toBeVisible();
    await page.getByText("Token breakdown").click();
    const cells = (label: string) =>
      page
        .getByRole("row")
        .filter({ has: page.getByRole("rowheader", { name: label, exact: true }) })
        .getByRole("cell");
    await expect(cells("Input")).toHaveText(["4.6k", "4.6k", "4.6k"]);
    await expect(cells("Cache reads")).toHaveText(["10k", "10k", "10k"]);
    await expect(cells("Total")).toHaveText(["15k", "15k", "15k"]);
  });
});
