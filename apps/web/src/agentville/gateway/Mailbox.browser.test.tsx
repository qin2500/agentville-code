import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { Dialog, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { ToastProvider } from "../../components/ui/toast";
import Gateway from "./Gateway";
import { GatewayHost } from "./GatewayHost";
import { incoming, mockEngine, outgoing, START } from "./mockEngine.fixture";
import { usePopup } from "./popup";

const view = (
  <ToastProvider>
    <h1>Elsewhere</h1>
    <Gateway />
    <button>Helper</button>
    <GatewayHost />
  </ToastProvider>
);
const elsewhere = page.getByRole("heading", { name: "Elsewhere" });
const opener = page.getByRole("button", { name: /Messages/ });
const minimise = page.getByRole("button", { name: "Minimise" });
/** The messages from the top down. */
const order = () =>
  [...document.querySelectorAll("#gw-popup article pre")].map((body) =>
    body.textContent.replace("Body of ", ""),
  );
const judged = (key: string, seconds: number, changes: object = {}) => ({
  ...incoming(key),
  deadline: START + seconds * 1000,
  ...changes,
});
async function open() {
  await page.viewport(1100, 780);
  usePopup.setState({ collapsed: false, settings: false, decided: [] });
  return render(view);
}
async function ready() {
  await expect.element(minimise).toBeVisible();
  await userEvent.hover(elsewhere);
}
/** The next answer of the engine. */
const poll = () => vi.advanceTimersByTimeAsync(2_000);

describe("the soonest deadline is on top", () => {
  it("[parity:H2] in both kinds of messages, and one that waits for the person is last", async () => {
    using engine = mockEngine({
      awaiting: [judged("question", 1100), judged("undated", 0, { deadline: null })],
      outbox: [
        { ...outgoing("held", 0), held: true, autoAt: null },
        outgoing("newest", 1500),
        outgoing("urgent", 530),
      ],
    });
    await using _screen = await open();
    await ready();
    expect(order()).toEqual(["urgent", "question", "newest", "undated", "held"]);

    engine.state.outbox = [outgoing("late", 1300), ...engine.state.outbox, outgoing("first", 400)];
    await poll();
    await vi.waitFor(() =>
      expect(order()).toEqual(["first", "urgent", "question", "late", "newest", "undated", "held"]),
    );
  });

  it("[parity:H4] no card changes its place under the pointer: one put on hold goes down afterwards", async () => {
    using _engine = mockEngine({ outbox: [outgoing("first", 600), outgoing("second", 900)] });
    await using _screen = await open();
    await ready();
    await userEvent.hover(page.getByText("Body of first"));
    await vi.advanceTimersByTimeAsync(1_000);
    await page.getByRole("button", { name: "Hold" }).first().click();
    await poll();
    await expect.element(page.getByText("Held: waits for you")).toBeVisible();
    expect(order()).toEqual(["first", "second"]);
    (document.activeElement as HTMLElement).blur();
    await userEvent.hover(elsewhere);
    await vi.waitFor(() => expect(order()).toEqual(["second", "first"]));
  });

  it("[parity:H2] a note keeps the focus while the order would change", async () => {
    using engine = mockEngine({ awaiting: [judged("mine", 600), judged("other", 900)] });
    await using _screen = await open();
    await ready();
    const note = page.getByRole("textbox").first();
    await note.fill("half a no");
    engine.state.awaiting = [judged("mine", 1200), judged("other", 900), judged("new", 300)];
    await poll();
    await vi.waitFor(() => expect(order()).toEqual(["new", "mine", "other"]));
    const typing = document.activeElement as HTMLTextAreaElement;
    expect(typing.value).toBe("half a no");
    await userEvent.keyboard("te");
    expect(typing.value).toBe("half a note");
  });
});

describe("a message carried out by itself says so once", () => {
  const recent = (key: string, routeStatus: string, changes: object = {}) => ({
    key,
    routeStatus,
    routedTo: null,
    reason: null,
    ...changes,
  });
  const told = () =>
    [...document.querySelectorAll('[data-slot="toast-title"]')].map((title) => title.textContent);

  it.each([
    ["auto-routed", { routedTo: "Lead", reason: "A docs question" }, "Sent to Lead by itself"],
    ["auto-rejected", { reason: "Looks like a scam" }, "Rejected by itself"],
    ["kept", { reason: "No agent fits it" }, "Kept in the mailbox by itself"],
    ["failed", { reason: "The agent is gone" }, "Couldn't be delivered to Lead"],
  ])("[parity:H4] incoming, %s", async (status, changes, title) => {
    using engine = mockEngine({ awaiting: [judged("ask", 1), judged("later", 900)] });
    await using _screen = await open();
    await ready();
    engine.state.awaiting = [judged("later", 900)];
    engine.state.recent = [recent("ask", "sending")];
    await poll();
    await vi.waitFor(() => expect(order()).toEqual(["later"]));
    expect(told()).toEqual([]);

    engine.state.recent = [recent("ask", status, changes)];
    await poll();
    await vi.waitFor(() => expect(told()).toEqual([title]));
    const reason = "reason" in changes ? " · " + changes.reason : "";
    await expect.element(page.getByText("Message from robin · ask" + reason)).toBeVisible();
    await poll();
    await poll();
    expect(told()).toEqual([title]);
  });

  it.each([
    [{ status: "sent", auto: true, detail: "ok" }, "Sent by itself", "Example · to robin · ask"],
    [
      { status: "failed", auto: true, detail: "No sender is set up" },
      "Couldn't be sent",
      "Example · to robin · ask · No sender is set up",
    ],
  ])("[parity:H4] outgoing, %o", async (result, title, about) => {
    const outbox = { items: [{ id: "ask", status: "approved" }] as object[] };
    using engine = mockEngine({ outbox: [outgoing("ask", 1), outgoing("later", 900)] }, 200, {
      "gateway/outbox": outbox,
    });
    await using _screen = await open();
    await ready();
    engine.state.outbox = [outgoing("later", 900)];
    await poll();
    await vi.waitFor(() => expect(order()).toEqual(["later"]));
    expect(told()).toEqual([]);

    outbox.items = [{ id: "ask", ...result }];
    await poll();
    await vi.waitFor(() => expect(told()).toEqual([title]));
    await expect.element(page.getByText(about, { exact: true })).toBeVisible();
    await poll();
    await poll();
    expect(told()).toEqual([title]);
  });

  it("[parity:H4] more than three become one, with the number of each and what they were", async () => {
    let keys = ["a", "b", "c", "d", "e", "f"];
    using engine = mockEngine({ awaiting: keys.map((key) => judged(key, 1)) });
    await using _screen = await open();
    await ready();
    const results: Record<string, readonly [string, object]> = {
      a: ["auto-routed", { routedTo: "Lead" }],
      b: ["auto-rejected", { reason: "Looks like a scam" }],
      c: ["kept", {}],
      d: ["failed", { reason: "The agent is gone" }],
      e: ["auto-routed", { routedTo: "Lead" }],
      f: ["auto-routed", { routedTo: "Helper" }],
    };
    /** These have been carried out now. */
    async function carriedOut(...done: string[]) {
      keys = keys.filter((key) => !done.includes(key));
      engine.state.awaiting = keys.map((key) => judged(key, 1));
      engine.state.recent = [
        ...done.map((key) => recent(key, ...results[key]!)),
        ...engine.state.recent,
      ];
      await poll();
    }
    const sorted = () => told().toSorted();
    await carriedOut("a", "b", "c");
    await vi.waitFor(() =>
      expect(sorted()).toEqual([
        "Kept in the mailbox by itself",
        "Rejected by itself",
        "Sent to Lead by itself",
      ]),
    );

    // One that failed is always said on its own.
    await carriedOut("d", "e");
    const failed = "Couldn't be delivered to Lead";
    await vi.waitFor(() => expect(sorted()).toEqual([failed, "Messages decided without you: 4"]));
    await expect
      .element(page.getByText("Sent: 2 · Rejected: 1 · Kept in the mailbox: 1"))
      .toBeVisible();

    await carriedOut("f");
    await vi.waitFor(() => expect(sorted()).toEqual([failed, "Messages decided without you: 5"]));
    const summary = page.getByText("Sent: 3 · Rejected: 1 · Kept in the mailbox: 1");
    await expect.element(summary).toBeVisible();
    // It stays until somebody closes it, with all of them in it, the latest first.
    await vi.advanceTimersByTimeAsync(20_000);
    await expect.element(summary).toBeVisible();
    await page.getByRole("button", { name: "Show details" }).click();
    expect(
      [...document.querySelectorAll("[data-outcomes] li")].map((li) => li.textContent),
    ).toEqual([
      "Sent to Helper by itselfMessage from robin · f",
      "Sent to Lead by itselfMessage from robin · e",
      "Kept in the mailbox by itselfMessage from robin · c",
      "Rejected by itselfMessage from robin · b · Looks like a scam",
      "Sent to Lead by itselfMessage from robin · a",
    ]);

    // Closed, the next one stands for itself again.
    await page
      .getByRole("dialog", { name: "Messages decided without you: 5" })
      .getByRole("button", { name: "Dismiss notification" })
      .click();
    await vi.waitFor(() => expect(told().join()).not.toContain("without you"));
    keys = ["g"];
    engine.state.awaiting = [judged("g", 1)];
    results.g = ["auto-routed", { routedTo: "Lead" }];
    await poll();
    await carriedOut("g");
    await vi.waitFor(() => expect(told()).toContain("Sent to Lead by itself"));
  });

  it("[parity:H4] says nothing about what a person decided in another window", async () => {
    const outbox = {
      items: [
        { id: "sent", status: "sent" },
        { id: "refused", status: "rejected" },
      ],
    };
    using engine = mockEngine(
      {
        awaiting: [judged("kept", 900), judged("routed", 900), judged("rejected", 900)],
        outbox: [outgoing("sent", 900), outgoing("refused", 900), outgoing("later", 950)],
      },
      200,
      { "gateway/outbox": outbox },
    );
    await using _screen = await open();
    await ready();
    engine.state.awaiting = [];
    engine.state.recent = [
      recent("kept", "kept", { reason: "Kept by you" }),
      recent("routed", "routed", { routedTo: "Lead" }),
      recent("rejected", "rejected", { reason: "Rejected by you" }),
    ];
    engine.state.outbox = [outgoing("later", 950)];
    await poll();
    await vi.waitFor(() => expect(order()).toEqual(["later"]));
    await poll();
    await poll();
    expect(told()).toEqual([]);
  });
});

describe("the keyboard", () => {
  it("[parity:H2] Tab leads from the button into the messages, through them and on", async () => {
    using _engine = mockEngine({ outbox: [outgoing("only", 900)] });
    await using _screen = await open();
    await ready();
    (opener.element() as HTMLElement).focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(minimise).toHaveFocus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(opener).toHaveFocus();

    await userEvent.keyboard("{Tab}{Tab}{Tab}{Tab}{Tab}");
    await expect.element(page.getByRole("button", { name: "Reject" })).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(page.getByRole("button", { name: "Helper" })).toHaveFocus();
  });

  it("[parity:H2] Escape folds the messages up, and Tab leads to what is left of them", async () => {
    using _engine = mockEngine({ awaiting: [judged("only", 900)] });
    await using _screen = await open();
    await ready();
    await page.getByRole("textbox").fill("a note");
    await userEvent.keyboard("{Escape}");
    const pill = page.getByRole("button", { name: "✉ 1 waiting" });
    await expect.element(pill).toHaveFocus();
    await expect.element(minimise).not.toBeInTheDocument();
    (opener.element() as HTMLElement).focus();
    await userEvent.keyboard("{Tab}");
    await expect.element(pill).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("textbox")).toHaveValue("a note");
  });

  it("[parity:H2] Escape closes the settings and goes back to their button", async () => {
    using _engine = mockEngine({}, 200, {
      "gateway/status": { live: true, unread: 0, autoMinutes: 5, autoSendSeconds: 15 },
      "gateway/routes": { routes: [] },
      "gateway/outbox": { items: [] },
    });
    usePopup.setState({ collapsed: false, settings: false, decided: [] });
    await using _screen = await render(view);
    await opener.click();
    // Named by the pop-up they are in, not by a heading of their own as well.
    const popup = page.getByRole("region", { name: "Gateway", exact: true });
    await expect.element(popup.getByText(/receives only/)).toBeVisible();
    await expect.element(popup.getByRole("heading")).not.toBeInTheDocument();
    await userEvent.keyboard("{Tab}");
    await expect.element(page.getByRole("button", { name: "Close" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(opener).toHaveFocus();
    expect(document.getElementById("gw-popup")).toBeNull();
  });

  it.each(["the app's", "a native"])(
    "[parity:H2] Escape in the messages leaves %s dialog behind them open",
    async (kind) => {
      using _engine = mockEngine({ outbox: [outgoing("only", 900)] });
      await using screen = await open();
      await ready();
      let closed = 0;
      const native = kind === "a native";
      await screen.rerender(
        <>
          {view}
          {native ? (
            <dialog
              aria-label="Behind"
              ref={(dialog) => void (dialog && !dialog.open && dialog.showModal())}
              onClose={() => closed++}
            >
              <button>Inside</button>
            </dialog>
          ) : (
            <Dialog open onOpenChange={() => closed++}>
              <DialogPopup>
                <DialogTitle>Behind</DialogTitle>
              </DialogPopup>
            </Dialog>
          )}
        </>,
      );
      await expect.element(page.getByRole("dialog", { name: "Behind" })).toBeVisible();
      await vi.advanceTimersByTimeAsync(1_000);
      (minimise.element() as HTMLElement).focus();
      await userEvent.keyboard("{Escape}");
      await expect.element(page.getByRole("button", { name: "✉ 1 waiting" })).toHaveFocus();
      expect(closed).toBe(0);
      // From the pill it means the dialog again.
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => expect(closed).toBe(1));
    },
  );
});
