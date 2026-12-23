import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { msg, T, useGT, useMessages } from "gt-react";
import { villageStore } from "../village/store";
import { Card, idOf, useMail } from "./Card";
import { destination, title, verdict, type Item } from "./mail";
import { useHoverPause } from "./hoverPause";
import { GatewaySettings } from "./Settings";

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
      className="fixed right-3 bottom-3 z-50 max-h-[80vh] max-w-[calc(100vw-24px)] overflow-auto overscroll-contain rounded-xl border bg-popover text-sm text-popover-foreground shadow-xl wrap-anywhere"
    >
      {children(pause)}
    </section>
  );
}

export default function Gateway() {
  const gt = useGT();
  const m = useMessages();
  const mail = useMail();
  const [collapsed, collapse] = useState(false);
  const [settings, showSettings] = useState(false);
  const [done, setDone] = useState<string[]>([]);
  const previous = useRef<Set<string> | null>(null);
  const requested = useRef(false);
  const pill = useRef<HTMLButtonElement>(null);
  const minimise = useRef<HTMLButtonElement>(null);
  const items: readonly Item[] = mail ? [...mail.awaiting, ...mail.outbox] : [];
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the engine store: a new message opens the pop-up and notifies
  useEffect(() => {
    function arrive() {
      const gateway = villageStore.getState().snapshot?.gateway as
        | { readonly awaiting?: readonly Item[]; readonly outbox?: readonly Item[] }
        | null
        | undefined;
      if (!gateway) return;
      const items = [...(gateway.awaiting ?? []), ...(gateway.outbox ?? [])];
      const ids = new Set(items.map(idOf));
      const before = previous.current;
      previous.current = ids;
      if (!items.some((item) => !before?.has(idOf(item)))) return;
      let seen = new Set<string>();
      try {
        seen = new Set(JSON.parse(localStorage.getItem("va.gwSeen") ?? "[]"));
      } catch {
        /* Private browsing */
      }
      for (const item of items) {
        const id = idOf(item);
        if (before?.has(id)) continue;
        collapse(false);
        showSettings(false);
        const known = seen.has(id);
        seen.add(id);
        if (!before || known || typeof Notification === "undefined") continue;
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
            alert.onclick = () => {
              window.focus();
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
  if (!mail) return null;
  const pending = items.filter((item) => !done.includes(idOf(item)));
  const count = pending.length;
  return (
    <>
      <button
        type="button"
        aria-expanded={count ? !collapsed : settings}
        aria-controls="gw-popup"
        onClick={() => (count ? collapse(!collapsed) : showSettings(!settings))}
      >
        ✉ <T>Messages</T> <b>{count}</b>
      </button>
      {(count > 0 || settings) &&
        createPortal(
          <Popup label={gt`Gateway`} items={pending}>
            {(pause) => (
              <>
                {count > 0 && collapsed && (
                  <button
                    ref={pill}
                    type="button"
                    className="px-4 py-2"
                    onClick={() => {
                      flushSync(() => collapse(false));
                      minimise.current?.focus();
                    }}
                  >
                    ✉ {gt`${{ count }} waiting`}
                  </button>
                )}
                <div hidden={!!count && collapsed} className="w-95 max-w-full">
                  <header className="sticky top-0 flex justify-between bg-muted px-3 py-2">
                    <strong>{mail.name}</strong>
                    <button
                      ref={minimise}
                      type="button"
                      onClick={() => {
                        if (!count) return showSettings(false);
                        flushSync(() => collapse(true));
                        pill.current?.focus();
                      }}
                    >
                      {count ? <T>Minimise</T> : <T>Close</T>}
                    </button>
                  </header>
                  {pending.map((item) => (
                    <Card
                      key={idOf(item)}
                      item={pause.shown(item)}
                      left={pause.left(item)}
                      agents={mail.agents}
                      active={!collapsed}
                      onDone={() => setDone((old) => [...old, idOf(item)])}
                    />
                  ))}
                  {!count && settings && <GatewaySettings />}
                </div>
              </>
            )}
          </Popup>,
          document.body,
        )}
    </>
  );
}
