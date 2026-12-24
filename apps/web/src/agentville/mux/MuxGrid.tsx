/**
 * The split layout on screen: nested flex splits with draggable dividers, one engine terminal per
 * leaf. Dropping an agent on a pane splits it on the nearest edge; dragging a pane's bar onto
 * another swaps them. Panes keep their live session when the tree around them changes.
 */
import { useGT, useMessages, type Msg } from "gt-react";
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { EyeIcon, XIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { EngineTerminalPane } from "../terminal/EngineTerminalPane";
import type { TerminalHandle } from "../terminal/handle";
import { TerminalStatusText } from "../terminal/TerminalStatusText";
import { useTerminalState } from "../terminal/useTerminalState";
import { terminalBlock } from "../menu/activate";
import { FullName } from "../panel/FullName";
import { paneOfAgent } from "../panes/plain";
import { villageStore } from "../village/store";
import { agentDragId, draggedAgentId, isAgentDrag } from "./drag";
import { muxKeyAction } from "./keys";
import * as Mux from "./model";
import {
  closeAgentTerminal,
  closePane,
  cyclePaneFocus,
  equalizePanes,
  focusPane,
  movePaneFocus,
  nudgeDivider,
  paneFocused,
  resizeSplit,
  splitPane,
  swapPanes,
  useMux,
} from "./store";
import { nameRoom, useTightBar } from "./useTightBar";

export interface MuxGridProps {
  readonly layout: Mux.MuxNode;
  readonly focus: string;
  readonly nameOf: (id: string) => string;
  readonly observable: (id: string) => boolean;
  readonly onObserve: (id: string) => void;
  readonly onHandle: (id: string, handle: TerminalHandle | null) => void;
}

interface Zone {
  readonly target: string;
  /** A drop side, or `swap` for a pane dragged by its bar. */
  readonly side: Mux.DropSide | "swap";
  readonly box: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
  /** Why the dragged agent can't open here; the drop is refused. */
  readonly block?: string | Msg | null;
}

/** Keep the pointer's moves while it drags; a synthetic pointer has nothing to capture. */
function capture(event: ReactPointerEvent<HTMLElement>) {
  try {
    event.currentTarget.setPointerCapture(event.pointerId);
  } catch {
    // Not an active pointer.
  }
}

/** Why a dragged agent can't take a pane, as legacy `termBlock` at its dragover. */
function dropBlock(id: string | null) {
  const agent = villageStore.getState().snapshot?.agents.find((item) => item.id === id);
  return agent ? terminalBlock(agent) : null;
}

const paneAt = (x: number, y: number) =>
  document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-mux-pane]") ?? null;

