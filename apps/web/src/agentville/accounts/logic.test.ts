import type {
  Agent,
  AccountUsageEntry,
  FreeResetGrant,
  SavedAccount,
} from "@t3tools/agentville-client";
import { mSource } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";

import accountActions, { OPEN_ACCOUNTS_MENU_EVENT } from "../registry/agentActions/act-accounts";
import {
  accountMenuItems,
  accountTally,
  computeTrouble,
  expiresText,
  formatTallyText,
  formatTallyTip,
  kindLabel,
  lastResortNote,
  LOW_PRIORITY_OUT_AT,
  LOW_PRIORITY_TIP,
  needsSignIn,
  RESERVE_TIP,
  reserveValidation,
  resetGlow,
  resetRoute,
  resetSummary,
  signInEnds,
  watchText,
  WINDOW_MS,
} from "./logic";

const HOUR = 3_600_000;

/** Today, for a test that depends on it. */
function clock(now: Date): Disposable {
  vi.useFakeTimers({ now });
  return { [Symbol.dispose]: () => void vi.useRealTimers() };
}

describe("free-reset-view logic [parity:F16]", () => {
  const now = new Date(2026, 11, 22, 13, 5).getTime();
  const grant: FreeResetGrant = {
    id: "g1",
    type: "full",
    label: "Holiday gift",
    left: 1,
    total: 1,
    usableNow: true,
    endsAt: null,
  };
  const summary = (...grants: ReadonlyArray<FreeResetGrant>) => resetSummary({ grants }, now);

  it("omits pill for missing, empty, or spent grants", () => {
    expect(resetSummary(undefined, now)).toBeNull();
    expect(summary()).toBeNull();
    expect(summary({ ...grant, left: 0 })).toBeNull();
  });

  it("renders a singular undated reset with full tooltip", () => {
    expect(summary(grant)).toEqual({
      count: 1,
      soonest: null,
      expires: "",
      pill: "Free reset",
      usable: true,
      urgent: false,
      tip: "Holiday gift: 1 of 1 left\nAgentville uses one automatically before the shared pool when every account is out.",
    });
  });

  it("sums multiple grants and chooses the soonest deadline", () => {
    const s = summary(
      { ...grant, id: "a", left: 2, total: 3, usableNow: false, endsAt: now + 72 * HOUR },
      { ...grant, id: "b", endsAt: now + HOUR },
      grant,
    );
    expect(s?.count).toBe(4);
    expect(s?.pill).toBe("4 free resets · ends in 1h");
    expect(s?.soonest).toBe(now + HOUR);
    expect(s?.usable).toBe(true);
    expect(s?.tip.split("\n")).toHaveLength(4);
    expect(s?.tip).toMatch(/use by Dec 22, 2:05 pm/);
  });

  it("ignores expired and spent grants", () => {
    const expired = { ...grant, endsAt: now };
    expect(summary(expired, { ...grant, endsAt: now - 1 })).toBeNull();
    expect(summary(expired, { ...grant, left: 0, endsAt: now + 1 }, grant)).toEqual(summary(grant));
  });

  it("marks urgent only within 48 hours", () => {
    expect(summary({ ...grant, endsAt: now + 48 * HOUR })?.urgent).toBe(false);
    expect(summary({ ...grant, endsAt: now + 48 * HOUR - 1 })?.urgent).toBe(true);
  });

  it("formats deadlines as 'until Dec 25', 'ends in 5h', and 'ends in 40m'", () => {
    expect(summary({ ...grant, endsAt: new Date(2026, 11, 25, 23, 59).getTime() })?.pill).toBe(
      "Free reset · until Dec 25",
    );
    expect(summary({ ...grant, endsAt: now + 5 * HOUR + 59 * 60_000 })?.pill).toBe(
      "Free reset · ends in 5h",
    );
    expect(expiresText(now + 40 * 60_000, now)).toBe("ends in 40m");
    expect(expiresText(now + 10_000, now)).toBe("ends in 1m");
    expect(expiresText(now - 1, now)).toBe("");
    expect(expiresText(null, now)).toBe("");
    expect(
      ["full", "weekly", "five_hour", "fable", "other"].map((type) => kindLabel(type)),
    ).toEqual([
      "full reset (5-hour and weekly)",
      "weekly reset",
      "5-hour reset",
      "Fable reset",
      "reset",
    ]);
  });
});

