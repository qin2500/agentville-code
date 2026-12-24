import { AGENTS_VISIBLE_POLL_MS, createAccountsApi } from "@t3tools/agentville-client";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { ConfirmDialogHost } from "../../components/ConfirmDialogHost";
import { requestConfirmDialog, resetConfirmDialogForTests } from "../../confirmDialog";
import { AccountsTopbarItem } from "../accounts/AccountsTopbarItem";
import { clickAt, middle, opened, passes, until } from "../clicks.fixture";
import Fleet from "../fleet/Fleet";
import { useLaunch } from "../launch/actions";
import LaunchDialog from "../launch/LaunchDialog";
import ProvidersDialog from "../providers/ProvidersDialog";
import { replaySnapshot } from "../village/replay.fixture";
import { controlsUnderCard, whereIsCard } from "./corners.fixture";
import { GatewayHost } from "./GatewayHost";
import { incoming, mockEngine, outgoing, START } from "./mockEngine.fixture";
import { usePopup } from "./popup";
import "../../index.css";

const popup = () => document.querySelector<HTMLElement>("#gw-popup")!;
const button = (name: string) => page.getByRole("button", { name });
const messages = (count: number) => ["a", "b", "c"].slice(0, count).map((id) => outgoing(id, 900));

const many = Array.from({ length: 16 }, (_, index) => ({
  id: "aaaa00" + (10 + index),
  name: "Agent " + index,
  live: true,
}));
const choices = { models: [""], efforts: [""], modes: [""], promptMax: 8000, nameMax: 80 };
/** What the engine answers to the dialogs below, as long as it can get. */
const ENGINE = {
  agents: {
    agents: Array.from({ length: 18 }, (_, index) => ({
      ...replaySnapshot().agents[0]!,
      id: "agent-" + index,
      name: "Agent " + index,
      owner: "engine",
      t3: null,
      harness: "claude-code",
      kind: "job",
      role: "solo",
      jobId: "deadbee" + index.toString(16),
      messageWhy: "",
    })),
    fleet: {
      mode: "send",
      blocked: "",
      last: null,
      pending: null,
      restore: { lost: 0, sessions: 0, boot: 10, at: 1, dismissed: false },
    },
  },
  "act/options": {
    ...choices,
    projects: [{ name: "docs", dir: "/work/docs" }],
    defaultProvider: "claude",
    providers: { claude: { ...choices, label: "Claude", available: true } },
  },
  accounts: {
    active: "A",
    pool: { available: true },
    login: { present: true, id: "A" },
    adding: false,
    network: null,
    autoSwitch: { enabled: true, blocked: null, headroom: null },
    accounts: ["A", "B", "C", "D", "E", "F"].map((id) => ({
      id,
      label: "Account " + id,
      email: id + "@example.com",
      active: id === "A",
      signedIn: id === "A",
    })),
    byProvider: {
      claude: {
        accounts: ["A", "B", "C"].map((id) => ({ id, label: "Account " + id, email: id })),
      },
      gemini: { accounts: [{ id: "g", label: "Second", email: "g" }] },
    },
  },
  "accounts/usage": {
    accounts: ["B", "C", "D", "E", "F"].map((id) => ({
      id,
      error: "Login expired — sign in again",
    })),
  },
  account: {
    profile: "pool",
    personalReady: true,
    poolStashed: true,
    blocked: "",
    plan: {
      jobs: many,
      sessions: many.slice(0, 3).map(({ id, name }) => ({
        id,
        name,
        cwd: "/work",
        resume: "claude --resume " + id,
      })),
    },
    confirm: "ok",
    restarts: [],
  },
  providers: {
    defaultProvider: "claude",
    providerOrder: ["claude", "gemini"],
    handoff: { mode: "off", minWaitMs: 1_800_000 },
    agentStarts: { enabled: false, perHour: 20, maxDepth: 3 },
    providers: ["claude", "gemini", "codex"].map((id) => ({
      id,
      label: id,
      available: true,
      why: "",
      exhausted: null,
    })),
  },
  handoffs: { handoffs: [] },
};