export function MuxGrid(props: MuxGridProps) {
  const gt = useGT();
  const m = useMessages();
  const wrap = useRef<HTMLDivElement>(null);
  const [zone, setZone] = useState<Zone | null>(null);
  const panes = Mux.count(props.layout);

  /** The zone for a point: the pane under it and the part of it a drop would take. */
  const zoneAt = (x: number, y: number, swap: boolean): Zone | null => {
    const pane = paneAt(x, y);
    const outer = wrap.current?.getBoundingClientRect();
    const target = pane?.dataset.muxPane;
    if (!pane || !outer || !target) return null;
    const r = pane.getBoundingClientRect();
    const side = swap ? "swap" : Mux.dropSide((x - r.left) / r.width, (y - r.top) / r.height);
    const part = side === "swap" ? { x: 0, y: 0, w: 1, h: 1 } : Mux.sideRect(side);
    return {
      target,
      side,
      box: {
        left: r.left - outer.left + part.x * r.width,
        top: r.top - outer.top + part.y * r.height,
        width: part.w * r.width,
        height: part.h * r.height,
      },
    };
  };

  const zoneLabel = (z: Zone) => {
    const name = props.nameOf(z.target);
    if (z.side === "swap") return gt`Swap with ${{ name }}`;
    if (z.side === "left") return gt`Split left`;
    if (z.side === "right") return gt`Split right`;
    if (z.side === "top") return gt`Split up`;
    return gt`Split down`;
  };

  return (
    <div
      ref={wrap}
      className="relative flex min-h-0 min-w-0 flex-1"
      data-mux-grid=""
      onDragOver={(event) => {
        if (!isAgentDrag(event.dataTransfer)) return;
        const id = draggedAgentId();
        const at = zoneAt(event.clientX, event.clientY, false);
        // Onto its own pane: nothing to do.
        if (!at || (id && at.target === (paneOfAgent(villageStore.getState().snapshot, id) ?? id)))
          return setZone(null);
        const block = dropBlock(id);
        event.preventDefault();
        event.dataTransfer.dropEffect = block ? "none" : "move";
        setZone({ ...at, block });
      }}
      onDragLeave={(event) => {
        if (!wrap.current?.contains(event.relatedTarget as Node | null)) setZone(null);
      }}
      onDrop={(event) => {
        const id = agentDragId(event.dataTransfer);
        const at = zoneAt(event.clientX, event.clientY, false);
        setZone(null);
        if (!id || !at || at.side === "swap") return;
        event.preventDefault();
        if (dropBlock(id)) return;
        splitPane(id, at.target, at.side);
      }}
    >
      <Node
        {...props}
        node={props.layout}
        path=""
        panes={panes}
        onPaneDrag={(id, x, y, done) => {
          const at = zoneAt(x, y, true);
          const over = at && at.target !== id ? at : null;
          if (done) {
            setZone(null);
            if (done === "drop" && over) swapPanes(id, over.target);
          } else setZone(over);
        }}
      />
      {zone ? (
        <div
          aria-hidden
          data-mux-drop={zone.side}
          data-mux-target={zone.target}
          data-mux-refused={zone.block ? "" : undefined}
          className={cn(
            "pointer-events-none absolute z-10 flex items-center justify-center rounded-sm border-2 text-xs",
            zone.block
              ? "border-destructive/60 bg-destructive/10 text-destructive-foreground"
              : "border-primary/60 bg-primary/10 text-primary",
          )}
          style={zone.box}
        >
          <span className="rounded bg-background/90 px-2 py-0.5">
            {zone.block ? m(zone.block) : zoneLabel(zone)}
          </span>
        </div>
      ) : null}
    </div>
  );
}

type PaneDrag = (id: string, x: number, y: number, done: "drop" | "cancel" | null) => void;

function Node(
  props: MuxGridProps & {
    readonly node: Mux.MuxNode;
    readonly path: string;
    readonly panes: number;
    readonly onPaneDrag: PaneDrag;
  },
) {
  const { node, path } = props;
  // A pane is its terminal's: one that takes another's place must not act on the other's handle.
  if (Mux.isLeaf(node)) return <Pane key={node.id} {...props} id={node.id} />;
  const row = node.dir === "row";
  return (
    <div className={cn("flex min-h-0 min-w-0 flex-1", row ? "flex-row" : "flex-col")}>
      <div className="flex min-h-0 min-w-0" style={{ flex: `${node.ratio} 1 0px` }}>
        <Node {...props} node={node.a} path={`${path}a`} />
      </div>
      <Divider path={path} row={row} ratio={node.ratio} />
      <div className="flex min-h-0 min-w-0" style={{ flex: `${1 - node.ratio} 1 0px` }}>
        <Node {...props} node={node.b} path={`${path}b`} />
      </div>
    </div>
  );
}

/** A divider drags, and moves with the arrow keys along its own axis when focused. */
function Divider({ path, row, ratio }: { path: string; row: boolean; ratio: number }) {
  const gt = useGT();
  const drag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const divider = event.currentTarget;
    const box = divider.parentElement!.getBoundingClientRect();
    capture(event);
    const move = (ev: PointerEvent) => {
      const r = row ? (ev.clientX - box.left) / box.width : (ev.clientY - box.top) / box.height;
      resizeSplit(path, r);
    };
    const up = () => {
      divider.removeEventListener("pointermove", move);
      divider.removeEventListener("pointerup", up);
      divider.removeEventListener("pointercancel", up);
    };
    divider.addEventListener("pointermove", move);
    divider.addEventListener("pointerup", up);
    divider.addEventListener("pointercancel", up);
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={gt`Resize panes`}
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-valuemin={Math.round(Mux.MIN_RATIO * 100)}
      aria-valuemax={Math.round(Mux.MAX_RATIO * 100)}
      aria-valuenow={Math.round(ratio * 100)}
      data-mux-divider={path}
      className={cn(
        "shrink-0 bg-border outline-none hover:bg-primary/40 focus-visible:bg-primary",
        row ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize",
      )}
      onPointerDown={drag}
      onKeyDown={(event) => {
        const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
        const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
        if (!step || row !== horizontal) return;
        event.preventDefault();
        resizeSplit(path, ratio + step * 0.05);
      }}
    />
  );
}

