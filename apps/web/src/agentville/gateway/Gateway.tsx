import { T } from "gt-react";
import { useEffect } from "react";
import { tabIntoPopup } from "./focus";
import { useMail, usePopup, useWaiting } from "./popup";

/** The village's top bar button for the pop-up, which GatewayHost draws on every page. */
export default function Gateway() {
  const mail = useMail();
  const count = useWaiting(mail).length;
  const { collapsed, settings } = usePopup();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the village closes the settings this button opened; the messages stay
  useEffect(() => () => usePopup.setState({ settings: false }), []);
  if (!mail || mail === "unreadable") return null;
  return (
    <button
      type="button"
      aria-expanded={count ? !collapsed : settings}
      aria-controls="gw-popup"
      onKeyDown={tabIntoPopup}
      onClick={() => usePopup.setState(count ? { collapsed: !collapsed } : { settings: !settings })}
    >
      ✉ <T>Messages</T> <b>{count}</b>
    </button>
  );
}
