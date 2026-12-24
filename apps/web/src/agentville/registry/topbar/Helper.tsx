import { T } from "gt-react";

import { Popover, PopoverPopup, PopoverTrigger } from "../../../components/ui/popover";
import HelperSettingsSection from "../settingsSections/helper";

export default function HelperMenu() {
  return (
    <Popover>
      <PopoverTrigger>
        <T>Helper</T>
      </PopoverTrigger>
      <PopoverPopup align="end" width="md">
        <HelperSettingsSection />
      </PopoverPopup>
    </Popover>
  );
}