type Spot = "bottom-right" | "bottom-left" | "top-right" | "top-left";
/** A dialog as large as the window, with a button in the corners named. */
const Room = ({ taken, children }: { taken: readonly Spot[]; children?: ReactNode }) => (
  <div role="dialog" aria-label="Room" className="fixed inset-0">
    {taken.map((spot) => (
      <button
        key={spot}
        className={`absolute size-40 ${spot
          .split("-")
          .map((side) => side + "-0")
          .join(" ")}`}
      >
        {spot}
      </button>
    ))}
    {children}
  </div>
);

/** Leaves room beside it for the folded card, but not for all of it. */
const Wide = ({ more = false }) => (
  <div role="dialog" aria-label="Wide" className="fixed inset-y-0 left-[300px] right-[300px]">
    <button className="size-full">Wide</button>
    {more && <p>More</p>}
  </div>
);

async function open(
  mail: Parameters<typeof mockEngine>[0],
  beside: ReactNode = null,
  [width, height] = [1100, 780],
) {
  await page.viewport(width!, height!);
  // Stores outlive a test's page.
  usePopup.setState({ decided: [], collapsed: false, settings: false });
  useLaunch.setState({ request: null });
  resetConfirmDialogForTests();
  const engine = mockEngine(mail, 200, ENGINE);
  const view = (dialog: ReactNode) => (
    <>
      <h1>Elsewhere</h1>
      <GatewayHost />
      {dialog}
    </>
  );
  const screen = await render(view(beside));
  await until(popup);
  await userEvent.hover(page.getByRole("heading", { name: "Elsewhere" }));
  return {
    ...engine,
    show: (dialog: ReactNode) => screen.rerender(view(dialog)),
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      engine[Symbol.dispose]();
    },
  };
}

describe("where the card goes", () => {
  it.each<[readonly Spot[], string]>([
    [[], "bottom-right"],
    [["top-right"], "bottom-right"],
    [["bottom-right"], "bottom-left"],
    [["bottom-right", "bottom-left"], "top-right"],
    [["bottom-right", "bottom-left", "top-right"], "top-left"],
  ])("[parity:H2] finding D30: with buttons at %j it goes to the %s", async (taken, corner) => {
    await using card = await open({ outbox: messages(1) });
    await card.show(<Room taken={taken} />);
    expect(whereIsCard()).toEqual({ corner, folded: false });
    expect(controlsUnderCard()).toEqual([]);
    await card.show(null);
    expect(whereIsCard()).toEqual({ corner: "bottom-right", folded: false });
  });

  it("[parity:H2] finding D30: a button further down a list counts, before it is scrolled to", async () => {
    await using card = await open({ outbox: messages(1) });
    await card.show(
      <Room taken={[]}>
        <div className="h-full overflow-auto">
          <div className="h-[1500px]" />
          <button className="float-right">Last in the list</button>
        </div>
      </Room>,
    );
    expect(whereIsCard().corner).toBe("bottom-left");
  });

  it("[parity:H2] finding D30: it moves when the window or the dialog's content changes, and only if it must", async () => {
    await using card = await open({ outbox: messages(1) });
    await card.show(<Room taken={[]} />);
    await card.show(<Room taken={["bottom-right"]} />);
    await until(() => whereIsCard().corner === "bottom-left");
    // Lower right is free again, but a card that wanders about helps nobody.
    await card.show(<Room taken={["top-left"]} />);
    await passes(100);
    expect(whereIsCard().corner).toBe("bottom-left");
    await page.viewport(1200, 780);
    await until(() => whereIsCard().corner === "bottom-right");
  });

  it("[parity:H2] finding D30: a second message that makes it cover a button moves it", async () => {
    await using card = await open({ outbox: messages(1) });
    await card.show(
      <Room taken={[]}>
        <button className="absolute right-0 bottom-60 size-20">Above one card</button>
      </Room>,
    );
    expect(whereIsCard().corner).toBe("bottom-right");
    card.state.outbox = messages(2);
    await vi.advanceTimersByTimeAsync(AGENTS_VISIBLE_POLL_MS);
    await until(() => whereIsCard().corner === "bottom-left");
    expect(controlsUnderCard()).toEqual([]);
  });

  it("[parity:H2] finding D30: the minimised pop-up keeps clear too, and opens in full", async () => {
    await using card = await open({ outbox: messages(1) });
    await button("Minimise").click();
    await card.show(<Wide />);
    expect(controlsUnderCard()).toEqual([]);
    await button("✉ 1 waiting").click();
    expect(whereIsCard().folded).toBe(false);
    await expect.element(button("Minimise")).toHaveFocus();
  });
});

