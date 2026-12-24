import { RegistryContext } from "@effect/atom-react";
import { AtomRegistry } from "effect/reactivity";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { telemetryHasAddressAtom } from "~/lib/telemetryFleet";
import { render } from "../../../test/render";
import { GeneralSettingsPanel } from "./SettingsPanels";
import { SettingsScopeProvider } from "./SettingsScopeContext";

it.each([false, true])(
  "shows the telemetry level only with an address to send to (%s)",
  async (hasAddress) => {
    const registry = AtomRegistry.make({ initialValues: [[telemetryHasAddressAtom, hasAddress]] });
    await using _screen = await render(
      <RegistryContext.Provider value={registry}>
        <SettingsScopeProvider search={{}} onChange={() => {}}>
          <GeneralSettingsPanel />
        </SettingsScopeProvider>
      </RegistryContext.Provider>,
      { router: "/settings/general" },
    );
    await expect.element(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
    const count = hasAddress ? 1 : 0;
    expect(page.getByRole("heading", { name: "Privacy & telemetry" }).elements()).toHaveLength(
      count,
    );
    expect(page.getByRole("combobox", { name: "Telemetry level" }).elements()).toHaveLength(count);
  },
);
