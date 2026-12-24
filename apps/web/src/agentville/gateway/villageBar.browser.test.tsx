/** The message card beside the village's top bar, which has several rows in a narrow window. */
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { clickAt, LOOKED, middle, until } from "../clicks.fixture";
import { paritySnapshot } from "../village/parity.fixture";
import { mount, setup, slow } from "../village/testing/mountVillage";
import { whereIsCard } from "./corners.fixture";
import { incoming, outgoing, START } from "./mockEngine.fixture";
import { usePopup } from "./popup";

const TEXT = "A line of a long message.\n".repeat(40);
const three = {
  outbox: [
    { ...outgoing("a", 600), body: TEXT },
    { ...outgoing("b", 700), body: TEXT },
  ],
  awaiting: [{ ...incoming("in"), body: TEXT }],
};

const card = () => document.querySelector<HTMLElement>("#gw-popup")!;
const top = () => Math.round(card().getBoundingClientRect().top);
const button = (name: string) =>
  [...card().querySelectorAll("button")].find((element) => element.textContent === name)!;
/** Neither cut off nor under anything: the middle of each of its sides can be clicked. */
function seen(element: Element) {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  const [x, y] = [(left + right) / 2, (top + bottom) / 2];
  return [
    [left + 1, y],
    [right - 1, y],
    [x, top + 1],
    [x, bottom - 1],
  ].every(([x, y]) => element.contains(document.elementFromPoint(x!, y!)));
}

async function open(
  mail: { outbox?: object[]; awaiting?: object[] },
  width: number,
  height: number,
) {
  setup();
  usePopup.setState({ decided: [], collapsed: false, settings: false });
  const snapshot = {
    ...paritySnapshot(START),
    gateway: {
      configured: true,
      name: "Messages",
      unread: 0,
      pending: 0,
      agents: [{ id: "lead", name: "Lead", live: true, important: false, talk: 1 }],
      outbox: [],
      awaiting: [],
      recent: [],
      ...mail,
    },
  };
  const village = await mount({ width, height, now: START, snapshot: () => snapshot });
  /** What was decided, as "approve a". */
  const decisions: string[] = [];
  const request = vi.mocked(window.fetch);
  const others = request.getMockImplementation()!;
  request.mockImplementation(async (url, init) => {
    if (!/gateway\/.*\/(hold|decide)$/.test(String(url))) return others(url, init);
    const { id, key, decision = "hold" } = JSON.parse(String(init?.body));
    decisions.push(`${decision} ${id ?? key}`);
    return Response.json(decision === "hold" ? { held: true } : { status: "sent" });
  });
  await vi.waitFor(() => expect(card()).toBeTruthy(), slow);
  const bar = village.screen.container.querySelector<HTMLElement>("header")!;
  await userEvent.hover(bar.querySelector("strong")!);
  const row = document.createElement("div");
  row.style.width = "100%";
  bar.append(row);
  const end = () => Math.round(bar.getBoundingClientRect().bottom);
  return {
    bar,
    decisions,
    end,
    /** Gives the bar as many rows as it needs to end there. */
    async endAt(y: number) {
      row.style.height = "0";
      row.style.height = `${y - end()}px`;
      expect(end()).toBe(y);
    },
    [Symbol.asyncDispose]: () => village[Symbol.asyncDispose](),
  };
}

it("[parity:H2] three messages at 800 x 700 leave every button of the bar free", async () => {
  await using village = await open(three, 800, 700);
  await village.endAt(186);
  await vi.waitFor(() => expect(top()).toBeGreaterThanOrEqual(186));
  // As high as it can be there, and in its place.
  expect(top()).toBe(186 + 12);
  expect(whereIsCard()).toEqual({ corner: "bottom-right", folded: false });
  const controls = [...village.bar.querySelectorAll("button, summary")].filter((control) =>
    control.checkVisibility(),
  );
  expect(controls.length).toBeGreaterThan(3);
  const covered = controls.filter((control) => {
    const [box, own] = [control, card()].map((element) => element.getBoundingClientRect());
    return box!.bottom > own!.top && box!.right > own!.left;
  });
  expect(covered.map((control) => control.textContent)).toEqual([]);
  await vi.waitFor(() => {
    for (const name of ["Minimise", "Approve and send", "Hold", "Reject"])
      expect(seen(button(name)), name).toBe(true);
  });
});

it("[parity:H2] three messages at 1280 x 860 have the height they had", async () => {
  await using village = await open(three, 1280, 860);
  expect(village.end()).toBeLessThan(160);
  expect(top()).toBe(860 - 12 - 0.8 * 860);
  expect(whereIsCard()).toEqual({ corner: "bottom-right", folded: false });
});

it("[parity:H2] at 1024 x 700 the card follows the bar when that gets another row, and back", async () => {
  await using village = await open(three, 1024, 700);
  await village.endAt(100);
  await vi.waitFor(() => expect(top()).toBe(700 - 12 - 0.8 * 700));
  await village.endAt(240);
  await vi.waitFor(() => expect(top()).toBe(240 + 12));
  await village.endAt(100);
  await vi.waitFor(() => expect(top()).toBe(700 - 12 - 0.8 * 700));
});

