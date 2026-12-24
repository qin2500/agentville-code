import { AuthProvidersManageScope, AuthSettingsWriteScope } from "@t3tools/contracts";
import { useEffect, useState } from "react";

import { isElectron } from "../../env";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScopeDenied } from "../../state/session";
import { villageAvailable } from "../prefs";
import { villageFetch } from "../village/store";

/** What this session may change, as the server's Agentville routes decide it. */
export interface SettingsAccess {
  /** Whether it reaches the engine at all: Agentville is local only. */
  readonly local: boolean;
  /** Lacks the permission to change settings. */
  readonly settingsDenied: boolean;
  /** Lacks the permission to manage accounts. */
  readonly accountsDenied: boolean;
  /** The desktop app signs in with a token; some settings need a signed-in browser. */
  readonly desktop: boolean;
}

export function useSettingsAccess(): SettingsAccess {
  const available = villageAvailable();
  const [refused, setRefused] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Ask the server once whether this session counts as local.
  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    void villageFetch("/api/agentville/_status", { signal: controller.signal }).then(
      (response) => {
        if (!controller.signal.aborted) setRefused(response.status === 403);
      },
      () => {
        // A server that is down is reported by each section.
      },
    );
    return () => controller.abort();
  }, [available]);
  const environmentId = usePrimaryEnvironmentId();
  return {
    local: available && !refused,
    settingsDenied: useEnvironmentScopeDenied(environmentId, AuthSettingsWriteScope),
    accountsDenied: useEnvironmentScopeDenied(environmentId, AuthProvidersManageScope),
    desktop: isElectron,
  };
}
