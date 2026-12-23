import { useStableCallback } from "../../hooks/useStableCallback";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { EnvironmentId } from "@t3tools/contracts";
import { usePreviewWebviewConfig } from "../../browser/previewWebviewConfigState";
import { isElectron } from "../../env";
import { ensureLocalApi } from "../../localApi";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { villageStore } from "../village/store";
import { LiveView, type LiveTab } from "./LiveView";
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
}

function DesktopPage({
  environmentId,
  url,
  onNavigate,
}: {
  environmentId: EnvironmentId;
  url: string;
  onNavigate: (url: string) => void;
}) {
  // Its own profile, which the desktop shell holds to the legacy browser's permissions.
  const config = usePreviewWebviewConfig(environmentId, "agentville");
  const view = useRef<HTMLElementTagNameMap["webview"]>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Electron emits navigation outside React.
  useEffect(() => {
    const element = view.current;
    if (!config || !element) return;
    function navigate(event: Event) {
      const detail = event as Event & { url: string; isMainFrame?: boolean };
      if (detail.isMainFrame !== false && webUrl(detail.url)) onNavigate(detail.url);
    }
    element.addEventListener("did-navigate", navigate);
    element.addEventListener("did-navigate-in-page", navigate);
    return () => {
      element.removeEventListener("did-navigate", navigate);
      element.removeEventListener("did-navigate-in-page", navigate);
    };
  }, [config, onNavigate]);
  if (!config) return <T>Loading browser…</T>;
  return (
    <webview
      ref={view}
      className="min-h-0 flex-1"
      partition={config.partition}
      webpreferences={config.webPreferences}
      {...(config.preloadUrl ? { preload: config.preloadUrl } : {})}
      src={url}
    />
  );
}

function PageView({ tab, update }: { tab: Page; update: (url: string) => void }) {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const [history, setHistory] = useState(tab.url ? [tab.url] : []);
  const [index, setIndex] = useState(tab.url ? 0 : -1);
  const [generation, reload] = useState(0);
  const [invalid, setInvalid] = useState(false);
  function navigate(url: string) {
    if (url === tab.url) return;
    setHistory([...history.slice(0, index + 1), url]);
    setIndex(index + 1);
    update(url);
  }
  function move(i: number) {
    setIndex(i);
    const url = history[i]!;
    if (url) update(url);
  }
  return (
    <>
      <form
        className="flex items-center gap-2 border-b p-2"
        onSubmit={(e) => {
          e.preventDefault();
          const url = normalizeUrl(String(new FormData(e.currentTarget).get("address")));
          setInvalid(!url);
          if (url) navigate(url);
        }}
      >
        <button
          type="button"
          disabled={index <= 0}
          aria-label={gt`Back`}
          onClick={() => move(index - 1)}
        >
          ←
        </button>
        <button
          type="button"
          disabled={index >= history.length - 1}
          aria-label={gt`Forward`}
          onClick={() => move(index + 1)}
        >
          →
        </button>
        <button type="button" aria-label={gt`Reload`} onClick={() => reload(generation + 1)}>
          ↻
        </button>
        <input
          key={tab.url}
          name="address"
          className="min-w-0 flex-1 rounded bg-muted px-2 py-1"
          aria-label={gt`Address or search`}
          placeholder={gt`Address or search`}
          defaultValue={tab.url}
        />
        <button type="submit">
          <T>Go</T>
        </button>
      </form>
      {invalid && (
        <p role="alert" className="px-2 py-1">
          <T>Enter a web address or search term.</T>
        </p>
      )}
      {tab.url &&
        (isElectron ? (
          environmentId && (
            <DesktopPage
              key={generation}
              environmentId={environmentId}
              url={tab.url}
              onNavigate={navigate}
            />
          )
        ) : (
          <iframe
            key={generation}
            className="min-h-0 flex-1 bg-white"
            title={tab.title}
            sandbox="allow-scripts allow-forms"
            referrerPolicy="no-referrer"
            src={tab.url}
          />
        ))}
    </>
  );
}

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

