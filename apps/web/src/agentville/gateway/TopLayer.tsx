import { createContext, type ReactNode, use, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

import { useThreadPopoutStore, useWorkingThreadPopout } from "../../threadPopoutStore";
import { Corners } from "./corners";

function createLayer() {
  const layer = document.createElement("div");
  layer.popover = "manual";
  // Base UI hides the page behind an open dialog from screen readers, except its live regions.
  layer.setAttribute("aria-live", "off");
  // The minimised pop-up can stay for hours, so it sits above a chat's Send button, not on it.
  // The desktop app's title bar takes clicks over anything drawn on it that is not no-drag.
  // At the top it keeps clear of the window's own buttons. See Corners for when it goes where.
  layer.className =
    "inset-auto right-3 bottom-3 overflow-visible bg-transparent [-webkit-app-region:no-drag] has-data-minimised:bottom-36 data-left:right-auto data-left:left-3 data-top:top-(--workspace-topbar-height) data-top:bottom-auto!";
  return layer;
}

/** Elements that draw their own content and nothing put inside them. */
const MEDIA = "video, audio, img, canvas, iframe, webview, embed, object";

/**
 * What the layer has to be in to be usable: a native modal dialog, or else an element in full
 * screen, makes everything outside itself inert.
 */
function front(layer: HTMLElement, doc: Document) {
  const modals = [...doc.querySelectorAll("dialog:modal")];
  const modal =
    modals.findLast((item) => item.contains(doc.activeElement)) ??
    modals.find((item) => item === layer.parentNode) ??
    modals.at(-1);
  if (modal) return modal;
  const full = doc.fullscreenElement;
  return full?.matches(MEDIA) ? null : full;
}

/** A video in full screen can't hold the layer, so it goes back to its place on the page. */
export function leaveFullScreenMedia() {
  const { popouts } = useThreadPopoutStore.getState();
  for (const doc of [document, ...popouts.map((popout) => popout.window.document)]) {
    if (doc.fullscreenElement?.matches(MEDIA)) void doc.exitFullscreen().catch(() => undefined);
  }
}

/** Shows the layer above whatever came to the top layer after it, and leaves the focus alone. */
function raise(layer: HTMLElement, parent: Element) {
  const focused = layer.ownerDocument.activeElement;
  const hadFocus = layer.contains(focused);
  if (layer.parentNode !== parent) parent.append(layer);
  else if (layer.matches(":popover-open")) layer.hidePopover();
  layer.showPopover();
  if (hadFocus) (focused as HTMLElement).focus({ preventScroll: true });
}

const Unfold = createContext(() => {});
/** Shows all of a layer that has folded, see Corners. */
export const useUnfold = () => use(Unfold);

/**
 * Draws over everything else and stays usable there: over the app's dialogs, in front of a native
 * modal dialog or an element in full screen, and in the thread window the person works in. A move
 * never draws the content again, so what was typed or decided in it stays. It keeps clear of the
 * controls of dialogs; `in-data-folded:` styles what there is no room for.
 */
export function TopLayer({ children }: { children: ReactNode }) {
  const popups = useWorkingThreadPopout()?.popups;
  const [layer] = useState(createLayer);
  const [corners] = useState(() => new Corners(layer));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps a DOM node in the top layer as native dialogs, full screen and thread windows come and go
  useLayoutEffect(() => {
    const home = popups ?? document.body;
    const doc = home.ownerDocument;
    const place = () => {
      const parent = front(layer, doc) ?? home;
      if (layer.parentNode !== parent || !layer.matches(":popover-open")) raise(layer, parent);
      corners.place();
    };
    const onFullscreen = () => raise(layer, front(layer, doc) ?? home);
    const page = new AbortController();
    corners.follow(doc, page.signal);
    place();
    // A dialog opens and closes by its attribute, or leaves the page with the layer inside it.
    const observer = new MutationObserver(place);
    observer.observe(doc, { subtree: true, childList: true, attributeFilter: ["open", "hidden"] });
    // The end of the village's bar.
    observer.observe(doc.body, { attributeFilter: ["style"] });
    doc.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      observer.disconnect();
      page.abort();
      doc.removeEventListener("fullscreenchange", onFullscreen);
      layer.remove();
    };
  }, [layer, corners, popups]);
  return <Unfold value={() => corners.unfold()}>{createPortal(children, layer)}</Unfold>;
}
