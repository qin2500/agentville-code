declare module "*/upstream/web/src/tree-model.js" {
  import type { Agent } from "@t3tools/agentville-client";
  interface Pill {
    n: number;
    open: boolean;
  }
  interface Node {
    a: Agent;
    kids: Node[];
    ctx: boolean;
    collapsed: boolean;
    hidden: number;
    pill: Pill | null;
  }
  interface Group {
    key: string;
    project: string;
    roots: Node[];
    pill: Pill | null;
  }
  interface Tree {
    groups: Group[];
    shown: number;
    total: number;
    pills: string[];
    match: Set<string>;
  }
  export function buildTree(
    agents: readonly Agent[],
    options: {
      matches?: (agent: Agent) => boolean;
      open?: Set<string>;
      collapsed?: Set<string>;
      allOpen?: boolean;
      rank?: (agent: Agent) => number;
    },
  ): Tree;
  export function outline(
    tree: Tree,
  ): Array<
    { id: string; level: number; setsize: number; pos: number } & (
      | { kind: "head"; group: Group; node?: never }
      | { kind: "node"; node: Node; group?: never }
    )
  >;
  export function family(
    tree: Tree,
    id: string,
  ): { parent: string | null; kids: string[]; prev: string | null; next: string | null } | null;
  export function layout(
    tree: Tree,
    options: { wrap: number },
  ): {
    width: number;
    height: number;
    path: string;
    items: Map<string, { x: number; y: number; w: number; h: number }>;
  };
}
