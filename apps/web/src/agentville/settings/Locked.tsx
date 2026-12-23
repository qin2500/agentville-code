import type { ReactNode } from "react";

/** Shows settings disabled, with the reason, when this session may not change them. */
export function Locked({ reason, children }: { reason: string | null; children: ReactNode }) {
  return (
    <>
      {reason && (
        <p role="note" className="font-medium">
          {reason}
        </p>
      )}
      <fieldset disabled={reason !== null} className="min-w-0 space-y-3">
        {children}
      </fieldset>
    </>
  );
}
