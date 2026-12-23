import { useStableCallback } from "../../hooks/useStableCallback";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { AddressRefused } from "./AddressRefused";
import { mapPoint, normalizeUrl } from "./model";
import { observeResize } from "../../lib/observeResize";
import { relayUrl } from "./transport";

export interface LiveTab {
  id: string;
  browser: string;
  targetId: string;
  url: string;
  title: string;
}

function modifiers(e: MouseEvent | KeyboardEvent) {
  return (
    Number(e.altKey) |
    (Number(e.ctrlKey) << 1) |
    (Number(e.metaKey) << 2) |
    (Number(e.shiftKey) << 3)
  );
}

export function LiveView({ tab }: { tab: LiveTab }) {
  const gt = useGT();
  const frame = useRef<HTMLImageElement>(null);
  const socket = useRef<WebSocket | null>(null);
  const [control, setControl] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "closed">("loading");
  const [url, setUrl] = useState(tab.url);
  const [invalid, setInvalid] = useState(false);
  const { browser, targetId } = tab;

  const send = useStableCallback((message: object) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(message));
  });
  function toggle(on: boolean) {
    send({ type: "control", on });
    setControl(on);
    if (on) frame.current?.focus();
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The relay lives only as long as the visible tab.
  useEffect(() => {
    const image = frame.current!;
    const box = image.parentElement!;
    let stopped = false;
    let width = 0,
      height = 0;
    const events = new AbortController();
    const size = () => {
      send({
        type: "size",
        width: box.clientWidth * devicePixelRatio,
        height: box.clientHeight * devicePixelRatio,
      });
      fit();
    };
    function fit() {
      if (!image.naturalWidth) return;
      const scale = Math.min(
        box.clientWidth / image.naturalWidth,
        box.clientHeight / image.naturalHeight,
      );
      image.style.width = Math.floor(image.naturalWidth * scale) + "px";
      image.style.height = Math.floor(image.naturalHeight * scale) + "px";
    }
    const unobserve = observeResize(box, size);
    function stop() {
      stopped = true;
      unobserve();
      events.abort();
      socket.current?.close();
      socket.current = null;
    }
    function disconnected() {
      if (stopped) return;
      stop();
      setStatus("closed");
      setControl(false);
    }
    void relayUrl(browser, targetId)
      .then((address) => {
        if (stopped) return;
        const ws = new WebSocket(address);
        socket.current = ws;
        ws.onopen = size;
        ws.onclose = disconnected;
        ws.onmessage = (e) => {
          if (stopped) return;
          let msg;
          try {
            msg = JSON.parse(e.data);
          } catch {
            return disconnected();
          }
          if (msg?.type === "closed" || msg?.type === "error") return disconnected();
          if (msg?.type === "nav" && typeof msg.url === "string") setUrl(msg.url);
          if (
            msg?.type !== "frame" ||
            typeof msg.data !== "string" ||
            !(msg.meta?.deviceWidth > 0 && msg.meta.deviceHeight > 0)
          )
            return;
          width = msg.meta.deviceWidth;
          height = msg.meta.deviceHeight;
          image.src = "data:image/jpeg;base64," + msg.data;
        };
      })
      .catch(disconnected);
    const options = { signal: events.signal };
    image.addEventListener(
      "load",
      () => {
        fit();
        setStatus("ready");
      },
      options,
    );
    image.addEventListener("contextmenu", (e) => e.preventDefault(), options);
    function mouse(e: PointerEvent | WheelEvent) {
      if (image.dataset.control !== "true" || !width) return;
      e.preventDefault();
      if (e instanceof PointerEvent && e.type === "pointerdown") {
        image.focus();
        image.setPointerCapture(e.pointerId);
      }
      const click = e.type === "pointerdown" || e.type === "pointerup";
      const event = {
        pointerdown: "mousePressed",
        pointerup: "mouseReleased",
        pointermove: "mouseMoved",
        wheel: "mouseWheel",
      }[e.type];
      send({
        type: "mouse",
        event,
        ...mapPoint(e.clientX, e.clientY, image.getBoundingClientRect(), width, height),
        button: click ? ["left", "middle", "right"][e.button] : "none",
        clickCount: click ? 1 : 0,
        deltaX: "deltaX" in e ? e.deltaX : 0,
        deltaY: "deltaY" in e ? e.deltaY : 0,
        modifiers: modifiers(e),
      });
    }
    for (const name of ["pointerdown", "pointerup", "pointermove", "wheel"] as const)
      image.addEventListener(name, mouse, options);
    return stop;
  }, [browser, targetId, send]);

  function key(e: React.KeyboardEvent) {
    if (!control) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") return toggle(false);
    const down = e.type === "keydown";
    send({
      type: "key",
      event: down ? "keyDown" : "keyUp",
      key: e.key,
      code: e.code,
      text: down && e.key.length === 1 && !e.ctrlKey && !e.metaKey ? e.key : undefined,
      modifiers: modifiers(e.nativeEvent),
    });
  }
  return (
    <>
      <form
        className="flex items-center gap-2 border-b p-2"
        onSubmit={(e) => {
          e.preventDefault();
          const next = normalizeUrl(String(new FormData(e.currentTarget).get("url")));
          if (!control) return;
          setInvalid(!next);
          if (next) send({ type: "navigate", url: next });
        }}
      >
        {control && (
          <>
            <button type="button" aria-label={gt`Back`} onClick={() => send({ type: "back" })}>
              ←
            </button>
            <button
              type="button"
              aria-label={gt`Forward`}
              onClick={() => send({ type: "forward" })}
            >
              →
            </button>
            <button type="button" aria-label={gt`Reload`} onClick={() => send({ type: "reload" })}>
              ↻
            </button>
          </>
        )}
        <input
          key={url}
          className="min-w-0 flex-1"
          name="url"
          aria-label={gt`Address`}
          defaultValue={url}
          readOnly={!control}
        />
        <button
          type="button"
          disabled={status !== "ready"}
          aria-pressed={control}
          onClick={() => toggle(!control)}
        >
          {control ? <T>Release control</T> : <T>Take control</T>}
        </button>
      </form>
      {invalid && <AddressRefused />}
      <div className="grid min-h-0 flex-1 place-items-center overflow-hidden bg-muted">
        {status === "loading" && <T>Connecting…</T>}
        {status === "closed" && <T>Live view disconnected. Reopen the tab to reconnect.</T>}
        <img
          ref={frame}
          hidden={status !== "ready"}
          draggable={false}
          data-control={control}
          tabIndex={0}
          className="touch-none"
          alt={gt`Live browser`}
          onKeyDown={key}
          onKeyUp={key}
        />
      </div>
    </>
  );
}