describe("where no corner has room", () => {
  it("[parity:H2] [parity:H4] finding D30: it folds to the text, the countdown, Hold and Show", async () => {
    await using card = await open({ outbox: messages(1), awaiting: [incoming("in")] });
    await card.show(<Wide />);
    expect(whereIsCard()).toEqual({ corner: "bottom-right", folded: true });
    expect(controlsUnderCard()).toEqual([]);
    const names = [...popup().querySelectorAll("button, input, select, textarea")]
      .filter((control) => control.checkVisibility({ visibilityProperty: true }))
      .map((control) => control.textContent);
    expect(names).toEqual(["Show", "Hold"]);
    await expect.element(page.getByText("Body of a")).toBeVisible();
    await expect.element(page.getByText(/^Sends by itself in/)).toBeVisible();
    clickAt(middle(button("Hold").element()));
    await vi.waitFor(() => expect(card.decisions).toEqual(["hold a"]));
    await expect.element(page.getByText("Body of in")).toBeVisible();
  });

  it("[parity:H4] finding D30: a held message says so when folded", async () => {
    await using card = await open({ outbox: messages(1) });
    await card.show(<Wide />);
    clickAt(middle(button("Hold").element()));
    await expect.element(button("Held")).toBeVisible();
    expect(whereIsCard()).toEqual({ corner: "bottom-right", folded: true });
    expect(controlsUnderCard()).toEqual([]);
  });

  it("[parity:H2] finding D30: Show opens all of it until the dialog closes; a double click doesn't minimise it", async () => {
    await using card = await open({ outbox: messages(1) });
    await card.show(<Wide />);
    const at = middle(button("Show").element());
    clickAt(at);
    expect(whereIsCard().folded).toBe(false);
    await expect.element(button("Minimise")).toHaveFocus();
    clickAt(at, 2);
    clickAt(middle(button("Minimise").element()), 2);
    await expect.element(button("Approve and send")).toBeVisible();
    // The dialog going on with its work doesn't take it away again.
    await card.show(<Wide more />);
    await passes(100);
    expect(whereIsCard().folded).toBe(false);
    await card.show(null);
    await card.show(<Wide />);
    expect(whereIsCard().folded).toBe(true);
  });

  it("[parity:H2] what was typed for the agent is still there after folding", async () => {
    await using card = await open({ awaiting: [incoming("in")] });
    await userEvent.fill(page.getByRole("textbox"), "Ask Atlas");
    await userEvent.click(page.getByRole("heading", { name: "Elsewhere" }));
    await card.show(<Wide />);
    expect(whereIsCard().folded).toBe(true);
    await card.show(null);
    await expect.element(page.getByRole("textbox")).toHaveValue("Ask Atlas");
  });
});

describe("while somebody is using it", () => {
  const taken = <Room taken={["bottom-right"]} />;

  it("[parity:H4] finding D30: it stays under the pointer and moves once that has left", async () => {
    await using card = await open({ outbox: messages(1) });
    await userEvent.hover(page.getByText("Body of a"));
    await card.show(taken);
    await passes(600);
    expect(whereIsCard().corner).toBe("bottom-right");
    await userEvent.hover(button("bottom-right"), { position: { x: 155, y: 80 } });
    await until(() => whereIsCard().corner === "bottom-left");
  });

  it.each(["Approve and send", "Hold"])(
    "[parity:H4] finding D30: it stays while a key is held down on %s",
    async (name) => {
      await using card = await open({ outbox: messages(1) });
      const focused = button(name).element() as HTMLElement;
      focused.focus();
      await userEvent.keyboard("{Shift>}");
      await card.show(taken);
      await passes(600);
      expect(whereIsCard().corner).toBe("bottom-right");
      await userEvent.keyboard("{/Shift}");
      await passes(0);
      await until(() => whereIsCard().corner === "bottom-left");
      expect(document.activeElement).toBe(focused);
    },
  );

  it("[parity:H2] finding D30: it stays while a note is being typed", async () => {
    await using card = await open({ awaiting: [incoming("in")] });
    const note = page.getByRole("textbox");
    await userEvent.fill(note, "Ask ");
    await userEvent.hover(page.getByRole("heading", { name: "Elsewhere" }));
    await card.show(<Wide />);
    await passes(600);
    expect(whereIsCard()).toEqual({ corner: "bottom-right", folded: false });
    await expect.element(note).toHaveFocus();
    (note.element() as HTMLElement).blur();
    await passes(0);
    await until(() => whereIsCard().folded);
  });

  it("[parity:H2] finding D30: the focus stays; if folding hides its button it goes to Show", async () => {
    await using card = await open({ outbox: messages(1) });
    const hold = button("Hold").element() as HTMLElement;
    hold.focus();
    await card.show(<Wide />);
    expect(whereIsCard().folded).toBe(true);
    expect(document.activeElement).toBe(hold);
    await card.show(null);
    (button("Reject").element() as HTMLElement).focus();
    await card.show(<Wide />);
    await expect.element(button("Show")).toHaveFocus();
  });
});

