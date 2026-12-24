import {
  createAccountsApi,
  type AccountsListResponse,
  type AccountStatusResponse,
  type AccountSwitchResponse,
  type AccountUsageEntry,
  type SavedAccount,
} from "@t3tools/agentville-client";
import { describe, expect, it, vi } from "vite-plus/test";
import { locators, page, userEvent, type Locator } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { LOOKED, strayClick } from "../clicks.fixture";
import { ToastProvider } from "../../components/ui/toast";
import { replaySnapshot } from "../village/replay.fixture";
import { AccountsTopbarItem } from "./AccountsTopbarItem";
import "../../index.css";
import { expectReadable } from "../panel/contrast.fixture";

declare module "vite-plus/test/browser" {
  interface LocatorSelectors {
    getByCss: (css: string) => Locator;
  }
}

locators.extend({ getByCss: (css: string) => `css=${css}` });

interface MockBackendState {
  list: AccountsListResponse;
  usage: Array<AccountUsageEntry>;
  status: AccountStatusResponse;
  switchHandler?: ((to: string, confirm: string) => Response | Promise<Response>) | undefined;
  undoHandler?: (() => Response) | undefined;
  patches: Array<{ id: string; body: Record<string, unknown> }>;
  addStarts: Array<Record<string, unknown>>;
  addEnds: Array<{ step: string; body: Record<string, unknown> }>;
  freeResets: Array<string>;
  removed: Array<string>;
  /** Every POST to the claude.ai watch route. */
  watches: Array<{ path: string; method: string; body: Record<string, unknown> }>;
  /** Everything that changes something, and a forced usage check, fails once this has resolved. */
  failing: Promise<void> | undefined;
}

const FIXED_NOW = new Date(2026, 11, 22, 13, 5).getTime();

function createMockBackend(initial: Partial<MockBackendState> = {}): {
  state: MockBackendState;
  api: ReturnType<typeof createAccountsApi>;
} {
  const state: MockBackendState = {
    list: initial.list ?? {
      active: "pool",
      accounts: [],
      pool: { available: true },
      login: { present: true, id: null },
      adding: false,
      network: null,
      autoSwitch: null,
    },
    usage: initial.usage ?? [],
    status: initial.status ?? {
      profile: "pool",
      personalReady: true,
      poolStashed: true,
      blocked: "",
      plan: {
        jobs: [
          { id: "aaaa0001", name: "API Lead", live: true },
          { id: "aaaa0002", name: "aaaa0002", live: true },
        ],
        sessions: [
          {
            id: "sess-1",
            name: "Interactive 1",
            cwd: "/tmp/work",
            resume: "claude --resume sess-1",
          },
          {
            id: "sess-2",
            name: "Interactive 2",
            cwd: "/tmp/work",
            resume: "claude --resume sess-2",
          },
        ],
      },
      confirm: "confirm-1",
      restarts: [],
    },
    switchHandler: initial.switchHandler,
    undoHandler: initial.undoHandler,
    patches: [],
    addStarts: [],
    addEnds: [],
    freeResets: [],
    removed: [],
    watches: [],
    failing: initial.failing,
  };

  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), "http://127.0.0.1");
    const method = init?.method ?? "GET";
    const body =
      typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};

    if (state.failing && (method !== "GET" || url.searchParams.has("fresh"))) {
      await state.failing;
      return Response.json({ error: "disk is full" }, { status: 500 });
    }
    if (url.pathname === "/api/agentville/accounts" && method === "GET") {
      return Response.json(state.list);
    }
    if (url.pathname === "/api/agentville/accounts/usage" && method === "GET") {
      return Response.json({ accounts: state.usage });
    }
    if (url.pathname === "/api/agentville/providers" && method === "GET") {
      return Response.json({ providers: [] });
    }
    if (url.pathname === "/api/agentville/account" && method === "GET") {
      return Response.json(state.status);
    }
    if (url.pathname === "/api/agentville/account/switch" && method === "POST") {
      if (state.switchHandler) {
        return state.switchHandler(String(body.to), String(body.confirm));
      }
      const to = String(body.to);
      state.list = {
        ...state.list,
        active: to === "personal" ? "unknown" : to,
        accounts: state.list.accounts.map((a) => ({
          ...a,
          active: a.id === to,
          signedIn: a.id === to,
        })),
      };
      const out: AccountSwitchResponse = {
        to,
        restored: false,
        verified: true,
        results:
          state.status.plan?.jobs.map((j) => ({
            id: j.id,
            status: "respawned",
            verified: "reply seen",
          })) ?? [],
        sessions: state.status.plan?.sessions ?? [],
      };
      return Response.json(out);
    }
    if (url.pathname === "/api/agentville/account/undo" && method === "POST") {
      if (state.undoHandler) return state.undoHandler();
      state.list = { ...state.list, active: "pool" };
      return Response.json({ profile: "pool", restoredFrom: "switch to personal" });
    }
    if (url.pathname === "/api/agentville/accounts/capture" && method === "POST") {
      const saved: SavedAccount = {
        id: "A",
        label: "work@example.com",
        email: "work@example.com",
        subscriptionType: "max",
        orgKind: "personal",
        quarantine: false,
        lowPriority: false,
        weeklyReserve: 0,
        active: false,
        signedIn: true,
      };
      state.list = {
        ...state.list,
        login: { present: true, id: "A" },
        accounts: [...state.list.accounts, saved],
      };
      return Response.json({ account: saved });
    }
    const setGeminiAdding = (adding: boolean) => {
      const gemini = state.list.byProvider?.gemini ?? { accounts: [] };
      state.list = {
        ...state.list,
        byProvider: { ...state.list.byProvider, gemini: { ...gemini, adding } },
      };
    };
    const addStep = url.pathname.replace("/api/agentville/accounts/add/", "");
    if (method === "POST" && (addStep === "finish" || addStep === "cancel"))
      state.addEnds.push({ step: addStep, body });
    if (url.pathname === "/api/agentville/accounts/add/cancel" && method === "POST") {
      if (body.provider === "gemini") setGeminiAdding(false);
      else state.list = { ...state.list, adding: false };
      return Response.json({ restored: body.provider !== "gemini" });
    }
    if (body.provider === "gemini" && addStep === "start" && method === "POST") {
      state.addStarts.push(body);
      setGeminiAdding(true);
      return Response.json({ command: "agy", opened: true, terminal: "Terminal" });
    }
    if (body.provider === "gemini" && addStep === "finish" && method === "POST") {
      setGeminiAdding(false);
      return Response.json({
        account: { id: "G", label: "Google", email: "g@example.com", signedIn: true },
        restored: true,
      });
    }
    if (url.pathname === "/api/agentville/accounts/add/start" && method === "POST") {
      state.addStarts.push(body);
      state.list = { ...state.list, adding: true };
      return Response.json({ command: "claude auth login", opened: true, terminal: "Terminal" });
    }
    if (url.pathname === "/api/agentville/accounts/add/finish" && method === "POST") {
      const label = typeof body.label === "string" && body.label ? body.label : "side@example.com";
      const added: SavedAccount = {
        id: "B",
        label,
        email: "side@example.com",
        subscriptionType: "max",
        orgKind: "personal",
        quarantine: false,
        lowPriority: false,
        weeklyReserve: 0,
        active: false,
        signedIn: false,
      };
      state.list = {
        ...state.list,
        adding: false,
        accounts: [...state.list.accounts.filter((a) => a.id !== "B"), added],
      };
      return Response.json({ account: added, restored: true });
    }
    if (url.pathname === "/api/agentville/accounts/free-reset" && method === "POST") {
      const id = String(body.id);
      state.freeResets.push(id);
      state.usage = state.usage.map((u) => (u.id === id ? { ...u, resets: null } : u));
      return Response.json({
        outcome: "used",
        message: "Free reset used on Work: its limits are refilled",
      });
    }
    if (url.pathname === "/api/agentville/accounts/free-reset-web" && method === "POST") {
      state.watches.push({ path: url.pathname, method, body });
      state.list = { ...state.list, resetWatch: { [String(body.id)]: { state: "watching" } } };
      return Response.json({ state: "watching" });
    }
    if (url.pathname === "/api/agentville/network/work" && method === "POST") {
      const work = Boolean(body.work);
      state.list = {
        ...state.list,
        network: {
          current: { id: "gw:0a:0b:0c:0d:0e:0f", work },
          work: work ? [{ id: "gw:0a:0b:0c:0d:0e:0f" }] : [],
        },
      };
      return Response.json(state.list.network);
    }
    if (url.pathname.startsWith("/api/agentville/accounts/") && method === "PATCH") {
      const id = decodeURIComponent(url.pathname.slice("/api/agentville/accounts/".length));
      state.patches.push({ id, body });
      state.list = {
        ...state.list,
        accounts: state.list.accounts.map((a) => (a.id === id ? { ...a, ...body } : a)),
      };
      return Response.json({ ok: true });
    }
    if (url.pathname.startsWith("/api/agentville/accounts/") && method === "DELETE") {
      const id = decodeURIComponent(url.pathname.slice("/api/agentville/accounts/".length));
      state.removed.push(id);
      state.list = { ...state.list, accounts: state.list.accounts.filter((a) => a.id !== id) };
      return Response.json({ ok: true });
    }
    return Response.json({ error: `Unhandled ${method} ${url.pathname}` }, { status: 404 });
  };

  return {
    state,
    api: createAccountsApi({ baseUrl: "/api/agentville", fetch: mockFetch }),
  };
}

