import { T, useMessages, msg } from "gt-react";
import { useSwitchAnnouncement } from "../../usage/announce";
import { SpendReport, UsagePause } from "@t3tools/agentville-client";
import { useState } from "react";
import {
  Popover,
  PopoverTrigger,
  PopoverPopup,
  PopoverTitle,
} from "../../../components/ui/popover";
import { useReading } from "../../usage/engine";
import { banner, time, tokens } from "../../usage/display";
import { Sparkline, Spend } from "../../usage/Spend";
import Autoswitch from "../settingsSections/autoswitch";
import Pause from "../settingsSections/pause";
import Pool from "../settingsSections/pool";
import Network from "../settingsSections/network";
import Vpn from "../settingsSections/vpn";
import Dns from "../settingsSections/dns";

export default function Usage() {
  const m = useMessages();
  const [minutes, setMinutes] = useState(60);
  const reading = useReading("spend?minutes=" + minutes, SpendReport, 5000);
  const pause = useReading("usage-pause", UsagePause, 30000);
  const message = banner(pause.data, m);
  const report = reading.data;
  useSwitchAnnouncement(report?.autoSwitch.last);
  const b = report?.projection?.binding;
  return (
    <>
      <Popover
        onOpenChange={(open) => {
          if (!open) setMinutes(60);
        }}
      >
        <PopoverTrigger
          className="whitespace-nowrap"
          aria-description={m(msg("Token spend and usage settings"))}
        >
          <span className="flex items-center gap-1 text-xs tabular-nums">
            {report ? (
              <>
                <span className="h-4 w-14">
                  <Sparkline values={report.spend.recent} />
                </span>
                {tokens(report.spend.last60.tokens)}/60m{" "}
                {b && (
                  <>
                    {" "}
                    · {b.window === "weekly" ? "week" : "5h"}{" "}
                    {b.state === "out" ? m(msg("out of usage")) : "out ≈ " + time(b.at)}
                  </>
                )}
              </>
            ) : (
              m(msg("Usage"))
            )}{" "}
            ▾
          </span>
        </PopoverTrigger>
        <PopoverPopup className="w-[28rem] max-w-[95vw]">
          <div className="max-h-[75vh] space-y-3 overflow-y-auto px-1 text-sm [&_p]:text-xs [&_p:not([role=alert])]:text-muted-foreground [&_section]:space-y-1 [&_section]:border-t [&_section]:pt-3">
            <PopoverTitle>
              <T>Token spend</T>
            </PopoverTitle>
            <div className="flex gap-2">
              {(
                [
                  [60, "1 h"],
                  [300, "5 h"],
                  [1440, "24 h"],
                  [10080, "7 d"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  className="rounded border px-2 py-1 aria-pressed:bg-accent"
                  aria-pressed={minutes === value}
                  onClick={() => setMinutes(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            {reading.error && (
              <p role="alert" className="text-destructive-foreground">
                {reading.error}
              </p>
            )}
            {report && report.spend.minutes === minutes ? (
              <Spend report={report} />
            ) : (
              !reading.error && (
                <p>
                  <T>Loading usage…</T>
                </p>
              )
            )}
            <Autoswitch reading={reading} />
            <Pause reading={pause} />
            <Pool />
            <Network />
            <Vpn />
            <Dns />
          </div>
        </PopoverPopup>
      </Popover>
      {message && (
        <span className="truncate text-xs font-medium" role="status">
          {message}
        </span>
      )}
    </>
  );
}
