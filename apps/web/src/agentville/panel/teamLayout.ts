import type { Agent } from "@t3tools/agentville-client";
import {
  BUCKET_RANK,
  folds,
  isCrowned,
  isError,
  isPrompt,
  pinned,
  shortId,
  type BucketFilter,
  type InstructionMap,
  type InstructionSize,
} from "./model";

export const SOLO_OPEN_KEY = "__solo";
const QUIET_TEAM_MS = 10 * 60_000;
const FALLBACK_PROJECT = "-";

export interface PanelFilters {
  readonly projects: ReadonlyArray<string>;
  readonly harness: ReadonlyArray<string>;
  readonly roles: ReadonlyArray<string>;
  readonly bucket: BucketFilter | null;
  readonly showHidden: boolean;
}

export interface AgentIndex {
  readonly visible: ReadonlyArray<Agent>;
  readonly hidden: ReadonlyArray<Agent>;
  readonly byId: ReadonlyMap<string, Agent>;
  readonly kids: ReadonlyMap<string, ReadonlyArray<Agent>>;
}

export function buildAgentIndex(allAgents: ReadonlyArray<Agent>, showHidden: boolean): AgentIndex {
  const hidden: Agent[] = [];
  const visible: Agent[] = [];
  for (const agent of allAgents) {
    if (agent.hidden) hidden.push(agent);
    if (showHidden || !agent.hidden) visible.push(agent);
  }
  const byId = new Map<string, Agent>(visible.map((a) => [a.id, a]));
  const kids = new Map<string, Agent[]>();
  for (const agent of visible) {
    if (agent.parentId && byId.has(agent.parentId)) {
      const list = kids.get(agent.parentId);
      if (list) list.push(agent);
      else kids.set(agent.parentId, [agent]);
    }
  }
  return { visible, hidden, byId, kids };
}

/** Visible descendants of a hidden agent (its team stays on screen without it). */
export function visibleTeamOf(allAgents: ReadonlyArray<Agent>, parentId: string): Agent[] {
  const out: Agent[] = [];
  const seen = new Set<string>([parentId]);
  const walk = (id: string) => {
    for (const candidate of allAgents) {
      if (candidate.parentId !== id || candidate.hidden || seen.has(candidate.id)) continue;
      seen.add(candidate.id);
      out.push(candidate);
      walk(candidate.id);
    }
  };
  walk(parentId);
  return out;
}