export function BrowserPanel({ covered }: { covered: boolean }) {
  const gt = useGT();
  const visible = useSyncExternalStore(subscribeVisibility, () => !document.hidden);
  const { snapshot } = useSyncExternalStore(villageStore.subscribe, villageStore.getState);
  const [pages, setPages] = useState<Page[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [selected, select] = useState("");
  const [shown, show] = useState(false);
  const [expanded, setExpanded] = useState(() => recall(EXPANDED_KEY) === "1");
  const [width, setWidth] = useState(() => Number(recall(WIDTH_KEY)) || DEFAULT_WIDTH);
  const [ackError, setAckError] = useState(false);
  const handled = useRef(new Set<string>());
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

  const nextId = useRef(0);
  const open = useStableCallback((url: string, name?: string | null) => {
    const id = "page-" + nextId.current++;
    setPages((old) => [
      ...old,
      { id, url, title: name || (url ? new URL(url).host : gt`New tab`) },
    ]);
    select(id);
    show(true);
  });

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
    for (const id of handled.current)
      if (!requests.some((item) => item.id === id)) handled.current.delete(id);
    for (const item of [...requests].reverse()) {
      if (handled.current.has(item.id) || !webUrl(item.url)) continue;
      handled.current.add(item.id);
      open(item.url, item.agentName);
      void client
        .post("browser/open/ack", { id: item.id }, Schema.Struct({ ok: Schema.Boolean }))
        .catch(() => setAckError(true));
    }
  }, [snapshot, visible, open]);

  function close(id: string) {
    if (live.some((t) => t.id === id)) setDismissed((old) => [...old, id]);
    else setPages((old) => old.filter((t) => t.id !== id));
    if (tabs.length === 1) show(false);
  }
  return (
    <>
      <button
        aria-expanded={shown}
        onClick={() => {
          if (!shown && !tabs.length) open("");
          else show(!shown);
        }}
      >
        <T>Browser</T>
        {tabs.length > 0 && ` (${tabs.length})`}
      </button>
      {shown && visible && !covered && (
        <aside
          data-browser-expanded={expanded}
          aria-label={gt`Browser`}
          className="fixed right-0 bottom-0 z-40 flex max-w-full flex-col border-l bg-background text-sm shadow-xl [&_button]:rounded [&_button]:px-2 [&_button:hover]:bg-muted [&_button:disabled]:opacity-40"
          style={{
            top: expanded ? 0 : 44,
            width: expanded ? "100%" : `max(300px, min(${width}px, 60vw, 100vw - 360px))`,
          }}
        >
          {!expanded && (
            <input
              type="range"
              min={300}
              max={1400}
              value={width}
              aria-label={gt`Resize browser`}
              onChange={(e) => {
                setWidth(e.target.valueAsNumber);
                remember(WIDTH_KEY, e.target.value);
              }}
              className="h-1 w-full"
            />
          )}
          <div className="flex items-center gap-1 border-b p-1">
            <div className="flex min-w-0 flex-1 overflow-x-auto">
              {tabs.map((t) => (
                <div key={t.id} className="flex shrink-0">
                  <button
                    className="max-w-40 truncate aria-pressed:bg-muted"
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
            <button aria-label={gt`Collapse browser`} onClick={() => show(false)}>
              −
            </button>
            <button
              aria-label={gt`Close browser`}
              onClick={() => {
                setPages([]);
                show(false);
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
          {active &&
            ("browser" in active ? (
              <LiveView key={active.id} tab={active as LiveTab} />
            ) : (
              <PageView
                key={active.id}
                tab={active}
                update={(url) =>
                  setPages((old) =>
                    old.map((t) =>
                      t.id === active.id ? { ...t, url, title: new URL(url).host } : t,
                    ),
                  )
                }
              />
            ))}
        </aside>
      )}
    </>
  );
}
