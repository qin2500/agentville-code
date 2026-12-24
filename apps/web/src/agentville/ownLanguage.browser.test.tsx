/** What is translated is also shown so, where the text comes from outside a component as well. */
import type { Agent } from "@t3tools/agentville-client";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { setLocale } from "gt-react";
import { act, render } from "../../test/render";
import { LOOKED } from "./clicks.fixture";
import { useLaunch } from "./launch/actions";
import LaunchDialog from "./launch/LaunchDialog";
import { AgentMenu } from "./menu/AgentMenu";
import { openAgentMenu } from "./menu/events";
import { agentActions } from "./registry";
import Network from "./registry/settingsSections/network";
import { replaySnapshot } from "./village/replay.fixture";
import "../index.css";

it("shows a settings section and why a request failed in the app's language", async () => {
  using fetch = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    // Nothing answers but this section.
    if (!String(url).endsWith("/network")) throw new TypeError("Failed to fetch");
    return Response.json({ current: { id: "wifi", work: true }, known: [] });
  });
  useLaunch.setState({ request: null });
  await using screen = await render(
    <>
      <Network />
      <LaunchDialog />
    </>,
    { locale: "de" },
  );
  await expect
    .element(screen.getByText("Arbeits-WLAN · Quarantäne-Konten sind hier tabu."))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Markierung dieses Netzwerks aufheben" }))
    .toBeVisible();

  useLaunch.setState({ request: { kind: "start" } });
  const alert = page.getByRole("dialog").getByRole("alert");
  await expect.element(alert).toBeVisible();
  expect(alert.element().textContent).toBe("Der Agentville-Server ist nicht erreichbar.");

  // Another language must not load the choices again: that would undo the ones already made.
  const loads = () => fetch.mock.calls.filter(([url]) => String(url).endsWith("/act/options"));
  expect(loads()).toHaveLength(1);
  await act(() => setLocale("fr"));
  await vi.waitFor(() =>
    expect(screen.container.textContent).toContain("Ne plus marquer ce réseau"),
  );
  expect(loads()).toHaveLength(1);

  // Nor look up the command that stops an agent again: the button to run it would go for a moment.
  const agent = replaySnapshot().agents[0] as Agent;
  const lookups = () => fetch.mock.calls.filter(([url]) => String(url).endsWith("/act/preview"));
  useLaunch.setState({ request: { kind: "stop", agent } });
  await expect.element(alert).toHaveTextContent("Le serveur Agentville est injoignable.");
  await act(() => setLocale("de"));
  await vi.waitFor(() =>
    expect(screen.container.textContent).toContain("Markierung dieses Netzwerks aufheben"),
  );
  expect(lookups()).toHaveLength(1);

  useLaunch.setState({ request: { kind: "bypass", agent } });
  await page.getByRole("button", { name: "Wechseln", exact: true }).click(LOOKED);
  await expect.element(alert).toHaveTextContent("Der Agentville-Server ist nicht erreichbar.");
  useLaunch.setState({ request: null });
});

it("leaves the keyboard where it is in the agent menu when the language changes", async () => {
  const snapshot = replaySnapshot();
  using _engine = vi.spyOn(window, "fetch").mockImplementation(async () => Response.json(snapshot));
  using load = vi.spyOn(agentActions, "./agentActions/core.ts");
  await using _screen = await render(<AgentMenu />, { locale: "de" });
  openAgentMenu(snapshot.agents[0]!.id, { x: 100, y: 100 });
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  await vi.waitFor(() => expect(document.activeElement).toBe(items()[0]));
  const last = items().at(-1)!;
  last.focus();
  const german = document.querySelector("dialog")!.textContent;
  await act(() => setLocale("fr"));
  await vi.waitFor(() => expect(document.querySelector("dialog")!.textContent).not.toBe(german));
  // Loading the items again would put the keyboard back on the first one.
  expect(load).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(last);
});
