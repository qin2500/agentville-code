/**
 * A click only counts when it was meant for the button it lands on. A button that sends, decides,
 * restarts, stops or removes something can come to be under a pointer that is already clicking: the
 * next message slides up when the first one goes, "Send" appears where "Review" was.
 */
import {
  cloneElement,
  createElement,
  useLayoutEffect,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type Ref,
  type RefCallback,
} from "react";

/** Longer than the pause between the two clicks of a slow double click. */
const SETTLE_MS = 500;
/** How finely a move is noticed: a twentieth of the button. */
const STEPS = Array.from({ length: 21 }, (_, step) => step / 20);

/** One click, or the two or more of a double click. */
type Series = {
  /** Where it began, or null if nobody saw that. */
  button: Element | null;
  act: string | undefined;
  acted: boolean;
  /** Not all on that button while it did the same thing. */
  strayed: boolean;
};
type Place = { at: number; box: DOMRect };

/** What each button does at this moment. */
const acts = new WeakMap<Element, string>();
/** The buttons followed in each document. */
const followed = new WeakMap<Document, Set<Watcher>>();
let series: Series | undefined;
/** A key is held down, so what it clicks now is not what it was pressed for. */
let keyRepeats = false;

function watch(doc: Document) {
  const known = followed.get(doc);
  if (known) return known;
  const watchers = new Set<Watcher>();
  followed.set(doc, watchers);
  const early = { capture: true };
  doc.addEventListener(
    "click",
    ({ target, detail }) => {
      const button = (target as Element).closest?.("button") ?? (target as Element);
      const act = acts.get(button);
      if (detail < 2) series = { button, act, acted: false, strayed: false };
      // The first click may have been what brought the page its first button of this kind.
      else if (!series) series = { button: null, act, acted: false, strayed: true };
      else if (series.button !== button || series.act !== act) series.strayed = true;
    },
    early,
  );
  doc.addEventListener("keydown", (event) => void (keyRepeats = event.repeat), early);
  doc.addEventListener("keyup", () => void (keyRepeats = false), early);
  // Zooming the page resizes it too.
  doc.defaultView?.addEventListener("resize", () => {
    for (const watcher of watchers) watcher.resized();
  });
  return watchers;
}

const covers = ({ box }: Place, x: number, y: number) =>
  x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

/** Follows one button: where it has been for the last half second, and what it does. */
class Watcher {
  private button: HTMLElement | undefined;
  private places: Place[] = [];
  private observer: IntersectionObserver | undefined;
  private watchers: Set<Watcher> | undefined;

  constructor(private act?: string) {}

  readonly attach: RefCallback<HTMLElement> = (node) => {
    // A toast's action takes no ref of its own, only its label does.
    const button = node?.closest<HTMLElement>("button") ?? node;
    if (!button) return undefined;
    if (button !== this.button) {
      this.button = button;
      this.rename(this.act);
    }
    this.follow();
    return () => {
      this.observer?.disconnect();
      this.watchers?.delete(this);
    };
  };

  /** A button that starts to do something else is as good as a new one. */
  rename(act: string | undefined) {
    this.act = act;
    if (!this.button) return;
    if (act === undefined) acts.delete(this.button);
    else acts.set(this.button, act);
    this.places = [];
    this.measure();
  }

  /** Notes where the button is, and says whether that is news. */
  private measure() {
    const now = performance.now();
    const box = this.button!.getBoundingClientRect();
    const last = this.places.at(-1)?.box;
    const moved =
      !last || (["x", "y", "width", "height"] as const).some((side) => last[side] !== box[side]);
    if (moved) this.places.push({ at: now, box });
    // The first one left is where it was half a second ago.
    while (this.places[1] && this.places[1].at <= now - SETTLE_MS) this.places.shift();
    return moved;
  }

  /**
   * The observed area keeps its distance to each of the window's edges, so in a window that grows
   * it grows as well, and a button that moves along with an edge never leaves it.
   */
  resized() {
    this.measure();
    this.follow();
  }

