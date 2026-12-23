import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { replaySnapshot } from "../village/replay.fixture";
import { ModelsView } from "./ModelsView";

it("shows actual and requested Gemini models and keeps ancestors when filtering", async () => {
  const payload = replaySnapshot();
  const seed = payload.agents[0]!;
  const agents = [
    { ...seed, id: "boss", name: "Boss", role: "boss" },
    { ...seed, id: "gem", name: "Worker", role: "lead", parentId: "boss", harness: "gemini-cli" },
    { ...seed, id: "other", name: "Other" },
    { ...seed, id: "idle", name: "Idle", bucket: "resting" },
  ];
  const details = {
    serverTime: payload.serverTime,
    profile: "personal",
    catchingUp: false,
    models: [
      { key: "gem", label: "Gemini Pro", agents: 1, live: 1, hour: 100, day: 1200, share: 1 },
    ],
    agents: [
      {
        id: "gem",
        card: "gem",
        route: "antigravity",
        provider: null,
        now: { id: "pro", label: "Gemini Pro", at: 1 },
        configured: {
          raw: "flash",
          id: "flash",
          label: "Gemini Flash",
          via: null,
          alias: null,
          effort: null,
          source: "gemini-run",
        },
        tokens: { day: 1200, hour: 100 },
        context: { used: 850000, window: 1000000 },
        flags: ["context", "mismatch"],
        history: [{ at: 1, fromLabel: "Flash", toLabel: "Pro" }],
      },
    ],
  };
  const original = window.fetch.bind(window);
  using request = vi.spyOn(window, "fetch").mockImplementation((url, init) => {
    if (String(url) === "/api/agentville/agents")
      return Promise.resolve(Response.json({ ...payload, agents }));
    if (String(url) === "/api/agentville/models") return Promise.resolve(Response.json(details));
    return original(url, init);
  });
  await using screen = await render(<ModelsView />, { router: false });
  const root = screen.container;
  await vi.waitFor(() => expect(root.textContent).toContain("Antigravity"));
  for (const text of [
    "Gemini Flash",
    "850k / 1M",
    "Context 85%",
    "Mismatch",
    "Flash → Pro",
    "1.2k",
    "Other",
  ])
    expect(root.textContent).toContain(text);
  expect(root.textContent).not.toContain("Idle");
  await screen.getByRole("button", { name: /^Show resting/ }).click();
  expect(root.textContent).toContain("Idle");
  await screen.getByRole("button", { name: /^Gemini Pro/ }).click();
  expect(root.textContent).toContain("Boss");
  expect(root.textContent).not.toContain("Other");
  expect(root.querySelector('[aria-level="3"]')?.textContent).toContain("Worker");
  expect(request).toHaveBeenCalled();
});
