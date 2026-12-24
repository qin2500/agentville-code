import { useEffect, useRef } from "react";

/** What went wrong in the Account menu, and beside what: a row's id, a sign-in step or the top. */
export interface MenuErrorState {
  readonly at: string;
  readonly text: string;
}

/**
 * With many accounts the menu is taller than the window, so it scrolls to what it has to say.
 * Keyed by its text, because a new one is worth another scroll.
 */
export function MenuError({ text }: { readonly text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the menu, which React does not do
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <p
      ref={ref}
      className="scroll-my-2 text-xs break-words text-destructive-foreground"
      data-acct-error=""
      role="alert"
    >
      {text}
    </p>
  );
}