describe("resetGlow and accountTally [parity:F5]", () => {
  const now = 1_800_000_000_000;

  it("matches upstream glow thresholds, curves, and low-priority reserve", () => {
    expect(
      resetGlow(
        { fiveHour: { used: 90, resetsAt: now + HOUR }, weekly: { used: 50, resetsAt: null } },
        now,
      ),
    ).toBeNull();
    const five = resetGlow(
      { fiveHour: { used: 100, resetsAt: now + 2 * HOUR }, weekly: { used: 10, resetsAt: null } },
      now,
    );
    expect(five?.state).toBe("five");
    expect(five?.progress).toBeCloseTo(0.6, 5);

    const weekDay = resetGlow({ weekly: { used: 100, resetsAt: now + 24 * HOUR } }, now);
    expect(weekDay?.state).toBe("week");
    expect(weekDay?.progress).toBeCloseTo(0.75, 5);

    expect(LOW_PRIORITY_OUT_AT).toBe(87);
    const lp = resetGlow(
      {
        weekly: { used: 87, resetsAt: now + 4 * 24 * HOUR },
        fiveHour: { used: 10, resetsAt: null },
      },
      now,
      { lowPriority: true },
    );
    expect(lp).toMatchObject({ state: "week", reserved: true });

    const fiveBeatsWeekLow = resetGlow(
      {
        fiveHour: { used: 100, resetsAt: now + HOUR },
        weekly: { used: 93, resetsAt: now + 48 * HOUR },
      },
      now,
    );
    expect(fiveBeatsWeekLow?.state).toBe("five");
    expect(fiveBeatsWeekLow?.low).toBeUndefined();

    expect(
      resetGlow({ fiveHour: { used: 100, resetsAt: now + WINDOW_MS.fiveHour * 3 } }, now)?.progress,
    ).toBe(0);
    expect(resetGlow({ fiveHour: { used: 100, resetsAt: now - HOUR } }, now)?.progress).toBe(1);
  });

  it("counts available accounts and formats tally text", () => {
    const win = (used: number) => ({ used, resetsAt: now + HOUR });
    const reading = (id: string, five: number, week: number): AccountUsageEntry => ({
      id,
      fiveHour: win(five),
      weekly: win(week),
    });
    const acct = (id: string, over: Partial<SavedAccount> = {}): SavedAccount => ({
      id,
      label: id,
      email: `${id}@example.com`,
      orgKind: "personal",
      ...over,
    });
    const accounts = [acct("a"), acct("b"), acct("c"), acct("d")];
    const usage = new Map<string, AccountUsageEntry>([
      ["a", reading("a", 10, 20)],
      ["b", reading("b", 95, 20)],
      ["c", reading("c", 99, 20)],
      ["d", reading("d", 10, 99)],
    ]);
    const tally = accountTally(accounts, usage, now);
    expect(tally).toEqual({ total: 4, up: 2, known: 4 });
    expect(formatTallyText(tally)).toBe("2 of 4 up");
    expect(formatTallyText({ total: 2, up: 0, known: 0 })).toBe("2 accounts");
    expect(formatTallyTip({ total: 5, up: 3, known: 4 })).toContain("Usage not loaded yet for 1.");
  });
});

