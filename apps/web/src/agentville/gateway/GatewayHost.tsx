/**
 * The gateway's pop-up and notifications. An outgoing message sends itself after a few seconds
 * wherever the person is, so the app draws this once, outside its pages: see AgentvilleHost.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { msg, T, useGT, useMessages } from "gt-react";
import { villageStore } from "../village/store";
import { Card } from "./Card";
import { useHoverPause } from "./hoverPause";
import { destination, title, verdict, type Item, type Mail } from "./mail";
import { idOf, itemsOf, mailOf, useMail, usePopup, useWaiting } from "./popup";
import { GatewaySettings } from "./Settings";
import { leaveFullScreenMedia, TopLayer, useUnfold } from "./TopLayer";

const collapse = (collapsed: boolean) => usePopup.setState({ collapsed });

/** Its own component, so that a pop-up that goes away also ends its hover pause. */
function Popup({
  label,
  items,
  children,
}: {
  label: string;
  items: readonly Item[];
  children: (pause: ReturnType<typeof useHoverPause>) => ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const pause = useHoverPause(root, items);
  return (
    <section
      ref={root}
      id="gw-popup"
      aria-label={label}
      className="max-h-[80vh] max-w-[calc(100vw-24px)] overflow-auto overscroll-contain rounded-xl border bg-popover text-sm text-popover-foreground shadow-xl wrap-anywhere"
    >
      {children(pause)}
    </section>
  );
}

export function GatewayHost() {
  const m = useMessages();
  const mail = useMail();
  const waiting = useWaiting(mail);
  const settings = usePopup((state) => state.settings);
  const previous = useRef<Set<string> | null>(null);
  const requested = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the engine store: a new message opens the pop-up and notifies
  useEffect(() => {
    function arrive() {
      const { snapshot } = villageStore.getState();
      if (!snapshot) return;
      const mail = mailOf(snapshot);
      if (!mail || mail === "unreadable") {
        // An engine that has just started answers before it knows its gateway: what follows is new.
        previous.current = previous.current ?? new Set();
        return;
      }
      const items = itemsOf(mail);
      const ids = new Set(items.map(idOf));
      const before = previous.current;
      previous.current = ids;
      if (!items.some((item) => !before?.has(idOf(item)))) return;
      leaveFullScreenMedia();
      let seen = new Set<string>();
      try {
        seen = new Set(JSON.parse(localStorage.getItem("va.gwSeen") ?? "[]"));
      } catch {
        /* Private browsing */
      }
      for (const item of items) {
        const id = idOf(item);
        if (before?.has(id)) continue;
        usePopup.setState({ collapsed: false, settings: false });
        // Told by this window or another. A window that opens onto a message tells nothing, and
        // leaves it to one that was there before: that one may be the only one out of sight.
        if (!before || seen.has(id) || typeof Notification === "undefined") continue;
        try {
          if (Notification.permission === "default" && !requested.current) {
            requested.current = true;
            void Notification.requestPermission().catch(() => {});
          } else if (Notification.permission === "granted") {
            const detail =
              "id" in item
                ? destination(item, m) +
                  (item.autoAt
                    ? ` · ${m(msg("sends by itself in a few seconds unless you hold it"))}`
                    : "")
                : verdict(item, m);
            const alert = new Notification(
              "id" in item
                ? m(msg`${{ agent: String(item.agentName) }} wants to send`)
                : title(item, m),
              { body: `${item.subject ?? ""} · ${detail}`, tag: "va-gw:" + id },
            );
            seen.add(id);
            alert.onclick = () => {
              window.focus();
              void window.desktopBridge?.revealWindow().catch(() => undefined);
              collapse(false);
            };
          }
        } catch {
          /* Desktop notifications are optional. */
        }
      }
      try {
        localStorage.setItem("va.gwSeen", JSON.stringify([...seen].slice(-300)));
      } catch {
        /* Private browsing */
      }
    }
    const unsubscribe = villageStore.subscribe(arrive);
    queueMicrotask(arrive);
    return unsubscribe;
  }, [m]);
  if (mail === "unreadable") {
    return (
      <TopLayer>
        <p
          role="alert"
          className="w-80 rounded-xl border bg-popover p-3 text-sm text-destructive-foreground"
        >
          <T>
            Agentville can't show the messages waiting for you. An outgoing one may still send by
            itself.
          </T>
        </p>
      </TopLayer>
    );
  }
  if (!mail || !(waiting.length || settings)) return null;
  return (
    <TopLayer>
      <Mailbox mail={mail} waiting={waiting} />
    </TopLayer>
  );
}

function Mailbox({ mail, waiting }: { mail: typeof Mail.Type; waiting: readonly Item[] }) {
  const gt = useGT();
  const { collapsed, settings } = usePopup();
  const unfold = useUnfold();
  const pill = useRef<HTMLButtonElement>(null);
  const minimise = useRef<HTMLButtonElement>(null);
  const count = waiting.length;
  /** All of it, also where that covers a dialog. */
  function show() {
    flushSync(() => collapse(false));
    unfold();
    minimise.current?.focus();
  }
  return (
    <Popup label={gt`Gateway`} items={waiting}>
      {(pause) => (
        <>
          {count > 0 && collapsed && (
            <button ref={pill} type="button" data-minimised="" className="px-4 py-2" onClick={show}>
              ✉ {gt`${{ count }} waiting`}
            </button>
          )}
          <div hidden={!!count && collapsed} className="w-95 max-w-full in-data-folded:w-48">
            {/* Folded, its buttons are on the side of the window's edge: that is where a dialog ends. */}
            <header className="sticky top-0 flex justify-between gap-2 bg-muted px-3 py-2 in-data-folded:in-data-left:flex-row-reverse">
              <strong>{mail.name}</strong>
              <button
                type="button"
                data-unfold=""
                className="hidden in-data-folded:block"
                onClick={show}
              >
                <T>Show</T>
              </button>
              <button
                ref={minimise}
                type="button"
                className="in-data-folded:hidden"
                onClick={({ detail }) => {
                  // The second click of a double click on "Show", which was here.
                  if (detail > 1) return;
                  if (!count) return usePopup.setState({ settings: false });
                  flushSync(() => collapse(true));
                  pill.current?.focus();
                }}
              >
                {count ? <T>Minimise</T> : <T>Close</T>}
              </button>
            </header>
            {waiting.map((item) => (
              <Card
                key={idOf(item)}
                item={pause.shown(item)}
                left={pause.left(item)}
                agents={mail.agents}
                active={!collapsed}
                onDone={() =>
                  usePopup.setState(({ decided }) => ({ decided: [...decided, idOf(item)] }))
                }
              />
            ))}
            {!count && settings && (
              <div className="in-data-folded:hidden">
                <GatewaySettings />
              </div>
            )}
          </div>
        </>
      )}
    </Popup>
  );
}
