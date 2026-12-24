import { T, mSource, msg, useGT } from "gt-react";
import { WorkNetwork } from "@t3tools/agentville-client";
import { engine, useReading } from "../../usage/engine";

export default function Network() {
  const gt = useGT();
  const { data, error, unsaved, saving, save } = useReading("network", WorkNetwork);
  const current = data?.current;
  return (
    <section>
      <h3 className="font-medium">
        <T>Work Wi-Fi</T>
      </h3>
      {(unsaved || error) && (
        <p role="alert" className="text-destructive-foreground">
          {unsaved || error}
        </p>
      )}
      {current &&
        (current.id ? (
          <>
            <p>
              {current.work
                ? mSource(msg("Work Wi-Fi · quarantine accounts are off limits here."))
                : mSource(msg("Away from work · auto-switch prefers quarantine accounts."))}
            </p>
            <button
              className="underline"
              disabled={saving}
              onClick={() =>
                void save(
                  () => engine.post("network/work", { work: !current.work }, WorkNetwork),
                  (reason) => gt`Couldn't save this network: ${{ reason }}`,
                )
              }
            >
              {current.work
                ? mSource(msg("Unmark this network"))
                : mSource(msg("Mark this network as work Wi-Fi"))}
            </button>
          </>
        ) : (
          <p>
            <T>No network found</T>
          </p>
        ))}
    </section>
  );
}
