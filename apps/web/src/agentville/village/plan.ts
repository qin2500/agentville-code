function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Import only. Never push a new browser's empty town over the engine's plan.
export function importPlan(plan: unknown, storage: Pick<Storage, "getItem" | "setItem">) {
  if (!record(plan) || plan.v !== 1 || !record(plan.keys)) return;
  for (const [key, entry] of Object.entries(plan.keys)) {
    if (!record(entry) || !Number.isSafeInteger(entry.rev) || key.endsWith(".demo")) continue;
    const value = entry.value;
    if (key === "va.engine2.seed") {
      if (!Number.isFinite(value)) continue;
    } else if (key === "va.seen") {
      if (!Array.isArray(value) || !value.every((id) => typeof id === "string")) continue;
    } else if (
      !/^va\.(engine2\.world(\.[a-z0-9.-]+)?|world\d+)$/.test(key) ||
      !record(value) ||
      !record(value.blocks) ||
      !record(value.lots)
    )
      continue;
    const revision = "agentville.plan." + key;
    const previous = storage.getItem(revision);
    if (storage.getItem(key) !== null) {
      if (previous !== null && Number(previous) >= Number(entry.rev)) continue;
      if (storage.getItem("va.worldplan.backup." + key) !== null) continue;
    }
    storage.setItem(key, JSON.stringify(value));
    storage.setItem(revision, String(entry.rev));
  }
}
