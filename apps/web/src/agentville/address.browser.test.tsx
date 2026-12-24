/**
 * The selected agent in the address, through the app's real routes. The browser keeps the route in
 * the path (`/village#agent=x`), the desktop app after the first "#" (`/#/village#agent=x`).
 */
import { createBrowserHistory, createHashHistory } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { clearWorldLink, readWorldLink } from "./address";
import { useBrowser } from "./browser/browserStore";
import { usePanelStore } from "./panel/panelStore";
import { goToAgent } from "./panel/useAgentHash";
// Loaded with the file, so the first test does not wait for the routes' code: 580 files with the
// chat's, up to 10 s on a busy machine.
import "../components/ThreadRouteView";
import "./shell/VillagePage";
import { paritySnapshot } from "./village/parity.fixture";
import { settled, type Canvas } from "./village/testing/mountVillage";
import "../index.css";

const slow = { timeout: 8000 };
const address = () => location.pathname + location.search + location.hash;
const selected = () =>
  document.querySelector<HTMLElement>('[data-av-row][aria-current="true"]')?.dataset.id;
const row = (id: string) =>
  document.querySelector<HTMLElement>(`[data-av-row][data-id="${CSS.escape(id)}"]`)!;

function engine(chats: readonly FakeThread[] = []) {
  const environment = installFakeEnvironment(chats);
  const snapshot = paritySnapshot();
  const original = window.fetch.bind(window);
  const requests: string[] = [];
  const fake = { requests, hold: undefined as PromiseWithResolvers<void> | undefined };
  const spy = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url);
    if (path === "/api/agentville/agents") return Response.json(snapshot);
    requests.push(path);
    if (path === "/api/agentville/world-plan") {
      await fake.hold?.promise;
      return Response.json({ v: 1, keys: {} });
    }
    if (path.startsWith("/api/agentville/")) return Response.json({ ok: true });
    return original(url, init);
  });
  return Object.assign(fake, {
    [Symbol.dispose]() {
      spy.mockRestore();
      environment[Symbol.dispose]();
    },
  });
}

