// Test support for the ports of upstream e2e/tree.spec.mjs and models.spec.mjs. The data was
// recorded from the engine's own synthetic fixture home (upstream e2e/helpers.mjs prepareHome).
import { createAgentsStore, createEngineClient } from "@t3tools/agentville-client";
import { vi } from "vite-plus/test";
import data from "./engine.fixture.json";

/** Serves a mutable copy of the recording; a test edits `payload` and the next poll sees it. */
export function engine() {
  const payload = structuredClone(data);
  const polls = { agents: 0, models: 0 };
  const original = window.fetch.bind(window);
  const request = vi.spyOn(window, "fetch").mockImplementation((url, init) => {
    const path = String(url);
    if (path === "/api/agentville/agents") {
      polls.agents++;
      return Promise.resolve(Response.json(payload.agents));
    }
    if (path === "/api/agentville/models") {
      polls.models++;
      return Promise.resolve(Response.json(payload.models));
    }
    return original(url, init);
  });
  // A store of its own, so no test starts from the previous test's snapshot.
  const store = createAgentsStore({
    client: createEngineClient({
      baseUrl: "/api/agentville",
      fetch: (path, init) => window.fetch(path, init),
    }),
  });
  const id = (name: string) => payload.agents.agents.find((a) => a.name === name)!.id;
  return { payload, polls, store, id, [Symbol.dispose]: () => request.mockRestore() };
}

export const key = (el: Element | null, name: string, init: KeyboardEventInit = {}) =>
  el!.dispatchEvent(
    new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }),
  );
