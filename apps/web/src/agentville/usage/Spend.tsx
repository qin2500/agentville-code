import { T, msg, useMessages } from "gt-react";
import type { SpendReport } from "@t3tools/agentville-client";
import { useState } from "react";
import { estimate, time, tokens } from "./display";

type Report = typeof SpendReport.Type;
export function Sparkline({ values }: { values: readonly number[] }) {
  const peak = Math.max(1, ...values);
  return (
    <svg
      aria-hidden="true"
      className="h-full w-full text-primary"
      viewBox="0 0 300 70"
      preserveAspectRatio="none"
    >
      <polyline
        points={values
          .map((v, i) =>
            [(300 * i) / Math.max(1, values.length - 1), 68 - (66 * v) / peak].join(","),
          )
          .join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
function Chart({ spend: s }: { spend: Report["spend"] }) {
  const m = useMessages();
  const [index, setIndex] = useState<number>();
  const end = s.series.length - 1;
  const point = s.series[index ?? end];
  if (!point) return null;
  const values = s.series.map((p) => p.tokens);
  return (
    <>
      <div className="relative h-20">
        <Sparkline values={values} />
        <input
          type="range"
          aria-label={m(msg("Tokens over time"))}
          aria-valuetext={time(point.t) + " · " + tokens(point.tokens) + " tokens"}
          min={0}
          max={end}
          value={index ?? end}
          className="absolute inset-0 h-full w-full cursor-crosshair opacity-0"
          onChange={(e) => setIndex(e.currentTarget.valueAsNumber)}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setIndex(
              Math.max(0, Math.min(end, Math.round(((e.clientX - rect.left) / rect.width) * end))),
            );
          }}
          onPointerLeave={() => setIndex(undefined)}
        />
        <span
          className="pointer-events-none absolute inset-y-0 border-l"
          style={{ left: (100 * (index ?? end)) / Math.max(1, end) + "%" }}
        />
      </div>
      <div className="flex justify-between text-xs tabular-nums">
        <output>
          {time(point.t)} · {tokens(point.tokens)} tokens
        </output>
        <span>
          <T>Peak</T> {tokens(Math.max(...values))} / {s.step} min
        </span>
      </div>
    </>
  );
}

export function Spend({ report }: { report: Report }) {
  const m = useMessages();
  const { spend: s, projection: p, autoSwitch } = report;
  const cols = [s.last60, s.day, s.week];
  const codex = [s.codex, s.dayCodex, s.weekCodex];
  const row = (label: string, key: keyof typeof s.last60, values = cols) => (
    <tr>
      <th scope="row" className="text-left font-normal">
        {label}
      </th>
      {values.map((v, i) => (
        <td key={["hour", "day", "week"][i]}>{tokens(v[key] ?? 0)}</td>
      ))}
    </tr>
  );
  const five = p?.fiveHour,
    week = p?.weekly;
  return (
    <>
      <div className="focus-within:ring-1 focus-within:ring-inset">
        <Chart key={s.minutes} spend={s} />
      </div>
      <p>
        <T>Last hour</T> <b>{tokens(s.last60.tokens)}</b> <T>· Last 24 hours</T>{" "}
        <b>{tokens(s.day.tokens)}</b> <T>· Last 7 days</T> <b>{tokens(s.week.tokens)}</b>
      </p>
      <details>
        <summary className="cursor-pointer">
          <T>Token breakdown</T>
        </summary>
        <table className="w-full text-right tabular-nums">
          <thead>
            <tr>
              <th scope="col" className="text-left">
                <T>Tokens</T>
              </th>
              <th scope="col">
                <T>Last hour</T>
              </th>
              <th scope="col">
                <T>24 h</T>
              </th>
              <th scope="col">
                <T>7 days</T>
              </th>
            </tr>
          </thead>
          <tbody>
            {row("Input", "input")}
            {row("Output", "output")}
            {row("Cache writes", "cacheCreation")}
            {row("Cache reads", "cacheRead")}
            {row("Total", "tokens")}
          </tbody>
          {codex.some((v) => v.tokens > 0) && (
            <tbody className="border-t">
              {row("Codex input", "input", codex)}
              {row("Codex output", "output", codex)}
              {row("Codex cache reads", "cacheRead", codex)}
              {row("Codex total", "tokens", codex)}
            </tbody>
          )}
        </table>
      </details>
      {s.catchingUp && (
        <p>
          <T>Catching up on earlier transcripts…</T>
        </p>
      )}
      <section>
        <h3 className="font-medium">
          <T>Projection</T>
        </h3>
        {!p ? (
          <p>
            <T>On the pool or waiting for the first reading.</T>
          </p>
        ) : p.pending ? (
          <p>
            <T>Checking the new account…</T>
          </p>
        ) : p.error && !five ? (
          <p role="alert" className="text-destructive-foreground">
            {p.error}
          </p>
        ) : (
          <>
            <p>
              <T>Session (5-hour) ·</T> {estimate(five, m)}
            </p>
            {five?.perHour != null && (
              <p>
                <T>Current pace</T> {five.perHour}%/h{" "}
                {five.perHourRecent != null && five.perHourAvg != null && (
                  <>
                    <T>· Last 30 min</T> {five.perHourRecent}
                    <T>%/h · Average</T> {five.perHourAvg}%/h
                  </>
                )}
              </p>
            )}
            <p>
              <T>Weekly ·</T> {estimate(week, m)}
            </p>
            {week?.basis === "flatOut" && week.ratio != null && (
              <p>
                <T>Assumes full 5-hour windows at about</T> {Math.round(week.ratio * 100)}
                <T>% of the week each.</T>
              </p>
            )}
            {week?.average && (
              <p>
                <T>At this week’s average of</T> {week.average.perHour}%/h ·{" "}
                {week.average.state === "runsOut"
                  ? time(week.average.at)
                  : m(msg("Lasts until reset"))}
              </p>
            )}
            {autoSwitch.enabled && p.binding && p.next && (
              <p>
                <T>Then auto-switches to</T> {p.next.label} {p.next.note}
              </p>
            )}
            <p>
              <T>Checked</T> {time(p.at)} <T>· Updated every minute</T>
            </p>
          </>
        )}
      </section>
    </>
  );
}
