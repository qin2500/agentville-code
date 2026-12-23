import { useEffect, useState } from "react";
import { useGT } from "gt-react";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { buildTree, outline, toggle, useFleet, type PanelProps } from "../tree/hierarchy";
import { client, Models } from "./models";

const format = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const fmt = (n: number) => format.format(n).replace("K", "k");

export function ModelsView({
  store,
  matches,
  selectedId,
  onSelect,
  onActivate,
  onMenu,
}: PanelProps) {
  const gt = useGT();
  const { agents, snapshot, error } = useFleet(store);
  const [data, setData] = useState<typeof Models.Type>();
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<string>();
  const [resting, setResting] = useState(false);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps a /models request in step with each agents poll
  useEffect(() => {
    if (!snapshot || document.hidden) return;
    const controller = new AbortController();
    void client.get("models", Models, { signal: controller.signal }).then(
      (result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setFailed(false);
        }
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [snapshot]);
  const warning = failed || error != null;
  if (!data)
    return (
      <p role="status">{warning ? gt`Models unavailable. Retrying…` : gt`Reading model data…`}</p>
    );
  const byId = new Map(data.agents.map((r) => [r.id, r]));
  const card = data.models.find((c) => c.key === filter);
  const tree = buildTree(agents, {
    collapsed,
    matches: (a) =>
      (!matches || matches(a)) &&
      (!card || byId.get(a.id)?.card === card.key) &&
      (resting || a.important || a.bucket !== "resting"),
  });
  const groups = new Map<string, ReturnType<typeof outline>>();
  for (const row of outline(tree)) {
    if (!row.node) continue;
    const project = row.node.a.project || "-";
    const list = groups.get(project) ?? [];
    list.push(row);
    groups.set(project, list);
  }
  const headers = [
    gt`Agent`,
    gt`Harness`,
    gt`Model now`,
    gt`Configured`,
    gt`Route`,
    gt`Context`,
    gt`Tokens 24 h`,
    gt`Changed`,
    gt`Flags`,
  ];
  return (
    <section className="h-full min-w-0 flex-1 overflow-auto p-3 text-xs">
      {warning && <p role="status">{gt`Models unavailable. Retrying…`}</p>}
      <div className="flex flex-wrap gap-2">
        {data.models.map((c) => (
          <button
            type="button"
            key={c.key}
            className="rounded-lg border p-3 text-left aria-pressed:border-primary aria-pressed:bg-accent"
            aria-pressed={card === c}
            onClick={() => setFilter(card === c ? undefined : c.key)}
          >
            <strong className="block">{c.label}</strong>
            <span className="block">{gt`${c.agents} agents · ${c.live} live`}</span>
            {fmt(c.day)} · {gt`${Math.round(c.share * 100)}% of 24 h tokens`}
          </button>
        ))}
      </div>
      <button
        className="my-3 rounded border px-2 py-1"
        type="button"
        aria-pressed={resting}
        onClick={() => setResting(!resting)}
      >
        {resting ? gt`Hide resting` : gt`Show resting`}
      </button>
      {card && (
        <button type="button" className="ml-3" onClick={() => setFilter(undefined)}>
          {card.label} ×
        </button>
      )}
      {!groups.size && <p>{gt`No agents match.`}</p>}
      <table
        role="treegrid"
        aria-label={gt`Models`}
        className="w-full text-left whitespace-nowrap [&_td]:p-2 [&_th]:p-2"
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          const row = (e.target as HTMLElement).closest("tr");
          const next = e.key === "ArrowUp" ? row?.previousElementSibling : row?.nextElementSibling;
          if (next instanceof HTMLElement) {
            e.preventDefault();
            next.focus();
          }
        }}
      >
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from(groups, ([project, rows]) => {
            const key = "project:" + project;
            const expanded = !collapsed.has(key);
            return [
              <tr
                tabIndex={0}
                key={key}
                aria-level={1}
                aria-expanded={expanded}
                className="bg-muted"
              >
                <th colSpan={headers.length}>
                  <button type="button" onClick={() => setCollapsed(toggle(collapsed, key))}>
                    {expanded ? "▾" : "▸"} {project}
                  </button>
                </th>
              </tr>,
              expanded &&
                rows.map(({ node, level }) => {
                  if (!node) return null;
                  const a = node.a,
                    r = byId.get(a.id),
                    c = r?.configured,
                    ctx = r?.context,
                    change = r?.history[0];
                  const percent = ctx?.window ? Math.round((ctx.used / ctx.window) * 100) : 0;
                  const foldable = node.collapsed || node.kids.length > 0;
                  const route =
                    r?.route === "antigravity"
                      ? "Antigravity"
                      : r?.route === "codex"
                        ? ["Codex", r.provider].filter(Boolean).join(" · ")
                        : r?.route === "pool"
                          ? gt`Pool`
                          : r?.route === "personal"
                            ? gt`Personal`
                            : r?.route;
                  return (
                    <tr
                      key={a.id}
                      tabIndex={-1}
                      aria-level={level}
                      aria-expanded={foldable ? !node.collapsed : undefined}
                      aria-selected={a.id === selectedId}
                      className={`border-b hover:bg-muted aria-selected:bg-accent ${node.ctx ? "opacity-60" : ""}`}
                      onClick={() => onSelect?.(a)}
                      onDoubleClick={() => onActivate?.(a)}
                      onContextMenu={(e) => {
                        if (onMenu) {
                          e.preventDefault();
                          onMenu(a, { x: e.clientX, y: e.clientY });
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && e.target === e.currentTarget) onSelect?.(a);
                      }}
                    >
                      <td style={{ paddingLeft: (level - 2) * 18 + 8 }}>
                        {foldable && (
                          <button
                            type="button"
                            aria-label={gt`Toggle reports`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setCollapsed(toggle(collapsed, a.id));
                            }}
                          >
                            {node.collapsed ? "▸" : "▾"}
                          </button>
                        )}{" "}
                        {a.name}
                      </td>
                      <td>{a.harness}</td>
                      <SharedTooltipTrigger
                        label={r?.now?.id}
                        disabled={!r?.now}
                        render={<td>{r?.now?.label ?? a.model ?? "-"}</td>}
                      />
                      <SharedTooltipTrigger
                        label={c?.via ? `${c.via} = ${c.id}` : c?.raw}
                        disabled={!c?.raw}
                        render={
                          <td>
                            {c
                              ? [
                                  c.label || c.raw,
                                  c.effort,
                                  c.source === "settings" ? gt`default` : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")
                              : "-"}
                          </td>
                        }
                      />
                      <td>{route ?? "-"}</td>
                      <td>
                        {ctx ? fmt(ctx.used) : "-"}
                        {ctx?.window && (
                          <>
                            {" "}
                            / {fmt(ctx.window)}{" "}
                            <meter
                              className="block"
                              value={percent}
                              max={100}
                              aria-label={gt`Context used`}
                            />
                          </>
                        )}
                      </td>
                      <SharedTooltipTrigger
                        label={r && gt`Last hour ${fmt(r.tokens.hour)}`}
                        disabled={!r}
                        render={<td>{r ? fmt(r.tokens.day) : "-"}</td>}
                      />
                      <SharedTooltipTrigger
                        label={change && new Date(change.at).toLocaleString()}
                        disabled={!change}
                        render={<td>{change && `${change.fromLabel} → ${change.toLabel}`}</td>}
                      />
                      <td>
                        {r?.flags.map((flag) => (
                          <span className="mr-1 rounded border px-1" key={flag}>
                            {flag === "pool"
                              ? gt`Still on pool`
                              : flag === "mismatch"
                                ? gt`Mismatch`
                                : flag === "context"
                                  ? gt`Context ${percent}%`
                                  : flag}
                          </span>
                        ))}
                      </td>
                    </tr>
                  );
                }),
            ];
          })}
        </tbody>
      </table>
    </section>
  );
}
