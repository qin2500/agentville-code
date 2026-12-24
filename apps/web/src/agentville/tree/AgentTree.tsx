import { activateAgent } from "../menu/activate";
import { setAgentDragData } from "../mux/drag";
import { useMux } from "../mux/store";
import { useGT, useMessages } from "gt-react";
import {
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { observeResize } from "../../lib/observeResize";
import { agentColor, bucketIcon, isError, isPrompt, ROLE_LABEL } from "../panel/model";
import { PixelIcon } from "../panel/PixelIcon";
import { Tally } from "../panel/Tally";
import { computeTallies } from "../panel/teamLayout";
import { useAgentStatus } from "../panel/useAgentStatus";
import { flushSync } from "react-dom";
import {
  ago,
  awake,
  buildTree,
  family,
  layout,
  outline,
  toggle,
  useFleet,
  wayTo,
  type PanelProps,
} from "./hierarchy";

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 2;
const clampZoom = (value: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));

export function AgentTree({
  store,
  matches,
  selectedId,
  onSelect,
  onActivate = activateAgent,
  onMenu,
  revealId,
  onRevealed,
}: PanelProps) {
  const gt = useGT();
  const m = useMessages();
  const statusOf = useAgentStatus();
  const terminalOpen = useMux((s) => s.open);
  const prefix = useId();
  const { agents, rank, snapshot, error } = useFleet(store, selectedId);
  const [open, setOpen] = useState(new Set<string>());
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [focus, setFocus] = useState("");
  const [selected, setSelected] = useState("");
  const [zoom, setZoom] = useState(1);
  const [revealed, setRevealed] = useState<string | null>(null);
  // An agent selected elsewhere, as legacy `tree.reveal`: the way to it opens and it becomes the
  // active node. The keyboard stays where it is.
  if (revealed !== (revealId ?? null)) {
    setRevealed(revealId ?? null);
    if (revealId) {
      const { above, pills } = wayTo(agents, revealId);
      setCollapsed(new Set([...collapsed].filter((id) => !above.includes(id))));
      setOpen(new Set([...open, ...pills]));
      setFocus(revealId);
    }
  }
  const port = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [view, setView] = useState({ w: 0, h: 0, x: 0, y: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the view in step with the scroll port (size, scroll, wheel)
  useLayoutEffect(() => {
    const el = port.current!;
    const update = () =>
      setView({ w: el.clientWidth, h: el.clientHeight, x: el.scrollLeft, y: el.scrollTop });
    const wheel = (event: WheelEvent) => {
      if (el.clientWidth < 640 || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      setZoom((value) => clampZoom(value * Math.exp(-event.deltaY * 0.01)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    const unobserve = observeResize(el, update);
    el.addEventListener("scroll", update);
    update();
    return () => {
      unobserve();
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("scroll", update);
    };
  }, []);
  const narrow = view.w < 640;
  const scale = narrow ? 1 : zoom;
  function modelFor(opened: Set<string>, folded: Set<string>) {
    const tree = buildTree(agents, {
      open: opened,
      collapsed: folded,
      rank,
      ...(matches ? { matches } : {}),
    });
    return {
      tree,
      rows: outline(tree),
      chart: narrow ? null : layout(tree, { wrap: view.w - 48 }),
    };
  }
  const model = modelFor(open, collapsed);
  const { tree, rows, chart } = model;
  const width = chart?.width ?? view.w;
  const height = chart?.height ?? rows.length * 54;
  const visible = rows.flatMap((row, i) => {
    const x = Math.min(view.w / 3, (row.level - 1) * 18);
    const box = chart?.items.get(row.id) ?? { x, y: i * 54, w: view.w - x, h: 50 };
    // The focused item stays rendered, so the keyboard keeps acting on it after a scroll.
    if (
      row.id !== focus &&
      ((box.y + box.h) * scale < view.y - 100 ||
        box.y * scale > view.y + view.h + 100 ||
        (box.x + box.w) * scale < view.x - 100 ||
        box.x * scale > view.x + view.w + 100)
    )
      return [];
    return [{ row, box, i }];
  });
  const current = visible.find((v) => v.row.id === focus) ?? visible[0];
  const fit = () => setZoom(clampZoom(Math.min(1, (view.w - 24) / width, (view.h - 24) / height)));
  /** Makes a node the active one where it is: what someone clicked is in view already. */
  function setActive(id: string) {
    setFocus(id);
    port.current!.focus({ preventScroll: true });
  }
  function move(id: string | null | undefined, to = model) {
    if (!id) return;
    const index = to.rows.findIndex((r) => r.id === id);
    if (index < 0) return;
    const box = to.chart?.items.get(id);
    const el = port.current!;
    const left = (box?.x ?? 0) * scale,
      top = (box?.y ?? index * 54) * scale;
    if (top < view.y || top + 54 * scale > view.y + view.h) el.scrollTop = top - view.h / 2;
    if (box && (left < view.x || left + box.w * scale > view.x + view.w))
      el.scrollLeft = left - view.w / 2 + (box.w * scale) / 2;
    setActive(id);
  }
  // Once the opened branch is in the page: legacy puts the agent a third from the top.
  const showRevealed = useEffectEvent((id: string) => {
    onRevealed?.();
    const index = rows.findIndex((r) => r.id === id);
    if (index < 0) return;
    const { x, y, w, h } = chart?.items.get(id) ?? { x: 0, y: index * 54, w: 0, h: 0 };
    const el = port.current!;
    el.scrollTop = (y + h / 2) * scale - el.clientHeight / 3;
    el.scrollLeft = (x + w / 2) * scale - el.clientWidth / 2;
  });
  const measured = view.w > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls to an agent selected outside the tree.
  useLayoutEffect(() => {
    if (revealId && measured) showRevealed(revealId);
  }, [revealId, measured]);
  // Down or Right into the reports: a folded team unfolds and a closed resting pill opens.
  function into(row: (typeof rows)[number]) {
    const kid = family(tree, row.id)?.kids[0];
    if (kid) return move(kid);
    const folded = new Set(collapsed);
    const opened = new Set(open);
    const pill = row.node?.pill ?? row.group?.pill;
    if (row.node?.collapsed) folded.delete(row.id);
    else if (pill && !pill.open) opened.add(row.id);
    else return;
    flushSync(() => {
      setCollapsed(folded);
      setOpen(opened);
    });
    const next = modelFor(opened, folded);
    move(family(next.tree, row.id)?.kids[0], next);
  }
  return (
    <section className="@container flex h-full min-h-0 w-full flex-col text-xs">
      <div className="flex flex-wrap items-center gap-3 border-b p-2 [&_button]:cursor-pointer">
        <span>
          {matches
            ? tree.match.size === 1
              ? gt`${tree.shown} shown · 1 match`
              : gt`${tree.shown} shown · ${tree.match.size} matches`
            : gt`${tree.shown} of ${tree.total} shown`}
        </span>
        <button
          type="button"
          onClick={() => {
            setOpen(
              new Set(
                buildTree(agents, { allOpen: true, rank, ...(matches ? { matches } : {}) }).pills,
              ),
            );
            setCollapsed(new Set());
          }}
        >{gt`Expand all`}</button>
        <button
          type="button"
          onClick={() => {
            setOpen(new Set());
            setCollapsed(new Set());
          }}
        >{gt`Collapse to live`}</button>
        {/* Shown by CSS, not by the measured width: a toolbar that changed height after the
            measurement would resize the observed port inside its own observer callback. */}
        <span className="hidden items-center gap-3 @min-[640px]:flex">
          <button
            type="button"
            aria-label={gt`Zoom out`}
            onClick={() => setZoom((value) => clampZoom(value / 1.25))}
          >
            −
          </button>
          <button
            type="button"
            aria-label={gt`Zoom in`}
            onClick={() => setZoom((value) => clampZoom(value * 1.25))}
          >
            +
          </button>
          <button type="button" onClick={fit}>{gt`Fit`}</button>
        </span>
      </div>
      {error != null && <p role="status">{gt`Agents unavailable. Retrying…`}</p>}
      <div
        ref={port}
        role="tree"
        aria-label={gt`Who reports to whom`}
        tabIndex={0}
        aria-activedescendant={current && `${prefix}-${current.i}`}
        className="min-h-0 flex-1 overflow-auto overscroll-contain select-none"
        onPointerDown={(e) => {
          if (!narrow && e.button === 0 && !(e.target as Element).closest('[role="treeitem"]')) {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX + view.x, y: e.clientY + view.y };
          }
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerMove={(e) => {
          if (drag.current) {
            e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY);
          }
        }}
        onKeyDown={(e) => {
          if (!current || e.target !== e.currentTarget) return;
          const { row, i } = current;
          const f = family(tree, row.id);
          const a = row.node?.a;
          const fold = () => setCollapsed(toggle(collapsed, row.id));
          switch (e.key) {
            case "ArrowUp":
              move(narrow ? rows[i - 1]?.id : f?.parent);
              break;
            case "ArrowDown":
              if (narrow) move(rows[i + 1]?.id);
              else into(row);
              break;
            case "ArrowLeft":
              if (!narrow) move(f?.prev);
              else if (row.node?.kids.length) fold();
              else move(f?.parent);
              break;
            case "ArrowRight":
              if (!narrow) move(f?.next);
              else if (row.node?.kids.length) move(f?.kids[0]);
              else into(row);
              break;
            case "Home":
              move(tree.groups[0]?.key);
              break;
            case "End":
              move(narrow ? rows.at(-1)?.id : tree.groups.at(-1)?.key);
              break;
            case " ":
              if (row.node?.collapsed || row.node?.kids.length) fold();
              else if (row.node?.pill || row.group?.pill) setOpen(toggle(open, row.id));
              break;
            case "Enter":
              if (!a) {
                if (row.group?.pill) setOpen(toggle(open, row.id));
                break;
              }
              if ((selectedId ?? selected) !== a.id || !onMenu) {
                setSelected(a.id);
                onSelect?.(a);
                break;
              }
            // falls through
            case "ContextMenu":
            case "F10": {
              if (e.key === "F10" && !e.shiftKey) return;
              const rect = document.getElementById(`${prefix}-${i}`)?.getBoundingClientRect();
              if (a && rect) onMenu?.(a, { x: rect.left, y: rect.bottom });
              break;
            }
            case "0":
              fit();
              break;
            case "+":
            case "=":
              setZoom((value) => clampZoom(value * 1.25));
              break;
            case "-":
              setZoom((value) => clampZoom(value / 1.25));
              break;
            default:
              return;
          }
          e.preventDefault();
        }}
      >
        <div style={{ width: width * scale, height: height * scale, overflow: "clip" }}>
          <div
            style={{
              position: "relative",
              width,
              height,
              transformOrigin: "top left",
              transform: `scale(${scale})`,
            }}
          >
            {chart && (
              <svg aria-hidden="true" width={width} height={height} className="absolute opacity-40">
                <path d={chart.path} stroke="currentColor" fill="none" />
              </svg>
            )}
            {visible.map(({ row, box, i }) => {
              const { id, node, group } = row;
              const a = node?.a;
              const pill = node?.pill ?? group?.pill;
              const expandable = node && (node.collapsed || node.kids.length > 0);
              const color = agentColor(a);
              const severity = a && (isError(a) ? "error" : isPrompt(a) ? "prompt" : undefined);
              return (
                <div
                  role="treeitem"
                  key={id}
                  id={`${prefix}-${i}`}
                  data-agent-id={a?.id}
                  data-av-tnode=""
                  data-bucket={a?.bucket}
                  data-severity={severity}
                  data-has-color={color ? "true" : undefined}
                  draggable={terminalOpen && !!a}
                  onDragStart={(e) => a && setAgentDragData(e.dataTransfer, a.id)}
                  aria-level={row.level}
                  aria-posinset={row.pos}
                  aria-setsize={row.setsize}
                  aria-expanded={expandable ? !node.collapsed : undefined}
                  aria-selected={a ? (selectedId ?? selected) === id : undefined}
                  className={`absolute flex items-center gap-1 rounded-md px-2 ${a ? "border bg-card" : "font-semibold"} ${a?.bucket === "resting" ? "text-muted-foreground" : ""} ${node?.ctx ? "opacity-60" : ""} ${current?.i === i ? "ring-1 ring-ring" : ""}`}
                  style={
                    {
                      left: box.x,
                      top: box.y,
                      width: box.w,
                      height: box.h,
                      ...(color ? { "--agent-color": color } : {}),
                    } as CSSProperties
                  }
                  onClick={() => {
                    setActive(id);
                    if (a) {
                      setSelected(id);
                      onSelect?.(a);
                    }
                  }}
                  onDoubleClick={(e) => a && onActivate(a, { x: e.clientX, y: e.clientY })}
                  onContextMenu={(e) => {
                    if (a && onMenu) {
                      e.preventDefault();
                      onMenu(a, { x: e.clientX, y: e.clientY });
                    }
                  }}
                >
                  {expandable && (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={node.collapsed ? gt`Expand reports` : gt`Fold reports`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setActive(id);
                        setCollapsed(toggle(collapsed, id));
                      }}
                    >
                      {node.collapsed ? `+${node.hidden}` : "▾"}
                    </button>
                  )}
                  <SharedTooltipTrigger
                    label={a?.name ?? group?.project}
                    render={
                      <div className="min-w-0 flex-1">
                        <div
                          className={`flex items-center gap-x-1.5 ${group ? "@max-[319px]:flex-wrap" : ""}`}
                        >
                          {a && <PixelIcon name={a.role} roleIcon />}
                          <span className="truncate">{a?.name ?? group?.project}</span>
                          {a?.important && (
                            <span aria-label={gt`Important`} data-av-tone="waiting">
                              ★
                            </span>
                          )}
                          {group && <Tally tally={computeTallies(awake(group.roots))} />}
                          {a && (
                            <i
                              data-av-live={a.live ? "true" : "false"}
                              className={`ms-auto size-1.5 shrink-0 rounded-full ${a.live ? "" : "ring-1 ring-inset ring-muted-foreground/60"}`}
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        {a && (
                          <div
                            data-av-l2=""
                            className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground"
                          >
                            <PixelIcon name={bucketIcon(a)} tone={severity ?? a.bucket} />
                            <span
                              data-av-tone={
                                a.bucket === "stalled" ? (severity ?? "stalled") : undefined
                              }
                              className="truncate"
                            >
                              {statusOf(a)}
                            </span>
                            <span>
                              {" · "}
                              {ago((snapshot?.serverTime ?? a.since) - a.since)}
                            </span>
                            <span className="sr-only">
                              {" · "}
                              {m(ROLE_LABEL[a.role])}
                              {!a.live && ` · ${gt`not running`}`}
                            </span>
                          </div>
                        )}
                      </div>
                    }
                  />
                  {pill && (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-expanded={pill.open}
                      onClick={(e) => {
                        e.stopPropagation();
                        setActive(id);
                        setOpen(toggle(open, id));
                      }}
                    >
                      {pill.open ? gt`− resting` : gt`+${Number(pill.n)} resting`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
