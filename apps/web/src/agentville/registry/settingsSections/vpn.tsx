import { T, mSource, msg } from "gt-react";
import { VpnStatus } from "@t3tools/agentville-client";
import { engine, useReading } from "../../usage/engine";

const pollSetup = (v: typeof VpnStatus.Type) =>
  ["building", "waiting-permission"].includes(v.setup.state) ? 1000 : 0;
export default function Vpn() {
  const { data: v, error, saving, save } = useReading("vpn", VpnStatus, pollSetup);
  if (!v?.supported || !v.app) return null;
  const state = v.setup.state;
  const setup = (
    <button
      className="underline"
      disabled={saving}
      onClick={() => void save(() => engine.post("vpn/setup", {}, VpnStatus))}
    >
      {state === "waiting-permission"
        ? mSource(msg("Open System Settings again"))
        : state === "error"
          ? mSource(msg("Try again"))
          : v.enabled
            ? mSource(msg("Fix permission"))
            : mSource(msg("Set up"))}
    </button>
  );
  return (
    <section>
      <h3 className="font-medium">
        <T>NordVPN</T>
      </h3>
      <p>
        <T>Off on the pool, on otherwise · Tunnel</T> {v.tunnel}
      </p>
      {error && <p role="alert">{error}</p>}
      {state === "building" ? (
        <p role="status">
          <T>Setting up…</T>
        </p>
      ) : state === "waiting-permission" ? (
        <>
          <p role="status">
            <T>Enable Agentville VPN Helper in System Settings.</T>
          </p>
          {setup}
        </>
      ) : (
        <>
          {v.setup.error && <p role="alert">{v.setup.error}</p>}
          {v.enabled && v.last && !v.last.ok && (
            <p role="alert">
              <T>Could not</T> {v.last.action} · {v.last.detail}
            </p>
          )}
          {!v.helper.trusted && (
            <>
              {v.enabled && (
                <p role="alert">
                  <T>Permission to control NordVPN was lost.</T>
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
                void save(() => engine.post("vpn/enabled", { enabled: !v.enabled }, VpnStatus))
              }
            >
              {v.enabled ? mSource(msg("Turn automation off")) : mSource(msg("Turn automation on"))}
            </button>
          )}
        </>
      )}
    </section>
  );
}
