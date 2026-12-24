import { RouterContextProvider, useRouterState } from "@tanstack/react-router";
import { useState } from "react";

import type { AppRouter } from "../router";
import { GatewayHost } from "./gateway/GatewayHost";
import { EngineNotices } from "./notices/EngineNotices";
import { AgentvilleNotifications } from "./notify/AgentvilleNotifications";
import { villageAvailable } from "./prefs";

/**
 * What must reach the person wherever they are. It stands beside the router's pages and not in
 * one: the village page is only one of them, and welcome, sign-in and error pages replace the rest.
 */
export function AgentvilleHost({ router }: { readonly router: AppRouter }) {
  const gate = useRouterState({
    router,
    select: ({ matches }) => matches[0]?.context.authGateState?.status,
  });
  // A page that fails to load has no answer: what was signed in stays so.
  const [signedIn, setSignedIn] = useState(false);
  const next = gate === undefined ? signedIn : gate === "authenticated";
  if (next !== signedIn) setSignedIn(next);
  if (!next || !villageAvailable()) return null;
  return (
    <RouterContextProvider router={router}>
      <AgentvilleNotifications />
      <GatewayHost />
      <EngineNotices />
    </RouterContextProvider>
  );
}