describe("accountMenuItems and helpers [parity:F3] [parity:F4]", () => {
  const base = {
    quarantine: false,
    lowPriority: false,
    weeklyReserve: 0,
    signedIn: false,
  };

  it("produces legacy menu items and hides Remove for signed-in accounts", () => {
    const labels = (a: Parameters<typeof accountMenuItems>[0]) =>
      accountMenuItems(a).map((i) => (i.sep ? "---" : i.label));
    expect(labels(base)).toEqual([
      "Rename",
      "Quarantine",
      "Low priority",
      "Reserve weekly usage…",
      "Sign in again…",
      "---",
      "Remove",
    ]);
    expect(labels({ ...base, signedIn: true, freeReset: true, weeklyReserve: 20 })).toEqual([
      "Rename",
      "Quarantine",
      "Low priority",
      "Weekly reserve: 20%…",
      "Sign in again…",
      "Use free reset…",
    ]);
    const lpItem = accountMenuItems(base).find((i) => !i.sep && i.act === "lowpriority");
    const rsvItem = accountMenuItems(base).find((i) => !i.sep && i.act === "reserve");
    expect(lpItem && !lpItem.sep ? lpItem.title : "").toBe(mSource(LOW_PRIORITY_TIP));
    expect(rsvItem && !rsvItem.sep ? rsvItem.title : "").toBe(mSource(RESERVE_TIP));
  });

  it("advises the pool only where there is one, and names the day of a later reset", () => {
    using _clock = clock(new Date(2026, 11, 24, 13, 0));
    const warning = (available: boolean, currentId: string, until: Date) =>
      computeTrouble(
        {
          active: currentId,
          accounts: [],
          pool: { available },
          login: { present: true, id: null },
          autoSwitch: {
            enabled: true,
            blocked: { why: "all accounts low", until: until.getTime() },
            headroom: null,
          },
        },
        new Map(),
        currentId,
      ).text;
    const sunday = new Date(2026, 11, 27, 0, 55);
    expect(warning(false, "a", sunday)).toMatch(
      /^Auto-switch can't move: all accounts low · resumes ~Sun,? 12:55\sAM$/,
    );
    expect(warning(true, "a", new Date(2026, 11, 24, 18, 0))).toMatch(
      /^Auto-switch can't move: all accounts low \(the pool was not chosen; .*\) · resumes ~6:00\sPM$/,
    );
    expect(warning(true, "pool", sunday)).not.toContain("the pool");
  });

  it("validates reserve inputs, sign-in errors, trouble, and company seat notes", () => {
    expect(reserveValidation("20")).toMatchObject({ ok: true, n: 20 });
    expect(reserveValidation("0")).toMatchObject({ ok: true, n: 0, hint: "No reserve" });
    expect(reserveValidation("95").ok).toBe(false);
    expect(reserveValidation("12.5").ok).toBe(false);

    expect(needsSignIn({ error: "Login expired — sign in again" })).toBe(true);
    expect(needsSignIn({ error: "Saved login is missing — add the account again" })).toBe(true);
    expect(needsSignIn({ error: "Not signed in to Antigravity" })).toBe(true);
    expect(needsSignIn({ error: "Couldn't reach Anthropic" })).toBe(false);

    const trouble = computeTrouble(
      null,
      new Map([
        [
          "a",
          { id: "a", fiveHour: { used: 96, resetsAt: null }, weekly: { used: 20, resetsAt: null } },
        ],
      ]),
      "a",
    );
    expect(trouble.text).toContain("Active account almost out: 5-hour 96%");
    const none = { used: 100, resetsAt: null };
    expect(
      computeTrouble(null, new Map([["a", { id: "a", fiveHour: none, weekly: none }]]), "a").text,
    ).toBe("Active account is out of usage: 5-hour 100%, weekly 100%");

    const co: SavedAccount = {
      id: "co",
      label: "Acme",
      email: "a@acme.example",
      orgKind: "company",
      orgName: "Acme",
    };
    expect(lastResortNote(co, { id: "co", extraUsage: { enabled: false } })).toEqual({
      text: "last resort",
      never: false,
    });
    expect(lastResortNote(co, { id: "co", extraUsage: { enabled: true } }).never).toBe(true);
  });
});

