import { T, mSource, msg, useGT } from "gt-react";
import { VpnStatus } from "@t3tools/agentville-client";
import { engine, useReading } from "../../usage/engine";

const pollSetup = (v: typeof VpnStatus.Type) =>
  ["building", "waiting-permission"].includes(v.setup.state) ? 1000 : 0;
const tunnel: Record<string, string> = {
  up: msg("Connected"),
  down: msg("Disconnected"),
};
export default function Vpn() {
  const gt = useGT();
  const { data: v, error, unsaved, saving, save } = useReading("vpn", VpnStatus, pollSetup);
  const failure = (unsaved || error) && (
    <p role="alert" className="text-destructive-foreground">
      {unsaved || error}
    </p>
  );
  const heading = (
    <h3 className="font-medium">
      <T>NordVPN</T>
    </h3>
  );
  if (!v)
    return failure ? (
      <section>
        {heading}
        {failure}
      </section>
    ) : null;
  if (!v.supported || !v.app) return null;
  const state = v.setup.state;
  const setup = (
    <button
      className="underline"
      disabled={saving}
      onClick={() =>
        void save(
          () => engine.post("vpn/setup", {}, VpnStatus),
          (reason) => gt`Couldn't set up NordVPN: ${{ reason }}`,
        )
      }
    >
      {state === "waiting-permission"
        ? mSource(msg("Open System Settings again"))
        : state === "error"
          ? mSource(msg("Try again"))
          : v.enabled
            ? mSource(msg("Fix"))
            : mSource(msg("Set up"))}
    </button>
  );
  return (
    <section>
      {heading}
      <p>
        {v.enabled ? (
          <>
            <T>Off on the pool, on otherwise · now</T> {mSource(tunnel[v.tunnel] ?? msg("unknown"))}
          </>
        ) : v.helper.trusted ? (
          <T>Automation is off</T>
        ) : (
          <T>Turn NordVPN off automatically while on the pool</T>
        )}
      </p>
      {failure}
      {state === "building" ? (
        <p role="status">
          <T>Setting up…</T>
        </p>
      ) : state === "waiting-permission" ? (
        <>
          <p role="status">
            <T>In System Settings, switch on Agentville VPN Helper. This finishes by itself.</T>
          </p>
          {setup}
        </>
      ) : (
        <>
          {state === "done" && v.enabled && (
            <p role="status">
              <T>Done. NordVPN will follow the pool from now on.</T>
            </p>
          )}
          {v.setup.error && (
            <p role="alert" className="text-destructive-foreground">
              {v.setup.error}
            </p>
          )}
          {v.enabled && v.last && !v.last.ok && (
            <p role="alert" className="text-destructive-foreground">
              {v.last.action === "disconnect"
                ? mSource(msg("Couldn't turn NordVPN off:"))
                : mSource(msg("Couldn't turn NordVPN on:"))}{" "}
              {v.last.detail}
            </p>
          )}
          {!v.helper.trusted && (
            <>
              {v.enabled && (
                <p role="alert" className="text-destructive-foreground">
                  <T>Agentville lost permission to control NordVPN.</T>
                </p>
              )}
              {setup}{" "}
            </>
          )}
          {(v.enabled || v.helper.trusted) && (
            <button
              className="underline"
              disabled={saving}
              onClick={() =>
                void save(
                  () => engine.post("vpn/enabled", { enabled: !v.enabled }, VpnStatus),
                  (reason) => gt`Couldn't save NordVPN: ${{ reason }}`,
                )
              }
            >
              {v.enabled ? mSource(msg("Turn off")) : mSource(msg("Turn on"))}
            </button>
          )}
        </>
      )}
    </section>
  );
}
