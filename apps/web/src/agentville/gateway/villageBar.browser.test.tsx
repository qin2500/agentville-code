/** The message card beside the village's top bar, which has several rows in a narrow window. */
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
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
  await vi.waitFor(() => expect(card()).toBeTruthy(), slow);
  const bar = village.screen.container.querySelector<HTMLElement>("header")!;
  await userEvent.hover(bar.querySelector("strong")!);
  const row = document.createElement("div");
  row.style.width = "100%";
  bar.append(row);
  const end = () => Math.round(bar.getBoundingClientRect().bottom);
  return {
    bar,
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
  for (const name of ["Minimise", "Approve and send", "Hold", "Reject"])
    expect(seen(button(name)), name).toBe(true);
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
    for (const name of names) expect(seen(button(name)), name).toBe(true);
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
  for (const name of ["Minimise", "Approve and send", "Hold", "Reject"])
    expect(seen(button(name)), name).toBe(true);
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
