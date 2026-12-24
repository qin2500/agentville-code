/**
 * How a command palette entry opens a village surface. The top bar controls keep their open state
 * to themselves, so a command presses the control itself once the village page has drawn it.
 */
import { msg } from "gt-react";

import { villageStore } from "../village/store";

/** For the page and the engine's first answer; a control that is still missing then never comes. */
const LOAD_MS = 10_000;
/** Once the engine has answered, every control it allows is on its way to the screen. */
const DRAW_MS = 3_000;

export function openSurface(selector: string, loadMs = LOAD_MS, drawMs = DRAW_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    const find = () => document.querySelector<HTMLElement>(selector);
    let done = false;
    let answered = false;
    let timer = window.setTimeout(give, loadMs);
    const observer = new MutationObserver(look);
    const unsubscribe = villageStore.subscribe(look);

    function stop() {
      done = true;
      observer.disconnect();
      unsubscribe();
      window.clearTimeout(timer);
    }
    function give() {
      stop();
      reject(new Error(msg("That part of the village isn't available right now.")));
    }
    function look() {
      if (done) return;
      if (find()) {
        stop();
        // After the palette has closed and returned focus, or the surface would close at once.
        window.setTimeout(() => {
          const control = find();
          // A second press would close a surface that is already open.
          if (control?.getAttribute("aria-expanded") !== "true") control?.click();
          resolve();
        });
      } else if (!answered && villageStore.getState().snapshot) {
        answered = true;
        window.clearTimeout(timer);
        timer = window.setTimeout(give, drawMs);
      }
    }
    observer.observe(document.body, { childList: true, subtree: true });
    look();
  });
}

export async function showLaunch() {
  const { useLaunch } = await import("../launch/actions");
  useLaunch.setState({ request: { kind: "start" } });
}

export async function showPanelView(view: "tree" | "models") {
  const { usePanelStore } = await import("../panel/panelStore");
  const panel = usePanelStore.getState();
  if (panel.panelMode === "collapsed") panel.setPanelMode("docked");
  panel.setView(view);
}
