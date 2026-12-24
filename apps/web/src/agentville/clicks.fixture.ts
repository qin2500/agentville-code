/** Clicks of a mouse that stays where it is, whatever the page puts there meanwhile. */
import { vi } from "vite-plus/test";

export type Point = { x: number; y: number };

export function middle(element: Element): Point {
  const box = element.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** `detail` is the click's number in a double click. Returns the button it landed on. */
export function clickAt({ x, y }: Point, detail = 1) {
  const target = document.elementFromPoint(x, y);
  const button = target?.closest("button");
  (button ?? target)?.dispatchEvent(
    new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail,
      clientX: x,
      clientY: y,
    }),
  );
  return button;
}

/** The page's next frame. Frames of the page itself ignore the fake clock. */
const drawn = () =>
  new Promise<void>((resolve) =>
    new IntersectionObserver((_, observer) => {
      observer.disconnect();
      resolve();
    }).observe(document.body),
  );

/** Lets the page draw first: a move is noticed with the next frame. */
export async function passes(ms: number) {
  await drawn();
  await vi.advanceTimersByTimeAsync(ms);
}

/** Waits while the fake clock stands still. Vitest's own waiting moves it along. */
export async function until(condition: () => unknown) {
  for (let frame = 0; frame < 300; frame++) {
    if (condition()) return drawn();
    await drawn();
  }
  throw new Error("It never came true: " + String(condition));
}

/** A dialog grows while it opens, so its buttons still move a little. */
export const opened = () =>
  Promise.all(document.getAnimations().map((animation) => animation.finished));

/** `click(LOOKED)`: somebody sees the button first. One that acts takes no click before that. */
export const LOOKED = { delay: 600 };

/** The second click of a double click that began on something else: it must do nothing. */
export function strayClick(button: Element) {
  button.scrollIntoView({ block: "nearest" });
  if (clickAt(middle(button), 2) !== button) throw new Error("Something else is in front of it");
}
