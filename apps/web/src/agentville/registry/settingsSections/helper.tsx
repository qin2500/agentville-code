import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import { engine, useReading } from "../../usage/engine";

export const HelperStatusSchema = Schema.Struct({
  enabled: Schema.Boolean,
  callsToday: Schema.Number,
  lastError: Schema.NullOr(Schema.String),
  lastOkAt: Schema.NullOr(Schema.Number),
});
export type HelperStatus = typeof HelperStatusSchema.Type;

/**
 * Optional Haiku helper settings section (parity J2).
 *
 * Off by default. Reads and toggles `/api/agentville/helper` and displays today's call count and
 * any last error from the engine.
 */
export default function HelperSettingsSection() {
  const gt = useGT();
  const { data: status, error, unsaved, saving, save } = useReading("helper", HelperStatusSchema);
  const failure = unsaved || error;

  return (
    <section className="space-y-1.5" data-agentville-settings="helper">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={status?.enabled ?? false}
          disabled={saving || !status}
          onChange={(event) => {
            const enabled = event.target.checked;
            void save(
              () => engine.post("helper", { enabled }, HelperStatusSchema),
              (reason) => gt`Couldn't save the helper: ${{ reason }}`,
            );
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
      {status && (
        <p className="text-xs text-muted-foreground" role="status">
          <T>
            Calls today: <Var>{status.callsToday}</Var>
          </T>
          {status.lastError ? ` · ${status.lastError}` : ""}
        </p>
      )}
      {failure && (
        <p className="text-xs text-destructive-foreground" role="alert">
          {failure}
        </p>
      )}
    </section>
  );
}