  /**
   * Hears of every move without a timer: the observed area is just the button's own place, so
   * leaving it changes how much of the button is in there. Out of sight, it waits to be seen.
   */
  private follow(inSight = true) {
    this.observer?.disconnect();
    const button = this.button;
    if (!button) return;
    const doc = button.ownerDocument;
    const watchers = watch(doc);
    if (this.watchers !== watchers) this.watchers?.delete(this);
    this.watchers = watchers.add(this);
    const { left, top, right, bottom } = button.getBoundingClientRect();
    const { clientWidth, clientHeight } = doc.documentElement;
    const place = [top, clientWidth - right, clientHeight - bottom, left];
    let first = true;
    this.observer = new IntersectionObserver(
      ([entry]) => {
        const moved = this.measure();
        const seen = entry!.isIntersecting;
        if (first && seen === inSight && !moved) first = false;
        else this.follow(seen);
      },
      {
        root: doc,
        threshold: STEPS,
        rootMargin: inSight ? place.map((side) => `${-Math.floor(side)}px`).join(" ") : "0px",
      },
    );
    this.observer.observe(button);
  }

  private settled(x: number, y: number) {
    this.measure();
    return (
      this.places[0]!.at <= performance.now() - SETTLE_MS &&
      this.places.every((place) => covers(place, x, y))
    );
  }

  allows({ detail, clientX, clientY }: ReactMouseEvent, atOnce?: string) {
    const button = this.button;
    if (!button || this.act === undefined) return true;
    // From the keyboard.
    if (detail === 0) return !keyRepeats;
    if (!series || series.acted) return false;
    if (series.strayed && !(atOnce && button.closest(atOnce)?.contains(series.button)))
      return false;
    if (!atOnce && !this.settled(clientX, clientY)) return false;
    series.acted = true;
    return true;
  }
}

function assign(ref: Ref<HTMLElement> | undefined, node: HTMLElement | null) {
  if (typeof ref === "function") ref(node);
  else if (ref) ref.current = node;
}

/**
 * Wraps a button that acts. A pointer click counts once the button has been under it for half a
 * second, and the second click of a double click only if the first was on the same button and did
 * nothing. The keyboard works as ever, but a key held down acts once. A click that doesn't count
 * shows nothing: the button is not disabled.
 */
export function Deliberate({
  act,
  atOnce,
  children,
}: {
  /** What a click does and to what. Leave it out while the button only leads to a next step. */
  act: string | undefined;
  /**
   * For a button that must work the moment it shows, such as a menu's. Then only the second click
   * of a double click that began outside this ancestor (a selector) doesn't count.
   */
  atOnce?: string;
  children: ReactElement<{
    ref?: Ref<never>;
    onClick?: (event: ReactMouseEvent<HTMLElement>) => void;
  }>;
}) {
  const [watcher] = useState(() => new Watcher(act));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the DOM watcher before the next click what the button does now
  useLayoutEffect(() => watcher.rename(act), [watcher, act]);
  const { onClick, ref: own } = children.props;
  const ref: RefCallback<HTMLElement> = (node) => {
    assign(own as Ref<HTMLElement> | undefined, node);
    const detach = watcher.attach(node);
    return () => {
      detach?.();
      assign(own as Ref<HTMLElement> | undefined, null);
    };
  };
  return cloneElement(children, {
    ref,
    onClick: (event) => {
      if (watcher.allows(event, atOnce)) onClick?.(event);
      // Nor does it submit the button's form.
      else event.preventDefault();
    },
  });
}

/** The same for a toast's action. */
export function deliberateAction(act: string, label: string, run: () => void) {
  const watcher = new Watcher(act);
  return {
    children: createElement("span", { ref: watcher.attach }, label),
    onClick: (event: ReactMouseEvent) => {
      if (watcher.allows(event)) run();
    },
  };
}
