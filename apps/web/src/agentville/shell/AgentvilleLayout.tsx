import { T } from "gt-react";
import type { ReactNode } from "react";
import { SidebarInset } from "../../components/ui/sidebar";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../../workspaceTitlebar";
import { topbar } from "../registry";

/**
 * Where the bar ends, for the message card, which is drawn outside this page and keeps below it. On
 * the body, as a chat's own window copies what the root has.
 */
function tellBarEnd(bar: HTMLElement) {
  const { style } = document.body;
  const end = observeResize(bar, () =>
    style.setProperty("--village-bar-end", `${bar.getBoundingClientRect().bottom}px`),
  );
  return () => {
    end();
    style.removeProperty("--village-bar-end");
  };
}

export function AgentvilleLayout({
  children,
  panel,
  terminal,
  browser,
}: {
  children: ReactNode;
  panel?: ReactNode;
  terminal?: ReactNode;
  browser?: ReactNode;
}) {
  return (
    <SidebarInset className="h-dvh min-w-0 overflow-hidden">
      <header
        ref={tellBarEnd}
        className={cn(
          "flex min-h-11 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-1 text-sm",
          COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        )}
      >
        <strong>
          <T>Village</T>
        </strong>
        {topbar.map(([key, Item]) => (
          <Item key={key} />
        ))}
      </header>
      {/* The browser panel is fixed to the right edge and sets its width: everything makes room. */}
      <div className="mr-(--browser-w,0px) flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="relative flex min-h-0 flex-1" data-village-row="">
          {panel}
          {children}
          {browser}
        </div>
        {terminal}
      </div>
    </SidebarInset>
  );
}
