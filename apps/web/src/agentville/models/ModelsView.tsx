import { useEffect, useState } from "react";
import { useGT } from "gt-react";
import * as S from "effect/Schema";
import type { Agent } from "@t3tools/agentville-client";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { activateAgent } from "../menu/activate";
import { ago, toggle, useFleet, type PanelProps } from "../tree/hierarchy";
import { client, Models } from "./models";

const format = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const fmt = (n: number) => format.format(n).replace("K", "k");
const windowSize = (n: number) => (n >= 1e6 ? `${n / 1e6}M` : `${Math.round(n / 1e3)}k`);
const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const HARNESS: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "gemini-cli": "Antigravity",
};
const Saved = S.Struct({ resting: S.Boolean, model: S.NullOr(S.String) });
type Row = (typeof Models.Type)["agents"][number];

export function ModelsView({
  store,
  matches,
  selectedId,
  onSelect,
  onActivate = activateAgent,
  onMenu,
}: PanelProps) {
  const gt = useGT();
  const { agents, rank, snapshot, error } = useFleet(store);
  const [data, setData] = useState<typeof Models.Type>();
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useLocalStorage(
    "agentville.models",
    { resting: false, model: null },
    Saved,
  );
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [focus, setFocus] = useState("");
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
      <p role="status">
        {warning ? gt`Models unavailable. Retrying…` : gt`Reading which models your agents use…`}
      </p>
    );

  const byId = new Map(data.agents.map((r) => [r.id, r]));
  const card = data.models.find((c) => c.key === saved.model);
  const onModel = (a: Agent) =>
    (!matches || matches(a)) && (!card || byId.get(a.id)?.card === card.key);
  const folds = (a: Agent) => a.bucket === "resting" && !a.important;
  const restingCount = agents.filter((a) => folds(a) && onModel(a)).length;
  const match = new Set(
    agents.filter((a) => onModel(a) && (saved.resting || !folds(a))).map((a) => a.id),
  );
  // Matches plus their chain of command.
  const all = new Map(agents.map((a) => [a.id, a]));
  const keep = new Set(match);
  for (const id of match)
    for (let p = all.get(id)?.parentId; p && all.has(p) && !keep.has(p); p = all.get(p)!.parentId)
      keep.add(p);
  const byProject = new Map<string, Agent[]>();
  for (const a of agents) {
    if (!keep.has(a.id)) continue;
    const project = a.project || "-";
    const list = byProject.get(project) ?? [];
    list.push(a);
    byProject.set(project, list);
  }
  const byRank = (a: Agent, b: Agent) => rank(a) - rank(b);
  const first = (list: Agent[]) => Math.min(...list.map(rank));
  type Line =
    | { key: string; project: string; count: number; open: boolean; a?: never }
    | { key: string; a: Agent; level: number; kids: boolean; open: boolean; project?: never };
  const lines: Line[] = [];
  for (const [project, members] of [...byProject].sort((x, y) => first(x[1]) - first(y[1]))) {
    const key = "project:" + project;
    const open = !collapsed.has(key);
    lines.push({ key, project, open, count: members.filter((a) => match.has(a.id)).length });
    if (!open) continue;
    const inGroup = new Set(members.map((a) => a.id));
    const seen = new Set<string>();
    const walk = (a: Agent, level: number) => {
      if (seen.has(a.id)) return;
      seen.add(a.id);
      const kids = members.filter((k) => k.parentId === a.id).sort(byRank);
      const unfolded = !collapsed.has(a.id);
      lines.push({ key: a.id, a, level, kids: kids.length > 0, open: unfolded });
      if (unfolded) for (const k of kids) walk(k, level + 1);
    };
    for (const a of members.filter((m) => !m.parentId || !inGroup.has(m.parentId)).sort(byRank))
      walk(a, 2);
  }
  const current =
    lines.find((l) => l.key === focus) ?? lines.find((l) => l.key === selectedId) ?? lines[0];
  const flagged = agents.filter((a) => match.has(a.id) && byId.get(a.id)?.flags.length).length;

  const columns: Array<{ label: string; tip?: string }> = [
    { label: gt`Agent` },
    { label: gt`Harness` },
    { label: gt`Model now`, tip: gt`The model of its latest reply, read from its transcript.` },
    {
      label: gt`Configured`,
      tip: gt`What it was told to use: the job's --model flag, the settings default for an interactive session, or what a subagent asked for.`,
    },
    {
      label: gt`Route`,
      tip: gt`Pool: through the shared gateway. Personal: straight to your Claude account. Antigravity: Gemini agents run through the Antigravity CLI.`,
    },
    {
      label: gt`Context`,
      tip: gt`How big its latest request was (input, cache writes and cache reads), against the context window.`,
    },
    {
      label: gt`Tokens 24 h`,
      tip: gt`Tokens in the last 24 hours from this agent's own transcript. A lead's figure leaves out its subagents, which have their own rows.`,
    },
    { label: gt`Changed`, tip: gt`When its model last changed in this transcript.` },
    { label: gt`Flags` },
  ];
  const sources: Record<string, string> = {
    flag: gt`From its --model flag`,
    settings: gt`The settings default for new sessions (a launch flag or /model can change it)`,
    inherit: gt`Uses its lead's model (CLAUDE_CODE_SUBAGENT_MODEL is inherit)`,
    subagent: gt`What the subagent asked for`,
    "subagent-env": gt`Set for every subagent by CLAUDE_CODE_SUBAGENT_MODEL`,
    codex: gt`The Codex thread's setting`,
    "gemini-run": gt`The model this Antigravity run was started with (Antigravity may pick a variant of it)`,
    "gemini-default": gt`No model was requested, so Antigravity uses its own default`,
  };
  function configuredTitle(r: Row) {
    const c = r.configured;
    if (!c)
      return r.route === "antigravity"
        ? gt`Antigravity default`
        : r.route === "codex"
          ? gt`No model setting recorded for this thread`
          : gt`No --model flag and no settings default`;
    return [
      sources[c.source],
      c.raw && c.source !== "inherit" ? gt`set to ${c.raw}` : null,
      c.via && c.id ? `${c.via} = ${c.id}` : null,
      c.alias
        ? gt`${c.alias} is not pinned, so Claude Code picks its current ${c.alias} model`
        : null,
    ]
      .filter(Boolean)
      .join("; ");
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTableSectionElement>) {
    const el = (e.target as HTMLElement).closest("tr");
    if (!el || e.metaKey || e.ctrlKey || e.altKey) return;
    const elements = Array.from(e.currentTarget.querySelectorAll("tr"));
    const i = elements.indexOf(el);
    const line = lines[i];
    if (!line) return;
    const go = (j: number) => elements[Math.max(0, Math.min(elements.length - 1, j))]?.focus();
    const expanded = el.getAttribute("aria-expanded");
    const flip = () => setCollapsed(toggle(collapsed, line.key));
    const menu = () => {
      const rect = el.getBoundingClientRect();
      if (line.a) onMenu?.(line.a, { x: rect.left, y: rect.bottom });
    };
    switch (e.key) {
      case "ArrowDown":
        go(i + 1);
        break;
      case "ArrowUp":
        go(i - 1);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(elements.length - 1);
        break;
      case "ArrowRight":
        if (expanded === "false") flip();
        else if (expanded === "true") go(i + 1);
        break;
      case "ArrowLeft": {
        if (expanded === "true") {
          flip();
          break;
        }
        const level = Number(el.getAttribute("aria-level"));
        for (let j = i - 1; j >= 0; j--)
          if (Number(elements[j]!.getAttribute("aria-level")) < level) {
            go(j);
            break;
          }
        break;
      }
      case "Enter":
        if (!line.a) flip();
        else if (selectedId === line.a.id && onMenu) menu();
        else onSelect?.(line.a);
        break;
      case " ":
        if (line.a) onSelect?.(line.a);
        break;
      case "ContextMenu":
        menu();
        break;
      case "F10":
        if (!e.shiftKey) return;
        menu();
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  return (
    <section className="h-full min-w-0 flex-1 overflow-auto p-3 text-xs">
      {warning && <p role="status">{gt`Models unavailable. Retrying…`}</p>}
      <div role="group" aria-label={gt`Models in use`} className="flex flex-wrap gap-2">
        {!data.models.length && <p>{gt`No model replies in the transcripts yet.`}</p>}
        {data.models.map((c) => (
          <SharedTooltipTrigger
            key={c.key}
            label={card === c ? gt`Show every model again` : gt`Show only agents on ${c.label}`}
            render={
              <button
                type="button"
                className="cursor-pointer rounded-lg border p-3 text-left aria-pressed:border-primary aria-pressed:bg-accent"
                aria-pressed={card === c}
                onClick={() => setSaved({ ...saved, model: card === c ? null : c.key })}
              >
                <strong className="block">{c.label}</strong>
                <span className="block">
                  {c.agents === 1 ? gt`1 agent` : gt`${c.agents} agents`}
                  {c.agents > 0 && ` · ${gt`${c.live} live`}`}
                </span>
                <span className="block">
                  {gt`1 h ${fmt(c.hour)}`} · {gt`24 h ${fmt(c.day)}`}
                </span>
                <span className="block">{gt`${Math.round(c.share * 100)}% of 24 h tokens`}</span>
              </button>
            }
          />
        ))}
      </div>
      <div className="my-3 flex flex-wrap items-center gap-3 [&_button]:cursor-pointer">
        <button
          className="rounded border px-2 py-1"
          type="button"
          aria-pressed={saved.resting}
          onClick={() => setSaved({ ...saved, resting: !saved.resting })}
        >
          {saved.resting ? gt`Hide resting (${restingCount})` : gt`Show resting (${restingCount})`}
        </button>
        {card && (
          <button type="button" onClick={() => setSaved({ ...saved, model: null })}>
            {card.label} ×
          </button>
        )}
        <span>
          {match.size === 1 ? gt`1 agent` : gt`${match.size} agents`}
          {flagged > 0 && ` · ${gt`${flagged} flagged`}`}
        </span>
        <span>{data.profile === "pool" ? gt`Account: the pool` : gt`Account: personal`}</span>
        {data.catchingUp && <span>{gt`Catching up on transcripts…`}</span>}
      </div>
      <table
        role="treegrid"
        aria-label={gt`Models by agent`}
        className="w-full text-left whitespace-nowrap [&_td]:p-2 [&_th]:p-2"
      >
        <thead>
          <tr>
            {columns.map(({ label, tip }) => (
              <SharedTooltipTrigger
                key={label}
                label={tip}
                disabled={!tip}
                render={
                  <th>
                    {label}
                    {tip && <span className="sr-only">. {tip}</span>}
                  </th>
                }
              />
            ))}
          </tr>
        </thead>
        <tbody onKeyDown={onKeyDown}>
          {lines.map((line) => {
            const common = {
              tabIndex: line === current ? 0 : -1,
              onFocus: () => setFocus(line.key),
              "data-key": line.key,
            };
            if (!line.a)
              return (
                <tr
                  {...common}
                  key={line.key}
                  aria-level={1}
                  aria-expanded={line.open}
                  className="bg-muted"
                  onClick={() => setCollapsed(toggle(collapsed, line.key))}
                >
                  <th colSpan={columns.length}>
                    <span aria-hidden="true">{line.open ? "▾" : "▸"}</span> {line.project}{" "}
                    <span className="text-muted-foreground">{line.count}</span>
                  </th>
                </tr>
              );
            const { a, level, kids, open } = line;
            const r = byId.get(a.id);
            const c = r?.configured;
            const ctx = r?.context;
            const change = r?.history[0];
            const percent = ctx?.window ? Math.round((ctx.used / ctx.window) * 100) : 0;
            const route =
              r &&
              (r.route === "antigravity"
                ? "Antigravity"
                : r.route === "codex"
                  ? ["Codex", r.provider].filter(Boolean).join(" · ")
                  : r.route === "pool"
                    ? gt`Pool`
                    : gt`Personal`);
            return (
              <tr
                {...common}
                key={line.key}
                data-agent-id={a.id}
                aria-level={level}
                aria-expanded={kids ? open : undefined}
                aria-selected={a.id === selectedId}
                className={`border-b hover:bg-muted aria-selected:bg-accent ${match.has(a.id) ? "" : "opacity-60"}`}
                onClick={() => onSelect?.(a)}
                onDoubleClick={(e) => onActivate(a, { x: e.clientX, y: e.clientY })}
                onContextMenu={(e) => {
                  if (onMenu) {
                    e.preventDefault();
                    onMenu(a, { x: e.clientX, y: e.clientY });
                  }
                }}
              >
                <td style={{ paddingLeft: (level - 2) * 18 + 8 }}>
                  {kids && (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={gt`Toggle reports`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setCollapsed(toggle(collapsed, a.id));
                      }}
                    >
                      {open ? "▾" : "▸"}
                    </button>
                  )}{" "}
                  {a.name}
                  {a.important && (
                    <span role="img" aria-label={gt`Important`}>
                      {" "}
                      ★
                    </span>
                  )}
                </td>
                <td>{HARNESS[a.harness] ?? a.harness}</td>
                <SharedTooltipTrigger
                  label={
                    r?.now
                      ? `${r.now.id}${r.now.at ? ` · ${gt`last reply ${clock(r.now.at)}`}` : ""}`
                      : gt`No reply with a model yet`
                  }
                  render={<td>{r?.now?.label ?? "-"}</td>}
                />
                <SharedTooltipTrigger
                  label={r && configuredTitle(r)}
                  disabled={!r}
                  render={
                    <td>
                      {c
                        ? [c.label || c.raw, c.effort, c.source === "settings" ? gt`default` : null]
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
                      / {windowSize(ctx.window)}{" "}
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
                  label={r && gt`Last hour ${fmt(r.tokens.hour)}, last 24 h ${fmt(r.tokens.day)}`}
                  disabled={!r}
                  render={<td>{r?.tokens.day ? fmt(r.tokens.day) : "-"}</td>}
                />
                <SharedTooltipTrigger
                  label={
                    change &&
                    gt`Switched from ${change.fromLabel} to ${change.toLabel} at ${clock(change.at)}`
                  }
                  disabled={!change}
                  render={
                    <td>
                      {change &&
                        `${change.fromLabel} → ${change.toLabel} · ${gt`${ago(data.serverTime - change.at)} ago`}`}
                    </td>
                  }
                />
                <td>
                  {r?.flags.map((flag) => (
                    <SharedTooltipTrigger
                      key={flag}
                      label={
                        flag === "mismatch"
                          ? gt`Its replies come from ${String(r.now?.label)}, but it was told to use ${String(c?.label)}.`
                          : flag === "pool"
                            ? gt`It still goes through the shared gateway although your account is personal. Restarting the job moves it.`
                            : flag === "context"
                              ? gt`Its latest request used ${percent}% of the context window.`
                              : flag
                      }
                      render={
                        <span className="mr-1 rounded border px-1">
                          {flag === "pool"
                            ? gt`Still on pool`
                            : flag === "mismatch"
                              ? gt`Mismatch`
                              : flag === "context"
                                ? gt`Context ${percent}%`
                                : flag}
                        </span>
                      }
                    />
                  ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!lines.length && (
        <p>
          {restingCount > 0 && !saved.resting
            ? gt`Only resting agents match. Show resting (${restingCount}) to see them.`
            : gt`No agents match.`}
        </p>
      )}
    </section>
  );
}
