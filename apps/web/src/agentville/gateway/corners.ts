/**
 * Keeps the pop-up off the buttons and fields of the dialogs on the page. It draws over them, so
 * somebody who wants to confirm a dialog could otherwise send a message instead.
 */
import { observeResize } from "../../lib/observeResize";

const DIALOGS = "dialog[open], [role=dialog], [role=alertdialog]";
/** What a person can click or type in, also while it is disabled. */
const CONTROLS = [
  "a[href], button, input, select, textarea, label, summary, iframe, [contenteditable=true]",
  ..."button checkbox combobox link menuitem menuitemcheckbox menuitemradio option radio slider switch tab textbox treeitem"
    .split(" ")
    .map((role) => `[role=${role}]`),
].join(", ");
/** Kept free around a control. A dialog also grows by a few pixels while it opens. */
const GAP = 8;
/** In the order they are tried. */
const CORNERS = [
  { top: false, left: false },
  { top: false, left: true },
  { top: true, left: false },
  { top: true, left: true },
];
/** Its least height, see GatewayHost, with the space around it. */
const LOW = 224 + 24;
/** A button of the pop-up over a dialog's control is worse than covering any number of them. */
const BUTTON_OVER_CONTROL = 1e6;

type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;
type Place = { readonly top: boolean; readonly left: boolean; readonly folded: boolean };

