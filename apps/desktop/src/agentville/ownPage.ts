/**
 * Which windows show the page this app was built with. A custom frontend is served from the same
 * origin, and its page can stay after the bundled one is restored: its `beforeunload` handler can
 * refuse the reload. So the setting is not enough, and a page counts once the window has loaded it.
 */
import type * as Electron from "electron";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as DesktopCustomFrontend from "../app/DesktopCustomFrontend.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";

export class AgentvilleOwnPage extends Context.Service<
  AgentvilleOwnPage,
  { readonly isShownIn: (contents: { readonly id: number }) => boolean }
>()("@t3tools/desktop/agentville/ownPage/AgentvilleOwnPage") {}

const make = Effect.gen(function* () {
  const customFrontend = yield* DesktopCustomFrontend.DesktopCustomFrontend;
  const electronApp = yield* ElectronApp.ElectronApp;
  const bundled = () => customFrontend.current() === undefined;
  const showing = new Set<number>();

  yield* electronApp.on(
    "web-contents-created",
    (_event: unknown, contents: Electron.WebContents) => {
      const { id } = contents;
      let requestedBundled = false;
      contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
        if (isMainFrame && !isSameDocument) requestedBundled = bundled();
      });
      // The new page has replaced the old one. The frontend may have changed while it loaded.
      contents.on("did-navigate", () => {
        if (requestedBundled && bundled()) showing.add(id);
        else showing.delete(id);
      });
      contents.once("destroyed", () => showing.delete(id));
    },
  );

  return AgentvilleOwnPage.of({ isShownIn: ({ id }) => bundled() && showing.has(id) });
});

export const layer = Layer.effect(AgentvilleOwnPage, make);