describe.each([
  { kind: "browser", createHistory: createBrowserHistory, at: (path: string) => path },
  { kind: "desktop", createHistory: createHashHistory, at: (path: string) => "/#" + path },
])("the selected agent in the $kind's address", ({ kind, createHistory, at }) => {
  /** Starts the page at an address, as a new window, a reload or a restart does. */
  async function open(where: string) {
    const before = address();
    history.replaceState(null, "", where);
    localStorage.setItem("va.panel", '"docked"');
    localStorage.setItem("agentville.still", "true");
    usePanelStore.getState().hydrateFromStorage();
    useBrowser.setState(useBrowser.getInitialState(), true);
    await page.viewport(1440, 900);
    const routerHistory = createHistory();
    const app = await openApp(routerHistory);
    const visited: string[] = [];
    routerHistory.subscribe(({ location: { pathname } }) => {
      // A selection that leaves the page and comes back never ends: stop it, so the test can fail.
      if (visited.push(pathname) === 20) void app.unmount();
    });
    return {
      visited,
      navigate: app.router.navigate,
      async [Symbol.asyncDispose]() {
        await app[Symbol.asyncDispose]();
        routerHistory.destroy();
        history.replaceState(null, "", before);
      },
    };
  }
  const listed = () => vi.waitFor(() => expect(row("waiting")).toBeTruthy(), slow);
  const canvas = () => document.querySelector("canvas");

  it("[parity:D13] a click selects once and stays on the page", async () => {
    localStorage.clear();
    using server = engine();
    await using app = await open(at("/village"));
    await listed();
    await vi.waitFor(() => expect(canvas()).toBeTruthy(), slow);
    const village = canvas();
    const entries = history.length;
    let mounts = 0;
    const watch = new MutationObserver((records) => {
      for (const { addedNodes } of records)
        for (const node of addedNodes)
          if (node instanceof Element && (node.matches("canvas") || node.querySelector("canvas")))
            mounts++;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    const ids = [...document.querySelectorAll<HTMLElement>("[data-av-row][data-id]")]
      .map((item) => item.dataset.id!)
      .slice(0, 3);
    expect(ids).toHaveLength(3);
    for (const id of ids) {
      app.visited.length = 0;
      server.requests.length = 0;
      row(id).click();
      expect(app.visited).toEqual(["/village"]);
      await vi.waitFor(() => expect(selected()).toBe(id));
      expect(address()).toBe(at("/village#agent=" + encodeURIComponent(id)));
      expect(server.requests.length).toBeLessThan(5);
    }

    // The same row again, and Escape, let go of the agent.
    const last = ids.at(-1)!;
    for (const release of [() => row(last).click(), () => userEvent.keyboard("{Escape}")]) {
      app.visited.length = 0;
      await release();
      await vi.waitFor(() => expect(selected()).toBeUndefined());
      expect(address()).toBe(at("/village"));
      expect(app.visited).toEqual(["/village"]);
      row(last).click();
      await vi.waitFor(() => expect(selected()).toBe(last));
    }

    // A notification or the palette, with the village already open.
    app.visited.length = 0;
    await goToAgent(app.navigate, ids[0]!);
    await vi.waitFor(() => expect(selected()).toBe(ids[0]));
    expect(address()).toBe(at("/village#agent=" + encodeURIComponent(ids[0]!)));
    expect(new Set(app.visited)).toEqual(new Set(["/village"]));
    watch.disconnect();
    expect(mounts).toBe(0);
    expect(canvas()).toBe(village);
    expect(history.length).toBe(entries);
  });

  it("[parity:D13] an opened link, a reload, Back and Forward keep the agent", async () => {
    localStorage.clear();
    using _server = engine();
    let reloaded: string;
    {
      await using app = await open(at("/village#agent=waiting"));
      await vi.waitFor(() => expect(selected()).toBe("waiting"), slow);

      // A link opened in the page.
      location.href = at("/village#agent=errored");
      await vi.waitFor(() => expect(selected()).toBe("errored"), slow);
      row("waiting").click();
      await vi.waitFor(() => expect(selected()).toBe("waiting"));
      reloaded = address();

      // Back and Forward past the village keep its agent.
      await app.navigate({ to: "/settings/general" });
      await vi.waitFor(() => expect(canvas()).toBeNull(), slow);
      history.back();
      await vi.waitFor(() => expect(selected()).toBe("waiting"), slow);
      expect(address()).toBe(reloaded);
      history.forward();
      await vi.waitFor(() => expect(canvas()).toBeNull(), slow);
      expect(usePanelStore.getState().selectedId).toBe("waiting");
    }
    {
      await using _app = await open(reloaded);
      await vi.waitFor(() => expect(selected()).toBe("waiting"), slow);
    }
  });

  it("[parity:E6] finding M112: the browser panel is as it was after Settings or a chat", async () => {
    localStorage.clear();
    const chat = threadWithHistory("beside-the-village", 1);
    using _server = engine([chat]);
    await using app = await open(at("/village"));
    await listed();
    const tabs = () =>
      [...document.querySelectorAll<HTMLIFrameElement>("aside [data-browser-page] iframe")].map(
        (frame) => (frame.checkVisibility() ? "*" : "") + new URL(frame.src).search,
      );
    for (const name of ["one", "two"])
      window.vaBrowser!.open(location.origin + "/favicon.ico?" + name);
    await vi.waitFor(() => expect(tabs()).toEqual(["?one", "*?two"]));
    const pages = [
      () => app.navigate({ to: "/settings/general" }),
      () =>
        app.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: ENVIRONMENT_ID, threadId: chat.id },
        }),
    ];
    for (const visit of pages) {
      await visit();
      await vi.waitFor(() => expect(canvas()).toBeNull(), slow);
      expect(tabs()).toEqual([]);
      await app.navigate({ to: "/village" });
      await vi.waitFor(() => expect(tabs()).toEqual(["?one", "*?two"]), slow);
    }
  });

  it("[parity:D13] a restart of the app selects the last agent, until it is let go", async () => {
    localStorage.clear();
    using _server = engine();
    {
      await using _app = await open(at("/village"));
      await listed();
      row("waiting").click();
      await vi.waitFor(() => expect(selected()).toBe("waiting"));
    }
    {
      // The desktop app always starts without an address; a browser tab keeps its own.
      await using _app = await open("/");
      await listed();
      if (kind === "desktop") {
        await vi.waitFor(() => expect(selected()).toBe("waiting"), slow);
        expect(address()).toBe(at("/village#agent=waiting"));
        await userEvent.keyboard("{Escape}");
      }
      await vi.waitFor(() => expect(selected()).toBeUndefined());
      expect(address()).toBe(at("/village"));
    }
    {
      await using _app = await open("/");
      await listed();
      expect(selected()).toBeUndefined();
    }
  });

  it.each(["first", "again", "full panel"])(
    "[parity:D13] a notification or the palette on another page flies to its agent, %s",
    async (visit) => {
      localStorage.clear();
      using _server = engine();
      await using app = await open(at("/settings/general"));
      if (visit === "full panel") usePanelStore.getState().setPanelMode("full");
      if (visit === "again") {
        await app.navigate({ to: "/village" });
        await listed();
        row("waiting").click();
        await vi.waitFor(() => expect(selected()).toBe("waiting"));
        await app.navigate({ to: "/settings/general" });
        await vi.waitFor(() => expect(canvas()).toBeNull(), slow);
      }
      await goToAgent(app.navigate, "waiting");
      await vi.waitFor(() => expect(selected()).toBe("waiting"), slow);
      await vi.waitFor(() => {
        const town = (canvas() as Canvas).describe();
        expect(town.selected).toBe("waiting");
        expect(town.camera.z).toBe(2);
        expect(usePanelStore.getState().panelMode).toBe("docked");
      }, slow);
    },
  );

  it("[parity:D13] forgets the flight when the page is left before its village is drawn", async () => {
    localStorage.clear();
    using server = engine();
    await using app = await open(at("/settings/general"));
    server.hold = Promise.withResolvers<void>();
    await goToAgent(app.navigate, "waiting");
    await vi.waitFor(() => expect(selected()).toBe("waiting"), slow);
    expect((canvas() as Canvas).describe).toBeUndefined();
    await app.navigate({ to: "/settings/general" });
    await vi.waitFor(() => expect(canvas()).toBeNull(), slow);
    server.hold.resolve();
    server.hold = undefined;

    await app.navigate({ to: "/village" });
    await vi.waitFor(() => expect((canvas() as Canvas).describe().selected).toBe("waiting"), slow);
    await settled(canvas() as Canvas);
    expect((canvas() as Canvas).describe().camera.z).toBeLessThan(1);
  });

  it("[parity:C18] a world link is read, and dropped without touching the rest", () => {
    const before = address();
    history.replaceState(null, "", at("/village?world=moon&x=1#agent=waiting"));
    expect(readWorldLink()).toBe("moon");
    clearWorldLink();
    expect(readWorldLink()).toBeNull();
    expect(address()).toBe(at("/village?x=1#agent=waiting"));
    history.replaceState(null, "", before);
  });
});
