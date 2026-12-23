/**
 * The engine's terminal actions besides attaching: pop-out (one pane or the layout), plain panes
 * and observers. The engine builds every command; the page only names ids, a kind or a folder.
 */
import {
  ObserverResult,
  PlainTermResult,
  TermLayoutPopoutResult,
  TermPopoutRefusal,
  TermPopoutResult,
  type PlainTermKind,
  type TermLayoutPopoutRequest,
} from "@t3tools/agentville-contracts";
import * as Schema from "effect/Schema";

import { pageEngineHttp, type Fetch } from "../terminal/transport";

export type ActionOutcome<T> =
  | { readonly _tag: "Done"; readonly value: T }
  | {
      readonly _tag: "Refused";
      readonly status: number;
      readonly error: string | null;
      /** Pop-out only: which embedded PTYs already ended before it failed. */
      readonly closed: boolean | readonly string[];
    }
  | { readonly _tag: "Unreachable" };

export interface EngineActions {
  readonly popout: (agentId: string) => Promise<ActionOutcome<TermPopoutResult>>;
  readonly popoutLayout: (
    body: TermLayoutPopoutRequest,
  ) => Promise<ActionOutcome<TermLayoutPopoutResult>>;
  readonly openPlain: (
    kind: PlainTermKind,
    cwd?: string,
  ) => Promise<ActionOutcome<PlainTermResult>>;
  readonly openObserver: (agentId: string) => Promise<ActionOutcome<ObserverResult>>;
  /** End a plain pane's process (its × or leaving the view); best effort. */
  readonly end: (id: string) => Promise<void>;
}

const decodeRefusal = Schema.decodeUnknownOption(TermPopoutRefusal);
const decoders = {
  popout: Schema.decodeUnknownOption(TermPopoutResult),
  layout: Schema.decodeUnknownOption(TermLayoutPopoutResult),
  plain: Schema.decodeUnknownOption(PlainTermResult),
  observer: Schema.decodeUnknownOption(ObserverResult),
};

export function createEngineActions(options: {
  readonly httpBase: string;
  readonly fetch: Fetch;
}): EngineActions {
  const base = options.httpBase.replace(/\/+$/, "");
  const post = async <T>(
    path: string,
    body: unknown,
    decode: (
      input: unknown,
    ) => { readonly _tag: "Some"; readonly value: T } | { readonly _tag: "None" },
  ): Promise<ActionOutcome<T>> => {
    let response: Response;
    let json: unknown;
    try {
      response = await options.fetch(`${base}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      json = await response.json().catch(() => undefined);
    } catch {
      return { _tag: "Unreachable" };
    }
    if (response.ok) {
      const value = decode(json);
      if (value._tag === "Some") return { _tag: "Done", value: value.value };
      return { _tag: "Refused", status: 502, error: null, closed: false };
    }
    const refusal = decodeRefusal(json);
    return {
      _tag: "Refused",
      status: response.status,
      error: refusal._tag === "Some" ? refusal.value.error : null,
      closed: refusal._tag === "Some" ? (refusal.value.closed ?? false) : false,
    };
  };
  return {
    popout: (agentId) => post(`/term/${encodeURIComponent(agentId)}/popout`, {}, decoders.popout),
    popoutLayout: (body) => post("/termlayout/popout", body, decoders.layout),
    openPlain: (kind, cwd) => post("/term-plain", cwd ? { kind, cwd } : { kind }, decoders.plain),
    openObserver: (agentId) => post("/observer", { id: agentId }, decoders.observer),
    end: async (id) => {
      await options
        .fetch(`${base}/term/${encodeURIComponent(id)}`, { method: "DELETE" })
        .catch(() => undefined);
    },
  };
}

let actions: EngineActions | null = null;

export function engineActions(): EngineActions {
  actions ??= createEngineActions(pageEngineHttp());
  return actions;
}

/** Tests swap the engine for a fake; null goes back to this page's. */
export function configureEngineActions(next: EngineActions | null): void {
  actions = next;
}