it.each([
  [0, false],
  [250, false],
  [450, false],
  [600, true],
])(
  "[parity:H4] finding D30: %i ms after a move a click on Approve counts: %s",
  async (gap, counts) => {
    await using card = await open({ outbox: messages(1) });
    await passes(600);
    await card.show(<Room taken={["bottom-right"]} />);
    expect(whereIsCard().corner).toBe("bottom-left");
    await passes(gap);
    clickAt(middle(button("Approve and send").element()));
    await passes(0);
    expect(card.decisions).toEqual(counts ? ["approve a"] : []);
  },
);

const api = createAccountsApi({
  baseUrl: "/api/agentville",
  fetch: (...call) => window.fetch(...call),
});
const accounts = (
  <header className="flex justify-end">
    <AccountsTopbarItem api={api} now={START} />
  </header>
);
const inAccounts = (name: RegExp) =>
  page
    .elementLocator(document.querySelector("[data-acct-menu-pop]")!)
    .getByRole("button", { name });

/** The longest dialogs there are, each opened as a person does. */
const DIALOGS: Record<string, { page: ReactNode; open: () => Promise<unknown>; done: string }> = {
  "the Accounts menu": {
    page: accounts,
    open: () => userEvent.click(document.querySelector("[data-acct-trigger]")!),
    done: "Sign in again",
  },
  "Switch account": {
    page: accounts,
    open: async () => {
      await userEvent.click(document.querySelector("[data-acct-trigger]")!);
      await until(() => document.querySelector('[data-acct-menu-pop] [data-row="B"]'));
      await userEvent.hover(document.querySelector('[data-acct-menu-pop] [data-row="B"]')!);
      await inAccounts(/^Switch to Account B/).click();
    },
    done: "16 background jobs",
  },
  "New agent": {
    page: <LaunchDialog />,
    open: () => button("New agent").click(),
    done: "Review…",
  },
  "Message agents": {
    page: <Fleet />,
    open: async () => {
      await button("Message agents…").click();
      await page
        .getByRole("dialog", { name: "Message agents" })
        .getByRole("textbox")
        .fill("Line\n".repeat(12));
    },
    done: "will get it",
  },
  Providers: {
    page: <ProvidersDialog />,
    open: () => button("Providers").click(),
    done: "Second",
  },
  "a question before removing something": {
    page: <ConfirmDialogHost />,
    open: async () =>
      void requestConfirmDialog("Remove Account B?\nIts saved login is deleted from this Mac.", {
        variant: "destructive",
      }),
    done: "Its saved login",
  },
};

describe.each(Object.entries(DIALOGS))("over %s", (name, dialog) => {
  it.each([
    [1100, 780, 1],
    [1100, 780, 3],
    [900, 700, 1],
    [900, 700, 3],
    [1440, 900, 1],
    [1440, 900, 3],
  ])("[parity:H2] finding D30: at %ix%i with %i messages", async (width, height, count) => {
    await using _card = await open({ outbox: messages(count) }, dialog.page, [width, height]);
    await dialog.open();
    await passes(600);
    await until(() =>
      [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].some(
        (element) => !element.closest("#gw-popup") && element.textContent.includes(dialog.done),
      ),
    );
    await opened();
    await passes(600);
    // It fills a window of this size: something is covered, but not by a button.
    const full = name === "Message agents" && width === 900;
    expect(controlsUnderCard(full ? "#gw-popup button" : undefined)).toEqual([]);
  });
});
