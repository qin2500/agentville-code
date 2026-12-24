/** What is translated is also shown so, where the text comes from outside a component as well. */
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { useLaunch } from "./launch/actions";
import LaunchDialog from "./launch/LaunchDialog";
import Network from "./registry/settingsSections/network";
import "../index.css";

it("shows a settings section and why a request failed in the app's language", async () => {
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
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
});
