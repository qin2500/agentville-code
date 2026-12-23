import type { AgentsSnapshot } from "../panel/model";
import { replaySnapshot } from "../village/replay.fixture";

/** A snapshot the page can read, with a gateway and the fleet controls. */
export function snapshotFixture() {
  return {
    ...replaySnapshot(),
    fleet: { mode: "send", blocked: "", last: null, pending: null, restore: null },
    gateway: {
      configured: true,
      name: "Front desk",
      unread: 0,
      pending: 0,
      awaiting: [],
      outbox: [],
      recent: [],
      agents: [],
    },
  } satisfies Pick<AgentsSnapshot, "fleet" | "gateway">;
}
