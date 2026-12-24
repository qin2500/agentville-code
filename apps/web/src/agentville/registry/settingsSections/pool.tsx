import { T, mSource, msg, useGT } from "gt-react";
import { UsageAccounts } from "@t3tools/agentville-client";
import { useState } from "react";
import { updateAccount, useReading } from "../../usage/engine";

export default function Pool() {
  const gt = useGT();
  const { data, error, unsaved, saving, save } = useReading("accounts", UsageAccounts);
  const [changing, setChanging] = useState("");
  function update(
    id: string,
    change: Parameters<typeof updateAccount>[1],
    failed: (reason: string) => string,
  ) {
    setChanging(id);
    void save(() => updateAccount(id, change), failed);
  }
  return (
    <section className="space-y-2">
      <h3 className="font-medium">
        <T>Pool and account limits</T>
      </h3>
      {error && (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      )}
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
            <fieldset key={a.id} disabled={saving} className="space-y-1 rounded-md border p-2">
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
                        flag === "lowPriority"
                          ? update(
                              a.id,
                              { lowPriority: !a.lowPriority },
                              (reason) => gt`Couldn't save low priority: ${{ reason }}`,
                            )
                          : update(
                              a.id,
                              { quarantine: !a.quarantine },
                              (reason) => gt`Couldn't save quarantine: ${{ reason }}`,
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
                    update(
                      a.id,
                      { weeklyReserve },
                      (reason) =>
                        gt`Couldn't save the weekly reserve, it is still ${{ percent: a.weeklyReserve }}%: ${{ reason }}`,
                    );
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
              {unsaved && changing === a.id && (
                <p role="alert" className="text-destructive-foreground">
                  {unsaved}
                </p>
              )}
            </fieldset>
          ))}
        </>
      )}
    </section>
  );
}
