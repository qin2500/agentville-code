/** Where the pop-up is, and what lies under it, read from the page and not from the code. */

export function whereIsCard() {
  const box = document.querySelector("#gw-popup")!.getBoundingClientRect();
  const upper = box.top < window.innerHeight - box.bottom;
  const left = box.left < window.innerWidth - box.right;
  return {
    corner: `${upper ? "top" : "bottom"}-${left ? "left" : "right"}`,
    folded: !!document.querySelector("[data-unfold]")?.checkVisibility(),
  };
}

const CLICKABLE =
  "a[href], button, input, select, textarea, label, summary, iframe, [role=button], [role=option], [role=switch], [role=checkbox], [role=combobox], [role=tab]";

/** The dialogs' controls that share a pixel with `part` of the pop-up, by name. */
export function controlsUnderCard(part = "#gw-popup") {
  const over = [...document.querySelectorAll(part)]
    .filter((element) => element.checkVisibility())
    .map((element) => element.getBoundingClientRect());
  return [...document.querySelectorAll("dialog[open], [role=dialog], [role=alertdialog]")]
    .filter((dialog) => !dialog.closest("#gw-popup"))
    .flatMap((dialog) => [...dialog.querySelectorAll(CLICKABLE)])
    .filter((control) => !control.closest("#gw-popup") && control.checkVisibility())
    .filter((control) => {
      const box = control.getBoundingClientRect();
      // Only what shows: a control can be scrolled out of its dialog's list.
      return over.some((card) => {
        const x = (Math.max(box.left, card.left) + Math.min(box.right, card.right)) / 2;
        const y = (Math.max(box.top, card.top) + Math.min(box.bottom, card.bottom)) / 2;
        const meets =
          Math.min(box.right, card.right) > Math.max(box.left, card.left) &&
          Math.min(box.bottom, card.bottom) > Math.max(box.top, card.top);
        return meets && document.elementsFromPoint(x, y).includes(control);
      });
    })
    .map((control) => control.getAttribute("aria-label") ?? control.textContent);
}
