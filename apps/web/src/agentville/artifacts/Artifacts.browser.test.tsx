import "../../index.css";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { BrowserPanel } from "../browser/BrowserPanel";
import { replaySnapshot } from "../village/replay.fixture";
import { Artifacts } from "./Artifacts";

const id = "11111111-1111-4111-8111-111111111111";
const item = {
  project: "demo",
  updatedAt: 1,
  versions: 1,
  viewable: false,
  viewUrl: null,
  url: `https://claude.ai/code/artifact/${id}`,
};
const artifacts = [
  { ...item, id, title: "Saved", viewable: true, viewUrl: `/artifact-view/${id}/index.html` },
  { ...item, id: "typed", title: "Published only", reason: "typed" },
];
const local = `${location.origin}/favicon.ico`;

/** Artifacts and the Browser panel; the pages on claude.ai are swapped for a local one. */
async function mount(desktop: boolean) {
  const fetch = vi.spyOn(window, "fetch").mockImplementation(async (input) => {
    const { pathname } = new URL(String(input), location.origin);
    if (pathname.endsWith("/artifacts")) return Response.json({ artifacts });
    if (pathname.startsWith("/artifact-view/")) return new Response("<p>Saved copy</p>");
    return Response.json(replaySnapshot());
  });
  const listening = new AbortController();
  const outside: string[] = [];
  window.addEventListener(
    "click",
    (event) => {
      const link = event.target instanceof Element && event.target.closest("a");
      if (link) link.href = local;
    },
    { capture: true, signal: listening.signal },
  );
  // What the Browser panel leaves alone opens in a new tab.
  window.addEventListener(
    "click",
    (event) => {
      const link = event.target instanceof Element && event.target.closest("a");
      if (!link) return;
      outside.push(link.href);
      event.preventDefault();
    },
    { signal: listening.signal },
  );
  const screen = await render(
    <>
      <BrowserPanel covered={false} />
      <Artifacts desktop={desktop} onOpenChange={() => {}} />
    </>,
  );
  await screen.getByRole("button", { name: "Artifacts" }).click();
  return {
    screen,
    outside,
    page: () => document.querySelector<HTMLIFrameElement>("[data-browser-page] iframe")?.src,
    dialog: () => document.querySelector<HTMLDialogElement>("dialog[data-artifacts]")!,
    async [Symbol.asyncDispose]() {
      listening.abort();
      await screen[Symbol.asyncDispose]();
      fetch.mockRestore();
    },
  };
}

it("[parity:E10] finding D12: in the desktop app a page on claude.ai opens in view, not behind Artifacts", async () => {
  await using view = await mount(true);
  await view.screen.getByRole("button", { name: /Saved/ }).click();
  await view.screen.getByRole("link", { name: "Open on claude.ai" }).click();
  await vi.waitFor(() => expect(view.page()).toBe(local));
  await vi.waitFor(() => expect(view.dialog().open).toBe(false));
  // Without a saved copy the row itself is the link.
  await view.screen.getByRole("button", { name: "Artifacts" }).click();
  await view.screen.getByRole("link", { name: /Published only/ }).click();
  await vi.waitFor(() => expect(view.dialog().open).toBe(false));
  expect(view.outside).toEqual([]);
});

it("[parity:E10] in a web page claude.ai opens in a new tab, because it refuses to be framed", async () => {
  await using view = await mount(false);
  await view.screen.getByRole("button", { name: /Saved/ }).click();
  await view.screen.getByRole("link", { name: "Open on claude.ai" }).click();
  expect(view.outside).toEqual([local]);
  expect(view.page()).toBeUndefined();
  expect(view.dialog().open).toBe(true);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(view.dialog().open).toBe(false));
});
