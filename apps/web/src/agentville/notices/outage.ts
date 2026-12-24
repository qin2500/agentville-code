/**
 * What this page knows of an engine that doesn't answer, kept for the same page after a reload. The
 * app reloads once it has restarted the engine, and then the wait for the reason must not begin
 * again.
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const KEY = "agentville.engine.outage";
/** Opened again later than this, it is a new start: an engine may have run in between. */
const FRESH_MS = 30_000;

const Outage = Schema.Struct({
  /** When our server first said that no engine runs. */
  since: Schema.NullOr(Schema.Number),
  /** Failed polls in a row. */
  failed: Schema.Number,
  /** An engine had answered this page before. */
  answered: Schema.Boolean,
});
export type Outage = typeof Outage.Type;
const NONE: Outage = { since: null, failed: 0, answered: false };

const decodeKept = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ ...Outage.fields, leftAt: Schema.Number })),
);

/** Null for anything that isn't an outage left behind a moment ago. */
export function readKept(text: string | null, now: number): Outage | null {
  const kept = Option.getOrNull(decodeKept(text));
  if (!kept || now < kept.leftAt || now - kept.leftAt > FRESH_MS) return null;
  const { since, failed, answered } = kept;
  return { since, failed, answered };
}

function takeKept() {
  try {
    const text = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return readKept(text, Date.now());
  } catch {
    return null; // Storage is off: the wait begins again.
  }
}

/** From before the reload, until an engine answers. */
let before: Outage = typeof window === "undefined" ? NONE : (takeKept() ?? NONE);
let current = NONE;

export const outageBefore = () => before;
/** Once: the first answer after the reload either goes on from there or ends it. */
export function takeSince() {
  const { since } = before;
  before = { ...before, since: null };
  return since;
}
export const noteOutage = (known: Partial<Outage>) => void (current = { ...current, ...known });
export const endOutage = () => void (before = current = NONE);

if (typeof window !== "undefined")
  window.addEventListener("pagehide", () => {
    if (current.failed === 0) return;
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ ...current, leftAt: Date.now() }));
    } catch {
      // As above.
    }
  });
