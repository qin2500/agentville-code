import { useEffect, useRef, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { T } from "gt-react";
import { Card, idOf, title, useMail } from "./Card";
import { destination, verdict } from "./mail";
import { GatewaySettings } from "./Settings";
export default function Gateway() {
  const mail = useMail();
  const [collapsed, collapse] = useState(false);
  const [settings, showSettings] = useState(false);
  const [done, setDone] = useState<string[]>([]);
  const previous = useRef<Set<string> | null>(null);
  const requested = useRef(false);
  const items = useMemo(() => (mail ? [...mail.awaiting, ...mail.outbox] : []), [mail]);
  useEffect(() => {
    if (!mail) return;
    const ids = new Set(items.map(idOf));
    const before = previous.current;
    previous.current = ids;
    setDone((old) => (old.some((id) => !ids.has(id)) ? old.filter((id) => ids.has(id)) : old));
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
              ? destination(item) +
                (item.autoAt ? " · sends by itself in a few seconds unless you hold it" : "")
              : verdict(item);
          const alert = new Notification(
            "id" in item ? `${item.agentName} wants to send` : title(item),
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
  }, [mail, items]);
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
          <section
            id="gw-popup"
            aria-label="Gateway"
            className="fixed right-3 bottom-3 z-50 max-h-[80vh] max-w-[calc(100vw-24px)] overflow-auto overscroll-contain rounded-xl border bg-popover text-sm text-popover-foreground shadow-xl wrap-anywhere"
          >
            {count > 0 && collapsed && (
              <button type="button" className="px-4 py-2" onClick={() => collapse(false)}>
                ✉ {count} waiting
              </button>
            )}
            <div hidden={!!count && collapsed} className="w-95 max-w-full">
              <header className="sticky top-0 flex justify-between bg-muted px-3 py-2">
                <strong>{mail.name}</strong>
                <button
                  type="button"
                  onClick={() => (count ? collapse(true) : showSettings(false))}
                >
                  {count ? <T>Minimise</T> : <T>Close</T>}
                </button>
              </header>
              {pending.map((item) => (
                <Card
                  key={idOf(item)}
                  item={item}
                  agents={mail.agents}
                  active={!collapsed}
                  onDone={() => setDone((old) => [...old, idOf(item)])}
                />
              ))}
              {!count && settings && <GatewaySettings />}
            </div>
          </section>,
          document.body,
        )}
    </>
  );
}