describe("act-accounts agentActions seam [parity:F17]", () => {
  const baseAgent = {
    id: "agent-1",
    harness: "claude-code",
    provider: "claude",
    kind: "job",
    jobId: "aaaa0001",
    name: "API Lead",
    safeName: "api-lead",
    shortName: "API",
    title: "API Lead",
    project: "demo",
    cwd: "/tmp/demo",
    role: "lead",
    roleSource: "auto",
    parentId: null,
    childIds: [],
    bucket: "stalled",
    reason: "Usage limit",
    reasonSource: "auto",
    severity: "error",
    prompt: null,
    limitStop: { at: 1_800_000_000_000, resetsAt: null, kind: "5h" },
    subsStopped: null,
    since: 1_800_000_000_000,
    lastActivityAt: 1_800_000_000_000,
    sizeBytes: 100,
    color: null,
    live: true,
    prs: [],
    ask: null,
    resume: null,
    reopened: null,
    neverStarted: false,
    replacedBy: null,
    olderCopies: 0,
    hidden: false,
    important: false,
    overrides: null,
    handoff: null,
    handedOffFrom: null,
    startedBy: null,
  } satisfies Agent;

  it("offers Continue after limit and Switch account in the account group", () => {
    const continueAct = accountActions.find((a) => a.id === "account.continue");
    const switchAct = accountActions.find((a) => a.id === "account.switch");
    expect(continueAct?.group).toBe("account");
    expect(switchAct?.group).toBe("account");

    expect(continueAct?.when({ agent: baseAgent, surface: "menu" })).toBe(true);
    expect(
      continueAct?.when({
        agent: { ...baseAgent, limitStop: null, severity: null },
        surface: "menu",
      }),
    ).toBe(false);
    expect(
      continueAct?.when({
        agent: { ...baseAgent, messageWhy: "No inbox socket" },
        surface: "menu",
      }),
    ).toBe(false);
    expect(switchAct?.when({ agent: { ...baseAgent, harness: "codex" }, surface: "menu" })).toBe(
      false,
    );
    expect(switchAct?.when({ agent: baseAgent, surface: "menu" })).toBe(true);
  });

  it("dispatches open-accounts-menu event when Switch account runs", () => {
    const switchAct = accountActions.find((a) => a.id === "account.switch");
    const listener = vi.fn();
    const fakeWindow = new EventTarget();
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true });
    fakeWindow.addEventListener(OPEN_ACCOUNTS_MENU_EVENT, listener);
    try {
      void switchAct?.run({ agent: baseAgent, surface: "menu" });
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true });
    }
  });
});

describe("claude.ai free reset [parity:F16]", () => {
  const window = (used: number) => ({ used, resetsAt: null });

  it("takes the web route below the limit and Claude Code's at it", () => {
    expect(resetRoute(undefined)).toBe("web");
    expect(resetRoute({ fiveHour: window(99), weekly: window(99) })).toBe("web");
    expect(resetRoute({ fiveHour: window(100) })).toBe("code");
    expect(resetRoute({ weekly: window(100) })).toBe("code");
    expect(resetRoute({ resets: { atLimit: true, grants: [] } })).toBe("code");
    expect(resetRoute({ weekly: { ...window(100), none: true } })).toBe("web");
  });

  it("words each watch state and says nothing for none", () => {
    expect(watchText("watching")).toBe("Watching for the free reset…");
    expect(watchText("used")).toBe("Free reset used");
    expect(watchText("not-seen")).toBe("Not seen yet. Check claude.ai");
    expect(watchText(undefined)).toBe("");
    expect(watchText("something-new")).toBe("");
  });

  const DAY = 24 * 3_600_000;
  const by = new Date(2030, 11, 28, 12, 0).getTime();
  const end = by + 3 * DAY;

  it.each([
    ["too early to say", by - 7 * DAY - 1, null, null],
    ["7 days before", by - 7 * DAY, "Sign in again by Dec 28, 12:00 PM", false],
    ["just over 3 days before", by - 3 * DAY - 1, "Sign in again by Dec 28, 12:00 PM", false],
    ["3 days before", by - 3 * DAY, "Sign in again by Dec 28, 12:00 PM", true],
    ["in its last days", by, "Sign in again now: this sign-in can end at any time", true],
    ["at its end", end, "Sign in again now: this sign-in has reached its end date", true],
  ])("names the end of a sign-in: %s [parity:F2]", (_when, now, text, soon) => {
    const ends = signInEnds({ by, end }, now);
    expect(ends?.text ?? null).toBe(text);
    expect(ends?.soon ?? null).toBe(soon);
    if (ends)
      expect(ends.tip).toBe(
        "Claude Code says this sign-in ends between Dec 28, 12:00 PM and Dec 31, 12:00 PM. Only signing in again moves that.",
      );
  });

  it("says nothing about a sign-in whose end is unknown [parity:F2]", () => {
    expect(signInEnds(undefined, by)).toBeNull();
  });

  it("says in the menu item where the reset is spent", () => {
    const items = accountMenuItems({ signedIn: false, freeReset: true });
    expect(items).toContainEqual(
      expect.objectContaining({
        act: "free-reset",
        title:
          "Spend one of this account's free limit resets: through Claude Code at a usage limit, otherwise on claude.ai.",
      }),
    );
  });
});
