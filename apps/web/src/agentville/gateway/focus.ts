/**
 * The keyboard's way from the top bar's button into the pop-up and back. The pop-up is drawn at the
 * end of the page, so Tab would reach it only after everything else.
 */
import { useSyncExternalStore, type KeyboardEvent, type RefObject } from "react";

import { useWorkingThreadPopout } from "../../threadPopoutStore";

const POPUP = "gw-popup";
const CONTROLS = "a[href], button, input, select, textarea, summary, [tabindex]";

const controls = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(":disabled") &&
      element.checkVisibility({ visibilityProperty: true }),
  );
/** Only in the main window; the pop-up can be in a thread's own window. */
const opener = (doc = document) => doc.querySelector<HTMLElement>(`[aria-controls="${POPUP}"]`);

/** Not where a dialog keeps the page behind it out of reach. */
function moveTo(event: KeyboardEvent, element: HTMLElement | null | undefined) {
  if (!element?.checkVisibility()) return;
  const from = document.activeElement as HTMLElement | null;
  element.focus();
  if (document.activeElement === element) event.preventDefault();
  else from?.focus();
}
const isTab = (event: KeyboardEvent) =>
  event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey;

/** Tab on the button leads into what it opened. */
export function tabIntoPopup(event: KeyboardEvent) {
  const popup = document.getElementById(POPUP);
  if (popup && isTab(event) && !event.shiftKey) moveTo(event, controls(popup)[0]);
}

/** Tab on its last control goes on after the button, Shift+Tab on its first one goes back to it. */
export function tabOutOfPopup(event: KeyboardEvent<HTMLElement>) {
  const popup = event.currentTarget;
  const button = opener(popup.ownerDocument);
  if (!button || !isTab(event)) return;
  const inside = controls(popup);
  if (event.target !== inside.at(event.shiftKey ? 0 : -1)) return;
  if (event.shiftKey) return moveTo(event, button);
  const page = controls(document).filter((element) => !popup.contains(element));
  moveTo(event, page[page.indexOf(button) + 1]);
}

export const focusOpener = () => opener()?.focus();

/** Whether the keyboard is in `root`, in whichever window that is. */
export function useFocusWithin(root: RefObject<HTMLElement | null>) {
  const doc = useWorkingThreadPopout()?.window.document ?? document;
  return useSyncExternalStore(
    (listener) => {
      doc.addEventListener("focusin", listener);
      doc.addEventListener("focusout", listener);
      return () => {
        doc.removeEventListener("focusin", listener);
        doc.removeEventListener("focusout", listener);
      };
    },
    () => !!root.current?.matches(":focus-within"),
  );
}
