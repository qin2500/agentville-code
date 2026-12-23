import { useGT } from "gt-react";
import { BellIcon } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../../components/ui/popover";
import { NotificationSettings } from "../../notify/NotificationSettings";

export default function NotificationsButton() {
  const gt = useGT();
  return (
    <Popover>
      <span className="ml-auto">
        <PopoverTrigger
          aria-label={gt`Notification settings`}
          render={<Button variant="ghost" size="icon-sm" />}
        >
          <BellIcon />
        </PopoverTrigger>
      </span>
      <PopoverPopup align="end">
        <NotificationSettings />
      </PopoverPopup>
    </Popover>
  );
}
