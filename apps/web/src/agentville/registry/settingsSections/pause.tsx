import { T, msg, useGT, useMessages } from "gt-react";
import { UsagePause } from "@t3tools/agentville-client";
import * as S from "effect/Schema";
import { engine, useReading } from "../../usage/engine";

const toggle = S.Struct({ enabled: S.Boolean });
function Option({
  path,
  label,
  reading,
}: {
  path: string;
  label: string;
  reading: ReturnType<typeof useReading<typeof toggle.Type>>;
}) {
  const gt = useGT();
  return (
    <div>
      {reading.data && (
        <label>
          <input
            type="checkbox"
            checked={reading.data.enabled}
            disabled={reading.saving}
            onChange={(e) => {
              const enabled = e.currentTarget.checked;
              void reading.save(
                () => engine.post(path, { enabled }, toggle),
                (reason) => gt`Couldn't save this: ${{ reason }}`,
              );
            }}
          />{" "}
          {label}
        </label>
      )}
      {reading.unsaved && (
        <p role="alert" className="text-destructive-foreground">
          {reading.unsaved}
        </p>
      )}
    </div>
  );
}
export default function Pause({
  reading,
}: {
  reading: ReturnType<typeof useReading<typeof UsagePause.Type>>;
}) {
  const m = useMessages();
  const sub = useReading("sub-limit", toggle);
  const compact = useReading("switch-compact", toggle);
  // Three requests, one section: the same trouble is told once.
  const errors = new Set([reading.error, sub.error, compact.error].filter(Boolean));
  return (
    <section className="space-y-1">
      <h3 className="font-medium">
        <T>Usage limits</T>
      </h3>
      {[...errors].map((error) => (
        <p key={error} role="alert" className="text-destructive-foreground">
          {error}
        </p>
      ))}
      <Option
        reading={reading}
        path="usage-pause"
        label={m(msg("Pause agents when all accounts are out"))}
      />
      <p>
        <T>Agents resume in stages when usage returns.</T>
      </p>
      <Option
        reading={sub}
        path="sub-limit"
        label={m(msg("Tell parents to resume subagents stopped by limits"))}
      />
      <Option
        reading={compact}
        path="switch-compact"
        label={m(msg("Compact large idle jobs when switching"))}
      />
    </section>
  );
}
