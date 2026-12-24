import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render, stubGlobal } from "../../../test/render";
import Gateway from "./Gateway";
import { GatewayHost } from "./GatewayHost";
import { mockEngine, outgoing, START } from "./mockEngine.fixture";
import { villageStore } from "../village/store";

const view = (
  <main>
    <h1>Elsewhere</h1>
    <Gateway />
    <GatewayHost />
  </main>
);
const elsewhere = page.getByRole("heading", { name: "Elsewhere" });
const minimise = page.getByRole("button", { name: "Minimise" });
/**
 * A message's countdown as shown. Waiting moves the fake clock by an amount that depends on the
 * machine, so the tests compare figures (with minutes between the deadlines) and never expect one.
 */
function countdown(id: string) {
  const card = page.getByRole("dialog").filter({ hasText: `Body of ${id}` });
  const text = card.element().querySelector("small")!.textContent;
  const [, stopped, running] =
    /^Paused while you're here: (\d+) s left$|^Sends by itself in (\d+) s unless you choose$/.exec(
      text,
    ) ?? [];
  if (!stopped && !running) throw new Error("No countdown in: " + text);
  return { paused: !!stopped, seconds: Number(stopped ?? running) };
}
const settled = (id: string, paused: boolean) =>
  vi.waitFor(() => {
    const now = countdown(id);
    expect(now.paused).toBe(paused);
    return now.seconds;
  });

it("[parity:H4] the pointer over the pop-up stops the countdown and renews the pause until it leaves", async () => {
  using engine = mockEngine({ outbox: [outgoing("first", 600)] });
  const { pauses, state } = engine;
  await using _screen = await render(view);
  await userEvent.hover(elsewhere);
  await settled("first", false);
  expect(pauses).toEqual([]);

  await userEvent.hover(page.getByText("Body of first"));
  const first = await settled("first", true);
  expect(pauses[0]).toEqual({ ids: ["first"], paused: true });

  // The engine moves the deadline back while it is paused; a second message arrives meanwhile.
  state.outbox = [{ ...outgoing("first", 900), paused: true }, outgoing("second", 300)];
  await vi.advanceTimersByTimeAsync(2_000);
  const second = await settled("second", true);
  const both = { ids: ["first", "second"], paused: true };
  await vi.waitFor(() => expect(pauses.at(-1)).toEqual(both));
  const sent = pauses.length;
  await vi.advanceTimersByTimeAsync(6_000);
  expect(pauses.slice(sent)).toEqual([both, both, both]);
  expect(countdown("first")).toEqual({ paused: true, seconds: first });
  expect(countdown("second")).toEqual({ paused: true, seconds: second });

  // It goes on from where it stopped, not from the last poll's 900 s.
  await userEvent.hover(elsewhere);
  const resumed = await settled("first", false);
  expect(resumed).toBeLessThanOrEqual(first);
  expect(resumed).toBeGreaterThan(first - 100);
  expect(await settled("second", false)).toBeLessThanOrEqual(second);
  expect(pauses.at(-1)).toEqual({ ids: ["first", "second"], paused: false });

  // Then the engine's own figure wins, and the page has stopped asking.
  const total = pauses.length;
  state.outbox = [outgoing("first", 1200)];
  await vi.advanceTimersByTimeAsync(4_000);
  await expect.element(page.getByText("Body of second")).not.toBeInTheDocument();
  await vi.waitFor(() => expect(countdown("first").seconds).toBeGreaterThan(900));
  expect(pauses).toHaveLength(total);
});

// 403 is what the desktop app gets: only a browser session may pause, so its message still sends itself.
it.each([403, 404])("[parity:H4] a refused pause (%i) keeps the real countdown", async (status) => {
  using engine = mockEngine({ outbox: [outgoing("refused", 600)] }, status);
  await using _screen = await render(view);
  await userEvent.hover(elsewhere);
  const before = await settled("refused", false);
  await userEvent.hover(page.getByText("Body of refused"));
  await vi.waitFor(() => expect(engine.pauses[0]).toEqual({ ids: ["refused"], paused: true }));
  await vi.advanceTimersByTimeAsync(4_000);
  expect(engine.pauses.length).toBeGreaterThan(1);
  await vi.waitFor(() => {
    const now = countdown("refused");
    expect(now.paused).toBe(false);
    expect(now.seconds).toBeLessThanOrEqual(before - 4);
  });
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
});

