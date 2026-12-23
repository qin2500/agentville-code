import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { replaySnapshot } from "../village/replay.fixture";
import { BrowserPanel } from "./BrowserPanel";

it("[parity:E6] [parity:E8] [parity:E9] opens queued, terminal and page URLs in the same collapsible panel", async () => {
  const url = location.origin + "/favicon.ico";
  const snapshot = {
    ...replaySnapshot(),
    browserOpen: [{ id: "request", url, agentName: "Replay", at: 1 }],
  };
  const acknowledgements: unknown[] = [];
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname;
    if (path === "/api/agentville/agents") return Response.json(snapshot);
    if (path === "/api/agentville/browser/open/ack") {
      acknowledgements.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true });
    }
    throw new Error("Unexpected request");
  });
  await using screen = await render(
    <>
      <BrowserPanel covered={false} />
      <a href={url + "#page"}>Fixture</a>
    </>,
  );
  const frame = () => screen.container.querySelector("iframe");
  await vi.waitFor(() => expect(frame()?.src).toBe(url));
  expect(acknowledgements).toEqual([{ id: "request" }]);
  expect(window.vaBrowser?.open("file:///invalid")).toBe(false);
  expect(window.vaBrowser?.open(url + "#terminal", { from: "terminal" })).toBe(true);
  await vi.waitFor(() => expect(frame()?.src).toBe(url + "#terminal"));
  screen.container.querySelector("a")!.click();
  await vi.waitFor(() => expect(frame()?.src).toBe(url + "#page"));
  screen.container
    .querySelector<HTMLButtonElement>('button[aria-label="Collapse browser"]')!
    .click();
  await vi.waitFor(() => expect(frame()).toBeNull());
  expect(acknowledgements).toHaveLength(1);
});
