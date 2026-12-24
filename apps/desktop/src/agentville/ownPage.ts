/**
 * Which windows show the page this app was built with. A custom frontend is served from the same
 * origin, and what it ran can outlive it: its page can refuse the reload, and its pop-out can plant
 * a script in the page that comes next. So a window that was open while a custom frontend was in
 * use never counts again, and neither does a window that a page opened.
 */
import type * as Electron from "electron";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as DesktopCustomFrontend from "../app/DesktopCustomFrontend.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";

export class AgentvilleOwnPage extends Context.Service<
  AgentvilleOwnPage,
  {
    /** "custom" while a custom frontend is in use, and "spoiled" where one may still have a hand. */
    readonly pageIn: (contents: { readonly id: number }) => "own" | "custom" | "spoiled";
  }
>()("@t3tools/desktop/agentville/ownPage/AgentvilleOwnPage") {}

const make = Effect.gen(function* () {
  const customFrontend = yield* DesktopCustomFrontend.DesktopCustomFrontend;
  const electronApp = yield* ElectronApp.ElectronApp;
  const bundled = () => customFrontend.current() === undefined;
  const own = new Set<number>();
  const spoil = () => {
    if (!bundled()) own.clear();
  };

  yield* customFrontend.onChange(spoil);
  yield* electronApp.on(
    "web-contents-created",
    (_event: unknown, contents: Electron.WebContents) => {
      const { id } = contents;
      if (bundled()) own.add(id);
      // The saved custom frontend starts without a change notice, and then reloads the window.
      contents.on("did-start-navigation", spoil);
      contents.on("did-navigate", spoil);
      contents.on("did-create-window", (opened) => own.delete(opened.webContents.id));
      contents.once("destroyed", () => own.delete(id));
    },
  );

  return AgentvilleOwnPage.of({
    pageIn: ({ id }) => (!bundled() ? "custom" : own.has(id) ? "own" : "spoiled"),
  });
});

export const layer = Layer.effect(AgentvilleOwnPage, make);
