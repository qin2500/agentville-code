import { useStableCallback } from "../../hooks/useStableCallback";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { EnvironmentId } from "@t3tools/contracts";
import { usePreviewWebviewConfig } from "../../browser/previewWebviewConfigState";
import { isElectron } from "../../env";
import { observeResize } from "../../lib/observeResize";
import { ensureLocalApi } from "../../localApi";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { usePanelStore } from "../panel/panelStore";
import { MIN_BROWSER_W, MIN_LIST_W, MIN_VILLAGE_W } from "../shell/room";
import { WidthGrip } from "../shell/WidthGrip";
import { usePeekStore } from "../village/peekStore";
import { villageStore } from "../village/store";
import { AddressRefused } from "./AddressRefused";
import { LiveView, type LiveTab } from "./LiveView";
import { LoadFailed, type LoadFailure } from "./LoadFailed";
import { normalizeUrl, webUrl } from "./model";
import { client } from "./transport";

declare global {
  interface Window {
    vaBrowser?: { open: (url: string, options?: { from?: string }) => boolean };
  }
}

interface Page {
  id: string;
  url: string;
  title: string;
  /** Titled after the agent that opened it, until it goes to another address. */
  named: boolean;
  /** The agent that opened it, whose next page comes here too. */
  agent: string | null;
}

/** What the address row needs from a page; the iframe and the desktop view move differently. */
interface Controls {
  readonly back: (() => void) | null;
  readonly forward: (() => void) | null;
  readonly reload: () => void;
  readonly go: (url: string) => void;
}

function AddressBar({ url, controls }: { url: string; controls: Controls }) {
  const gt = useGT();
  const [invalid, setInvalid] = useState(false);
  return (
    <>
      <form
        className="flex items-center gap-2 border-b p-2"
        onSubmit={(e) => {
          e.preventDefault();
          const next = normalizeUrl(String(new FormData(e.currentTarget).get("address")));
          setInvalid(!next);
          if (next) controls.go(next);
        }}
      >
        <button
          type="button"
          disabled={!controls.back}
          aria-label={gt`Back`}
          onClick={() => controls.back?.()}
        >
          ←
        </button>
        <button
          type="button"
          disabled={!controls.forward}
          aria-label={gt`Forward`}
          onClick={() => controls.forward?.()}
        >
          →
        </button>
        <button type="button" aria-label={gt`Reload`} onClick={() => controls.reload()}>
          ↻
        </button>
        <input
          key={url}
          name="address"
          className="min-w-0 flex-1 rounded bg-muted px-2 py-1"
          aria-label={gt`Address or search`}
          aria-invalid={invalid}
          placeholder={gt`Address or search`}
          defaultValue={url}
        />
        <button type="submit">
          <T>Go</T>
        </button>
      </form>
      {invalid && <AddressRefused />}
    </>
  );
}

interface Change {
  readonly url?: string;
  readonly title?: string;
  /** The person typed an address or went into the page: from now on the tab is theirs. */
  readonly used?: boolean;
}

type Visit = (url: string) => void;

interface PageProps {
  readonly tab: Page;
  readonly update: (change: Change) => void;
  /** Gets the way to open an address in this tab from outside it. */
  readonly register: (id: string, visit: Visit | null) => void;
}

