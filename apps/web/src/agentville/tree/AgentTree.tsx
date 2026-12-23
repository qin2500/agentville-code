import { useGT } from "gt-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { observeResize } from "../../lib/observeResize";
import { buildTree, family, layout, outline, toggle, useFleet, type PanelProps } from "./hierarchy";

export function AgentTree({
  store,
  matches,
  selectedId,
  onSelect,
  onActivate,
  onMenu,
}: PanelProps) {
  const gt = useGT();
  const prefix = useId();
  const { agents, error } = useFleet(store);
  const [open, setOpen] = useState(new Set<string>());
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [focus, setFocus] = useState("");
  const [selected, setSelected] = useState("");
  const [zoom, setZoom] = useState(1);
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
      setZoom((value) => Math.min(2, Math.max(0.35, value * Math.exp(-event.deltaY * 0.01))));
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
  const tree = buildTree(agents, { open, collapsed, ...(matches ? { matches } : {}) });
  const rows = outline(tree);
  const chart = narrow ? null : layout(tree, { wrap: view.w - 48 });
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
  const fit = () => setZoom(Math.max(0.35, Math.min(1, view.w / width, view.h / height)));
  function move(id: string | null | undefined) {
    if (!id) return;
    const index = rows.findIndex((r) => r.id === id);
    if (index < 0) return;
    const box = chart?.items.get(id);
    const el = port.current!;
    const left = (box?.x ?? 0) * scale,
      top = (box?.y ?? index * 54) * scale;
    if (top < view.y || top + 54 * scale > view.y + view.h) el.scrollTop = top - view.h / 2;
    if (box && (left < view.x || left + box.w * scale > view.x + view.w))
      el.scrollLeft = left - view.w / 2 + (box.w * scale) / 2;
    setFocus(id);
    el.focus({ preventScroll: true });
  }
  return (
    <section className="flex h-full min-h-0 w-full flex-col text-xs">
      <div className="flex flex-wrap items-center gap-3 border-b p-2 [&_button]:cursor-pointer">
        <span>
          {matches
            ? gt`${tree.shown} shown · ${tree.match.size} matches`
            : gt`${tree.shown} of ${tree.total} shown`}
        </span>
        <button
          type="button"
          onClick={() => {
            setOpen(new Set(buildTree(agents, { allOpen: true }).pills));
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
        {!narrow && (
          <>
            <button
              type="button"
              aria-label={gt`Zoom out`}
              onClick={() => setZoom(Math.max(0.35, zoom / 1.25))}
            >
              −
            </button>
            <button
              type="button"
              aria-label={gt`Zoom in`}
              onClick={() => setZoom(Math.min(2, zoom * 1.25))}
            >
              +
            </button>
            <button type="button" onClick={fit}>{gt`Fit`}</button>
          </>
        )}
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
              if (!narrow && row.node?.collapsed) fold();
              else move(narrow ? rows[i + 1]?.id : f?.kids[0]);
              break;
            case "ArrowLeft":
              if (narrow && row.node?.kids.length) fold();
              else move(narrow ? f?.parent : f?.prev);
              break;
            case "ArrowRight":
              if (narrow && row.node?.collapsed) fold();
              else move(narrow ? f?.kids[0] : f?.next);
              break;
            case "Home":
              move(rows[0]?.id);
              break;
            case "End":
              move(rows.at(-1)?.id);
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
              setZoom(Math.min(2, zoom * 1.25));
              break;
            case "-":
              setZoom(Math.max(0.35, zoom / 1.25));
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
              const status =
                a?.bucket === "stalled"
                  ? a.severity === "error"
                    ? gt`Error`
                    : a.prompt
                      ? gt`Needs a click`
                      : gt`Needs you`
                  : a?.bucket;
              return (
                <div
                  role="treeitem"
                  key={id}
                  id={`${prefix}-${i}`}
                  data-agent-id={a?.id}
                  aria-level={row.level}
                  aria-posinset={row.pos}
                  aria-setsize={row.setsize}
                  aria-expanded={expandable ? !node.collapsed : undefined}
                  aria-selected={a ? (selectedId ?? selected) === id : undefined}
                  className={`absolute flex items-center gap-1 rounded-md px-2 aria-selected:bg-accent ${a ? "border bg-card" : "font-semibold"} ${node?.ctx ? "opacity-60" : ""} ${current?.i === i ? "ring-1 ring-ring" : ""}`}
                  style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
                  onClick={() => {
                    move(id);
                    if (a) {
                      setSelected(id);
                      onSelect?.(a);
                    }
                  }}
                  onDoubleClick={() => a && onActivate?.(a)}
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
                        move(id);
                        setCollapsed(toggle(collapsed, id));
                      }}
                    >
                      {node.collapsed ? `+${node.hidden}` : "▾"}
                    </button>
                  )}
                  <SharedTooltipTrigger
                    label={a?.name ?? group?.project}
                    render={
                      <div className="min-w-0 flex-1 truncate">
                        {a?.role === "boss" && "♛ "}
                        {a?.name ?? group?.project}
                        {a && (
                          <div className="truncate text-muted-foreground capitalize">
                            {status} · {a.role}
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
                        move(id);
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
