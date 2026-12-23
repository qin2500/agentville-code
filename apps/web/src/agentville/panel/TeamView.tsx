import type { Agent } from "@t3tools/agentville-client";
import { Plural, T, useGT, Var } from "gt-react";
import type { CSSProperties, KeyboardEvent, MouseEvent } from "react";
import { AgentRow } from "./AgentRow";
import type { ConversationSearchHit } from "./api";
import { agentColor, ago, instructionChipInfo } from "./model";
import { PixelIcon } from "./PixelIcon";
import { Tally } from "./Tally";
import {
  SOLO_OPEN_KEY,
  type DockedTeamModel,
  type DockedTreeNode,
  type FullCard,
  type FullTeamSection,
} from "./teamLayout";

export interface TeamViewSharedProps {
  readonly byId: ReadonlyMap<string, Agent>;
  readonly serverTime: number;
  readonly dupOf: (agent: Agent) => string;
  readonly selectedId: string | null;
  readonly compact: boolean;
  readonly wide: boolean;
  readonly heldNotice: Readonly<Record<string, NonNullable<Agent["notice"]>>>;
  readonly onSelect: (agent: Agent, event: MouseEvent<HTMLButtonElement>) => void;
  readonly onActivate?: ((agent: Agent) => void) | undefined;
  readonly onMenu?: ((agent: Agent, anchor: HTMLElement) => void) | undefined;
}

export interface FullTeamViewProps extends TeamViewSharedProps {
  readonly sections: ReadonlyArray<FullTeamSection>;
  readonly onGoToAgent: (id: string) => void;
}