it("[parity:H4] a window that opens onto a waiting message leaves the notification to the others", async () => {
  localStorage.removeItem("va.gwSeen");
  const told: string[] = [];
  using _notification = stubGlobal(
    "Notification",
    class {
      static permission = "granted";
      constructor(_title: string, options: { tag: string }) {
        told.push(options.tag);
      }
    },
  );
  using engine = mockEngine({ outbox: [outgoing("early", 600)] });
  const card = page.getByRole("dialog").filter({ hasText: "Body of early" });
  /** One window after another, on the storage they share. */
  const open = () => render(<GatewayHost />);

  // The store outlives a test's page. A new window has heard nothing before the message.
  const heard = villageStore.subscribe(() => undefined);
  await vi.waitFor(() =>
    expect(JSON.stringify(villageStore.getState().snapshot)).toContain("Body of early"),
  );
  heard();
  // Its first answer already has the message, so this window doesn't know that it is news.
  await using opened = await open();
  await expect.element(card).toBeVisible();
  await vi.advanceTimersByTimeAsync(4_000);
  expect(told).toEqual([]);
  await opened[Symbol.asyncDispose]();

  // To this one it is: it was there before the message.
  engine.state.outbox = [];
  await using other = await open();
  await vi.advanceTimersByTimeAsync(4_000);
  await expect.element(card).not.toBeInTheDocument();
  engine.state.outbox = [outgoing("early", 600)];
  await vi.advanceTimersByTimeAsync(4_000);
  await expect.element(card).toBeVisible();
  expect(told).toEqual(["va-gw:out:early"]);
  await other[Symbol.asyncDispose]();

  // Neither a reload nor a window that only hears of it later tells it again.
  await using reloaded = await open();
  await expect.element(card).toBeVisible();
  await reloaded[Symbol.asyncDispose]();
  engine.state.outbox = [];
  await using _late = await open();
  await vi.advanceTimersByTimeAsync(4_000);
  await expect.element(card).not.toBeInTheDocument();
  engine.state.outbox = [outgoing("early", 600)];
  await vi.advanceTimersByTimeAsync(4_000);
  await expect.element(card).toBeVisible();
  expect(told).toEqual(["va-gw:out:early"]);
});

it("[parity:H4] a pop-up that goes away under the pointer ends its pause", async () => {
  using engine = mockEngine({ outbox: [outgoing("closing", 60)] });
  await using screen = await render(view);
  await userEvent.hover(page.getByText("Body of closing"));
  await settled("closing", true);
  await screen.unmount();
  expect(engine.pauses.at(-1)).toEqual({ ids: ["closing"], paused: false });
});

it("[parity:H2] Minimise hands the focus to the pill and back, and an arriving message takes none", async () => {
  using engine = mockEngine({ outbox: [outgoing("one", 60)] });
  await using _screen = await render(view);
  await expect.element(page.getByText("Body of one")).toBeVisible();
  await expect.element(minimise).not.toHaveFocus();
  minimise.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("button", { name: /1 waiting/ })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(minimise).toHaveFocus();

  await userEvent.keyboard("{Enter}");
  const toggle = page.getByRole("button", { name: /Messages/ });
  toggle.element().focus();
  engine.state.outbox = [outgoing("one", 60), outgoing("two", 60)];
  await vi.advanceTimersByTimeAsync(2_000);
  await expect.element(page.getByText("Body of two")).toBeVisible();
  await expect.element(toggle).toHaveFocus();
});

it("[parity:H6] an incoming message pops up with the judge's call and its countdown", async () => {
  using engine = mockEngine({
    awaiting: [
      {
        key: "in-1",
        from: "robin",
        subject: "Late invoices",
        body: "Which ones?",
        agentId: null,
        decision: "keep",
        reason: "No agent handles invoices.",
        deadline: START + 600_000,
      },
    ],
  });
  await using _screen = await render(view);
  const card = page.getByRole("dialog", { name: "Message from robin" });
  await expect
    .element(card)
    .toMatchTextContent(/Judge: no agent fits, so it will stay in the mailbox/);
  await expect.element(card).toMatchTextContent(/No agent handles invoices\./);
  await expect.element(card).toMatchTextContent(/Kept in \d+:\d\d unless you choose/);
  const left = () => {
    const [, minutes, seconds] = /Kept in (\d+):(\d\d)/.exec(card.element().textContent)!;
    return Number(minutes) * 60 + Number(seconds);
  };
  await userEvent.hover(page.getByText("Which ones?"));
  const before = left();
  await vi.advanceTimersByTimeAsync(4_000);
  expect(left()).toBeLessThanOrEqual(before - 3);
  // Only an outgoing countdown can be paused.
  expect(engine.pauses).toEqual([]);
});