it.each([
  [800, 700],
  [1280, 860],
])(
  "[parity:H6] the buttons of a long message at %i x %i stay below its text",
  async (width, height) => {
    await using village = await open({ awaiting: three.awaiting }, width, height);
    await village.endAt(height - 330);
    await vi.waitFor(() => expect(top()).toBe(height - 330 + 12));
    const names = ["Send to agent", "Keep", "Reject"];
    await vi.waitFor(() => {
      for (const name of names) expect(seen(button(name)), name).toBe(true);
    });
    // The text scrolls behind them, to its end, where they have been all the time.
    const place = button("Keep").getBoundingClientRect().top;
    card().scrollTop = card().scrollHeight;
    expect(card().scrollTop).toBeGreaterThan(0);
    expect(button("Keep").getBoundingClientRect().top).toBe(place);
    expect(seen(card().querySelector("textarea")!)).toBe(true);
    for (const name of names) expect(seen(button(name)), name).toBe(true);
  },
);

it("[parity:H2] in a window too low for it the card folds, and Show opens it", async () => {
  await using village = await open({ outbox: three.outbox.slice(0, 1) }, 800, 700);
  await village.endAt(186);
  await vi.waitFor(() => expect(top()).toBeGreaterThanOrEqual(186));
  expect(whereIsCard().folded).toBe(false);
  await page.viewport(800, 420);
  await vi.waitFor(() => expect(whereIsCard().folded).toBe(true));
  for (const name of ["Show", "Hold"]) expect(seen(button(name)), name).toBe(true);
  await userEvent.click(button("Show"));
  expect(whereIsCard().folded).toBe(false);
  await vi.waitFor(() => {
    for (const name of ["Minimise", "Approve and send", "Hold", "Reject"])
      expect(seen(button(name)), name).toBe(true);
  });
  await userEvent.hover(village.bar.querySelector("strong")!);
  await page.viewport(800, 700);
  await vi.waitFor(() => expect(whereIsCard().folded).toBe(false));
  // The bar alone can take the height too.
  await village.endAt(500);
  await vi.waitFor(() => expect(whereIsCard().folded).toBe(true));
  expect(top()).toBeGreaterThanOrEqual(500);
  await village.endAt(186);
  await vi.waitFor(() => expect(whereIsCard().folded).toBe(false));
});

it("[parity:H2] three folded messages stay below the bar too", async () => {
  await using village = await open(three, 800, 700);
  await village.endAt(500);
  await vi.waitFor(() => expect(whereIsCard().folded).toBe(true));
  expect(top()).toBe(500 + 12);
  for (const name of ["Show", "Hold"]) expect(seen(button(name)), name).toBe(true);
});

