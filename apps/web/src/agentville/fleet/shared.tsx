import { useGT } from "gt-react";
import { useState } from "react";
import type { Result } from "./api";

export function Copy({ text }: { text: string }) {
  const gt = useGT();
  const [label, setLabel] = useState("");
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setLabel(gt`Copied`);
        } catch {
          setLabel(gt`Couldn't copy`);
        }
      }}
    >
      {label || gt`Copy`}
    </button>
  );
}

export function Outcome({ result }: { result: Result }) {
  const gt = useGT();
  const labels: Record<string, string> = {
    queued: gt`Queued`,
    sent: gt`Sent, waiting for receipt…`,
    delivered: gt`Delivered`,
    "sent-unconfirmed": gt`Sent (no receipt in 10 s)`,
    failed: gt`Failed`,
    skipped: gt`Skipped`,
    restored: gt`Restored`,
    running: gt`Already running`,
  };
  return (
    <span>
      {labels[result.status] ?? result.status} {result.detail}
    </span>
  );
}

export function toggle(list: readonly string[], id: string) {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}
