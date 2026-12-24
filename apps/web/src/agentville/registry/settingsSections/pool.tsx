import { T, mSource, msg } from "gt-react";
import { UsageAccounts } from "@t3tools/agentville-client";
import { updateAccount, useReading } from "../../usage/engine";

/** `locked`: why this session may not change the accounts, or null. */
export default function Pool({ locked = null }: { locked?: string | null }) {
  const { data, error, saving, save } = useReading("accounts", UsageAccounts);
  return (
    <section className="space-y-2">
      <h3 className="font-medium">
        <T>Pool and account limits</T>
      </h3>
      {locked && (
        <p role="note" className="font-medium">
          {locked}
        </p>
      )}
      {error && <p role="alert">{error} </p>}
      {data && (
        <>
          <p>
            <T>Pool ·</T>{" "}
            {data.active === "pool"
              ? mSource(msg("Active"))
              : data.pool.available
                ? mSource(msg("Available"))
                : mSource(msg("Unavailable"))}
          </p>
          <p>
            <T>
              The pool only fills gaps when accounts are exhausted. Returning to a personal account
              requires 40% room in both windows.
            </T>
          </p>
          <p>
            <T>
              Low priority keeps at least 10% in reserve. Company seats are a last resort. Extra
              usage must be confirmed off and every window below 90%.
            </T>
          </p>
          {data.accounts.map((a) => (
            <fieldset
              key={a.id}
              disabled={saving || locked !== null}
              className="space-y-1 rounded-md border p-2"
            >
              <legend>
                {a.label}
                {a.orgKind !== "personal" ? mSource(msg(" · Company rules")) : ""}
                {data.active === a.id ? mSource(msg(" · Active")) : ""}
              </legend>
              <div className="flex gap-4">
                {(["lowPriority", "quarantine"] as const).map((flag) => (
                  <label key={flag}>
                    <input
                      type="checkbox"
                      checked={a[flag]}
                      onChange={() =>
                        void save(() =>
                          updateAccount(
                            a.id,
                            flag === "lowPriority"
                              ? { lowPriority: !a.lowPriority }
                              : { quarantine: !a.quarantine },
                          ),
                        )
                      }
                    />{" "}
                    {flag === "lowPriority"
                      ? mSource(msg("Low priority"))
                      : mSource(msg("Quarantine"))}
                  </label>
                ))}
              </div>
              <form
                key={a.weeklyReserve}
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const weeklyReserve = Number(new FormData(e.currentTarget).get("reserve"));
                  if (Number.isInteger(weeklyReserve) && weeklyReserve >= 0 && weeklyReserve <= 90)
                    void save(() => updateAccount(a.id, { weeklyReserve }));
                }}
              >
                <label>
                  <T>Weekly reserve (%)</T>{" "}
                  <input
                    className="w-16 rounded border px-1"
                    type="number"
                    name="reserve"
                    required
                    min={0}
                    max={90}
                    step={1}
                    defaultValue={a.weeklyReserve}
                  />
                </label>
                <button className="underline" type="submit">
                  <T>Save</T>
                </button>
              </form>
            </fieldset>
          ))}
        </>
      )}
    </section>
  );
}
