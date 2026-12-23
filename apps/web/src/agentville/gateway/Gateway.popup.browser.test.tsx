import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { fakeTimers, render } from "../../../test/render";
import { replaySnapshot } from "../village/replay.fixture";
import Gateway from "./Gateway";

const START = Date.UTC(2030, 0, 1);

// The engine here is a mocked fetch: the server's proxy does not have gateway/outbox/pause yet, so
// these tests prove the page's half of the pause only.
function mockEngine(mail: { outbox?: object[]; awaiting?: object[] }, pauseStatus = 200) {
  const timers = fakeTimers({ now: START });
  const pauses: { ids: string[]; paused: boolean }[] = [];
  const state = { outbox: [], awaiting: [], ...mail };
  const request = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).replace("/api/agentville/", "");
    if (path === "agents") {
      const gateway = {
        configured: true,
        name: "Example gateway",
        unread: 0,
        pending: 0,
        recent: [],
        agents: [],
        ...state,
      };
      return Response.json({ ...replaySnapshot(), gateway });
    }
    if (path === "gateway/outbox/pause") {
      pauses.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: pauseStatus === 200 }, { status: pauseStatus });
    }
    throw new Error("Unexpected request " + path);
  });
  return {
    pauses,
    state,
    [Symbol.dispose]() {
      request.mockRestore();
      timers[Symbol.dispose]();
    },
  };
}

/** Half a second is spare, so the few milliseconds a wait takes do not change the figure. */
function outgoing(id: string, seconds: number) {
  return {
    id,
    agentName: "Example",
    kind: "ask",
    to: "robin",
    subject: id,
    body: `Body of ${id}`,
    held: false,
    autoAt: START + seconds * 1000 - 500,
  };
}

const view = (
  <main>
    <h1>Elsewhere</h1>
    <Gateway />
  </main>
);
const elsewhere = page.getByRole("heading", { name: "Elsewhere" });
const minimise = page.getByRole("button", { name: "Minimise" });
const running = (seconds: number) =>
  page.getByText(`Sends by itself in ${seconds} s unless you choose`);
const paused = (seconds: number) => page.getByText(`Paused while you're here: ${seconds} s left`);

it("[parity:H4] the pointer over the pop-up stops the countdown and renews the pause until it leaves", async () => {
  using engine = mockEngine({ outbox: [outgoing("first", 60)] });
  const { pauses, state } = engine;
  await using _screen = await render(view);
  await userEvent.hover(elsewhere);
  await expect.element(running(60)).toBeVisible();
  expect(pauses).toEqual([]);

  await userEvent.hover(page.getByText("Body of first"));
  await expect.element(paused(60)).toBeVisible();
  expect(pauses).toEqual([{ ids: ["first"], paused: true }]);

  // The engine moves the deadline back while it is paused; a second message arrives meanwhile.
  state.outbox = [{ ...outgoing("first", 90), paused: true }, outgoing("second", 30)];
  await vi.advanceTimersByTimeAsync(2_000);
  await expect.element(paused(28)).toBeVisible();
  await expect.element(paused(60)).toBeVisible();
  const both = { ids: ["first", "second"], paused: true };
  expect(pauses.at(-1)).toEqual(both);
  const sent = pauses.length;
  await vi.advanceTimersByTimeAsync(6_000);
  expect(pauses.slice(sent)).toEqual([both, both, both]);
  await expect.element(paused(60)).toBeVisible();
  await expect.element(paused(28)).toBeVisible();

  // It goes on from where it stopped, not from the last poll's 90 s.
  await userEvent.hover(elsewhere);
  await expect.element(running(60)).toBeVisible();
  await expect.element(running(28)).toBeVisible();
  expect(pauses.at(-1)).toEqual({ ids: ["first", "second"], paused: false });

  // Then the engine's own figure wins, and the page has stopped asking.
  const total = pauses.length;
  state.outbox = [outgoing("first", 100)];
  await vi.advanceTimersByTimeAsync(4_000);
  await expect.element(page.getByText("Body of second")).not.toBeInTheDocument();
  await expect.element(page.getByText(/^Sends by itself in 8\d s/)).toBeVisible();
  expect(pauses).toHaveLength(total);
});

it("[parity:H4] a pause the engine refuses is not shown as one", async () => {
  using engine = mockEngine({ outbox: [outgoing("refused", 60)] }, 404);
  await using _screen = await render(view);
  await userEvent.hover(elsewhere);
  await expect.element(running(60)).toBeVisible();
  await userEvent.hover(page.getByText("Body of refused"));
  await vi.waitFor(() => expect(engine.pauses).toEqual([{ ids: ["refused"], paused: true }]));
  await vi.advanceTimersByTimeAsync(2_000);
  await expect.element(running(58)).toBeVisible();
  expect(engine.pauses).toHaveLength(2);
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
});

it("[parity:H4] a pop-up that goes away under the pointer ends its pause", async () => {
  using engine = mockEngine({ outbox: [outgoing("closing", 60)] });
  await using screen = await render(view);
  await userEvent.hover(page.getByText("Body of closing"));
  await expect.element(paused(60)).toBeVisible();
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
        deadline: START + 119_500,
      },
    ],
  });
  await using _screen = await render(view);
  const card = page.getByRole("dialog", { name: "Message from robin" });
  await expect
    .element(card)
    .toMatchTextContent(/Judge: no agent fits, so it will stay in the mailbox/);
  await expect.element(card).toMatchTextContent(/No agent handles invoices\./);
  await expect.element(card).toMatchTextContent(/Kept in 2:00 unless you choose/);
  await userEvent.hover(page.getByText("Which ones?"));
  await vi.advanceTimersByTimeAsync(2_000);
  await expect.element(card).toMatchTextContent(/Kept in 1:58 unless you choose/);
  // Only an outgoing countdown can be paused.
  expect(engine.pauses).toEqual([]);
});