describe("AccountsMenu browser parity (ported from e2e/account.spec.mjs)", () => {
  it("switches to personal, shows plan & per-job results, updates top bar, and Undoes [parity:F6] [parity:F7]", async () => {
    const { api } = createMockBackend();
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);

    const trigger = page.getByCss("[data-acct-trigger]");
    await expect.element(trigger).toMatchTextContent(/Pool/);
    await trigger.click();

    const menu = page.getByCss("[data-acct-menu-pop]");
    await expect.element(menu.getByCss('[data-active="true"]')).toMatchTextContent(/Pool/);
    // The controls float over the row and only take clicks once it is hovered or focused.
    await menu.hover();
    // Hover first: the floating controls only take clicks once the row is hovered or focused.
    await page.getByCss('[data-row="personal"]').hover();
    await menu.getByRole("button", { name: "Switch to your personal account" }).click();

    const dialog = page.getByCss("[data-acct-dialog]");
    await expect
      .element(dialog.getByRole("heading", { level: 2 }))
      .toMatchTextContent("Switch to your personal account");
    await expect
      .element(dialog)
      .toMatchTextContent("2 background jobs restart with full context on your personal account");
    await expect.element(dialog.getByCss("[data-switch-sessions] li")).toHaveLength(2);
    await expect.element(dialog).toMatchTextContent("aaaa0001");
    await expect.element(dialog).not.toMatchTextContent("aaaa0003");

    // The controls float over the row and only take clicks once it is hovered or focused.
    await dialog.hover();
    strayClick(dialog.getByRole("button", { name: "Switch to Personal" }).element());
    await expect.element(dialog.getByRole("button", { name: "Switch to Personal" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Switch to Personal" }).click(LOOKED);
    await expect
      .element(dialog.getByRole("heading", { level: 2 }))
      .toMatchTextContent("Now on your personal account");
    await expect
      .element(dialog.getByCss('[data-acct-results] li[data-status="respawned"]'))
      .toHaveLength(2);
    await expect.element(dialog).toMatchTextContent("verified: reply seen");
    await expect.element(trigger).toMatchTextContent(/Personal/);

    strayClick(dialog.getByRole("button", { name: "Undo" }).element());
    await expect.element(dialog.getByRole("button", { name: "Undo" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Undo" }).click(LOOKED);
    await expect
      .element(dialog.getByRole("heading", { level: 2 }))
      .toMatchTextContent("Settings restored: Pool");
    await expect.element(dialog.getByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    await expect.element(trigger).toMatchTextContent(/Pool/);

    await dialog.getByRole("button", { name: "Done" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("shows rollback results with no Undo button when first respawn fails [parity:F6]", async () => {
    const { api } = createMockBackend({
      switchHandler: () =>
        Response.json({
          to: "personal",
          restored: true,
          reason: "first respawn failed",
          results: [
            { id: "aaaa0001", status: "failed", detail: "Respawn failed (exit 7)" },
            {
              id: "aaaa0002",
              status: "skipped",
              detail: "Not attempted after the first respawn failed",
            },
          ],
          sessions: [],
        }),
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);

    await page.getByCss("[data-acct-trigger]").click();
    // Hover first: the floating controls only take clicks once the row is hovered or focused.
    await page.getByCss('[data-row="personal"]').hover();
    await page
      .getByCss("[data-acct-menu-pop]")
      .getByRole("button", { name: "Switch to your personal account" })
      .click();
    const dialog = page.getByCss("[data-acct-dialog]");
    // The controls float over the row and only take clicks once it is hovered or focused.
    await dialog.hover();
    await dialog.getByRole("button", { name: "Switch to Personal" }).click(LOOKED);

    await expect
      .element(dialog.getByRole("heading", { level: 2 }))
      .toMatchTextContent("Nothing changed: the switch was rolled back");
    await expect
      .element(dialog.getByCss('li[data-status="failed"]'))
      .toMatchTextContent("Respawn failed (exit 7)");
    await expect
      .element(dialog.getByCss('li[data-status="skipped"]'))
      .toMatchTextContent("Not attempted after the first respawn failed");
    await expect.element(dialog.getByRole("button", { name: "Undo" })).not.toBeInTheDocument();
    await expect.element(page.getByCss("[data-acct-trigger]")).toMatchTextContent(/Pool/);
  });

  it("a rollback behind a closed sheet shows a toast whose Details reopens the result [parity:E5]", async () => {
    const answer = Promise.withResolvers<Response>();
    const { api } = createMockBackend({ switchHandler: () => answer.promise });
    await using _screen = await render(
      <ToastProvider>
        <AccountsTopbarItem api={api} now={FIXED_NOW} />
      </ToastProvider>,
    );
    await page.getByCss("[data-acct-trigger]").click();
    // Hover first: the floating controls only take clicks once the row is hovered or focused.
    await page.getByCss('[data-row="personal"]').hover();
    await page
      .getByCss("[data-acct-menu-pop]")
      .getByRole("button", { name: "Switch to your personal account" })
      .click();
    const dialog = page.getByCss("[data-acct-dialog]");
    await dialog.hover();
    await dialog.getByRole("button", { name: "Switch to Personal" }).click(LOOKED);
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    answer.resolve(
      Response.json({
        to: "personal",
        restored: true,
        reason: "first respawn failed",
        results: [{ id: "aaaa0001", status: "failed", detail: "Respawn failed (exit 7)" }],
        sessions: [],
      }),
    );
    await expect
      .element(page.getByText("Account switch rolled back: the first job failed"))
      .toBeVisible();
    await page.getByRole("button", { name: "Details" }).click();
    await expect
      .element(dialog.getByRole("heading", { level: 2 }))
      .toMatchTextContent("Nothing changed: the switch was rolled back");
  });

  it("sums up what became of every job, and what to do with one that failed [parity:F6]", async () => {
    const waits = "Restarted 1 min ago: waits until it stops or 15 min pass";
    const results = [
      { id: "aaaa0002", status: "waiting", detail: "Busy: restarts at its next turn boundary" },
      { id: "aaaa0003", status: "pending", detail: waits },
      { id: "aaaa0004", status: "unchanged", detail: "Not restarted" },
      { id: "aaaa0001", status: "failed", detail: "Respawn failed (exit 1)" },
    ];
    const { state, api } = createMockBackend({
      switchHandler: () => {
        state.status = { ...state.status, restarts: [{ id: "aaaa0003", status: "pending" }] };
        return Response.json({ to: "personal", restored: false, results, sessions: [] });
      },
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    await page.getByCss('[data-row="personal"]').hover();
    await page
      .getByCss("[data-acct-menu-pop]")
      .getByRole("button", { name: "Switch to your personal account" })
      .click();
    const dialog = page.getByCss("[data-acct-dialog]");
    await dialog.hover();
    await dialog.getByRole("button", { name: "Switch to Personal" }).click(LOOKED);

    await expect
      .element(dialog)
      .toHaveAccessibleDescription(
        "1 job goes on without a restart and uses the new login from its next request. 2 jobs restart later; the list says when.",
      );
    await expect
      .element(dialog.getByRole("alert"))
      .toHaveTextContent(
        "1 job did not restart and may still use the previous account. Run its command below in a terminal.",
      );
    const rows = dialog.getByCss("[data-acct-results] li");
    await expect.element(rows.nth(0)).toMatchTextContent("API Lead");
    await expect.element(rows.nth(0)).toMatchTextContent("claude respawn aaaa0001");
    const copy = rows.nth(0).getByRole("button", { name: "Copy the restart command for API Lead" });
    await expect.element(copy).toBeVisible();
    await expect.element(rows.nth(2)).toMatchTextContent(`Restarts later · ${waits}`);
    const line = rows.nth(2).getByCss("code").element();
    expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
  });

  describe("a login that is not confirmed", () => {
    const menu = page.getByCss("[data-acct-menu-pop]");
    const dialog = page.getByCss("[data-acct-dialog]");
    const switchToSide = async (answer: object) => {
      const gate = Promise.withResolvers<Response>();
      const backend = createMockBackend({
        list: {
          active: "A",
          pool: { available: false },
          login: { present: true, id: "A" },
          accounts: [
            { id: "A", label: "Work", email: "work@example.com", signedIn: true },
            { id: "B", label: "Side", email: "side@example.com", signedIn: false },
          ],
        },
        switchHandler: () => gate.promise,
      });
      const screen = await render(
        <ToastProvider>
          <AccountsTopbarItem api={backend.api} now={FIXED_NOW} />
        </ToastProvider>,
      );
      await page.getByCss("[data-acct-trigger]").click();
      await menu.getByCss('[data-row="B"]').hover();
      await menu.getByRole("button", { name: "Switch to Side" }).click();
      await dialog.hover();
      await dialog.getByRole("button", { name: "Switch to Side" }).click(LOOKED);
      return {
        ...backend,
        answer: () =>
          gate.resolve(Response.json({ to: "B", results: [], sessions: [], ...answer })),
        [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose](),
      };
    };
    const putBack = (cause: string) => ({
      restored: true,
      verified: false,
      reason: `The new login couldn't be confirmed (${cause}); everything was put back`,
    });

    it("says why the switch was put back, once, and signs in again [parity:F6]", async () => {
      await using side = await switchToSide(putBack("signed in to a different account"));
      await userEvent.keyboard("{Escape}");
      await expect.element(dialog).not.toBeInTheDocument();
      side.answer();
      await expect
        .element(
          page.getByText("Account switch rolled back: the login of Side couldn't be confirmed"),
        )
        .toBeVisible();
      await page.getByRole("button", { name: "Details" }).click();
      await expect
        .element(dialog)
        .toHaveAccessibleDescription(
          "The login of Side couldn't be confirmed: signed in to a different account. Sign in to it again, then switch once more.",
        );
      expect(dialog.element().textContent!.match(/confirm|verify/g)).toHaveLength(1);
      await expect.element(dialog).not.toMatchTextContent("Background jobs");

      await dialog.getByRole("button", { name: "Sign in to Side again" }).click(LOOKED);
      await expect.element(dialog).not.toBeInTheDocument();
      await expect
        .element(menu.getByRole("group", { name: "Sign in as side@example.com · step 2 of 2" }))
        .toBeVisible();
      expect(side.state.addStarts).toHaveLength(1);
    });

    it("does not blame a login that could not be checked [parity:F6]", async () => {
      await using side = await switchToSide(putBack("could not reach Anthropic"));
      side.answer();
      await expect
        .element(dialog)
        .toHaveAccessibleDescription(
          "The login of Side couldn't be confirmed: could not reach Anthropic. Try again in a few minutes.",
        );
      await expect
        .element(dialog.getByRole("button", { name: /^Sign in/ }))
        .not.toBeInTheDocument();
    });

    it("does not call a switch done that could not be put back [parity:F6]", async () => {
      const reason =
        "The new login couldn't be confirmed (login rejected), and putting it back failed: use Undo";
      await using side = await switchToSide({ restored: false, verified: false, reason });
      side.answer();
      await expect
        .element(dialog.getByRole("heading", { level: 2 }))
        .toHaveTextContent("The switch failed and could not be put back");
      await expect.element(dialog).toHaveAccessibleDescription(reason);
      await expect.element(dialog.getByRole("button", { name: "Undo" })).toBeVisible();
    });
  });

  it("closes the menu when it shows a hidden switch again [parity:F6]", async () => {
    const answer = Promise.withResolvers<Response>();
    const { api } = createMockBackend({ switchHandler: () => answer.promise });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    await page.getByCss('[data-row="personal"]').hover();
    const menu = page.getByCss("[data-acct-menu-pop]");
    await menu.getByRole("button", { name: "Switch to your personal account" }).click();
    const dialog = page.getByCss("[data-acct-dialog]");
    await dialog.hover();
    await dialog.getByRole("button", { name: "Switch to Personal" }).click(LOOKED);
    await dialog.getByRole("button", { name: "Hide" }).click();
    await expect.element(dialog).not.toBeInTheDocument();

    await page.getByCss("[data-acct-trigger]").click();
    await menu.getByRole("button", { name: "Switching… show progress" }).click();
    await expect.element(dialog.getByRole("status")).toMatchTextContent(/^Switching now/);
    await expect.element(menu).not.toBeInTheDocument();
    answer.resolve(Response.json({ error: "Never mind" }, { status: 409 }));
    await expect.element(dialog.getByRole("alert")).toMatchTextContent("Never mind");
  });

  it("shows unknown personal login tip with Copy and recovers from 409 expired preview [parity:F6]", async () => {
    let attempts = 0;
    const { state, api } = createMockBackend({
      status: {
        profile: "pool",
        personalReady: "unknown",
        poolStashed: true,
        blocked: "",
        plan: { jobs: [{ id: "aaaa0001", name: "API Lead", live: true }], sessions: [] },
        confirm: "confirm-old",
      },
      switchHandler: () => {
        attempts += 1;
        if (attempts === 1) {
          state.status = { ...state.status, confirm: "confirm-fresh" };
          return Response.json(
            { error: "This preview has expired. Open it again." },
            { status: 409 },
          );
        }
        state.list = { ...state.list, active: "unknown" };
        return Response.json({
          to: "personal",
          restored: false,
          results: [{ id: "aaaa0001", status: "respawned" }],
          sessions: [],
        });
      },
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);

    await page.getByCss("[data-acct-trigger]").click();
    // Hover first: the floating controls only take clicks once the row is hovered or focused.
    await page.getByCss('[data-row="personal"]').hover();
    await page
      .getByCss("[data-acct-menu-pop]")
      .getByRole("button", { name: "Switch to your personal account" })
      .click();

    const dialog = page.getByCss("[data-acct-dialog]");
    const tip = dialog.getByCss("[data-acct-login]");
    await expect.element(tip).toMatchTextContent("claude auth login");
    await tip.getByRole("button", { name: "Copy" }).click();
    await expect.element(tip.getByRole("button", { name: /Copied|Couldn't copy/ })).toBeVisible();

    // The controls float over the row and only take clicks once it is hovered or focused.
    await dialog.hover();
    await dialog.getByRole("button", { name: "Switch to Personal" }).click(LOOKED);
    await expect
      .element(dialog.getByCss("[data-acct-err]"))
      .toMatchTextContent("Couldn't switch: This preview has expired. Open it again.");
    await expectReadable(dialog.getByCss("[data-acct-err]").element());
    await expect.element(dialog.getByRole("button", { name: "Switch to Personal" })).toBeEnabled();

    // The controls float over the row and only take clicks once it is hovered or focused.
    await dialog.hover();
    await dialog.getByRole("button", { name: "Switch to Personal" }).click(LOOKED);
    await expect
      .element(dialog.getByRole("heading", { level: 2 }))
      .toMatchTextContent("Now on your personal account");
  });

  it("saves login, adds second account, renames inline, switches account-to-account, and hides Remove on signed-in [parity:F1] [parity:F3] [parity:F4] [parity:F5]", async () => {
    const { state, api } = createMockBackend({
      usage: [
        {
          id: "A",
          fiveHour: { used: 12, resetsAt: FIXED_NOW + 2 * 3_600_000 },
          weekly: { used: 40, resetsAt: FIXED_NOW + 3 * 86_400_000 },
        },
        {
          id: "B",
          fiveHour: { used: 75, resetsAt: FIXED_NOW + 2 * 3_600_000 },
          weekly: { used: 93, resetsAt: FIXED_NOW + 3 * 86_400_000 },
        },
      ],
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);

    const trigger = page.getByCss("[data-acct-trigger]");
    await trigger.click();
    const menu = page.getByCss("[data-acct-menu-pop]");

    await menu.getByRole("button", { name: "Save" }).click();
    const workRow = menu.getByCss('[data-row="A"]');
    await expect.element(workRow).toMatchTextContent("work@example.com");
    await expect.element(workRow.getByCss("[data-usage-bar]")).toHaveLength(2);
    await expect
      .element(workRow.getByCss("[data-usage-bar]").first())
      .toMatchTextContent(/12% · resets in 2h/);
    await expect.element(workRow.getByRole("meter").nth(1)).toHaveAttribute("aria-valuenow", "40");

    // Add second account.
    await menu.getByRole("button", { name: /Add account/ }).click();
    await expect.element(menu.getByCss("[data-acct-add]")).toMatchTextContent("claude auth login");
    const addInput = menu.getByCss("#acct-add-label");
    await expect.element(addInput).toHaveFocus();
    await userEvent.fill(addInput, "Side");
    await menu.getByRole("button", { name: "I've logged in" }).click();

    const sideRow = menu.getByCss('[data-row="B"]');
    await expect.element(sideRow).toMatchTextContent("Side");
    await expect.element(sideRow.getByCss('[data-pill="plan"]')).toMatchTextContent("Max");
    await expect.element(sideRow.getByCss('[data-usage-bar][data-level="hi"]')).toHaveLength(1);

    // Rename inline via row right-click menu.
    await sideRow.click({ button: "right" });
    await page.getByCss("[data-acct-ctx]").getByRole("menuitem", { name: "Rename" }).click();
    const renameInput = menu.getByCss("#acct-rename");
    await userEvent.clear(renameInput);
    await userEvent.fill(renameInput, "Side job");
    await userEvent.keyboard("{Enter}");
    await expect.element(sideRow).toMatchTextContent("Side job");
    expect(state.patches.some((p) => p.id === "B" && p.body.label === "Side job")).toBe(true);

    // Switch to Side job.
    // The controls float over the row and only take clicks once it is hovered or focused.
    await sideRow.hover();
    await sideRow.getByRole("button", { name: "Switch to Side job" }).click();
    const dialog = page.getByCss("[data-acct-dialog]");
    await expect
      .element(dialog.getByRole("heading", { level: 2 }))
      .toMatchTextContent("Switch to Side job");
    await expect.element(dialog).toMatchTextContent("Claude Code's login becomes Side job");
    // The controls float over the row and only take clicks once it is hovered or focused.
    await dialog.hover();
    await dialog.getByRole("button", { name: "Switch to Side job" }).click(LOOKED);
    await expect
      .element(dialog.getByRole("heading", { level: 2 }))
      .toMatchTextContent("Now on Side job");
    await expect.element(trigger).toMatchTextContent(/Side job/);
    await dialog.getByRole("button", { name: "Done" }).click();

    // Signed-in account has no Remove item in its right-click menu.
    await trigger.click();
    await menu.getByCss('[data-row="B"]').click({ button: "right" });
    await expect
      .element(page.getByCss("[data-acct-ctx]").getByRole("menuitem", { name: "Remove" }))
      .not.toBeInTheDocument();
  });

  it("handles quarantine + work Wi-Fi, Shift+F10, Low priority, Weekly reserve, and expired Sign in again [parity:F3] [parity:F5]", async () => {
    const { state, api } = createMockBackend({
      list: {
        active: "A",
        pool: { available: false },
        login: { present: true, id: "A" },
        network: { current: { id: "gw:0a:0b:0c:0d:0e:0f", work: false }, work: [] },
        autoSwitch: { enabled: true, blocked: null, headroom: null },
        accounts: [
          {
            id: "A",
            label: "Work",
            email: "work@example.com",
            subscriptionType: "max",
            orgKind: "personal",
            quarantine: false,
            lowPriority: false,
            weeklyReserve: 0,
            active: true,
            signedIn: true,
          },
          {
            id: "B",
            label: "Side",
            email: "someone@example.com",
            subscriptionType: "pro",
            orgKind: "personal",
            quarantine: false,
            lowPriority: false,
            weeklyReserve: 0,
            active: false,
            signedIn: false,
          },
          {
            id: "C",
            label: "Other",
            email: "other@example.com",
            subscriptionType: "pro",
            orgKind: "personal",
            quarantine: false,
            lowPriority: false,
            weeklyReserve: 0,
            active: false,
            signedIn: false,
          },
        ],
      },
      usage: [
        {
          id: "A",
          fiveHour: { used: 10, resetsAt: FIXED_NOW + 2 * 3_600_000 },
          weekly: { used: 20, resetsAt: FIXED_NOW + 3 * 86_400_000 },
        },
        { id: "B", error: "Login expired — sign in again" },
        { id: "C", error: "Couldn't reach Anthropic" },
      ],
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);

    await page.getByCss("[data-acct-trigger]").click();
    const menu = page.getByCss("[data-acct-menu-pop]");
    const sideRow = menu.getByCss('[data-row="B"]');

    // Expired login shows inline Sign in again only on B.
    const againBtns = menu.getByRole("button", { name: /Sign in again/ });
    await expect.element(againBtns).toHaveLength(1);
    await expect.element(sideRow.getByRole("button", { name: /Sign in again/ })).toBeVisible();

    // Right-click menu -> Quarantine, then mark work Wi-Fi.
    await sideRow.click({ button: "right" });
    await page.getByCss("[data-acct-ctx]").getByRole("menuitem", { name: "Quarantine" }).click();
    await expect.element(sideRow.getByCss('[data-pill="q"]')).toMatchTextContent("Quarantine");

    // Choosing a menu item must not count as a click on the row (which would start a switch).
    await expect.element(page.getByCss("[data-acct-dialog]")).not.toBeInTheDocument();
    await expect.element(menu).toBeVisible();

    await menu.getByRole("button", { name: "This is the work Wi-Fi" }).click();
    await expect
      .element(menu.getByCss("[data-acct-net]"))
      .toMatchTextContent("Work Wi-Fi · quarantine accounts are off limits here");
    await expect.element(sideRow).toMatchTextContent("Not on the work Wi-Fi");
    await expect
      .element(sideRow.getByRole("button", { name: "Switch to Side" }))
      .not.toBeInTheDocument();

    // Keyboard Shift+F10 on focused row -> Low priority PATCH.
    (sideRow.element() as HTMLElement).focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await page.getByCss("[data-acct-ctx]").getByRole("menuitem", { name: "Low priority" }).click();
    await expect.element(sideRow.getByCss('[data-pill="lp"]')).toMatchTextContent("Low priority");
    expect(state.patches).toContainEqual({ id: "B", body: { lowPriority: true } });

    // Weekly reserve inline editor -> Keeps 20% pill.
    await sideRow.click({ button: "right" });
    await page
      .getByCss("[data-acct-ctx]")
      .getByRole("menuitem", { name: "Reserve weekly usage…" })
      .click();
    await menu.getByRole("button", { name: "20", exact: true }).click();
    await menu.getByRole("button", { name: "Save" }).click();
    await expect.element(sideRow.getByCss('[data-pill="rsv"]')).toMatchTextContent("Keeps 20%");
    expect(state.patches).toContainEqual({ id: "B", body: { weeklyReserve: 20 } });

    // Inline Sign in again starts login flow for B.
    await sideRow.getByRole("button", { name: /Sign in again/ }).click();
    await expect.element(menu).toMatchTextContent("Sign in as someone@example.com");
    expect(state.addStarts).toHaveLength(1);
  });

  it("renders free-reset pills (Dec 25 + urgent ring 5h left), wraps pills onto second line without clipping, and spends a free reset [parity:F16]", async () => {
    const { state, api } = createMockBackend({
      list: {
        active: "A",
        pool: { available: false },
        login: { present: true, id: "A" },
        network: null,
        autoSwitch: null,
        accounts: [
          {
            id: "A",
            label: "Enterprise Main Account With Long Name",
            email: "main@example.com",
            subscriptionType: "max",
            orgKind: "company",
            orgName: "Acme",
            quarantine: true,
            lowPriority: true,
            weeklyReserve: 25,
            active: true,
            signedIn: true,
          },
          {
            id: "B",
            label: "Urgent Reset Account",
            email: "urgent@example.com",
            subscriptionType: "pro",
            orgKind: "personal",
            quarantine: false,
            lowPriority: false,
            weeklyReserve: 0,
            active: false,
            signedIn: false,
          },
        ],
      },
      usage: [
        {
          id: "A",
          fiveHour: { used: 30, resetsAt: FIXED_NOW + 2 * 3_600_000 },
          weekly: { used: 50, resetsAt: FIXED_NOW + 3 * 86_400_000 },
          extraUsage: { enabled: false },
          resets: {
            grants: [
              {
                id: "g-dec25",
                type: "full",
                label: "Holiday gift",
                left: 1,
                total: 1,
                usableNow: true,
                endsAt: new Date(2026, 11, 25, 23, 59).getTime(),
              },
            ],
          },
        },
        {
          id: "B",
          fiveHour: { used: 100, resetsAt: FIXED_NOW + 2 * 3_600_000 },
          weekly: { used: 80, resetsAt: FIXED_NOW + 3 * 86_400_000 },
          resets: {
            grants: [
              {
                id: "g-5h",
                type: "five_hour",
                label: "5-hour reset",
                left: 1,
                total: 1,
                usableNow: true,
                endsAt: FIXED_NOW + 5 * 3_600_000 + 30 * 60_000,
              },
            ],
          },
        },
      ],
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);

    await page.getByCss("[data-acct-trigger]").click();
    const menu = page.getByCss("[data-acct-menu-pop]");

    const rowA = menu.getByCss('[data-row="A"]');
    const pillA = rowA.getByCss('[data-pill="reset"]');
    await expect.element(pillA).toMatchTextContent("Free reset · until Dec 25");
    await expect.element(pillA).not.toHaveAttribute("data-urgent");

    // Verify all pills wrap inside the row without horizontal clipping.
    const rowRect = rowA.element().getBoundingClientRect();
    const pillsWrap = rowA.getByCss("[data-acct-pills]").element() as HTMLElement;
    expect(pillsWrap.scrollWidth).toBeLessThanOrEqual(pillsWrap.clientWidth + 1);
    for (const pill of pillsWrap.querySelectorAll("[data-pill]")) {
      const rect = pill.getBoundingClientRect();
      expect(rect.right).toBeLessThanOrEqual(rowRect.right + 1);
      expect(rect.width).toBeGreaterThan(0);
    }

    const rowB = menu.getByCss('[data-row="B"]');
    const pillB = rowB.getByCss('[data-pill="reset"]');
    await expect.element(pillB).toMatchTextContent("Free reset · ends in 5h");
    await expect.element(pillB).toHaveAttribute("data-urgent", "true");
    // Urgent (< 48h) adds legacy's inset ring in the pill's own colour.
    expect(getComputedStyle(pillB.element()).boxShadow).toContain("inset");
    expect(getComputedStyle(pillA.element()).boxShadow).not.toContain("inset");

    // Spend free reset via right-click menu + inline confirm.
    await rowB.click({ button: "right" });
    await page
      .getByCss("[data-acct-ctx]")
      .getByRole("menuitem", { name: "Use free reset…" })
      .click();
    strayClick(rowB.getByRole("button", { name: "Use free reset" }).element());
    expect(state.freeResets).toEqual([]);
    await rowB.getByRole("button", { name: "Use free reset" }).click(LOOKED);
    await vi.waitFor(() => expect(state.freeResets).toEqual(["B"]));

    // The same for removing it.
    await rowB.click({ button: "right" });
    await page.getByCss("[data-acct-ctx]").getByRole("menuitem", { name: "Remove" }).click();
    strayClick(rowB.getByRole("button", { name: "Remove" }).element());
    expect(state.removed).toEqual([]);
    await rowB.getByRole("button", { name: "Remove" }).click(LOOKED);
    await expect.element(rowB).not.toBeInTheDocument();
    expect(state.removed).toEqual(["B"]);
  });
});

// These use a fake engine (the page's fetch only): they prove the page, not the engine's watch or
// notice, and not the proxy route.
describe("claude.ai free reset and account notice", () => {
  const list: AccountsListResponse = {
    active: "A",
    pool: { available: false },
    login: { present: true, id: "A" },
    accounts: [{ id: "A", label: "Work", email: "work@example.com", signedIn: true }],
  };
  const usage = (used: number): Array<AccountUsageEntry> => [
    {
      id: "A",
      fiveHour: { used, resetsAt: FIXED_NOW + 3_600_000 },
      weekly: { used: 10, resetsAt: FIXED_NOW + 86_400_000 },
      resets: {
        grants: [
          {
            id: "g1",
            type: "full",
            label: "Gift",
            left: 1,
            total: 1,
            usableNow: true,
            endsAt: null,
          },
        ],
      },
    },
  ];

  const openConfirm = async () => {
    await page.getByCss("[data-acct-trigger]").click();
    const row = page.getByCss('[data-acct-menu-pop] [data-row="A"]');
    await row.click({ button: "right" });
    await page
      .getByCss("[data-acct-ctx]")
      .getByRole("menuitem", { name: "Use free reset…" })
      .click();
    return row;
  };

  it("opens claude.ai below the limit, starts the watch and shows its state [parity:F16]", async () => {
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    const { state, api } = createMockBackend({ list, usage: usage(40) });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);

    const row = await openConfirm();
    await expect
      .element(row)
      .toMatchTextContent(
        "Open claude.ai signed in as Work, go to Settings → Usage, and click the free reset. Agentville will check it went through.",
      );
    await expect
      .element(row.getByRole("button", { name: "Use free reset" }))
      .not.toBeInTheDocument();
    // Desktop only.
    await expect
      .element(row.getByRole("button", { name: "Open in my browser" }))
      .not.toBeInTheDocument();
    await row.getByRole("button", { name: "Open claude.ai" }).click();

    expect(opened.mock.calls).toEqual([["https://claude.ai/settings/usage", "_blank", "noopener"]]);
    await expect
      .element(row.getByCss("[data-acct-watch]"))
      .toMatchTextContent("Watching for the free reset…");
    expect(state.watches).toEqual([
      { path: "/api/agentville/accounts/free-reset-web", method: "POST", body: { id: "A" } },
    ]);
    expect(state.freeResets).toEqual([]);
    opened.mockRestore();
  });

  it.each([
    ["Open claude.ai", true, "panel"],
    ["Open claude.ai", false, "own browser"],
    ["Open in my browser", true, "own browser"],
  ] as const)(
    "in the desktop app, '%s' (Browser panel: %s) opens in the %s and starts the watch [parity:F16]",
    async (button, panelOpens, where) => {
      const openExternal = vi.fn(async () => true);
      const panel = vi.fn(() => panelOpens);
      const opened = vi.spyOn(window, "open").mockReturnValue(null);
      const { state, api } = createMockBackend({ list, usage: usage(40) });
      await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
      window.desktopBridge = { openExternal } as unknown as NonNullable<Window["desktopBridge"]>;
      window.vaBrowser = { open: panel };
      try {
        const row = await openConfirm();
        await expect
          .element(row)
          .toMatchTextContent(
            "Opens in the Browser panel, which has its own sign-in. Sign in to claude.ai as Work, go to Settings → Usage",
          );
        await row.getByRole("button", { name: button }).click();
        await vi.waitFor(() => expect(state.watches).toHaveLength(1));
        const url = "https://claude.ai/settings/usage";
        expect(openExternal.mock.calls).toEqual(where === "panel" ? [] : [[url]]);
        expect(panel.mock.calls).toEqual(
          button === "Open claude.ai" ? [[url, { from: "link" }]] : [],
        );
        expect(opened).not.toHaveBeenCalled();
      } finally {
        delete window.desktopBridge;
        delete window.vaBrowser;
        opened.mockRestore();
      }
    },
  );

  it("says so when the server cannot watch for the reset, and shows no watch [parity:F16]", async () => {
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    const { api } = createMockBackend({ list, usage: usage(40) });
    // What the proxy answers for a route it does not have.
    const { watchFreeReset } = createAccountsApi({
      fetch: async () => Response.json({ error: "Not found" }, { status: 404 }),
    });
    await using _screen = await render(
      <AccountsTopbarItem api={{ ...api, watchFreeReset }} now={FIXED_NOW} />,
    );

    const row = await openConfirm();
    await row.getByRole("button", { name: "Open claude.ai" }).click();
    await expect
      .element(page.getByRole("alert"))
      .toMatchTextContent("Couldn't check the free reset: Not found");
    await expectReadable(page.getByRole("alert").element());
    await expect.element(page.getByCss("[data-acct-watch]")).not.toBeInTheDocument();
    opened.mockRestore();
  });

  it("keeps Claude Code's confirm at a usage limit [parity:F16]", async () => {
    const { state, api } = createMockBackend({ list, usage: usage(100) });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);

    const row = await openConfirm();
    await expect
      .element(row.getByRole("button", { name: "Open claude.ai" }))
      .not.toBeInTheDocument();
    await row.getByRole("button", { name: "Use free reset" }).click(LOOKED);
    await vi.waitFor(() => expect(state.freeResets).toEqual(["A"]));
    expect(state.watches).toEqual([]);
  });

  it.each([
    ["used", "Free reset used"],
    ["not-seen", "Not seen yet. Check claude.ai"],
  ])("shows a finished watch (%s) on the row [parity:F16]", async (watch, text) => {
    const { api } = createMockBackend({
      list: { ...list, resetWatch: { A: { state: watch } } },
      usage: usage(40),
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);

    await page.getByCss("[data-acct-trigger]").click();
    await expect.element(page.getByCss("[data-acct-watch]")).toMatchTextContent(text);
  });

  it("names the new account as soon as an automatic switch is announced [parity:F9]", async () => {
    const other: SavedAccount = { ...list.accounts[0]!, id: "B", label: "Side", active: false };
    const { state, api } = createMockBackend({
      list: { ...list, accounts: [list.accounts[0]!, other] },
      usage: usage(40),
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    const button = page.getByCss("[data-acct-trigger]");
    await expect.element(button).toMatchTextContent("Work");

    state.list = {
      ...state.list,
      active: "B",
      accounts: state.list.accounts.map((a) => ({ ...a, active: a.id === "B" })),
    };
    window.dispatchEvent(new CustomEvent("va:account-changed"));
    await expect.element(button).toMatchTextContent("Side");
  });

  it.each([
    ["an engine that names no ids", {}, ["agentville:free-reset"]],
    [
      "a free reset and a sign-in as one",
      { ids: ["agentville:sign-in:A", "agentville:free-reset"] },
      ["agentville:sign-in:A", "agentville:free-reset"],
    ],
  ])(
    "marks the Account button for a notice until the menu is opened, then clears it (%s) [parity:F16]",
    async (_name, ids, cleared) => {
      const message = "Unused free limit reset. Work: ends Dec 23, 1:05 PM";
      // The page remembers what was read, so each notice is newer than the last.
      const toldAt = cleared.length;
      const clears: Array<unknown> = [];
      const pageFetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const path = new URL(String(input), "http://127.0.0.1").pathname;
        if (path === "/api/agentville/notify/clear") {
          clears.push([init?.method, JSON.parse(String(init?.body))]);
          return Response.json({ ok: true });
        }
        // The engine may still send the notice on the next poll: it stays read.
        return Response.json({
          serverTime: FIXED_NOW,
          counts: {
            building: 0,
            stalled: 0,
            waiting: 0,
            resting: 0,
            errors: 0,
            prompts: 0,
            continuable: 0,
          },
          agents: [],
          sources: {},
          warnings: [],
          accountNotice: {
            title: "Free limit reset ending soon",
            message,
            at: toldAt,
            count: 1,
            ...ids,
          },
        });
      });
      const { api } = createMockBackend({ list, usage: usage(40) });
      await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);

      const trigger = page.getByCss("[data-acct-trigger]");
      await expect.element(trigger).toHaveAttribute("data-notice");
      expect(clears).toEqual([]);

      await trigger.click();
      await expect.element(page.getByCss("[data-acct-notice]")).toMatchTextContent(message);
      await expect.element(trigger).not.toHaveAttribute("data-notice");
      await vi.waitFor(() => expect(clears).toEqual(cleared.map((id) => ["POST", { id }])));

      await userEvent.keyboard("{Escape}");
      await trigger.click();
      await expect.element(page.getByCss("[data-acct-menu-pop]")).toBeVisible();
      await expect.element(page.getByCss("[data-acct-notice]")).not.toBeInTheDocument();
      expect(clears).toHaveLength(cleared.length);
      pageFetch.mockRestore();
    },
  );
});

describe("adding accounts of two providers", () => {
  const list: AccountsListResponse = {
    active: "A",
    pool: { available: false },
    login: { present: true, id: "A" },
    adding: false,
    accounts: [{ id: "A", label: "Work", email: "work@example.com", signedIn: true }],
    byProvider: {
      gemini: {
        accounts: [
          {
            id: "G",
            label: "Google",
            email: "g@example.com",
            signedIn: true,
            provider: "gemini",
          },
        ],
        adding: false,
      },
    },
  };
  const providers = {
    claude: {
      button: "Add account (Claude)",
      other: "Sign in to Gemini again",
      step: "Add account · step 2 of 2",
      done: "I've logged in",
      body: {},
    },
    gemini: {
      button: "Sign in to Gemini again",
      other: "Add account (Claude)",
      step: "Add Gemini account · step 2 of 2",
      done: "I've signed in",
      body: { provider: "gemini" },
    },
  };
  const menu = page.getByCss("[data-acct-menu-pop]");
  const steps = menu.getByCss("[data-acct-add]");

  it.each(["claude", "gemini"] as const)(
    "shows only step 2 of a pending %s sign-in, before and after a reload, until it is finished or cancelled [parity:F2]",
    async (provider) => {
      const { button, other, step, done, body } = providers[provider];
      const { state, api } = createMockBackend({ list });
      const only = async () => {
        await expect.element(steps.getByText(step, { exact: true })).toBeVisible();
        expect(steps.elements()).toHaveLength(1);
        await expect.element(menu.getByRole("button", { name: button })).toBeDisabled();
        await expect.element(menu.getByRole("button", { name: other })).toBeEnabled();
      };
      const start = async () => {
        await menu.getByRole("button", { name: button }).click();
        await only();
      };
      {
        await using _page = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
        await page.getByCss("[data-acct-trigger]").click();
        await start();
        await steps.getByRole("button", { name: "Cancel" }).click();
        await expect.element(steps).not.toBeInTheDocument();
        await start();
        await steps.getByRole("textbox", { name: "Name (optional)" }).fill("Before the reload");
      }

      // A new page knows only what the engine says.
      await using _reloaded = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
      await page.getByCss("[data-acct-trigger]").click();
      await only();
      await steps.getByRole("button", { name: "Cancel" }).click();
      await expect.element(steps).not.toBeInTheDocument();
      await start();
      await steps.getByRole("textbox", { name: "Name (optional)" }).fill("Side");
      await steps.getByRole("button", { name: done }).click();
      await expect.element(steps).not.toBeInTheDocument();

      expect(state.addStarts).toEqual([body, body, body]);
      expect(state.addEnds).toEqual([
        { step: "cancel", body },
        { step: "cancel", body },
        { step: "finish", body: { label: "Side", ...body } },
      ]);
    },
  );

  it("keeps two pending sign-ins apart: finishing one leaves the other [parity:F2]", async () => {
    const { state, api } = createMockBackend({
      list: {
        ...list,
        adding: true,
        byProvider: { gemini: { ...list.byProvider!.gemini!, adding: true } },
      },
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    await expect.element(steps.getByText(providers.claude.step, { exact: true })).toBeVisible();
    await expect.element(steps.getByText(providers.gemini.step, { exact: true })).toBeVisible();

    await steps.nth(1).getByRole("textbox", { name: "Name (optional)" }).fill("Google");
    await steps.getByRole("button", { name: "I've signed in" }).click();
    await expect
      .element(steps.getByText(providers.gemini.step, { exact: true }))
      .not.toBeInTheDocument();
    await expect.element(steps.getByRole("textbox", { name: "Name (optional)" })).toHaveValue("");
    await steps.getByRole("button", { name: "Cancel" }).click();
    await expect.element(steps).not.toBeInTheDocument();
    expect(state.addEnds).toEqual([
      { step: "finish", body: { label: "Google", provider: "gemini" } },
      { step: "cancel", body: {} },
    ]);
  });

  it("names the day when Gemini is not back today [parity:F2]", async () => {
    const until = new Date(2035, 0, 3, 7).getTime();
    const { api } = createMockBackend({
      list: {
        ...list,
        byProvider: { gemini: { ...list.byProvider!.gemini!, exhausted: { until } } },
      },
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    await expect
      .element(menu.getByCss('[data-provider="gemini"]'))
      .toMatchTextContent("out until Wed");
  });

  it("offers a signed-out Gemini account Gemini's sign-in, and does not show it as working [parity:F2]", async () => {
    const gemini = list.byProvider!.gemini!;
    const { state, api } = createMockBackend({
      list: {
        ...list,
        adding: true,
        byProvider: {
          gemini: { ...gemini, accounts: gemini.accounts.map((a) => ({ ...a, active: true })) },
        },
      },
      usage: [{ id: "G", error: "Not signed in to Antigravity" }],
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    const row = menu.getByCss('[data-row="G"]');
    await expect.element(row.getByRole("img", { name: "Active, not signed in" })).toBeVisible();
    await expect.element(row).not.toHaveAttribute("data-glow");
    // Claude's pending sign-in does not hold Gemini's button back.
    await menu.getByRole("button", { name: "Sign in again as g@example.com" }).click();
    await expect.element(steps.getByText(providers.gemini.step, { exact: true })).toBeInViewport();
    expect(state.addStarts).toEqual([{ provider: "gemini" }]);
  });
});

describe("a menu taller than the window", () => {
  const list: AccountsListResponse = {
    active: "acct0",
    pool: { available: false },
    login: { present: true, id: "acct0" },
    network: { current: { id: "gw:0a:0b:0c:0d:0e:0f", work: false }, work: [] },
    autoSwitch: { enabled: true, blocked: null, headroom: null },
    accounts: Array.from({ length: 18 }, (_, index) => ({
      id: `acct${index}`,
      label: `Account ${index}`,
      email: `account${index}@example.com`,
      signedIn: index === 0,
    })),
  };
  const menu = page.getByCss("[data-acct-menu-pop]");
  const last = menu.getByCss('[data-row="acct17"]');
  const fromMenu = async (item: string) => {
    await last.click({ button: "right" });
    await page.getByCss("[data-acct-ctx]").getByRole("menuitem", { name: item }).click();
  };

  it.each<[string, boolean, () => Promise<void>, () => Locator, string]>([
    [
      "auto-switch",
      false,
      () => menu.getByRole("switch", { name: "Auto-switch" }).click(),
      () => menu,
      "Couldn't change auto-switch: disk is full",
    ],
    [
      "a usage check",
      false,
      () => menu.getByRole("button", { name: "Refresh usage" }).click(),
      () => menu,
      "Couldn't check usage: disk is full",
    ],
    [
      "the network",
      false,
      () => menu.getByRole("button", { name: "This is the work Wi-Fi" }).click(),
      () => menu,
      "Couldn't mark the network: disk is full",
    ],
    [
      "quarantine",
      false,
      () => fromMenu("Quarantine"),
      () => last,
      "Couldn't update the account: disk is full",
    ],
    [
      "a rename",
      false,
      async () => {
        await fromMenu("Rename");
        await last.getByRole("textbox").fill("Side");
        await last.getByRole("button", { name: "Save" }).click();
      },
      () => last,
      "Couldn't rename: disk is full",
    ],
    [
      "a removal",
      false,
      async () => {
        await fromMenu("Remove");
        await last.getByRole("button", { name: "Remove" }).click(LOOKED);
      },
      () => last,
      "Couldn't remove the account: disk is full",
    ],
    [
      "a new sign-in",
      false,
      () => menu.getByRole("button", { name: "Add account (Claude)" }).click(),
      () => menu,
      "Couldn't start adding: disk is full",
    ],
    [
      "a sign-in that did not happen",
      true,
      () => menu.getByRole("button", { name: "I've logged in" }).click(),
      () => menu.getByCss("[data-acct-add]"),
      "Couldn't finish adding: disk is full",
    ],
  ])(
    "shows what went wrong with %s where the person is looking, and says it once [parity:F3]",
    async (_name, adding, act, place, message) => {
      await page.viewport(1000, 600);
      const { api } = createMockBackend({
        list: { ...list, adding },
        failing: Promise.resolve(),
      });
      await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
      await page.getByCss("[data-acct-trigger]").click();
      await act();
      const error = place().getByRole("alert");
      await expect.element(error).toHaveTextContent(message);
      await expect.element(error).toBeInViewport({ ratio: 1 });
      expect(page.getByText(message, { exact: true }).elements()).toHaveLength(1);
    },
  );

  it("goes to the step that signs an account in again [parity:F2]", async () => {
    await page.viewport(1000, 600);
    const { api } = createMockBackend({
      list,
      usage: [{ id: "acct0", error: "Login expired — sign in again" }],
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    await menu.getByRole("button", { name: "Sign in again as account0@example.com" }).click();
    const finish = menu.getByRole("button", { name: "I've logged in" });
    await expect.element(finish).toHaveFocus();
    await expect.element(finish).toBeInViewport();
  });

  it("names the end of a sign-in a week ahead, and signs in again from there [parity:F2]", async () => {
    await page.viewport(1000, 600);
    const DAY = 24 * 3_600_000;
    const signIns = [
      undefined,
      { by: FIXED_NOW + 8 * DAY, end: FIXED_NOW + 11 * DAY },
      { by: FIXED_NOW + 6 * DAY, end: FIXED_NOW + 9 * DAY },
      { by: FIXED_NOW + 2 * DAY, end: FIXED_NOW + 5 * DAY },
      { by: FIXED_NOW - DAY, end: FIXED_NOW + 2 * DAY },
      { by: FIXED_NOW - 3 * DAY, end: FIXED_NOW },
    ];
    const { api, state } = createMockBackend({
      list: {
        ...list,
        accounts: signIns.map((signIn, index) => ({
          ...list.accounts[0]!,
          id: `acct${index}`,
          label: `Account ${index}`,
          email: `account${index}@example.com`,
          active: false,
          signedIn: false,
          ...(signIn && { signIn }),
        })),
      },
      // This one says so in its usage line.
      usage: [{ id: "acct5", error: "Login expired — sign in again" }],
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    const line = (index: number) => menu.getByCss(`[data-row="acct${index}"] [data-acct-ends]`);
    await expect.element(line(2)).toHaveTextContent("Sign in again by Dec 28, 1:05 PM");
    await expect.element(line(3)).toHaveTextContent("Sign in again by Dec 24, 1:05 PM");
    await expect
      .element(line(4))
      .toHaveTextContent("Sign in again now: this sign-in can end at any time");
    for (const quiet of [0, 1, 5]) await expect.element(line(quiet)).not.toBeInTheDocument();
    expect(getComputedStyle(line(3).element()).color).not.toBe(
      getComputedStyle(line(2).element()).color,
    );
    for (const shown of [2, 3, 4]) {
      await line(shown).hover();
      await expectReadable(line(shown).element());
    }
    await expect
      .element(page.getByText(/^Claude Code says this sign-in ends between Dec 21, 1:05 PM and/))
      .toBeVisible();
    expect(menu.getByRole("button", { name: /^Sign in again as/ }).elements()).toHaveLength(4);
    await menu.getByRole("button", { name: "Sign in again as account2@example.com" }).click();
    await expect.element(menu.getByRole("button", { name: "I've logged in" })).toHaveFocus();
    expect(state.addStarts).toHaveLength(1);
  });

  it("says it in a notice when the menu was closed meanwhile [parity:F3]", async () => {
    const answer = Promise.withResolvers<void>();
    const { api } = createMockBackend({ list, failing: answer.promise });
    await using _screen = await render(
      <ToastProvider>
        <AccountsTopbarItem api={api} now={FIXED_NOW} />
      </ToastProvider>,
    );
    await page.getByCss("[data-acct-trigger]").click();
    await menu.getByRole("switch", { name: "Auto-switch" }).click();
    await userEvent.keyboard("{Escape}");
    await expect.element(menu).not.toBeInTheDocument();
    answer.resolve();
    await expect.element(page.getByText("Couldn't change auto-switch: disk is full")).toBeVisible();
  });
});

describe("what the menu says", () => {
  const list: AccountsListResponse = {
    active: "A",
    pool: { available: false },
    login: { present: true, id: "A" },
    accounts: [{ id: "A", label: "Work", email: "work@example.com", signedIn: true }],
  };
  const menu = page.getByCss("[data-acct-menu-pop]");

  it("counts one account as one, and calls an ended sign-in a sign-in [parity:F1] [parity:F2]", async () => {
    const { api } = createMockBackend({ list });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    const group = menu.getByRole("button", { name: "Claude · 1 account", exact: true });
    await expect.element(group).toHaveAttribute("aria-expanded", "true");
    await menu.getByCss('[data-row="A"]').click({ button: "right" });
    await page
      .getByCss("[data-acct-ctx]")
      .getByRole("menuitem", { name: "Sign in again…" })
      .click();
    await menu.getByRole("button", { name: "Cancel" }).click();
    await expect.element(menu.getByText("Sign-in cancelled")).toBeInTheDocument();
  });

  it("does not call the usage updated when an account could not be checked [parity:F1]", async () => {
    const { state, api } = createMockBackend({ list, usage: [{ id: "A", error: "HTTP 500" }] });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    const refresh = menu.getByRole("button", { name: "Refresh usage" });
    await refresh.click();
    await expect
      .element(menu.getByText("Couldn't check the usage of every account"))
      .toBeInTheDocument();
    const full = { used: 10, resetsAt: null };
    state.usage = [{ id: "A", fiveHour: full, weekly: full }];
    await refresh.click();
    await expect.element(menu.getByText("Usage updated")).toBeInTheDocument();
  });
});

describe("account rows and the switch preview", () => {
  const long = "A very long account name that fills nearly all sixty letters";
  const list: AccountsListResponse = {
    active: "A",
    pool: { available: true },
    login: { present: true, id: "A" },
    accounts: [
      { id: "A", label: "Work", email: "work@example.com", signedIn: true },
      { id: "B", label: long, email: "side@example.com", signedIn: false },
    ],
  };
  const openRename = async () => {
    await page.getByCss("[data-acct-trigger]").click();
    const row = page.getByCss('[data-acct-menu-pop] [data-row="B"]');
    await row.click({ button: "right" });
    await page.getByCss("[data-acct-ctx]").getByRole("menuitem", { name: "Rename" }).click();
    return row;
  };

  it("keeps the status dot beside a long account name [parity:F3]", async () => {
    const { api } = createMockBackend({ list });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    const row = page.getByCss('[data-acct-menu-pop] [data-row="B"]');
    const dot = row.getByRole("img", { name: "Not active" });
    await expect.element(dot).toBeVisible();
    const dotBox = dot.element().getBoundingClientRect();
    const nameBox = row.getByText(long).element().getBoundingClientRect();
    expect(dotBox.top).toBeGreaterThan(nameBox.top);
    expect(dotBox.bottom).toBeLessThan(nameBox.bottom);
    expect(dotBox.right).toBeLessThanOrEqual(nameBox.left);
    const pills = row.getByCss("[data-acct-pills]").element().getBoundingClientRect();
    expect(nameBox.right).toBeLessThanOrEqual(pills.right + 0.5); // sub-pixel rounding
  });

  it("asks for a name when a rename is empty, without calling the engine [parity:F3]", async () => {
    const { state, api } = createMockBackend({ list });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    const row = await openRename();
    const name = row.getByRole("textbox", { name: `New name for ${long}` });
    await name.fill("   ");
    await row.getByRole("button", { name: "Save" }).click();
    await expect.element(row.getByRole("alert")).toHaveTextContent("Enter a name.");
    await expectReadable(row.getByRole("alert").element());
    await expect.element(name).toHaveAccessibleDescription("Enter a name.");
    expect(state.patches).toEqual([]);

    await name.fill("Side");
    await expect.element(row.getByRole("alert")).not.toBeInTheDocument();
    await row.getByRole("button", { name: "Save" }).click();
    await vi.waitFor(() => expect(state.patches).toEqual([{ id: "B", body: { label: "Side" } }]));
  });

  it("does not promise restarts for a switch between two accounts [parity:F6]", async () => {
    const { api } = createMockBackend({
      list,
      status: {
        profile: "personal",
        personalReady: true,
        poolStashed: true,
        blocked: "",
        plan: { jobs: [{ id: "aaaa0001", name: "API Lead", live: true }], sessions: [] },
        confirm: "confirm-1",
        restarts: [],
      },
      switchHandler: (to) =>
        Response.json({
          to,
          restored: false,
          results: [{ id: "aaaa0001", status: "unchanged" }],
          sessions: [],
        }),
    });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    const row = page.getByCss('[data-acct-menu-pop] [data-row="B"]');
    await row.hover(); // shows the row's buttons
    await row.getByRole("button", { name: /^Switch to/ }).click();
    const dialog = page.getByCss("[data-acct-dialog]");
    await expect
      .element(dialog)
      .toMatchTextContent("They go on and use the new login from their next request.");
    await expect.element(dialog).not.toMatchTextContent("One at a time");
    await dialog.hover();
    await dialog.getByRole("button", { name: /^Switch to/ }).click(LOOKED);
    await dialog.getByRole("button", { name: "Undo" }).click(LOOKED);
    await expect
      .element(dialog)
      .toHaveAccessibleDescription(
        "The saved settings and login are back as they were before the switch. Running jobs use that login again from their next request.",
      );
  });

  it("names the person's terminal as soon as the engine has said it [parity:F6]", async () => {
    const answer = Promise.withResolvers<Response>();
    using _fetch = vi.spyOn(window, "fetch").mockImplementation(() => answer.promise);
    const { api } = createMockBackend({ list });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    const row = page.getByCss('[data-acct-menu-pop] [data-row="B"]');
    await row.hover(); // shows the row's buttons
    await row.getByRole("button", { name: /^Switch to/ }).click();
    answer.resolve(Response.json({ ...replaySnapshot(), open: { terminal: "kitty" } }));
    const sessions = page.getByCss("[data-switch-sessions]");
    await expect
      .element(sessions.getByRole("button", { name: "Open in kitty" }).first())
      .toBeVisible();
  });

  it("counts the terminal sessions once in the switch preview [parity:F6]", async () => {
    const { api } = createMockBackend({ list });
    await using _screen = await render(<AccountsTopbarItem api={api} now={FIXED_NOW} />);
    await page.getByCss("[data-acct-trigger]").click();
    const row = page.getByCss('[data-acct-menu-pop] [data-row="B"]');
    await row.hover(); // shows the row's buttons
    await row.getByRole("button", { name: /^Switch to/ }).click();
    const heading = page.getByCss("[data-switch-sessions]").getByRole("heading");
    await expect.element(heading).toHaveTextContent("2 terminal sessions to resume yourself");
    expect(heading.element().textContent!.match(/2/g)).toHaveLength(1);
  });
});