function Pane(
  props: MuxGridProps & {
    readonly id: string;
    readonly panes: number;
    readonly onPaneDrag: PaneDrag;
  },
) {
  const { id, panes, focus } = props;
  const gt = useGT();
  const turn = useMux((state) => state.turn);
  const [handle, setHandle] = useState<TerminalHandle | null>(null);
  const state = useTerminalState(handle);
  const name = props.nameOf(id);
  const { bar } = useTightBar(3);
  const drag = useRef<{ x0: number; y0: number; on: boolean } | null>(null);

  const onKey = (event: KeyboardEvent) => {
    const action = muxKeyAction(event, panes);
    if (!action) return false;
    if (event.type !== "keydown") return true;
    if (action.kind === "goto") movePaneFocus(id, action.direction);
    else if (action.kind === "cycle") cyclePaneFocus(id, action.step);
    else if (action.kind === "nudge") nudgeDivider(id, action.direction);
    else if (action.kind === "equalize") equalizePanes();
    else closePane(id);
    return true;
  };

  const barDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || panes < 2 || (event.target as HTMLElement).closest("button")) return;
    drag.current = { x0: event.clientX, y0: event.clientY, on: false };
    capture(event);
  };
  const barMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.on && Math.hypot(event.clientX - d.x0, event.clientY - d.y0) < 5) return;
    d.on = true;
    props.onPaneDrag(id, event.clientX, event.clientY, null);
  };
  const barUp = (event: ReactPointerEvent<HTMLDivElement>, done: "drop" | "cancel") => {
    const d = drag.current;
    drag.current = null;
    if (d?.on) props.onPaneDrag(id, event.clientX, event.clientY, done);
  };

  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col",
        panes > 1 && focus === id && "ring-1 ring-primary/50 ring-inset",
      )}
      data-mux-pane={id}
      data-focused={focus === id ? "" : undefined}
    >
      {panes > 1 ? (
        <div
          ref={bar}
          className="group/bar flex h-6 shrink-0 cursor-grab touch-none select-none items-center gap-2 border-b bg-muted/40 px-2 text-xs"
          data-mux-bar=""
          onPointerDown={barDown}
          onPointerMove={barMove}
          onPointerUp={(event) => barUp(event, "drop")}
          onPointerCancel={(event) => barUp(event, "cancel")}
          onClick={() => focusPane(id)}
        >
          <FullName
            name={name}
            render={
              <span
                className="min-w-(--name) truncate font-medium group-data-tight-3/bar:min-w-0"
                style={nameRoom(name)}
              >
                {name}
              </span>
            }
          />
          {state && state.status.kind !== "attached" ? (
            <span className="shrink-0 text-muted-foreground">
              <TerminalStatusText status={state.status} />
            </span>
          ) : null}
          <span className="flex-1" />
          {props.observable(id) ? (
            <Button
              size="icon-xs"
              variant="ghost"
              className="group-data-tight-2/bar:hidden"
              aria-label={gt`Open an observer for ${{ name }}`}
              title={gt`Open an observer beside this pane`}
              onClick={() => props.onObserve(id)}
            >
              <EyeIcon />
            </Button>
          ) : null}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Close the ${{ name }} pane`}
            title={gt`Close this pane. The session keeps running for 10 minutes.`}
            onClick={() => {
              focusPane(id); // as any click in a pane does; its sibling is next
              closePane(id);
            }}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
      <EngineTerminalPane
        agentId={id}
        name={name}
        focused={focus === id}
        turn={turn}
        onFocus={() => paneFocused(id)}
        onClose={closeAgentTerminal}
        onKey={onKey}
        onHandle={(next) => {
          setHandle(next);
          props.onHandle(id, next);
        }}
      />
    </div>
  );
}
