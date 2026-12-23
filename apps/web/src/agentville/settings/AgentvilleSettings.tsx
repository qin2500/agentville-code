/**
 * Everything in legacy's Settings popover, on one page under /settings. Each section is the
 * component the village already uses, so there is one implementation of every control.
 */
import { SpendReport, UsagePause } from "@t3tools/agentville-client";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { SettingsPageContainer, SettingsSection } from "../../components/settings/settingsLayout";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { GatewaySettings } from "../gateway/Settings";
import { useMux } from "../mux/store";
import { NotificationSettings } from "../notify/NotificationSettings";
import { stillVillage } from "../prefs";
import ProvidersDialog from "../providers/ProvidersDialog";
import Autoswitch from "../registry/settingsSections/autoswitch";
import Dns from "../registry/settingsSections/dns";
import Helper from "../registry/settingsSections/helper";
import Network from "../registry/settingsSections/network";
import Pause from "../registry/settingsSections/pause";
import Pool from "../registry/settingsSections/pool";
import Vpn from "../registry/settingsSections/vpn";
import { useReading } from "../usage/engine";
import { villageStore } from "../village/store";
import { initialWorld, WorldOptions } from "../worlds/WorldPicker";
import { useSettingsAccess, type SettingsAccess } from "./access";
import { Locked } from "./Locked";

/** Why each kind of setting is locked for this session, or null when it can be changed. */
interface Locks {
  readonly settings: string | null;
  readonly accounts: string | null;
  readonly browserOnly: string | null;
}

export function AgentvilleSettings() {
  return <AgentvilleSettingsPage access={useSettingsAccess()} />;
}

export function AgentvilleSettingsPage({ access }: { access: SettingsAccess }) {
  const gt = useGT();
  const navigate = useNavigate();
  const denied = gt`This session doesn't have permission to change this setting.`;
  const locks: Locks = {
    settings: access.settingsDenied ? denied : null,
    accounts: access.accountsDenied ? denied : null,
    browserOnly: access.desktop
      ? gt`Do this in a browser signed in to Agentville Code on this machine.`
      : null,
  };

  // A terminal opened from here (the gateway's) is drawn on the village page.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Follow the terminal store while the page is open.
  useEffect(
    () =>
      useMux.subscribe((state, before) => {
        if (state.open && (!before.open || state.focus !== before.focus)) {
          void navigate({ to: "/village" });
        }
      }),
    [navigate],
  );

  const engine = (content: ReactNode) =>
    access.local ? (
      content
    ) : (
      <p role="note" className="font-medium">
        <T>Agentville is available on this machine only.</T>
      </p>
    );

  return (
    <SettingsPageContainer>
      <Section id="agentville-notifications" title={gt`Agent notifications`}>
        <NotificationSettings />
      </Section>
      <Section id="agentville-village" title={gt`Village`}>
        <VillageOptions />
      </Section>
      <Section id="agentville-helper" title={gt`Helper`}>
        {engine(
          <Locked reason={locks.settings}>
            <Helper />
          </Locked>,
        )}
      </Section>
      <Section id="agentville-providers" title={gt`Agent providers and handoff`}>
        {engine(
          <Locked reason={locks.settings ?? locks.browserOnly}>
            <p>
              <T>
                Default provider, handoff when a provider is out, and limits on agents starting
                agents.
              </T>
            </p>
            <ProvidersDialog variant="outline" />
          </Locked>,
        )}
      </Section>
      <Section id="agentville-usage" title={gt`Accounts and usage`}>
        {engine(<Usage locks={locks} />)}
      </Section>
      <Section id="agentville-gateway" title={gt`Gateway`}>
        {engine(<Gateway locks={locks} />)}
      </Section>
      <Section title={gt`Updates`}>
        <p>
          {access.desktop ? (
            <T>
              The desktop app checks for a new version every 6 hours and offers Update now when
              there is one.
            </T>
          ) : (
            <T>Updates are offered in the Agentville Code desktop app.</T>
          )}
        </p>
      </Section>
    </SettingsPageContainer>
  );
}

function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <SettingsSection id={id} title={title}>
      {/* The sections leave their type size to the surface they are on, as in the usage popover. */}
      <div className="space-y-3 px-3 py-3 text-sm sm:px-4 [&_p]:text-xs [&_p]:text-muted-foreground [&_section]:space-y-1">
        {children}
      </div>
    </SettingsSection>
  );
}

function VillageOptions() {
  const [still, setStill] = useState(stillVillage);
  const [world, setWorld] = useState(initialWorld);
  const systemStill = useMediaQuery("(prefers-reduced-motion: reduce)");
  return (
    <>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={still}
          onChange={(event) => {
            localStorage.setItem("agentville.still", String(event.target.checked));
            setStill(event.target.checked);
          }}
        />
        <T>Still village</T>
      </label>
      {systemStill && (
        <p>
          <T>Your system asks for reduced motion, so the village stays still either way.</T>
        </p>
      )}
      <div className="grid max-w-sm gap-3">
        <WorldOptions world={world} change={setWorld} />
      </div>
    </>
  );
}

function Usage({ locks }: { locks: Locks }) {
  const spend = useReading("spend?minutes=60", SpendReport, 5000);
  const pause = useReading("usage-pause", UsagePause, 30000);
  return (
    <>
      <Locked reason={locks.accounts}>
        {spend.error && <p role="alert">{spend.error}</p>}
        {!spend.data && !spend.error && (
          <p>
            <T>Loading usage…</T>
          </p>
        )}
        <Autoswitch reading={spend} />
        <Network />
        <Pool locked={locks.accounts ? null : locks.browserOnly} />
      </Locked>
      <Locked reason={locks.settings}>
        <Pause reading={pause} />
        <Vpn />
      </Locked>
      <Dns />
    </>
  );
}

function Gateway({ locks }: { locks: Locks }) {
  const { snapshot, error } = useSyncExternalStore(villageStore.subscribe, villageStore.getState);
  if (snapshot?.gateway) {
    return (
      <Locked reason={locks.settings}>
        <GatewaySettings
          heading={false}
          deadlinesLocked={locks.settings ? null : locks.browserOnly}
        />
      </Locked>
    );
  }
  return (
    <p>
      {snapshot ? (
        <T>No gateway is set up.</T>
      ) : error ? (
        <T>Couldn't reach the Agentville engine.</T>
      ) : (
        <T>Loading gateway…</T>
      )}
    </p>
  );
}
