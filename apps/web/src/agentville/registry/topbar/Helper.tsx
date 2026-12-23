import { T } from "gt-react";

import HelperSettingsSection from "../settingsSections/helper";

/** Nothing renders `settingsSections` yet, so the helper switch lives in the village top bar. */
export default function HelperMenu() {
  return (
    <details className="relative text-sm">
      <summary className="cursor-pointer list-none">
        <T>Helper</T>
      </summary>
      <div className="absolute right-0 z-50 mt-1 w-72 rounded-md border bg-popover p-3 shadow-md">
        <HelperSettingsSection />
      </div>
    </details>
  );
}