export function FullTeamView({
  sections,
  byId,
  serverTime,
  dupOf,
  selectedId,
  compact,
  wide,
  heldNotice,
  onSelect,
  onActivate,
  onMenu,
  onGoToAgent,
}: FullTeamViewProps) {
  const gt = useGT();

  const renderCard = (card: FullCard) => {
    if (card.kind === "solo") {
      return (
        <div
          key={card.key}
          data-av-card="solo"
          data-tone={card.tone}
          className="overflow-hidden rounded-md border border-border bg-background"
        >
          <div className="px-3 py-2 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
            {card.labelled
              ? gt`${{ project: card.project }} · solo · ${{ count: card.awake.length }}`
              : gt`Solo sessions · ${{ count: card.awake.length }}`}
          </div>
          <ul className="m-0 list-none p-0">
            {card.awake.map(({ agent, ctx }) => (
              <li key={agent.id} className="relative">
                <AgentRow
                  agent={agent}
                  parent={agent.parentId ? (byId.get(agent.parentId) ?? null) : null}
                  serverTime={serverTime}
                  dup={dupOf(agent)}
                  selected={selectedId === agent.id}
                  compact={compact}
                  wide={wide}
                  showChips
                  noProject
                  ctx={ctx}
                  heldNotice={heldNotice[agent.id] ?? null}
                  onSelect={onSelect}
                  onActivate={onActivate}
                  onMenu={onMenu}
                />
              </li>
            ))}
          </ul>
          {card.restCount > 0 && (
            <p className="m-0 py-0.5 pr-3 pb-2 pl-8 text-2xs text-muted-foreground">
              <T>
                +<Var>{card.restCount}</Var> resting
              </T>
            </p>
          )}
        </div>
      );
    }

    const color = agentColor(card.head);
    const cardStyle = (color ? { "--agent-color": color } : undefined) as CSSProperties | undefined;

    return (
      <div
        key={card.key}
        data-av-card="team"
        data-tone={card.tone}
        className="overflow-hidden rounded-md border border-border bg-background"
        style={cardStyle}
      >
        {card.projectLabel && (
          <div className="px-3 py-2 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
            {card.projectLabel}
          </div>
        )}
        <div className="relative">
          <AgentRow
            agent={card.head}
            parent={card.head.parentId ? (byId.get(card.head.parentId) ?? null) : null}
            serverTime={serverTime}
            dup={dupOf(card.head)}
            selected={selectedId === card.head.id}
            compact={compact}
            wide={wide}
            showChips
            ctx={card.headCtx}
            heldNotice={heldNotice[card.head.id] ?? null}
            onSelect={onSelect}
            onActivate={onActivate}
            onMenu={onMenu}
          />
        </div>
        {card.tally && (
          <div className="pr-3 pb-2 pl-8">
            <Tally tally={card.tally} />
          </div>
        )}
        {card.members.length > 0 && (
          <ul className="m-0 list-none p-0">
            {card.members.map(({ agent, ctx }) => (
              <li key={agent.id} className="relative">
                <AgentRow
                  agent={agent}
                  parent={agent.parentId ? (byId.get(agent.parentId) ?? null) : null}
                  serverTime={serverTime}
                  dup={dupOf(agent)}
                  selected={selectedId === agent.id}
                  compact={compact}
                  wide={wide}
                  showChips
                  dropProject
                  depth={1}
                  ctx={ctx}
                  heldNotice={heldNotice[agent.id] ?? null}
                  onSelect={onSelect}
                  onActivate={onActivate}
                  onMenu={onMenu}
                />
              </li>
            ))}
          </ul>
        )}
        {card.restCount > 0 && (
          <p className="m-0 py-0.5 pr-3 pb-2 pl-8 text-2xs text-muted-foreground">
            <T>
              +<Var>{card.restCount}</Var> resting
            </T>
          </p>
        )}
      </div>
    );
  };

  return (
    <>
      {sections.map((section) => {
        const instr = section.kind === "project" ? instructionChipInfo(section.instructions) : null;
        return (
          <section key={section.key} data-av-proj={section.kind} className="px-3 pt-3">
            <h2
              data-av-projhead=""
              className="sticky top-0 z-10 m-0 mb-2 flex items-center gap-3 bg-card py-2 text-xs font-semibold"
            >
              <span className="inline-flex items-center gap-1.5">
                {section.kind === "crowns" && <PixelIcon name="boss" roleIcon tone="waiting" />}
                {section.kind === "crowns" ? (
                  <T>Crowns</T>
                ) : section.kind === "shared" ? (
                  section.hasEarlierSections ? (
                    <T>More projects</T>
                  ) : (
                    <T>Projects</T>
                  )
                ) : (
                  section.projectName
                )}
              </span>
              {instr && (
                <span
                  data-av-chip="instr"
                  data-av-tone="stalled"
                  aria-label={instr.tip}
                  className="shrink-0 rounded bg-muted px-1.5 font-mono text-2xs"
                >
                  <T>
                    Instructions <Var>{instr.kb}</Var> KB
                  </T>
                </span>
              )}
              {section.tally && <Tally tally={section.tally} />}
            </h2>
            {section.cards.length > 0 && (
              <div data-av-masonry="">{section.cards.map(renderCard)}</div>
            )}
            {section.quiet.length > 0 && (
              <div data-av-quiet="" className="flex flex-wrap items-center gap-1 pb-3">
                <span className="mr-1 text-2xs text-muted-foreground">
                  <T>Quiet</T>
                </span>
                {section.quiet.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-act="goto"
                    data-id={item.id}
                    className="cursor-pointer rounded-full border border-border bg-muted/50 px-2 py-0.5 text-2xs text-muted-foreground hover:text-foreground"
                    onClick={() => onGoToAgent(item.id)}
                  >
                    {item.name} <span className="tabular-nums">· {item.count}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

export interface DockedTeamViewProps extends TeamViewSharedProps {
  readonly model: DockedTeamModel;
  readonly onToggleOpen: (id: string, isCurrentlyOpen: boolean) => void;
  readonly onExpandAll: () => void;
  readonly onCollapseAll: () => void;
  readonly onExpandResting: (id: string) => void;
}

export function DockedTeamView({
  model,
  byId,
  serverTime,
  dupOf,
  selectedId,
  compact,
  wide,
  heldNotice,
  onSelect,
  onActivate,
  onMenu,
  onToggleOpen,
  onExpandAll,
  onCollapseAll,
  onExpandResting,
}: DockedTeamViewProps) {
  const gt = useGT();

  const renderNode = (node: DockedTreeNode) => {
    const { agent, depth, ctx, hasKids, open, summary, children, restCount, pins } = node;
    const kidsStyle = { "--depth": depth } as CSSProperties;

    return (
      <li key={agent.id} className="relative">
        <div data-av-tw="" className="relative flex items-stretch">
          {hasKids ? (
            <button
              type="button"
              data-av-chev=""
              data-act="chev"
              data-id={agent.id}
              aria-expanded={open}
              aria-label={
                open
                  ? gt`Collapse ${{ name: agent.name }}'s team`
                  : gt`Expand ${{ name: agent.name }}'s team`
              }
              className="w-5 shrink-0 cursor-pointer border-0 bg-transparent p-0 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              onClick={() => onToggleOpen(agent.id, open)}
            >
              {open ? "▾" : "▸"}
            </button>
          ) : (
            <span className="w-5 shrink-0" aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1">
            <AgentRow
              agent={agent}
              parent={agent.parentId ? (byId.get(agent.parentId) ?? null) : null}
              serverTime={serverTime}
              dup={dupOf(agent)}
              selected={selectedId === agent.id}
              compact={compact}
              wide={wide}
              showChips={wide}
              dropProject
              depth={depth}
              ctx={ctx}
              summary={summary}
              heldNotice={heldNotice[agent.id] ?? null}
              onSelect={onSelect}
              onActivate={onActivate}
              onMenu={onMenu}
            />
          </div>
        </div>

        {open && (
          <ul
            data-av-kids="open"
            className="m-0 list-none border-l border-border p-0"
            style={kidsStyle}
          >
            {children.map(renderNode)}
            {restCount > 0 && (
              <li className="px-3 py-1 pb-2 text-xs text-muted-foreground">
                <button
                  type="button"
                  data-act="more"
                  data-id={agent.id}
                  className="cursor-pointer border-0 bg-transparent p-0 text-foreground underline"
                  onClick={() => onExpandResting(agent.id)}
                >
                  <T>
                    + <Var>{restCount}</Var> resting
                  </T>
                </button>
              </li>
            )}
          </ul>
        )}

        {!open && pins.length > 0 && (
          <ul
            data-av-kids="pinned"
            className="m-0 list-none border-l border-dashed border-border p-0"
            style={kidsStyle}
          >
            {pins.map(({ agent: pinnedAgent, ctx: pinnedCtx }) => (
              <li key={pinnedAgent.id} className="relative">
                <AgentRow
                  agent={pinnedAgent}
                  parent={pinnedAgent.parentId ? (byId.get(pinnedAgent.parentId) ?? null) : null}
                  serverTime={serverTime}
                  dup={dupOf(pinnedAgent)}
                  selected={selectedId === pinnedAgent.id}
                  compact={compact}
                  wide={wide}
                  showChips={wide}
                  crumb
                  dropProject
                  depth={depth + 1}
                  ctx={pinnedCtx}
                  heldNotice={heldNotice[pinnedAgent.id] ?? null}
                  onSelect={onSelect}
                  onActivate={onActivate}
                  onMenu={onMenu}
                />
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <>
      {model.teamCount > 0 && (
        <div className="flex items-center justify-between gap-2 pt-1 pr-1 pl-3 text-2xs text-muted-foreground">
          <span>
            <T>
              <Var>{model.teamCount}</Var>{" "}
              <Plural n={model.teamCount} one="team">
                teams
              </Plural>
            </T>
          </span>
          <span className="inline-flex">
            <button
              type="button"
              data-act="expandall"
              className="cursor-pointer border-0 bg-transparent px-2 py-1 text-2xs text-muted-foreground underline hover:text-foreground"
              onClick={onExpandAll}
            >
              <T>Expand all</T>
            </button>
            <button
              type="button"
              data-act="collapseall"
              disabled={!model.anyTeamOpen}
              className="cursor-pointer border-0 bg-transparent px-2 py-1 text-2xs text-muted-foreground underline hover:text-foreground disabled:cursor-default disabled:no-underline disabled:opacity-45"
              onClick={onCollapseAll}
            >
              <T>Collapse all</T>
            </button>
          </span>
        </div>
      )}

      {model.crowns.length > 0 && (
        <section data-av-sec="crowns">
          <h2 className="sticky top-0 z-10 m-0 flex items-center gap-1.5 bg-card px-3 pt-3 pb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
            <PixelIcon name="boss" roleIcon tone="waiting" />
            <T>Crowns</T> ·{" "}
            <span className="tabular-nums text-foreground">{model.crownsCount}</span>
            <Tally tally={model.crownsTally} />
          </h2>
          <ul className="m-0 list-none p-0">{model.crowns.map(renderNode)}</ul>
        </section>
      )}

      <ul className="m-0 list-none p-0">{model.heads.map(renderNode)}</ul>

      {model.solosTotal > 0 && (
        <section data-av-sec="solo">
          <h2 className="sticky top-0 z-10 m-0 flex items-center gap-1.5 bg-card px-3 pt-3 pb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
            {model.restSolos > 0 && (
              <button
                type="button"
                data-av-chev=""
                data-act="chev"
                data-id={SOLO_OPEN_KEY}
                aria-expanded={model.soloOpen}
                aria-label={
                  model.soloOpen
                    ? model.restSolos === 1
                      ? gt`Hide 1 resting solo agent`
                      : gt`Hide ${{ count: model.restSolos }} resting solo agents`
                    : model.restSolos === 1
                      ? gt`Show 1 resting solo agent`
                      : gt`Show ${{ count: model.restSolos }} resting solo agents`
                }
                className="-ml-1 w-4 shrink-0 cursor-pointer border-0 bg-transparent p-0 text-xs text-inherit hover:text-foreground"
                onClick={() => onToggleOpen(SOLO_OPEN_KEY, model.soloOpen)}
              >
                {model.soloOpen ? "▾" : "▸"}
              </button>
            )}
            <span className="inline-flex items-center gap-1.5">
              <T>Solo</T> · <span className="tabular-nums text-foreground">{model.solosTotal}</span>
              <Tally tally={model.solosTally} />
            </span>
          </h2>
          <ul className="m-0 list-none p-0">
            {model.solos.map(({ agent, ctx }) => (
              <li key={agent.id} className="relative">
                <AgentRow
                  agent={agent}
                  parent={null}
                  serverTime={serverTime}
                  dup={dupOf(agent)}
                  selected={selectedId === agent.id}
                  compact={compact}
                  wide={wide}
                  showChips={wide}
                  ctx={ctx}
                  heldNotice={heldNotice[agent.id] ?? null}
                  onSelect={onSelect}
                  onActivate={onActivate}
                  onMenu={onMenu}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function ConversationSearchSection({
  hits,
  byId,
  serverTime,
  onSelectConversation,
}: {
  readonly hits: ReadonlyArray<ConversationSearchHit>;
  readonly byId: ReadonlyMap<string, Agent>;
  readonly serverTime: number;
  readonly onSelectConversation: (id: string) => void;
}) {
  const gt = useGT();
  if (hits.length === 0) return null;

  return (
    <section data-av-sec="conv" aria-labelledby="av-conv-heading">
      <h2
        id="av-conv-heading"
        className="sticky top-0 z-10 m-0 flex items-center gap-1.5 bg-card px-3 pt-3 pb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground"
      >
        <T>Conversations by name</T> ·{" "}
        <span className="tabular-nums text-foreground">{hits.length}</span>
      </h2>
      <ul className="m-0 list-none p-0">
        {hits.map((hit) => {
          const existing = byId.get(hit.id);
          const renamed =
            existing && existing.name !== hit.matched
              ? gt` · now “${{ name: existing.name }}”`
              : "";
          const missing = existing ? "" : gt` · not in the list`;
          return (
            <li key={hit.id}>
              <button
                type="button"
                data-av-convrow=""
                data-act="convopen"
                data-id={hit.id}
                className="grid w-full cursor-pointer gap-0.5 border-0 border-b border-border bg-transparent px-3 py-1.5 text-left text-foreground hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none"
                onClick={() => onSelectConversation(hit.id)}
              >
                <span dir="auto" className="truncate text-xs">
                  {hit.matched}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {hit.project || "-"} · {gt`${{ time: ago(serverTime - hit.at) }} ago`}
                  {renamed}
                  {missing}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function handleListKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
  options: {
    readonly selectedId: string | null;
    readonly isDockedTeam: boolean;
    readonly isOpen: (id: string) => boolean;
    readonly onSelect: (id: string) => void;
    readonly onMenu?: ((id: string, row: HTMLElement) => void) | undefined;
    readonly onToggleOpen: (id: string, currentlyOpen: boolean) => void;
  },
): void {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target as HTMLElement | null;
  const row = target?.closest<HTMLElement>("[data-av-row][data-id]");
  if (!row) return;
  const id = row.dataset.id;
  if (!id) return;

  const list = event.currentTarget;
  const rows = () =>
    [...list.querySelectorAll<HTMLElement>("[data-av-row][data-id]")].filter(
      (el) => el.offsetParent !== null,
    );
  const move = (index: number) => {
    const visibleRows = rows();
    if (visibleRows.length === 0) return;
    const next = visibleRows[Math.max(0, Math.min(visibleRows.length - 1, index))];
    next?.focus();
    next?.scrollIntoView({ block: "nearest" });
  };

  switch (event.key) {
    case "Enter": {
      event.preventDefault();
      if (options.selectedId === id) options.onMenu?.(id, row);
      else options.onSelect(id);
      break;
    }
    case " ": {
      event.preventDefault();
      options.onSelect(id);
      break;
    }
    case "ArrowDown": {
      event.preventDefault();
      move(rows().indexOf(row) + 1);
      break;
    }
    case "ArrowUp": {
      event.preventDefault();
      move(rows().indexOf(row) - 1);
      break;
    }
    case "Home": {
      event.preventDefault();
      move(0);
      break;
    }
    case "End": {
      event.preventDefault();
      move(Number.POSITIVE_INFINITY);
      break;
    }
    case "ArrowLeft":
    case "ArrowRight": {
      if (!options.isDockedTeam) return;
      const wrap = row.closest("[data-av-tw]");
      if (!wrap?.querySelector("[data-av-chev]")) return;
      event.preventDefault();
      const close = event.key === "ArrowLeft";
      const open = options.isOpen(id);
      if (close === open) options.onToggleOpen(id, open);
      break;
    }
    default:
      break;
  }
}
