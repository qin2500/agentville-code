import type { PixelIconName } from "./model";

const MAPS: Readonly<Record<PixelIconName, ReadonlyArray<string>>> = {
  stalled: [
    "....xxxx....",
    "....xxxx....",
    "....xxxx....",
    "....xxxx....",
    "....xxxx....",
    "....xxxx....",
    "....xxxx....",
    "............",
    "............",
    "....xxxx....",
    "....xxxx....",
    "............",
  ],
  waiting: [
    ".xxxxxxxxxx.",
    "..x......x..",
    "..xx....xx..",
    "...xx..xx...",
    "....xxxx....",
    ".....xx.....",
    ".....xx.....",
    "....x..x....",
    "...x....x...",
    "..x..xx..x..",
    "..xxxxxxxx..",
    ".xxxxxxxxxx.",
  ],
  building: [
    ".xxxxxxx....",
    ".xxxxxxxx...",
    ".xxxxxxx....",
    "....xx......",
    "....xx......",
    "....xx......",
    "....xx......",
    "....xx......",
    "....xx......",
    "....xx......",
    "....xx......",
    "............",
  ],
  resting: [
    ".....xxx....",
    "...xxx......",
    "..xxx.......",
    "..xx........",
    ".xx.........",
    ".xx.........",
    ".xx.........",
    ".xx.........",
    "..xx......x.",
    "..xxx...xx..",
    "...xxxxxx...",
    ".....xx.....",
  ],
  boss: [
    "............",
    "x....xx....x",
    "xx..xxxx..xx",
    "xxx.xxxx.xxx",
    "xxxxxxxxxxxx",
    "xxxxxxxxxxxx",
    "xxxxxxxxxxxx",
    "xxxxxxxxxxxx",
    "............",
    "xxxxxxxxxxxx",
    "xxxxxxxxxxxx",
    "............",
  ],
  lead: [
    "xx..........",
    "xxxxxxxxx...",
    "xxxxxxxxxxx.",
    "xxxxxxxxxxx.",
    "xxxxxxxxx...",
    "xx..........",
    "xx..........",
    "xx..........",
    "xx..........",
    "xx..........",
    "xx..........",
    "xxxx........",
  ],
  sub: [
    "............",
    "............",
    "............",
    "...xxxxxx...",
    "...xxxxxx...",
    "...xxxxxx...",
    "...xxxxxx...",
    "...xxxxxx...",
    "...xxxxxx...",
    "............",
    "............",
    "............",
  ],
  solo: [
    "............",
    "............",
    "..xxxxxxxx..",
    "..x......x..",
    "..x......x..",
    "..x......x..",
    "..x......x..",
    "..x......x..",
    "..x......x..",
    "..xxxxxxxx..",
    "............",
    "............",
  ],
  error: [
    "............",
    ".xx......xx.",
    ".xxx....xxx.",
    "..xxx..xxx..",
    "...xxxxxx...",
    "....xxxx....",
    "....xxxx....",
    "...xxxxxx...",
    "..xxx..xxx..",
    ".xxx....xxx.",
    ".xx......xx.",
    "............",
  ],
  prompt: [
    "x...........",
    "xx..........",
    "xxx.........",
    "xxxx........",
    "xxxxx.......",
    "xxxxxx......",
    "xxxxxxx.....",
    "xxxxxxxx....",
    "xxxx........",
    "xx.xx.......",
    "x...xx......",
    "....xx......",
  ],
  note: [
    "............",
    "............",
    ".xxxxxxxxxx.",
    ".xx......xx.",
    ".x.x....x.x.",
    ".x..x..x..x.",
    ".x...xx...x.",
    ".x........x.",
    ".x........x.",
    ".xxxxxxxxxx.",
    "............",
    "............",
  ],
  check: [
    "............",
    "............",
    "..........xx",
    ".........xx.",
    "........xx..",
    ".......xx...",
    "xx....xx....",
    ".xx..xx.....",
    "..xxxx......",
    "...xx.......",
    "............",
    "............",
  ],
};

function buildPath(rows: ReadonlyArray<string>): string {
  let d = "";
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y]!;
    for (let x = 0; x < row.length; x++) {
      if (row[x] === "x") d += `M${x} ${y}h1v1h-1z`;
    }
  }
  return d;
}

const PATHS: Readonly<Record<PixelIconName, string>> = {
  stalled: buildPath(MAPS.stalled),
  waiting: buildPath(MAPS.waiting),
  building: buildPath(MAPS.building),
  resting: buildPath(MAPS.resting),
  boss: buildPath(MAPS.boss),
  lead: buildPath(MAPS.lead),
  sub: buildPath(MAPS.sub),
  solo: buildPath(MAPS.solo),
  error: buildPath(MAPS.error),
  prompt: buildPath(MAPS.prompt),
  note: buildPath(MAPS.note),
  check: buildPath(MAPS.check),
};

export function PixelIcon({
  name,
  roleIcon = false,
  tone,
}: {
  readonly name: PixelIconName;
  readonly roleIcon?: boolean;
  readonly tone?: "stalled" | "error" | "waiting" | "building" | "resting" | "prompt" | "notice";
}) {
  return (
    <svg
      data-av-px={roleIcon ? "role" : "icon"}
      data-av-tone={tone}
      viewBox="0 0 12 12"
      aria-hidden="true"
    >
      <path fill="currentColor" d={PATHS[name]} />
    </svg>
  );
}
