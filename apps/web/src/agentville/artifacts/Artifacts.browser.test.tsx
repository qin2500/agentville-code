import "../../index.css";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { BrowserPanel } from "../browser/BrowserPanel";
import { useBrowser } from "../browser/browserStore";
import { replaySnapshot } from "../village/replay.fixture";
import { Artifacts } from "./Artifacts";

const id = "11111111-1111-4111-8111-111111111111";
const gone = "22222222-2222-4222-8222-222222222222";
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
  { ...item, id: "never", title: "Never saved", reason: "missing" },
  {
    ...item,
    id: gone,
    title: "Deleted",
    viewable: true,
    viewUrl: `/artifact-view/${gone}/index.html`,
  },
];
const local = `${location.origin}/favicon.ico`;

/** Artifacts and the Browser panel; the pages on claude.ai are swapped for a local one. */
async function mount(
  desktop: boolean,
  saved: () => Response | Promise<Response> = () => new Response("<p>Saved copy</p>"),
) {
  const fetch = vi.spyOn(window, "fetch").mockImplementation(async (input) => {
    const { pathname } = new URL(String(input), location.origin);
    if (pathname.endsWith("/artifacts")) return Response.json({ artifacts });
    // What the engine answers when the file is no longer there.
    if (pathname.startsWith(`/artifact-view/${gone}/`))
      return Response.json({ error: "Not found" }, { status: 404 });
    if (pathname.startsWith("/artifact-view/")) return saved();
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
  useBrowser.setState(useBrowser.getInitialState(), true);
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
  // Once for the artifact, once for the list.
  await userEvent.keyboard("{Escape}{Escape}");
  await vi.waitFor(() => expect(view.dialog().open).toBe(false));
});

it("[parity:E10] finding M118: an artifact whose file is gone says so, and hides no other", async () => {
  await using view = await mount(false);
  const titles = () =>
    [...view.dialog().querySelectorAll(":is(a, button) > strong")].map((node) => node.textContent);
  const all = ["Deleted", "Never saved", "Published only", "Saved"];
  await vi.waitFor(() => expect(titles().toSorted()).toEqual(all));
  await view.screen.getByRole("button", { name: /Deleted/ }).click();
  await expect
    .element(view.screen.getByRole("alert"))
    .toHaveTextContent("The saved copy of this artifact is gone.");
  await expect
    .element(view.screen.getByRole("link", { name: "Open on claude.ai" }))
    .toHaveAttribute("href", item.url);
  expect(view.dialog().querySelector("iframe")).toBeNull();

  await view.screen.getByRole("button", { name: /^← Artifacts/ }).click();
  expect(titles().toSorted()).toEqual(all);
  expect(view.dialog().querySelector("[role=alert]")).toBeNull();
  await view.screen.getByRole("button", { name: /Saved/ }).click();
  await vi.waitFor(() => expect(view.dialog().querySelector("iframe")).toBeTruthy());
});

it("[parity:E10] finding M47: Escape goes from an artifact back to its row, then closes the list", async () => {
  await using view = await mount(false);
  const row = () => view.screen.getByRole("button", { name: /Saved/ });
  await view.screen.getByRole("searchbox", { name: "Search artifacts" }).fill("e");
  await row().click();
  // Twice, the second time from the keyboard; from the saved copy and from one that is gone.
  for (const opened of [row, row, () => view.screen.getByRole("button", { name: /Deleted/ })]) {
    if (!view.dialog().querySelector("[data-artifact-viewer]")) {
      (opened().element() as HTMLElement).focus();
      await userEvent.keyboard("{Enter}");
    }
    await vi.waitFor(() =>
      expect(view.dialog().querySelector("iframe, [role=alert]")).toBeTruthy(),
    );
    await userEvent.keyboard("{Escape}");
    await expect.element(opened()).toHaveFocus();
    expect(view.dialog().open).toBe(true);
  }
  await expect
    .element(view.screen.getByRole("searchbox", { name: "Search artifacts" }))
    .toHaveValue("e");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(view.dialog().open).toBe(false));
});

it("[parity:E10] finding M47: Escape works from inside the artifact's page, after the page's own use of it", async () => {
  const html = `<style>button { position: fixed; inset: 0; }</style>
    <button onclick="document.querySelector('dialog').showModal()">Open</button>
    <dialog><input /></dialog>`;
  await using view = await mount(false, () => new Response(html));
  await view.screen.getByRole("button", { name: /Saved/ }).click();
  const frame = await vi.waitFor(() => {
    const node = view.dialog().querySelector("iframe");
    if (!node) throw new Error("Waiting for the page");
    return node;
  });
  await userEvent.click(frame);
  await vi.waitFor(() => expect(document.activeElement).toBe(frame));
  // The page has a dialog of its own open: the first Escape is for that one.
  await userEvent.keyboard("{Escape}");
  expect(view.dialog().querySelector("iframe")).toBe(frame);
  await userEvent.keyboard("{Escape}");
  await expect.element(view.screen.getByRole("button", { name: /Saved/ })).toHaveFocus();
  expect(view.dialog().open).toBe(true);
});

it("[parity:E10] a saved copy that cannot be read keeps its viewer and can be tried again", async () => {
  let answer = () => new Response("", { status: 502 });
  await using view = await mount(false, () => answer());
  await view.screen.getByRole("button", { name: /Saved/ }).click();
  await expect
    .element(view.screen.getByRole("alert"))
    .toHaveTextContent("Could not load this artifact. Try again");
  await expect.element(view.screen.getByRole("link", { name: "Open on claude.ai" })).toBeVisible();
  answer = () => new Response("<p>Back</p>");
  await view.screen.getByRole("button", { name: "Try again" }).click();
  await vi.waitFor(() =>
    expect(view.dialog().querySelector("iframe")?.srcdoc).toContain("<p>Back</p>"),
  );
  expect(view.dialog().querySelector("[role=alert]")).toBeNull();
});

it("[parity:E10] a saved copy that arrives after going back does not open again", async () => {
  const late = Promise.withResolvers<Response>();
  await using view = await mount(false, () => late.promise);
  await view.screen.getByRole("button", { name: /Saved/ }).click();
  await expect.element(view.screen.getByRole("status")).toHaveTextContent("Reading this artifact…");
  await view.screen.getByRole("button", { name: /^← Artifacts/ }).click();
  late.resolve(new Response("<p>Late</p>"));
  await view.screen.getByRole("searchbox", { name: "Search artifacts" }).fill("Never");
  await vi.waitFor(() =>
    expect(view.dialog().querySelectorAll(":is(a, button) > strong")).toHaveLength(1),
  );
  expect(view.dialog().querySelector("iframe")).toBeNull();
});
