/**
 * The engine's terminal routes and socket frames, from `server/pty.mjs` and `server/serve.mjs` in
 * the Agentville repository. Only control frames are decoded; terminal output never is.
 */
import * as Schema from "effect/Schema";

/** The terminal app "Open" would use; null hides the button. */
export const OpenTarget = Schema.Struct({ terminal: Schema.NullOr(Schema.String) });
export type OpenTarget = typeof OpenTarget.Type;

export const TerminalSummary = Schema.Struct({
  available: Schema.Boolean,
  /** Agent ids with a built-in terminal running. */
  running: Schema.Array(Schema.String),
  plain: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      kind: Schema.String,
      title: Schema.String,
      cwd: Schema.NullOr(Schema.String),
      agentId: Schema.NullOr(Schema.String),
    }),
  ),
});
export type TerminalSummary = typeof TerminalSummary.Type;

/** The engine refuses (and never passes to a PTY) a size outside these bounds. */
export const TERM_MIN_COLS = 20;
export const TERM_MIN_ROWS = 5;
export const TERM_MAX_COLS = 500;
export const TERM_MAX_ROWS = 300;

/**
 * What a PTY runs: a background job's `claude attach` client, the conversation's own process, or
 * a plain terminal's shell. An engine may add kinds; treat an unknown one like `resume`.
 */
export const TermKind = Schema.String;
export type TermKind = typeof TermKind.Type;

/**
 * Why a PTY ended: `exit` (its process), `stop` (DELETE), `idle` (no viewer for 10 minutes),
 * `popout` (moved to an external terminal), `shutdown` / `server-restart` (the engine went down).
 */
export const TermEndReason = Schema.String;
export type TermEndReason = typeof TermEndReason.Type;

/**
 * The body of `POST /term/:id`. The engine picks the command; a page may only name the boot it
 * re-attaches from (so a session that ended meanwhile is never restarted) and its own size.
 */
export const TermOpenRequest = Schema.Struct({
  reattach: Schema.optionalKey(Schema.String),
  cols: Schema.optionalKey(Schema.Number),
  rows: Schema.optionalKey(Schema.Number),
});
export type TermOpenRequest = typeof TermOpenRequest.Type;

export const TermOpenResult = Schema.Struct({
  ticket: Schema.String,
  /** The PTY was already running: this re-attaches to it. */
  existing: Schema.Boolean,
  kind: TermKind,
  name: Schema.String,
  /** This engine run's id; a re-attach names it. */
  boot: Schema.String,
});
export type TermOpenResult = typeof TermOpenResult.Type;

/** `410` from `POST /term/:id` with `reattach`: the session ended while the page was away. */
export const TermEnded = Schema.Struct({
  ended: Schema.Literal(true),
  why: TermEndReason,
});
export type TermEnded = typeof TermEnded.Type;

export const TermStopResult = Schema.Struct({ stopped: Schema.Boolean });
export type TermStopResult = typeof TermStopResult.Type;

/** `GET /term/:id/job?since=`: anything but these counts as `pending`. */
export const TermJobState = Schema.Struct({ state: Schema.String });
export type TermJobState = typeof TermJobState.Type;

export const TermAttachedFrame = Schema.Struct({
  type: Schema.Literal("attached"),
  name: Schema.String,
  kind: TermKind,
  /** Bytes in the snapshot frame that follows. */
  replay: Schema.Number,
  /** The PTY's size, which the snapshot was taken at. */
  cols: Schema.Number,
  rows: Schema.Number,
});

export const TermPongFrame = Schema.Struct({ type: Schema.Literal("pong") });

export const TermEndingFrame = Schema.Struct({
  type: Schema.Literal("ending"),
  why: TermEndReason,
});

export const TermExitFrame = Schema.Struct({
  type: Schema.Literal("exit"),
  code: Schema.NullOr(Schema.Number),
  signal: Schema.NullOr(Schema.String),
  why: Schema.NullOr(TermEndReason),
});

export const TermServerFrame = Schema.Union([
  TermAttachedFrame,
  TermPongFrame,
  TermEndingFrame,
  TermExitFrame,
]);
export type TermServerFrame = typeof TermServerFrame.Type;

export const TermInputFrame = Schema.Struct({ type: Schema.Literal("input"), data: Schema.String });

/** `repaint` at an unchanged size nudges the PTY a column and back, so a TUI redraws. */
export const TermResizeFrame = Schema.Struct({
  type: Schema.Literal("resize"),
  cols: Schema.Number,
  rows: Schema.Number,
  repaint: Schema.optionalKey(Schema.Boolean),
});

export const TermPingFrame = Schema.Struct({ type: Schema.Literal("ping") });

export const TermClientFrame = Schema.Union([TermInputFrame, TermResizeFrame, TermPingFrame]);
export type TermClientFrame = typeof TermClientFrame.Type;

/** `POST /term/:id/popout`: the embedded PTY ended (`closed`) and the terminal app opened it. */
export const TermPopoutResult = Schema.Struct({
  ok: Schema.Literal(true),
  terminal: Schema.String,
  closed: Schema.Boolean,
});
export type TermPopoutResult = typeof TermPopoutResult.Type;

/**
 * A refused pop-out. `closed` says which embedded PTYs already ended before the failure: true or
 * false for one terminal, the ids for a layout.
 */
export const TermPopoutRefusal = Schema.Struct({
  error: Schema.String,
  closed: Schema.optionalKey(Schema.Union([Schema.Boolean, Schema.Array(Schema.String)])),
});
export type TermPopoutRefusal = typeof TermPopoutRefusal.Type;

/** A split layout as the engine reads it: leaves `{ id }`, splits `{ dir, ratio, a, b }`. */
export interface TermLayoutLeaf {
  readonly id: string;
}
export interface TermLayoutSplit {
  readonly dir: "row" | "column";
  readonly ratio: number;
  readonly a: TermLayoutNode;
  readonly b: TermLayoutNode;
}
export type TermLayoutNode = TermLayoutLeaf | TermLayoutSplit;

/**
 * `POST /termlayout/popout`: one Ghostty window with the same splits. `cell` is the page's cell
 * size in points and `size` its terminal area, used to place the dividers.
 */
export interface TermLayoutPopoutRequest {
  readonly layout: TermLayoutNode;
  readonly focus?: string;
  readonly cell?: { readonly w: number; readonly h: number };
  readonly size?: { readonly w: number; readonly h: number };
}

export const TermLayoutPopoutResult = Schema.Struct({
  ok: Schema.Literal(true),
  terminal: Schema.String,
  panes: Schema.Number,
  closed: Schema.Array(Schema.String),
});
export type TermLayoutPopoutResult = typeof TermLayoutPopoutResult.Type;

/** What `POST /term-plain` starts: the login shell or an interactive CLI, in a known folder. */
export const PlainTermKind = Schema.Literals(["shell", "claude", "codex"]);
export type PlainTermKind = typeof PlainTermKind.Type;

/** Plain terminal ids start with this; they are not agents. */
export const PLAIN_TERM_PREFIX = "shell:";

export const PlainTermResult = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  name: Schema.String,
  cwd: Schema.NullOr(Schema.String),
});
export type PlainTermResult = typeof PlainTermResult.Type;

/** `POST /observer`: a read-only side Claude in a plain pane, watching agent `target`. */
export const ObserverResult = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  target: Schema.String,
});
export type ObserverResult = typeof ObserverResult.Type;
