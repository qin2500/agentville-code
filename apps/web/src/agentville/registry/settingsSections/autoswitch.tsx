import { T, msg, useGT, useMessages } from "gt-react";
import { SpendReport } from "@t3tools/agentville-client";
import * as S from "effect/Schema";
import { engine, useReading } from "../../usage/engine";
import { time } from "../../usage/display";

export default function Autoswitch({
  reading,
}: {
  reading: ReturnType<typeof useReading<typeof SpendReport.Type>>;
}) {
  const gt = useGT();
  const m = useMessages();
  const a = reading.data?.autoSwitch;
  const failure = (reading.unsaved || reading.error) && (
    <p role="alert" className="text-destructive-foreground">
      {reading.unsaved || reading.error}
    </p>
  );
  if (!a)
    return failure ? (
      <section>
        <h3 className="font-medium">
          <T>Auto-switch</T>
        </h3>
        {failure}
      </section>
    ) : null;
  const last = a.last;
  return (
    <section>
      <label className="font-medium">
        <input
          type="checkbox"
          role="switch"
          disabled={reading.saving}
          checked={a.enabled}
          onChange={(e) => {
            const enabled = e.currentTarget.checked;
            void reading.save(
              () => engine.post("autoswitch", { enabled }, S.Unknown),
              (reason) => gt`Couldn't save auto-switch: ${{ reason }}`,
            );
          }}
        />{" "}
        <T>Auto-switch</T>
      </label>
      {failure}
      <p>
        {a.enabled
          ? m(
              msg(
                "Checks every minute. At 95% or within five minutes of running out, Agentville looks for an account with 20% room and favors weekly resets within 36 hours. A manual pick is left only when it is out.",
              ),
            )
          : m(
              msg(
                "Manual switches only. No automatic switches for the pool, company seats or quarantine.",
              ),
            )}
      </p>
      {a.enabled && a.blocked && (
        <p role="status">
          {a.blocked.reason === "too_big" ? m(msg("Keychain item is full")) : a.blocked.why}{" "}
          {a.blocked.until && time(a.blocked.until)}
        </p>
      )}
      {last && (
        <p>
          <T>Last event ·</T> {time(last.at)} · {last.fromLabel} → {last.toLabel || last.to} ·{" "}
          {last.why.replaceAll("_", " ")} {last.note}{" "}
          {last.error || (last.restored ? m(msg("Rolled back")) : "")}
        </p>
      )}
    </section>
  );
}
