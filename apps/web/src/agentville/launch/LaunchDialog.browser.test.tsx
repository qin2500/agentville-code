import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { useLaunch } from "./actions";
import LaunchDialog from "./LaunchDialog";
import "../../index.css";
import { expectReadable } from "../panel/contrast.fixture";

it("[parity:B1] [parity:B2] reviews the selected folder and exact command before starting", async () => {
  const cwd = "/work/sample";
  const command = "claude --bg -- 'two lines\n  with spaces'";
  const choices = {
    models: [""],
    efforts: [""],
    modes: ["", "bypassPermissions"],
    promptMax: 8000,
    nameMax: 80,
  };
  const calls: unknown[] = [];
  using _fetchSpy = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    const path = String(url);
    // The app also looks for its primary environment; only engine calls are under test.
    if (!path.startsWith("/api/agentville/")) return new Response(null, { status: 404 });
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push([path, body]);
    switch (path) {
      case "/api/agentville/act/options":
        return Response.json({
          ...choices,
          projects: [],
          defaultProvider: "claude",
          providers: { claude: { ...choices, label: "Claude", available: true } },
        });
      case "/api/agentville/pick-folder":
        return Response.json({ path: cwd });
      case "/api/agentville/act/preview":
        return Response.json({ command, cwd, provider: "claude", blocked: "", confirm: "once" });
      case "/api/agentville/act/run":
        return Response.json({ ok: true });
      default:
        throw new Error(path);
    }
  });
  await using screen = await render(<LaunchDialog />);
  await screen.getByRole("button", { name: "New agent" }).click();
  await page.getByRole("button", { name: "Browse…" }).click();
  await page.getByRole("textbox", { name: "Prompt" }).fill("two lines\n  with spaces");
  expect(document.querySelector('option[value="bypassPermissions"]')).toBeNull();
  await page.getByRole("button", { name: "Review…" }).click();
  await vi.waitFor(() => expect(document.querySelector("pre")?.textContent).toBe(command));
  expect(calls.at(-1)).toEqual([
    "/api/agentville/act/preview",
    expect.objectContaining({ cwd, kind: "start", prompt: "two lines\n  with spaces" }),
  ]);
  await page.getByRole("button", { name: "Start agent" }).click();
  await vi.waitFor(() => expect(useLaunch.getState().request).toBeNull());
  expect(calls).toHaveLength(4);
  expect(calls.at(-1)).toEqual([
    "/api/agentville/act/run",
    { confirm: "once", provider: "claude" },
  ]);
});

it("[parity:B21] mounting the launch control makes no engine request", async () => {
  using request = vi.spyOn(window, "fetch").mockRejectedValue(new Error("Unexpected request"));
  await using screen = await render(<LaunchDialog />);
  expect(screen.container.querySelector("button")).toBeTruthy();
  expect(useLaunch.getState().request).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it("[parity:B2] [parity:D13] says it is choosing, reports a failed picker, and reviews on Ctrl+Enter", async () => {
  const picker = Promise.withResolvers<Response>();
  const calls: string[] = [];
  const choices = { models: [""], efforts: [""], modes: [""], promptMax: 8000, nameMax: 80 };
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    const path = String(url);
    if (!path.startsWith("/api/agentville/")) return new Response(null, { status: 404 });
    calls.push(path);
    if (path.endsWith("/pick-folder")) return picker.promise;
    if (path.endsWith("/act/preview"))
      return Response.json({
        command: "claude --bg",
        cwd: "/work/typed",
        provider: "claude",
        blocked: "",
        confirm: "x",
      });
    return Response.json({
      ...choices,
      projects: [],
      defaultProvider: "claude",
      providers: { claude: { ...choices, label: "Claude", available: true } },
    });
  });
  await using screen = await render(<LaunchDialog />);
  await screen.getByRole("button", { name: "New agent" }).click();
  await page.getByRole("button", { name: "Browse…" }).click();
  await expect.element(page.getByRole("button", { name: "Choosing…" })).toBeDisabled();
  picker.resolve(Response.json({ error: "A folder picker is already open" }, { status: 409 }));
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Couldn't pick a folder: A folder picker is already open");
  await expectReadable(page.getByRole("alert").element());
  await page.getByRole("textbox", { name: "Folder override (full path)" }).fill("/work/typed");
  await page.getByRole("textbox", { name: "Prompt" }).fill("go");
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  await vi.waitFor(() => expect(document.querySelector("pre")?.textContent).toBe("claude --bg"));
  expect(calls.filter((path) => path.endsWith("/act/run"))).toHaveLength(0);
  useLaunch.setState({ request: null });
});
