import { createEngineClient } from "@t3tools/agentville-client";
import * as Schema from "effect/Schema";
import { T, Var } from "gt-react";
import { useEffect, useState } from "react";
import { villageClient } from "../../village/store";

export const HelperStatusSchema = Schema.Struct({
  enabled: Schema.Boolean,
  callsToday: Schema.Number,
  lastError: Schema.NullOr(Schema.String),
  lastOkAt: Schema.NullOr(Schema.Number),
});
export type HelperStatus = typeof HelperStatusSchema.Type;

export interface HelperSettingsSectionProps {
  readonly client?: ReturnType<typeof createEngineClient>;
}

/**
 * Optional Haiku helper settings section (parity J2).
 *
 * Off by default. Reads and toggles `/api/agentville/helper` and displays today's call count and
 * any last error from the engine.
 */
export default function HelperSettingsSection({ client }: HelperSettingsSectionProps = {}) {
  const [status, setStatus] = useState<HelperStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch initial engine helper status on mount and abort in-flight request on unmount.
  useEffect(() => {
    const controller = new AbortController();
    const api = client ?? villageClient;
    api
      .get("/helper", HelperStatusSchema, { signal: controller.signal })
      .then((next) => {
        if (!controller.signal.aborted) {
          setStatus(next);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      });
    return () => controller.abort();
  }, [client]);

  async function toggleEnabled(enabled: boolean) {
    setBusy(true);
    setError(null);
    try {
      const api = client ?? villageClient;
      const next = await api.post("/helper", { enabled }, HelperStatusSchema);
      setStatus(next);
      setBusy(false);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  }

  return (
    <section className="space-y-1.5" data-agentville-settings="helper">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={status?.enabled ?? false}
          disabled={busy || status === null}
          onChange={(event) => {
            void toggleEnabled(event.target.checked);
          }}
        />
        <T>Helper (Haiku)</T>
      </label>
      <p className="text-xs text-muted-foreground">
        <T>
          Uses a small Haiku model through your Claude login for small background jobs. Off by
          default.
        </T>
      </p>
      {status !== null && (
        <p className="text-xs text-muted-foreground" role="status">
          <T>
            Calls today: <Var>{status.callsToday}</Var>
          </T>
          {status.lastError ? ` · ${status.lastError}` : ""}
        </p>
      )}
      {error !== null && (
        <p className="text-xs text-destructive-foreground" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
