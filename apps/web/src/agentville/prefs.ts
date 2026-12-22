import { isLoopbackHostname } from "../environments/primary/target";
import { isLocalEnvironmentDisabled } from "../localEnvironment";
import { isElectron } from "../env";

export function villageAvailable() {
  return isElectron ? !isLocalEnvironmentDisabled() : isLoopbackHostname(window.location.hostname);
}

export const opensVillage = () => localStorage.getItem("agentville.home") !== "false";
export const stillVillage = () => localStorage.getItem("agentville.still") === "true";
