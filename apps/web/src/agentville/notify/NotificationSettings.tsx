import { T } from "gt-react";
import { useState, type ReactNode } from "react";

import { useNotifyPrefs } from "./prefs";

function Toggle({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

const permission = () =>
  typeof Notification === "undefined" ? "unsupported" : Notification.permission;

export function NotificationSettings() {
  const { sound, click, kinds, set, setKind } = useNotifyPrefs();
  const [granted, setGranted] = useState(permission);
  const anyOn = click || Object.values(kinds).some(Boolean);

  // Turning a notification on is the gesture browsers need before they ask.
  const ask = (on: boolean) => {
    if (on && permission() === "default") {
      void Notification.requestPermission().then(
        () => setGranted(permission()),
        () => setGranted(permission()),
      );
    } else setGranted(permission());
  };
  const kind = (name: keyof typeof kinds) => (on: boolean) => {
    setKind(name, on);
    ask(on);
  };

  return (
    <div className="flex flex-col gap-2">
      <Toggle checked={sound} onChange={(on) => set({ sound: on })}>
        <T>Chime when an agent stalls</T>
      </Toggle>
      <Toggle
        checked={click}
        onChange={(on) => {
          set({ click: on });
          ask(on);
        }}
      >
        <T>Desktop notification when an agent needs a click</T>
      </Toggle>
      <Toggle checked={kinds.input} onChange={kind("input")}>
        <T>…when an agent needs your input</T>
      </Toggle>
      <Toggle checked={kinds.finished} onChange={kind("finished")}>
        <T>…when an agent finishes (its turn or its job)</T>
      </Toggle>
      <Toggle checked={kinds.checks} onChange={kind("checks")}>
        <T>…when a PR's checks start failing</T>
      </Toggle>
      {anyOn && granted === "denied" && (
        <p role="status" className="text-xs text-muted-foreground">
          <T>Notifications are blocked. Allow them for this app in your system settings.</T>
        </p>
      )}
    </div>
  );
}
