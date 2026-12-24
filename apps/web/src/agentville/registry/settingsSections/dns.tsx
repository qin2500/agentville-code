import { T } from "gt-react";
import { useSyncExternalStore } from "react";
import { villageStore } from "../../village/store";

export default function Dns() {
  const { snapshot } = useSyncExternalStore(villageStore.subscribe, villageStore.getState);
  const warning = snapshot?.warnings.find(
    (message) => message.includes("api.anthropic.com") && message.includes("DNS"),
  );
  return (
    <section>
      <h3 className="font-medium">
        <T>DNS recovery on macOS</T>
      </h3>
      {warning && (
        <p role="alert" className="text-destructive-foreground">
          {warning.split("Run once")[0]}
        </p>
      )}
      <p>
        <T>
          If Anthropic lookups stall, the engine can clear the DNS cache. To allow this once, run
        </T>{" "}
        <code>sudo bash tools/dns-heal-setup.sh</code>{" "}
        <T>from the Agentville engine source directory.</T>
      </p>
    </section>
  );
}