function shared(a: Box, b: Box) {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

/** Everywhere an element of `root` can be seen, once the areas around it have been scrolled. */
function reach(element: Element, root: Element): Box {
  let { left, top, right, bottom } = element.getBoundingClientRect();
  for (let frame = element.parentElement; frame && frame !== root; frame = frame.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(frame);
    if (overflowX === "visible" && overflowY === "visible") continue;
    if (overflowY === "auto" || overflowY === "scroll") {
      top -= frame.scrollHeight - frame.clientHeight - frame.scrollTop;
      bottom += frame.scrollTop;
    }
    const edge = frame.getBoundingClientRect();
    left = Math.max(left, edge.left);
    top = Math.max(top, edge.top);
    right = Math.min(right, edge.right);
    bottom = Math.min(bottom, edge.bottom);
  }
  return { left, top, right, bottom };
}

const area = ({ left, top, right, bottom }: Box) => (right - left) * (bottom - top);
const visible = (element: Element) => element.checkVisibility({ visibilityProperty: true });

/**
 * Moves `layer` to the first corner where it covers no control of a dialog. Where there is none, or
 * no height for it, it folds (`data-folded`), and in the last resort takes the corner that covers least.
 */
export class Corners {
  private dialogs: readonly Element[] = [];
  private view = "";
  /** Somebody asked for the whole pop-up, whatever it covers. */
  private unfolded = false;
  /** The village's bar leaves too little height for all of it. */
  private low = false;
  private pointed = false;
  private pressed = false;
  private waiting = false;
  private changes = new MutationObserver(() => this.place(true));
  private endSizes = () => {};

  constructor(private readonly layer: HTMLElement) {}

  /** Follows the page the layer is drawn on. */
  follow(doc: Document, signal: AbortSignal) {
    const view = doc.defaultView!;
    const on = (target: EventTarget, type: string, listener: (event: Event) => void) =>
      target.addEventListener(type, listener, { capture: true, signal });
    const inside = ({ target }: Event) => this.layer.contains(target as Node);
    on(view, "resize", () => this.place());
    on(doc, "pointerover", (event) => {
      this.pointed = inside(event);
      this.resume();
    });
    on(doc, "pointerout", (event) => {
      // Out of the window, or a finger that was lifted.
      if (!(event as PointerEvent).relatedTarget) this.pointed = false;
      this.resume();
    });
    on(doc, "keydown", (event) => void (this.pressed = inside(event)));
    for (const [target, type] of [
      [doc, "keyup"],
      [view, "blur"],
    ] as const)
      on(target, type, () => {
        this.pressed = false;
        // After the click that a key makes on its way up, and once the focus has arrived.
        window.setTimeout(() => this.resume());
      });
    // Where a dialog comes to rest once it has slid or grown into place.
    on(doc, "transitionend", ({ target }) => {
      if (this.dialogs.includes(target as Element)) this.place(true);
    });
    signal.addEventListener("abort", () => {
      this.changes.disconnect();
      this.endSizes();
      this.dialogs = [];
      this.view = "";
      this.pointed = this.pressed = this.waiting = false;
    });
  }

  /** Shows the whole pop-up until the dialogs or the window change. */
  unfold() {
    this.unfolded = true;
    const best = this.best();
    this.go(best);
    this.unfolded = this.low || best.cost > 0;
  }

  /** Somebody points at it, holds a key on it or types in it: it moves once they are done. */
  private get used() {
    const focused = this.layer.ownerDocument.activeElement;
    return (
      this.pointed ||
      this.pressed ||
      (this.layer.contains(focused) && focused!.matches("input, select, textarea"))
    );
  }

  private resume() {
    if (this.waiting) this.place(true);
  }

  /** `changed`: something in a dialog or in the pop-up did, so it may be in the way now. */
  place(changed = false) {
    const { ownerDocument: doc } = this.layer;
    const dialogs = [...doc.querySelectorAll(DIALOGS)].filter(
      (dialog) => !this.layer.contains(dialog) && visible(dialog),
    );
    const { innerWidth, innerHeight } = doc.defaultView!;
    const bar = parseFloat(doc.body.style.getPropertyValue("--village-bar-end"));
    const low = innerHeight - bar < LOW;
    const view = `${innerWidth} ${innerHeight} ${low}`;
    const news =
      view !== this.view ||
      dialogs.length !== this.dialogs.length ||
      dialogs.some((dialog, index) => dialog !== this.dialogs[index]);
    if (!news && !(changed && dialogs.length)) return;
    this.waiting = this.used;
    if (this.waiting) return;
    if (news) {
      this.view = view;
      this.low = low;
      this.dialogs = dialogs;
      this.unfolded = false;
      this.changes.disconnect();
      for (const dialog of dialogs)
        this.changes.observe(dialog, { subtree: true, childList: true, characterData: true });
      this.endSizes();
      this.endSizes = observeResize([this.layer, ...dialogs], () => this.place(true));
      this.go(this.best());
      return;
    }
    if (this.layer.querySelector("[data-minimised]")) this.unfolded = false;
    const cost = this.cost(this.controls());
    if (!cost || this.unfolded) return;
    const { dataset } = this.layer;
    const now = { top: "top" in dataset, left: "left" in dataset, folded: "folded" in dataset };
    const best = this.best();
    this.go(!best.cost || (cost >= BUTTON_OVER_CONTROL && best.cost < cost) ? best : now);
  }

  private set({ top, left, folded }: Place) {
    this.layer.toggleAttribute("data-top", top);
    this.layer.toggleAttribute("data-left", left);
    this.layer.toggleAttribute("data-folded", folded);
  }

  private go(place: Place) {
    const focused = this.layer.ownerDocument.activeElement;
    this.set(place);
    if (this.layer.contains(focused) && !visible(focused!))
      this.layer.querySelector<HTMLElement>("[data-unfold]")?.focus({ preventScroll: true });
  }

  /** The first free place, or else the one that covers least. */
  private best() {
    const controls = this.controls();
    let best: (Place & { readonly cost: number }) | undefined;
    for (const folded of this.unfolded ? [false] : this.low ? [true] : [false, true]) {
      if (folded) best = undefined;
      for (const corner of CORNERS) {
        const place = { ...corner, folded };
        this.set(place);
        const cost = this.cost(controls);
        if (!best || cost < best.cost) best = { ...place, cost };
        if (!cost) return best;
      }
    }
    return best!;
  }

  /** The controls of the dialogs. The pop-up itself can be in one, see TopLayer. */
  private controls() {
    return this.dialogs.flatMap((dialog) =>
      [...dialog.querySelectorAll(CONTROLS)]
        .filter((control) => !this.layer.contains(control) && visible(control))
        .map((control) => reach(control, control.ownerDocument.body)),
    );
  }

  /** What the pop-up covers where it is now: 1 for a control that can't be reached at all. */
  private cost(controls: readonly Box[]) {
    const own = this.layer.getBoundingClientRect();
    const box = {
      left: own.left - GAP,
      top: own.top - GAP,
      right: own.right + GAP,
      bottom: own.bottom + GAP,
    };
    const covered = controls.filter((control) => shared(control, box));
    if (!covered.length) return 0;
    const buttons = [...this.layer.querySelectorAll("button")]
      .filter(visible)
      .map((button) => reach(button, this.layer));
    return covered.reduce(
      (cost, control) =>
        cost +
        shared(control, box) / area(control) +
        (buttons.some((button) => shared(control, button)) ? BUTTON_OVER_CONTROL : 0),
      0,
    );
  }
}
