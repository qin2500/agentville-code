import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  AccountsListResponse,
  AccountStatusResponse,
  AccountSwitchResponse,
  AccountsUsageResponse,
  AccountUndoResponse,
  FreeResetResponse,
} from "./accounts.ts";

const decodeListUnknown = Schema.decodeUnknownSync(AccountsListResponse);
const decodeUsage = Schema.decodeSync(AccountsUsageResponse);
const decodeStatus = Schema.decodeSync(AccountStatusResponse);
const decodeSwitch = Schema.decodeSync(AccountSwitchResponse);
const decodeUndo = Schema.decodeSync(AccountUndoResponse);
const decodeFreeReset = Schema.decodeSync(FreeResetResponse);

describe("accounts contracts", () => {
  it("decodes /api/accounts list payload with network, autoSwitch, and byProvider [parity:F1]", () => {
    const decoded = decodeListUnknown({
      active: "acct-a",
      accounts: [
        {
          id: "acct-a",
          label: "Work",
          email: "work@example.com",
          subscriptionType: "max",
          orgKind: "personal",
          orgName: null,
          quarantine: false,
          lowPriority: true,
          weeklyReserve: 20,
          active: true,
          signedIn: true,
        },
      ],
      pool: { available: true },
      login: { present: true, id: "acct-a" },
      adding: false,
      network: {
        current: { id: "gw:0a:0b:0c:0d:0e:0f", gateway: "192.168.1.1", work: false },
        work: [],
      },
      autoSwitch: {
        provider: "claude",
        enabled: true,
        blocked: null,
        headroom: { size: 4096, max: 65536, left: 61440 },
        last: {
          at: 1_800_000_000_000,
          from: "acct-b",
          to: "acct-a",
          fromLabel: "Spare",
          toLabel: "Work",
          why: "login_expired",
          restored: false,
          noticedIds: [],
        },
      },
      resetWatch: { "acct-a": { state: "watching" } },
      byProvider: {
        gemini: {
          accounts: [],
          exhausted: null,
        },
      },
      futureExtraField: "ignored",
    });

    expect(decoded.active).toBe("acct-a");
    expect(decoded.accounts[0]?.weeklyReserve).toBe(20);
    expect(decoded.autoSwitch?.headroom?.left).toBe(61440);
    expect(decoded.autoSwitch?.last?.why).toBe("login_expired");
    expect(decoded.resetWatch?.["acct-a"]?.state).toBe("watching");
    expect(decoded).not.toHaveProperty("futureExtraField");
  });

  it("decodes /api/accounts/usage with free-reset grants and stale metadata [parity:F4] [parity:F16]", () => {
    const decoded = decodeUsage({
      accounts: [
        {
          id: "acct-a",
          fiveHour: { used: 42, resetsAt: 1_800_000_000_000 },
          weekly: { used: 88, resetsAt: 1_800_200_000_000 },
          extraUsage: { enabled: false },
          resets: {
            atLimit: false,
            grants: [
              {
                id: "grant-1",
                type: "full",
                label: "Holiday gift",
                left: 1,
                total: 1,
                usableNow: true,
                needsLimit: true,
                endsAt: 1_800_500_000_000,
                startsAt: null,
                clears: ["five_hour", "seven_day"],
                why: null,
              },
            ],
          },
          stale: true,
          asOf: 1_799_999_000_000,
          checkedAt: 1_799_999_000_000,
          note: "rate limited",
        },
        {
          id: "acct-b",
          fiveHour: null,
          weekly: null,
          error: "Login expired — sign in again",
          loginExpired: true,
        },
      ],
    });

    expect(decoded.accounts[0]?.resets?.grants[0]?.type).toBe("full");
    expect(decoded.accounts[1]?.error).toBe("Login expired — sign in again");
    expect(decoded.accounts[1]?.loginExpired).toBe(true);
  });

  it("decodes /api/account, /api/account/switch, /api/account/undo, and /api/accounts/free-reset [parity:F6] [parity:F7] [parity:F16]", () => {
    const status = decodeStatus({
      profile: "pool",
      personalReady: "unknown",
      poolStashed: false,
      blocked: "",
      plan: {
        jobs: [{ id: "aaaa0001", name: "API Lead", live: true, model: "cc/claude-opus" }],
        sessions: [
          {
            id: "sess-1",
            name: "Interactive",
            cwd: "/tmp/work",
            resume: "claude --resume sess-1",
          },
        ],
        managed: [{ id: "t3-1", name: "Thread", detail: "Managed by Agentville Code" }],
      },
      confirm: "confirm-token-1",
      restarts: [{ id: "aaaa0002", status: "waiting" }],
    });
    expect(status.personalReady).toBe("unknown");
    expect(status.plan?.jobs).toHaveLength(1);

    const switched = decodeSwitch({
      to: "acct-b",
      restored: false,
      verified: true,
      results: [{ id: "aaaa0001", status: "respawned", verified: "reply seen" }],
      sessions: [],
    });
    expect(switched.results[0]?.status).toBe("respawned");

    const undone = decodeUndo({
      profile: "pool",
      restoredFrom: "switch to personal",
    });
    expect(undone.profile).toBe("pool");

    const reset = decodeFreeReset({
      outcome: "used",
      message: "Free reset used on Work: its limits are refilled",
      grant: { id: "grant-1", label: "Holiday gift" },
    });
    expect(reset.outcome).toBe("used");
  });
});
