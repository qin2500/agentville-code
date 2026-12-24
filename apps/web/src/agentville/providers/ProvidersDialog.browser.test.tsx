import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { LOOKED } from "../clicks.fixture";
import { replaySnapshot } from "../village/replay.fixture";
import ProvidersDialog from "./ProvidersDialog";

it("[parity:G1] [parity:G3] [parity:G4] [parity:G6] [parity:G9] shows accounts and waits for explicit actions", async () => {
  const writes: unknown[] = [];
  const snapshot = replaySnapshot();
  Object.assign(snapshot.agents[0]!, {
    provider: "gemini",
    harness: "gemini-cli",
    name: "Hand-run",
  });
  const id = "0123456789abcdef";
  const fixtures: Record<string, unknown> = {
    agents: snapshot,
    providers: {
      defaultProvider: "claude",
      providerOrder: ["claude", "gemini"],
      handoff: { mode: "off", minWaitMs: 1800000 },
      agentStarts: { enabled: false, perHour: 20, maxDepth: 3 },
      providers: ["claude", "gemini", "codex"].map((id) => ({
        id,
        label: id,
        available: true,
        why: "",
        exhausted: id === "gemini" ? { until: null } : null,
      })),
    },
    accounts: {
      byProvider: {
        claude: { accounts: [{ id: "c", label: "Primary" }] },
        gemini: { accounts: [{ id: "g", label: "Secondary" }] },
      },
    },
    handoffs: {
      handoffs: [
        {
          id,
          state: "planned",
          from: { name: "Builder", provider: "claude" },
          to: { provider: "gemini" },
        },
      ],
    },
  };
  using fetchSpy = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url).replace("/api/agentville/", "");
    if (init?.body) {
      writes.push([path, init.method, JSON.parse(String(init.body))]);
      return Response.json({});
    }
    if (!(path in fixtures)) throw new Error(path);
    return Response.json(fixtures[path]);
  });
  await using screen = await render(<ProvidersDialog />);
  expect(screen.container).toBeTruthy();
  await page.getByRole("button", { name: "Providers" }).click();
  await vi.waitFor(() => {
    for (const name of [
      "Primary",
      "Secondary",
      "Hand-run",
      "Quota exhausted",
      "Automatic Gemini handoff is off",
    ])
      expect(document.body.textContent).toContain(name);
  });
  expect(writes).toEqual([]);
  await page.getByRole("button", { name: "Sign in again" }).click();
  await vi.waitFor(() =>
    expect(writes).toEqual([["accounts/add/start", "POST", { provider: "gemini" }]]),
  );
  document.querySelector("summary")!.click();
  await page.getByRole("button", { name: "Approve" }).click(LOOKED);
  await vi.waitFor(() => expect(writes[1]).toEqual(["handoffs/" + id + "/approve", "POST", {}]));
  await page.getByRole("combobox", { name: "Default provider" }).selectOptions("gemini");
  await vi.waitFor(() =>
    expect(writes[2]).toEqual([
      "providers/settings",
      "PUT",
      { defaultProvider: "gemini", providerOrder: ["gemini", "claude"] },
    ]),
  );
  expect(fetchSpy).toHaveBeenCalled();
});