describe("nobody sends what they can't see", () => {
  const LINE = 16;
  const last = () => [...card().querySelectorAll("article")].at(-1)!;
  const text = () => last().querySelector("pre")!;
  const its = (name: string) =>
    [...last().querySelectorAll("button")].find((element) => element.textContent === name)!;
  const offered = (element: Element) => element.checkVisibility({ visibilityProperty: true });
  /** Scrolls until that many lines of the last message are above its buttons. */
  function show(lines: number) {
    const buttons = its("Reject").parentElement!.getBoundingClientRect().height;
    const edge = card().getBoundingClientRect().bottom - 1 - buttons;
    card().scrollTop += text().getBoundingClientRect().top + 9 + lines * LINE - edge;
  }
  /** Long enough for the browser to tell what is in view, and for the card to follow. */
  async function drawn() {
    for (let frame = 0; frame < 4; frame++) await until(() => true);
  }
  async function low(mail: Parameters<typeof open>[0]) {
    const village = await open(mail, 800, 700);
    await village.endAt(186);
    await vi.waitFor(() => expect(top()).toBe(186 + 12));
    await drawn();
    return village;
  }

  it.each([
    ["two", { outbox: three.outbox }, "Approve and send", "Hold", "approve b"],
    ["three", three, "Send to agent", "Keep", "send in"],
  ] as const)(
    "[parity:H3] of %s messages at 800 x 700 the lowest can be sent once three lines of it show",
    async (_, mail, name, safe, decision) => {
      await using village = await low(mail);
      const send = its(name);
      expect(offered(send)).toBe(false);
      show(2);
      await drawn();
      // Its place is empty, by pointer and by keyboard, and the others are where they stay.
      expect(offered(send)).toBe(false);
      for (const other of [safe, "Reject"]) expect(seen(its(other)), other).toBe(true);
      const [at, beside] = [send, its(safe)].map((element) => element.getBoundingClientRect());
      expect(beside!.left - at!.right).toBe(12);
      expect(clickAt(middle(send))).toBeFalsy();
      its(safe).focus({ preventScroll: true });
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      expect(last().contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(send);
      expect(village.decisions).toEqual([]);

      show(3);
      await vi.waitFor(() => expect(seen(send)).toBe(true));
      expect(send.getBoundingClientRect()).toEqual(at);
      expect(its(safe).getBoundingClientRect()).toEqual(beside);
      await userEvent.click(send, LOOKED);
      await vi.waitFor(() => expect(village.decisions).toEqual([decision]));
    },
  );

  it("[parity:H3] Tab goes to the text, which brings it into view, and then to Approve", async () => {
    await using village = await low({ outbox: three.outbox });
    const send = its("Approve and send");
    button("Reject").focus({ preventScroll: true });
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(text());
    await vi.waitFor(() => expect(seen(send)).toBe(true));
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(send);
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(village.decisions).toEqual(["approve b"]));
  });

  it("[parity:H3] Hold works before the text is in view", async () => {
    await using village = await low({ outbox: three.outbox });
    expect(seen(its("Hold"))).toBe(true);
    clickAt(middle(its("Hold")));
    await vi.waitFor(() => expect(village.decisions).toEqual(["hold b"]));
    await drawn();
    expect(offered(its("Approve and send"))).toBe(false);
  });

  it("[parity:H3] a message of one line can be sent as soon as that line shows", async () => {
    const [first, second] = three.outbox;
    await using _village = await low({ outbox: [first!, { ...second!, body: "Yes." }] });
    show(0.5);
    await drawn();
    expect(offered(its("Approve and send"))).toBe(false);
    show(1);
    await vi.waitFor(() => expect(seen(its("Approve and send"))).toBe(true));
    show(0);
    await vi.waitFor(() => expect(offered(its("Approve and send"))).toBe(false));
  });

  /** Room for about four lines, and what the check said stands above the text. */
  async function tight() {
    const village = await open(
      { awaiting: [{ ...three.awaiting[0]!, reason: TEXT.slice(0, 400) }] },
      800,
      700,
    );
    await village.endAt(420);
    await vi.waitFor(() => expect(top()).toBe(420 + 12));
    expect(whereIsCard().folded).toBe(false);
    await drawn();
    return village;
  }

  it("[parity:H3] once read it can be sent from further down, but not from above it", async () => {
    await using _village = await tight();
    const send = its("Send to agent");
    // Past the text in one go, it has not been in view.
    card().scrollTop = card().scrollHeight;
    await drawn();
    expect(text().getBoundingClientRect().bottom).toBeLessThan(
      card().getBoundingClientRect().bottom,
    );
    expect(offered(send)).toBe(false);
    show(3);
    await vi.waitFor(() => expect(seen(send)).toBe(true));
    card().scrollTop = card().scrollHeight;
    await drawn();
    expect(text().getBoundingClientRect().top).toBeLessThan(top());
    expect(seen(send)).toBe(true);
    // The text scrolls behind the header.
    expect(seen(button("Minimise"))).toBe(true);
    card().scrollTop = 0;
    await vi.waitFor(() => expect(offered(send)).toBe(false));
  });

  it("[parity:H3] Tab goes from the text by the agent and the note to Send to agent", async () => {
    await using village = await tight();
    const send = its("Send to agent");
    text().focus();
    await vi.waitFor(() => expect(offered(send)).toBe(true));
    // All of the box is between the header and the buttons.
    expect(text().getBoundingClientRect().top).toBeGreaterThan(top() + 36);
    expect(text().getBoundingClientRect().bottom).toBeLessThan(send.getBoundingClientRect().top);
    const passed: (string | undefined)[] = [];
    while (document.activeElement !== send && passed.length < 6) {
      await userEvent.keyboard("{Tab}");
      await drawn();
      passed.push(document.activeElement?.tagName);
    }
    expect(passed).toContain("TEXTAREA");
    expect(document.activeElement).toBe(send);
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(village.decisions).toEqual(["send in"]));
  });

  it("[parity:H3] the two lines of a folded message are not enough", async () => {
    await using village = await open(
      { awaiting: [{ ...three.awaiting[0]!, reason: TEXT.slice(0, 400) }] },
      800,
      700,
    );
    await village.endAt(500);
    await vi.waitFor(() => expect(whereIsCard().folded).toBe(true));
    await drawn();
    await userEvent.click(button("Show"));
    await drawn();
    expect(whereIsCard().folded).toBe(false);
    expect(offered(its("Send to agent"))).toBe(false);
    show(3);
    await vi.waitFor(() => expect(seen(its("Send to agent"))).toBe(true));
  });
});

it("a page without the bar has no trace of it", async () => {
  {
    await using village = await open(three, 800, 700);
    await village.endAt(186);
    await vi.waitFor(() =>
      expect(document.body.style.getPropertyValue("--village-bar-end")).toBe("186px"),
    );
  }
  expect(document.body.style.getPropertyValue("--village-bar-end")).toBe("");
});