export function matchesQuery(agent: Agent, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const prTerm = q.replace(/^#/, "");
  if (
    [agent.name, agent.title, agent.project].some((v) => Boolean(v) && v.toLowerCase().includes(q))
  ) {
    return true;
  }
  if (agent.prs.some((pr) => String(pr.id).includes(prTerm))) return true;
  const idLower = agent.id.toLowerCase();
  if (idLower.startsWith(q)) return true;
  return idLower.split(":").slice(1).join(":").startsWith(q);
}

export function matchesFilters(agent: Agent, filters: PanelFilters, query: string): boolean {
  if (
    filters.projects.length > 0 &&
    !filters.projects.includes(agent.project || FALLBACK_PROJECT)
  ) {
    return false;
  }
  if (filters.harness.length > 0 && !filters.harness.includes(agent.harness)) return false;
  if (filters.roles.length > 0 && !filters.roles.includes(agent.role)) return false;
  if (filters.bucket) {
    if (filters.bucket === "error") {
      if (!isError(agent)) return false;
    } else if (filters.bucket === "prompt") {
      if (!isPrompt(agent)) return false;
    } else if (agent.bucket !== filters.bucket) {
      return false;
    }
  }
  return matchesQuery(agent, query);
}

export function isFiltering(filters: PanelFilters, query: string): boolean {
  return Boolean(
    query.trim() ||
    filters.projects.length > 0 ||
    filters.harness.length > 0 ||
    filters.roles.length > 0 ||
    filters.bucket,
  );
}

export interface TeamSets {
  readonly match: ReadonlySet<string>;
  readonly keep: ReadonlySet<string>;
}

export function computeTeamSets(
  agents: ReadonlyArray<Agent>,
  byId: ReadonlyMap<string, Agent>,
  filters: PanelFilters,
  query: string,
): TeamSets {
  const match = new Set<string>();
  for (const agent of agents) {
    if (matchesFilters(agent, filters, query)) match.add(agent.id);
  }
  const keep = new Set<string>(match);
  for (const id of match) {
    let parentId = byId.get(id)?.parentId ?? null;
    let guard = 0;
    while (parentId && byId.has(parentId) && !keep.has(parentId) && guard++ < 50) {
      keep.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
  }
  return { match, keep };
}

export function ancestorsOf(id: string, byId: ReadonlyMap<string, Agent>): string[] {
  const out: string[] = [];
  let parentId = byId.get(id)?.parentId ?? null;
  let guard = 0;
  while (parentId && byId.has(parentId) && guard++ < 50) {
    out.push(parentId);
    parentId = byId.get(parentId)?.parentId ?? null;
  }
  return out;
}

export function computeRevealed(
  sets: TeamSets,
  byId: ReadonlyMap<string, Agent>,
  filters: PanelFilters,
  query: string,
  selectedId: string | null,
): Set<string> {
  const revealed = new Set<string>();
  if (isFiltering(filters, query)) {
    for (const id of sets.match) {
      const up = ancestorsOf(id, byId);
      for (const p of up) revealed.add(p);
      if (up.length === 0 && byId.get(id)?.bucket === "resting") revealed.add(SOLO_OPEN_KEY);
    }
  }
  const selected = selectedId ? byId.get(selectedId) : undefined;
  if (selected) {
    const up = ancestorsOf(selected.id, byId);
    for (const p of up) revealed.add(p);
    if (up.length === 0 && selected.bucket === "resting") revealed.add(SOLO_OPEN_KEY);
  }
  return revealed;
}

function descendantsOf(
  agent: Agent,
  kids: ReadonlyMap<string, ReadonlyArray<Agent>>,
  seen = new Set<string>([agent.id]),
): Agent[] {
  const out: Agent[] = [];
  for (const child of kids.get(agent.id) ?? []) {
    if (seen.has(child.id)) continue;
    seen.add(child.id);
    out.push(child, ...descendantsOf(child, kids, seen));
  }
  return out;
}

function worstBucketRank(
  agent: Agent,
  kids: ReadonlyMap<string, ReadonlyArray<Agent>>,
  seen = new Set<string>(),
): number {
  if (seen.has(agent.id)) return 3;
  seen.add(agent.id);
  let best = BUCKET_RANK[agent.bucket];
  for (const child of kids.get(agent.id) ?? []) {
    const childRank = worstBucketRank(child, kids, seen);
    if (childRank < best) best = childRank;
  }
  return best;
}

export type WorstTone = "error" | "stalled" | "waiting" | "building" | "resting";

const RANK_TO_TONE: readonly WorstTone[] = ["stalled", "waiting", "building", "resting"];

export interface StatusTallies {
  readonly error: number;
  readonly stalled: number;
  readonly waiting: number;
  readonly building: number;
  readonly resting: number;
}

export function computeTallies(agents: ReadonlyArray<Agent>): StatusTallies {
  let error = 0;
  let stalled = 0;
  let waiting = 0;
  let building = 0;
  let resting = 0;
  for (const agent of agents) {
    if (isError(agent)) error += 1;
    else if (agent.bucket === "stalled") stalled += 1;
    else if (agent.bucket === "waiting") waiting += 1;
    else if (agent.bucket === "building") building += 1;
    else resting += 1;
  }
  return { error, stalled, waiting, building, resting };
}

export function computeDuplicateLookup(
  agents: ReadonlyArray<Agent>,
  query: string,
  restExpandedCount: number,
): (agent: Agent) => string {
  const awakeCount = new Map<string, number>();
  const allCount = new Map<string, number>();
  for (const agent of agents) {
    if (agent.hidden) continue;
    allCount.set(agent.name, (allCount.get(agent.name) ?? 0) + 1);
    if (!folds(agent)) awakeCount.set(agent.name, (awakeCount.get(agent.name) ?? 0) + 1);
  }
  const restingShown = Boolean(query.trim()) || restExpandedCount > 0;
  return (agent: Agent) => {
    const counts = agent.bucket === "resting" || restingShown ? allCount : awakeCount;
    return (counts.get(agent.name) ?? 0) > 1 ? shortId(agent.id) : "";
  };
}

export interface FullTeamCard {
  readonly kind: "team";
  readonly key: string;
  readonly head: Agent;
  readonly projectLabel: string | null;
  readonly tone: WorstTone;
  readonly tally: StatusTallies | null;
  readonly members: ReadonlyArray<{ readonly agent: Agent; readonly ctx: boolean }>;
  readonly restCount: number;
  readonly headCtx: boolean;
}

export interface FullSoloCard {
  readonly kind: "solo";
  readonly key: string;
  readonly project: string;
  readonly labelled: boolean;
  readonly tone: WorstTone;
  readonly awake: ReadonlyArray<{ readonly agent: Agent; readonly ctx: boolean }>;
  readonly restCount: number;
}

export type FullCard = FullTeamCard | FullSoloCard;

export interface QuietChipItem {
  readonly id: string;
  readonly name: string;
  readonly count: number;
}

export interface FullTeamSection {
  readonly kind: "crowns" | "project" | "shared";
  readonly key: string;
  readonly projectName?: string | undefined;
  readonly hasEarlierSections?: boolean | undefined;
  readonly instructions?: InstructionSize | undefined;
  readonly tally: StatusTallies | null;
  readonly cards: ReadonlyArray<FullCard>;
  readonly quiet: ReadonlyArray<QuietChipItem>;
}

export function buildFullTeamSections(input: {
  readonly agents: ReadonlyArray<Agent>;
  readonly byId: ReadonlyMap<string, Agent>;
  readonly kids: ReadonlyMap<string, ReadonlyArray<Agent>>;
  readonly sets: TeamSets;
  readonly awakeAt: Map<string, number>;
  readonly now: number;
  readonly rankOf: (a: Agent) => number;
  readonly query: string;
  readonly instructions?: InstructionMap | undefined;
}): ReadonlyArray<FullTeamSection> {
  const { agents, byId, kids, sets, awakeAt, now, rankOf, query, instructions } = input;
  const byRank = (a: Agent, b: Agent) => rankOf(a) - rankOf(b);
  const kidsOf = (a: Agent) => kids.get(a.id) ?? [];
  const kept = (a: Agent) => sets.keep.has(a.id);
  const hasQuery = Boolean(query.trim());
  const live = (a: Agent) => !folds(a) || (hasQuery && sets.match.has(a.id));
  const hasCard = (a: Agent) => kidsOf(a).some(kept);

  const isQuiet = (a: Agent): boolean => {
    const group = [a, ...descendantsOf(a, kids)];
    if (group.some(live)) awakeAt.set(a.id, now);
    return now - (awakeAt.get(a.id) ?? 0) > QUIET_TEAM_MS;
  };

  const makeTeamCard = (head: Agent, projectLabel: string | null): FullTeamCard => {
    const all = [head, ...descendantsOf(head, kids)];
    const tone: WorstTone = all.some(isError)
      ? "error"
      : (RANK_TO_TONE[worstBucketRank(head, kids)] ?? "resting");
    const members: Array<{ readonly agent: Agent; readonly ctx: boolean }> = [];
    let restCount = 0;
    for (const child of kidsOf(head).filter(kept).toSorted(byRank)) {
      if (isCrowned(child) || kidsOf(child).some(kept)) continue;
      if (!live(child)) {
        restCount += 1;
        continue;
      }
      members.push({ agent: child, ctx: !sets.match.has(child.id) });
    }
    return {
      kind: "team",
      key: `card:${head.id}`,
      head,
      projectLabel,
      tone,
      tally: all.length > 1 ? computeTallies(all.slice(1)) : null,
      members,
      restCount,
      headCtx: !sets.match.has(head.id),
    };
  };

  const makeSoloCard = (
    project: string,
    solos: ReadonlyArray<Agent>,
    labelled: boolean,
  ): FullSoloCard => {
    const awakeAgents = solos.filter(live).toSorted(byRank);
    const minRank = Math.min(...awakeAgents.map((a) => BUCKET_RANK[a.bucket]));
    const tone: WorstTone = awakeAgents.some(isError)
      ? "error"
      : (RANK_TO_TONE[minRank] ?? "resting");
    return {
      kind: "solo",
      key: `solocard:${project}`,
      project,
      labelled,
      tone,
      awake: awakeAgents.map((agent) => ({ agent, ctx: !sets.match.has(agent.id) })),
      restCount: solos.length - awakeAgents.length,
    };
  };

  const crowns = agents.filter((a) => kept(a) && isCrowned(a)).toSorted(byRank);
  const inCrown = new Set<string>();
  for (const crown of crowns) {
    inCrown.add(crown.id);
    for (const child of kidsOf(crown)) {
      if (kept(child) && !hasCard(child) && !isCrowned(child)) inCrown.add(child.id);
    }
  }

  const heads = agents.filter((a) => kept(a) && !isCrowned(a) && hasCard(a));
  const headSet = new Set(heads.map((h) => h.id));
  const roots = agents.filter((a) => !a.parentId || !byId.has(a.parentId));

  type Slot = { cards: Agent[]; solos: Agent[]; quiet: Agent[]; all: Agent[] };
  const placed = new Map<string, Slot>();
  const slotOf = (project: string): Slot => {
    let slot = placed.get(project);
    if (!slot) {
      slot = { cards: [], solos: [], quiet: [], all: [] };
      placed.set(project, slot);
    }
    return slot;
  };

  for (const agent of agents) {
    if (kept(agent) && !inCrown.has(agent.id)) {
      slotOf(agent.project || FALLBACK_PROJECT).all.push(agent);
    }
  }
  for (const head of heads) {
    const slot = slotOf(head.project || FALLBACK_PROJECT);
    if (isQuiet(head)) slot.quiet.push(head);
    else slot.cards.push(head);
  }
  for (const root of roots) {
    if (kept(root) && !isCrowned(root) && !headSet.has(root.id)) {
      slotOf(root.project || FALLBACK_PROJECT).solos.push(root);
    }
  }

  const firstRank = (slot: Slot) => Math.min(...slot.all.map(rankOf));
  const projects = [...placed.entries()].toSorted((x, y) => firstRank(x[1]) - firstRank(y[1]));

  const sections: FullTeamSection[] = [];
  const shared: FullCard[] = [];

  if (crowns.length > 0) {
    const awakeCrowns = crowns.filter((a) => !isQuiet(a));
    const awakeIds = new Set(awakeCrowns.map((a) => a.id));
    const quietCrowns = crowns.filter((a) => !awakeIds.has(a.id));
    const crownAll = crowns.flatMap((a) => [a, ...descendantsOf(a, kids)]).filter(kept);
    sections.push({
      kind: "crowns",
      key: "fcrowns",
      tally: computeTallies(crownAll),
      cards: awakeCrowns.map((a) => makeTeamCard(a, a.project || FALLBACK_PROJECT)),
      quiet: quietCrowns.map((a) => ({
        id: a.id,
        name: a.name,
        count: descendantsOf(a, kids).length + 1,
      })),
    });
  }

  for (const [project, group] of projects) {
    const awakeSolos = group.solos.filter(live);
    if (group.cards.length === 0 && awakeSolos.length === 0) continue;
    if (group.cards.length + (awakeSolos.length > 0 ? 1 : 0) === 1 && group.quiet.length === 0) {
      shared.push(
        group.cards.length > 0
          ? makeTeamCard(group.cards[0]!, project)
          : makeSoloCard(project, group.solos, true),
      );
      continue;
    }
    const cards: FullCard[] = group.cards.toSorted(byRank).map((a) => makeTeamCard(a, null));
    if (awakeSolos.length > 0) cards.push(makeSoloCard(project, group.solos, false));
    sections.push({
      kind: "project",
      key: `fproj:${project}`,
      projectName: project,
      ...(instructions?.[project] ? { instructions: instructions[project] } : {}),
      tally: computeTallies(group.all),
      cards,
      quiet: group.quiet.map((a) => ({
        id: a.id,
        name: a.name,
        count: descendantsOf(a, kids).length + 1,
      })),
    });
  }

  if (shared.length > 0) {
    sections.push({
      kind: "shared",
      key: "fshared",
      hasEarlierSections: sections.length > 0,
      tally: null,
      cards: shared,
      quiet: [],
    });
  }

  return sections;
}

export interface DockedTreeNode {
  readonly agent: Agent;
  readonly depth: number;
  readonly ctx: boolean;
  readonly hasKids: boolean;
  readonly open: boolean;
  readonly summary: { readonly count: number; readonly tally: StatusTallies } | null;
  readonly children: ReadonlyArray<DockedTreeNode>;
  readonly restCount: number;
  readonly pins: ReadonlyArray<{ readonly agent: Agent; readonly ctx: boolean }>;
}

export interface DockedTeamModel {
  readonly teamCount: number;
  readonly anyTeamOpen: boolean;
  readonly crowns: ReadonlyArray<DockedTreeNode>;
  readonly crownsCount: number;
  readonly crownsTally: StatusTallies;
  readonly heads: ReadonlyArray<DockedTreeNode>;
  readonly solos: ReadonlyArray<{ readonly agent: Agent; readonly ctx: boolean }>;
  readonly solosTotal: number;
  readonly solosTally: StatusTallies;
  readonly restSolos: number;
  readonly soloOpen: boolean;
}

export function buildDockedTeamModel(input: {
  readonly agents: ReadonlyArray<Agent>;
  readonly byId: ReadonlyMap<string, Agent>;
  readonly kids: ReadonlyMap<string, ReadonlyArray<Agent>>;
  readonly sets: TeamSets;
  readonly teamOpen: ReadonlySet<string>;
  readonly revealed: ReadonlySet<string>;
  readonly unrevealed: ReadonlySet<string>;
  readonly restExpanded: ReadonlySet<string>;
  readonly rankOf: (a: Agent) => number;
  readonly query: string;
}): DockedTeamModel {
  const { agents, byId, kids, sets, teamOpen, revealed, unrevealed, restExpanded, rankOf, query } =
    input;
  const byRank = (a: Agent, b: Agent) => rankOf(a) - rankOf(b);
  const kidsOf = (a: Agent) => kids.get(a.id) ?? [];
  const isOpen = (id: string) => !unrevealed.has(id) && (teamOpen.has(id) || revealed.has(id));
  const hasQuery = Boolean(query.trim());

  const splitKids = (agent: Agent) => {
    const allKids = kidsOf(agent)
      .filter((k) => sets.keep.has(k.id) && !isCrowned(k))
      .toSorted(byRank);
    if (hasQuery || restExpanded.has(agent.id)) return { shown: allKids, rest: 0 };
    const shown = allKids.filter((k) => !folds(k) || kidsOf(k).length > 0);
    return { shown, rest: allKids.length - shown.length };
  };

  const seen = new Set<string>();
  const buildNode = (agent: Agent, depth: number): DockedTreeNode => {
    seen.add(agent.id);
    const { shown, rest } = splitKids(agent);
    const hasKids = shown.length + rest > 0;
    const open = hasKids && isOpen(agent.id);
    let summary: { readonly count: number; readonly tally: StatusTallies } | null = null;
    const children: DockedTreeNode[] = [];
    const pins: Array<{ readonly agent: Agent; readonly ctx: boolean }> = [];

    if (hasKids && !open) {
      const desc = descendantsOf(agent, kids).filter((d) => sets.keep.has(d.id));
      if (desc.length > 0) {
        summary = { count: desc.length, tally: computeTallies(desc) };
      }
      for (const d of desc) {
        // A crowned agent has its own row under Crowns, so it is never pinned a second time.
        if (
          !isCrowned(d) &&
          (pinned(d) || ((isPrompt(d) || d.notice) && !d.hidden)) &&
          !seen.has(d.id)
        ) {
          seen.add(d.id);
          pins.push({ agent: d, ctx: !sets.match.has(d.id) });
        }
      }
    } else if (open) {
      for (const child of shown) {
        if (!seen.has(child.id)) children.push(buildNode(child, depth + 1));
      }
    }

    return {
      agent,
      depth,
      ctx: !sets.match.has(agent.id),
      hasKids,
      open,
      summary,
      children,
      restCount: open ? rest : 0,
      pins,
    };
  };

  const top = agents
    .filter((a) => sets.keep.has(a.id) && (isCrowned(a) || !a.parentId || !byId.has(a.parentId)))
    .toSorted(byRank);
  const crownAgents = top.filter(isCrowned);
  const headAgents = top.filter((a) => !isCrowned(a) && kidsOf(a).some((k) => sets.keep.has(k.id)));
  const headIdSet = new Set(headAgents.map((a) => a.id));
  const soloAgents = top.filter((a) => !isCrowned(a) && !headIdSet.has(a.id));

  const restSolos = hasQuery ? 0 : soloAgents.filter(folds).length;
  const soloOpen = restSolos === 0 || isOpen(SOLO_OPEN_KEY);
  const soloShown = soloOpen ? soloAgents : soloAgents.filter((a) => !folds(a));

  const teams = [...crownAgents, ...headAgents].filter((a) =>
    kidsOf(a).some((k) => sets.keep.has(k.id)),
  );
  const crownsAll = crownAgents
    .flatMap((a) => [a, ...descendantsOf(a, kids)])
    .filter((a) => sets.keep.has(a.id));

  return {
    teamCount: teams.length,
    anyTeamOpen: teams.some((a) => isOpen(a.id)),
    crowns: crownAgents.map((a) => buildNode(a, 0)),
    crownsCount: crownAgents.length,
    crownsTally: computeTallies(crownsAll),
    heads: headAgents.map((a) => buildNode(a, 0)),
    solos: soloShown.map((agent) => ({ agent, ctx: !sets.match.has(agent.id) })),
    solosTotal: soloAgents.length,
    solosTally: computeTallies(soloAgents),
    restSolos,
    soloOpen,
  };
}