/** What the panel and a page need of each other, in the app and on the web alike. */
function usePage({ tab, update, register }: PageProps, page: () => Element | null, visit: Visit) {
  const { id } = tab;
  const latest = useStableCallback(visit);
  const look = useStableCallback(() => {
    if (page() && page() === document.activeElement) update({ used: true });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the page keeps its own history, and an agent's next page has to go through it
  useLayoutEffect(() => {
    register(id, latest);
    return () => register(id, null);
  }, [id, latest, register]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a page tells nobody that the keyboard went into it; only the window losing it does
  useEffect(() => {
    window.addEventListener("blur", look);
    return () => window.removeEventListener("blur", look);
  }, [look]);
}

const ERR_ABORTED = -3;

/** The desktop view keeps its own history, so back, forward and reload keep the page's state. */
interface DesktopView extends HTMLElement {
  readonly loadURL: (url: string) => Promise<void>;
  readonly canGoBack: () => boolean;
  readonly canGoForward: () => boolean;
  readonly goBack: () => void;
  readonly goForward: () => void;
  readonly reload: () => void;
}

function DesktopPage(props: PageProps) {
  const environmentId = usePrimaryEnvironmentId();
  if (!environmentId) return null;
  return <ConfiguredPage {...props} environmentId={environmentId} />;
}

function ConfiguredPage({
  environmentId,
  ...props
}: PageProps & { readonly environmentId: EnvironmentId }) {
  // Its own profile, which the desktop shell holds to the legacy browser's permissions.
  const config = usePreviewWebviewConfig(environmentId, "agentville");
  return <DesktopTab {...props} config={config} />;
}

export function DesktopTab({
  config,
  ...props
}: PageProps & { readonly config: ReturnType<typeof usePreviewWebviewConfig> }) {
  const { tab, update } = props;
  // The first address only: writing `src` again would load the page a second time.
  const [first, setFirst] = useState(tab.url);
  const [view, setView] = useState<DesktopView | null>(null);
  const [can, setCan] = useState({ back: false, forward: false });
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<LoadFailure | null>(null);
  const onUpdate = useStableCallback(update);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Electron emits navigation outside React.
  useEffect(() => {
    if (!view) return;
    const events = new AbortController();
    function at(url: string) {
      setCan({ back: view!.canGoBack(), forward: view!.canGoForward() });
      if (webUrl(url)) onUpdate({ url });
    }
    // Only a page that did load: Electron doesn't send this for one that failed.
    function navigate(event: Event) {
      const detail = event as Event & { url: string; isMainFrame?: boolean };
      if (detail.isMainFrame === false) return;
      setFailure(null);
      at(detail.url);
    }
    function failed(event: Event) {
      const detail = event as Event & {
        errorCode: number;
        errorDescription: string;
        validatedURL: string;
        isMainFrame: boolean;
      };
      // Broken off by the next load, or it became a download: what was there stays.
      if (!detail.isMainFrame || detail.errorCode === ERR_ABORTED) return;
      setFailure((last) => ({
        url: detail.validatedURL,
        code: detail.errorCode,
        name: detail.errorDescription,
        count: (last?.count ?? 0) + 1,
      }));
      at(detail.validatedURL);
    }
    function named(event: Event) {
      const { title } = event as Event & { title?: string };
      if (title) onUpdate({ title });
    }
    const options = { signal: events.signal };
    view.addEventListener("did-start-loading", () => setLoading(true), options);
    view.addEventListener("did-stop-loading", () => setLoading(false), options);
    view.addEventListener("did-fail-load", failed, options);
    view.addEventListener("did-navigate", navigate, options);
    view.addEventListener("did-navigate-in-page", navigate, options);
    view.addEventListener("page-title-updated", named, options);
    return () => events.abort();
  }, [view, onUpdate]);
  function load(url: string) {
    try {
      void view!.loadURL(url).catch(() => {});
    } catch {
      // Not ready yet, which Electron says by throwing: a new view starts with this address.
      setFirst(url);
    }
  }
  usePage(props, () => view, load);
  return (
    <>
      <AddressBar
        url={tab.url}
        controls={{
          back: can.back ? () => view?.goBack() : null,
          forward: can.forward ? () => view?.goForward() : null,
          reload: () => view?.reload(),
          go: (url) => {
            update({ used: true });
            if (first) return load(url);
            setFirst(url);
            update({ url });
          },
        }}
      />
      {!config && <T>Loading browser…</T>}
      {config && first && (
        <div className="relative flex min-h-0 flex-1">
          <webview
            key={first}
            ref={setView as (element: HTMLElement | null) => void}
            className="min-h-0 flex-1"
            partition={config.partition}
            webpreferences={config.webPreferences}
            {...(config.preloadUrl ? { preload: config.preloadUrl } : {})}
            src={first}
            inert={!!failure}
          />
          {failure && (
            <LoadFailed failure={failure} loading={loading} onRetry={() => view?.reload()} />
          )}
        </div>
      )}
    </>
  );
}

function WebPage(props: PageProps) {
  const { tab, update } = props;
  const [history, setHistory] = useState(tab.url ? [tab.url] : []);
  const [index, setIndex] = useState(tab.url ? 0 : -1);
  const [generation, reload] = useState(0);
  function move(i: number) {
    setIndex(i);
    update({ url: history[i]! });
  }
  function go(url: string) {
    setHistory([...history.slice(0, index + 1), url]);
    setIndex(index + 1);
    update({ url });
  }
  const frame = useRef<HTMLIFrameElement>(null);
  usePage(
    props,
    () => frame.current,
    (url) => (url === tab.url ? reload(generation + 1) : go(url)),
  );
  return (
    <>
      <AddressBar
        url={tab.url}
        controls={{
          back: index > 0 ? () => move(index - 1) : null,
          forward: index < history.length - 1 ? () => move(index + 1) : null,
          reload: () => reload(generation + 1),
          go: (url) => {
            update({ used: true });
            if (url !== tab.url) go(url);
          },
        }}
      />
      {tab.url && (
        <iframe
          ref={frame}
          key={generation}
          className="min-h-0 flex-1 bg-white"
          title={tab.title}
          sandbox="allow-scripts allow-forms"
          referrerPolicy="no-referrer"
          src={tab.url}
        />
      )}
    </>
  );
}

function changed(page: Page, { url, title, used }: Change): Page {
  if (used) return page.agent ? { ...page, agent: null } : page;
  if (url && url !== page.url) return { ...page, url, title: new URL(url).host, named: false };
  return title && !page.named ? { ...page, title } : page;
}

const PageView = isElectron ? DesktopPage : WebPage;

function subscribeVisibility(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

const WIDTH_KEY = "agentville.browser.width";
const EXPANDED_KEY = "agentville.browser.expanded";
const DEFAULT_WIDTH = 520;

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Still works for this visit. */
  }
}

function recall(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** The keyboard is in the list, or in a menu or form opened from it. */
const listInUse = () =>
  document.activeElement?.closest("#panel, dialog[data-av-menu]") instanceof Element;

/** Somebody works in the panel: what an agent opens leaves the view and the keyboard alone. */
const panelInUse = () =>
  document.activeElement?.matches(
    "aside[data-browser-expanded] :is(input:read-write, iframe, webview, img[data-control=true])",
  ) === true;

/** Agents' requests already opened. Kept across mounts: the store may still hold an old snapshot. */
const handled = new Set<string>();

export function BrowserPanel({ covered }: { covered: boolean }) {
  const gt = useGT();
  const visible = useSyncExternalStore(subscribeVisibility, () => !document.hidden);
  const { snapshot } = useSyncExternalStore(villageStore.subscribe, villageStore.getState);
  const [pages, setPages] = useState<Page[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [selected, select] = useState("");
  // "waiting": an agent opened a page while someone was using the list that would give way to it.
  const [state, setState] = useState<"closed" | "waiting" | "open">("closed");
  const shown = state === "open";
  const show = (on: boolean) => setState(on ? "open" : "closed");
  const [expanded, setExpanded] = useState(() => recall(EXPANDED_KEY) === "1");
  const [width, setWidth] = useState(() => Number(recall(WIDTH_KEY)) || DEFAULT_WIDTH);
  const [ackError, setAckError] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const [top, setTop] = useState(44);
  // The width the panel and the village share: the window without the app's sidebar.
  const [room, setRoom] = useState(() => window.innerWidth);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The top bar wraps to more rows by itself; the panel starts below it.
  useEffect(() => {
    const bar = toggle.current?.closest("header");
    if (!bar) return;
    return observeResize(bar, () => {
      setTop(bar.getBoundingClientRect().bottom);
      setRoom(bar.clientWidth);
    });
  }, []);
  // Too narrow for the panel, the list and the village at once: the list keeps its 40 px rail, or
  // the peek becomes a sheet, until this panel closes or the window grows.
  const tight = room < MIN_BROWSER_W + MIN_LIST_W + MIN_VILLAGE_W;
  const mode = usePanelStore((s) => s.panelMode);
  const peek = usePeekStore((s) => s.open);
  const takesList = expanded || (tight && mode === "docked");
  const live: LiveTab[] = (snapshot?.browsers ?? []).flatMap((b) =>
    b.tabs.map((t) => ({
      ...t,
      id: b.id + ":" + t.targetId,
      browser: b.id,
      title: b.agentName + ": " + (t.title || t.url),
    })),
  );
  const tabs = [...pages, ...live.filter((t) => !dismissed.includes(t.id))];
  const active = tabs.find((t) => t.id === selected) ?? tabs[0];

  const strip = useRef<HTMLDivElement>(null);
  const activeId = active?.id;
  // Hidden, the pages stay mounted: a tab switch or collapse must not reload them or lose history.
  const showing = shown && !covered;
  const mounted = showing || pages.length > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the tab that is shown in the row, also as titles arrive and the panel gets narrower
  useEffect(() => {
    const row = strip.current;
    const all = row?.firstElementChild;
    const tab = all?.querySelector("[aria-pressed=true]")?.parentElement;
    if (!shown || !mounted || !activeId || !row || !tab) return;
    // Whoever scrolls it away is looking for another tab, and isn't pulled back.
    let inSight = true;
    let widths = "";
    const measure = () => `${row.clientWidth} ${all.clientWidth}`;
    const keep = () => {
      widths = measure();
      if (inSight) tab.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    const scrolled = () => {
      // A width that `keep` has yet to see says nothing about what the person did.
      if (measure() !== widths) return;
      const [view, at] = [row.getBoundingClientRect(), tab.getBoundingClientRect()];
      inSight = at.left > view.left - 1 && at.right < view.right + 1;
    };
    keep();
    row.addEventListener("scroll", scrolled);
    const stop = observeResize([row, all], keep);
    return () => {
      row.removeEventListener("scroll", scrolled);
      stop();
    };
  }, [shown, mounted, activeId]);

  const nextId = useRef(0);
  const visits = useRef(new Map<string, Visit>());
  const register = useStableCallback((id: string, visit: Visit | null) => {
    if (visit) visits.current.set(id, visit);
    else visits.current.delete(id);
  });
  /** `from`: the agent that asked for it, and the tab it already has. */
  const open = useStableCallback(
    (url: string, from?: { agent: string | null; own?: Page | undefined }) => {
      const { agent = null, own } = from ?? {};
      const busy = !!from && panelInUse();
      let id = "page-" + nextId.current++;
      if (own && !(busy && own === active)) {
        id = own.id;
        visits.current.get(id)?.(url);
        setPages((old) =>
          old.map((t) => (t.id === id ? { ...t, url, title: own.agent!, named: true } : t)),
        );
      } else {
        const title = agent ?? (url ? new URL(url).host : gt`New tab`);
        setPages((old) => [...old, { id, url, title, named: !!agent, agent }]);
      }
      // Said out loud: without a choice the first tab is shown, and that may now be another one.
      select(busy && active ? active.id : id);
      const next = from && takesList && listInUse() ? "waiting" : "open";
      setState((old) => (old === "open" ? old : next));
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Terminal links and village anchors enter the same panel.
  useEffect(() => {
    const bridge = {
      open: (url: string) => {
        if (!webUrl(url)) return false;
        open(url);
        return true;
      },
    };
    window.vaBrowser = bridge;
    function click(event: MouseEvent) {
      const link = event.target instanceof Element && event.target.closest("a[href]");
      if (
        !(link instanceof HTMLAnchorElement) ||
        event.defaultPrevented ||
        event.button !== 0 ||
        link.hasAttribute("download") ||
        link.hasAttribute("data-external")
      )
        return;
      const href = link.getAttribute("href") ?? "";
      if (bridge.open(href)) {
        event.preventDefault();
        event.stopPropagation();
        // A modal would stay over the page it opened: leave it, as Esc does.
        link.closest("dialog")?.requestClose();
      }
    }
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("click", click, true);
      if (window.vaBrowser === bridge) delete window.vaBrowser;
    };
  }, [open]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Consume each engine request once across repeated snapshots.
  useEffect(() => {
    if (!visible || !snapshot) return;
    const requests = snapshot.browserOpen ?? [];
    for (const id of handled) if (!requests.some((item) => item.id === id)) handled.delete(id);
    const agents = new Set<string>();
    // The engine lists the newest first.
    for (const item of [...requests].reverse()) {
      if (handled.has(item.id) || !webUrl(item.url)) continue;
      const agent = item.agentName || null;
      // An agent's next page goes into the tab of the one before, which has to be there first.
      if (agent && agents.has(agent)) continue;
      if (agent) agents.add(agent);
      handled.add(item.id);
      const own = agent ? pages.find((page) => page.agent === agent) : undefined;
      open(item.url, { agent, own });
      void client
        .post("browser/open/ack", { id: item.id }, Schema.Struct({ ok: Schema.Boolean }))
        .catch(() => setAckError(true));
    }
  }, [snapshot, visible, open, pages]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A waiting page opens once the keyboard has left the list.
  useEffect(() => {
    if (state !== "waiting") return;
    const look = () => {
      // On the panel's own button, the person is about to open it themselves.
      const { activeElement } = document;
      if (takesList && (listInUse() || activeElement === toggle.current)) return;
      setState("open");
    };
    // Between leaving one element and reaching the next, the focus is nowhere.
    let timer = window.setTimeout(look);
    const moved = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(look);
    };
    document.addEventListener("focusin", moved);
    document.addEventListener("focusout", moved);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusin", moved);
      document.removeEventListener("focusout", moved);
    };
  }, [state, takesList]);

  function close(id: string) {
    if (live.some((t) => t.id === id)) setDismissed((old) => [...old, id]);
    else setPages((old) => old.filter((t) => t.id !== id));
    if (tabs.length === 1) hide();
  }
  function hide() {
    show(false);
    toggle.current?.focus();
  }
  const both = !tight && (mode === "docked" || (mode === "full" && peek));
  // Agentville's limits: at most 60%, and the village keeps 360 px where the window allows.
  const rest = both ? MIN_LIST_W + MIN_VILLAGE_W : 40 + 360;
  const widest = Math.round(Math.max(MIN_BROWSER_W, Math.min(room * 0.6, room - rest)));
  const within = (to: number) => Math.round(Math.max(MIN_BROWSER_W, Math.min(to, widest)));
  const docked = within(width);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The agent panel is another tree; it shows its rail while this holds.
  useLayoutEffect(() => {
    if (!showing || !tight) return;
    usePanelStore.setState({ makeRoom: () => setState("closed") });
    return () => usePanelStore.setState({ makeRoom: null });
  }, [showing, tight]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The village page beside the panel makes room for it, as in Agentville.
  useLayoutEffect(() => {
    const page = toggle.current?.closest("main");
    if (!page || !showing) return;
    page.style.setProperty("--browser-w", docked + "px");
    return () => void page.style.removeProperty("--browser-w");
  }, [showing, docked]);
  return (
    <>
      <button
        ref={toggle}
        aria-expanded={shown}
        data-agentville-open="browser"
        onClick={() => {
          if (!shown && !tabs.length) open("");
          else show(!shown);
        }}
      >
        <T>Browser</T>
        {tabs.length > 0 && ` (${tabs.length})`}
      </button>
      {mounted && (
        <aside
          hidden={!showing}
          data-browser-expanded={showing && expanded}
          aria-label={gt`Browser`}
          className="fixed right-0 bottom-0 z-40 flex max-w-full flex-col border-l bg-background text-sm shadow-xl [&_button]:rounded [&_button]:px-2 [&_button:hover]:bg-muted [&_button:disabled]:opacity-40"
          style={{
            top,
            width: expanded ? "100%" : docked,
          }}
        >
          {!expanded && (
            <WidthGrip
              label={gt`Resize browser`}
              width={docked}
              min={MIN_BROWSER_W}
              max={widest}
              initial={DEFAULT_WIDTH}
              resize={(to, persist) => {
                setWidth(within(to));
                if (persist) remember(WIDTH_KEY, String(within(to)));
              }}
            />
          )}
          <div className="flex items-center gap-1 border-b p-1">
            <div ref={strip} className="@container min-w-0 flex-1 overflow-x-auto">
              <div className="flex w-max">
                {tabs.map((t) => (
                  // Never wider than the row, or its end and its start couldn't both be in view.
                  <div key={t.id} className="flex max-w-[100cqw] shrink-0">
                    <button
                      className="max-w-40 min-w-0 truncate aria-pressed:bg-muted"
                      aria-label={t.title}
                      aria-pressed={active === t}
                      onClick={() => select(t.id)}
                    >
                      {t.title}
                    </button>
                    <button aria-label={gt`Close tab`} onClick={() => close(t.id)}>
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <button aria-label={gt`New tab`} onClick={() => open("")}>
              +
            </button>
            {active && webUrl(active.url) && (
              <button
                aria-label={gt`Open in default browser`}
                onClick={() => void ensureLocalApi().shell.openExternal(active.url)}
              >
                ↗
              </button>
            )}
            <button
              aria-label={gt`Expand browser`}
              aria-pressed={expanded}
              onClick={() => {
                setExpanded(!expanded);
                remember(EXPANDED_KEY, expanded ? "" : "1");
              }}
            >
              ⤢
            </button>
            <button aria-label={gt`Collapse browser`} onClick={hide}>
              −
            </button>
            <button
              aria-label={gt`Close browser`}
              onClick={() => {
                setPages([]);
                hide();
              }}
            >
              ×
            </button>
          </div>
          {ackError && (
            <p role="alert">
              <T>Could not acknowledge browser request.</T>
            </p>
          )}
          {pages.map((page) => (
            <div
              key={page.id}
              hidden={page !== active}
              data-browser-page=""
              className="flex min-h-0 flex-1 flex-col"
            >
              <PageView
                tab={page}
                register={register}
                update={(change) =>
                  setPages((old) => old.map((t) => (t.id === page.id ? changed(t, change) : t)))
                }
              />
            </div>
          ))}
          {/* An agent's live picture streams only while someone can see it. */}
          {showing && visible && active && "browser" in active && (
            <LiveView key={active.id} tab={active as LiveTab} />
          )}
        </aside>
      )}
    </>
  );
}
