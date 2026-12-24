import type {
  AccountsApi,
  AccountsListResponse,
  AccountStatusResponse,
  AccountUsageEntry,
  ProviderAvailability,
} from "@t3tools/agentville-client";
import { useGT, useMessages } from "gt-react";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { ensureLocalApi } from "~/localApi";
import { resolveThreadRouteRef } from "~/threadRoutes";
import { OPEN_ACCOUNTS_MENU_EVENT } from "../registry/agentActions/act-accounts";
import { villageStore } from "../village/store";
import { useAccountNotice } from "./accountNotice";
import { AccountsMenu, type AddProvider, type AddSteps, type AddStepState } from "./AccountsMenu";
import type { RowEditState } from "./AccountRow";
import type { MenuErrorState } from "./MenuError";
import { AccountSwitchDialog, type SwitchDialogState } from "./AccountSwitchDialog";
import { accountsApi } from "./api";
import {
  CLAUDE_USAGE_URL,
  formatApiError,
  LOGIN_CMD,
  remainingGrants,
  type AccountRowActionId,
} from "./logic";
import "./accounts.css";

const BACKGROUND_POLL_MS = 120_000;
const OPEN_POLL_MS = 15_000;

const INITIAL_DIALOG: SwitchDialogState = {
  open: false,
  target: null,
  view: "loading",
  status: null,
  loadError: "",
  switchError: "",
  result: null,
  undone: null,
  undoError: "",
  undoBusy: false,
};

export interface AccountsTopbarItemProps {
  /** Injectable API client for tests; defaults to `/api/agentville`. */
  readonly api?: AccountsApi;
  /** Optional clock override for deterministic deadline/countdown tests. */
  readonly now?: number;
}

export function AccountsTopbarItem({ api = accountsApi, now }: AccountsTopbarItemProps = {}) {
  const gt = useGT();
  const m = useMessages();
  const [menuOpen, setMenuOpen] = useState(false);
  const [list, setList] = useState<AccountsListResponse | null>(null);
  const [listError, setListError] = useState("");
  const [fallbackStatus, setFallbackStatus] = useState<AccountStatusResponse | null>(null);
  const [providers, setProviders] = useState<ReadonlyArray<ProviderAvailability>>([]);
  const [usage, setUsage] = useState<ReadonlyMap<string, AccountUsageEntry>>(() => new Map());
  const [usageBusy, setUsageBusy] = useState(false);
  const [working, setWorking] = useState("");
  const [menuError, setMenuError] = useState<MenuErrorState | null>(null);
  const [liveMessage, setLiveMessage] = useState("");
  const [edit, setEdit] = useState<RowEditState | null>(null);
  // Each provider has its own sign-in, and both can be pending at once.
  const [addSteps, setAddSteps] = useState<AddSteps>({});
  /** The provider the running `add` or `finish` action is for. */
  const [addProvider, setAddProvider] = useState<AddProvider>("claude");
  const [reloginId, setReloginId] = useState("");
  const [dialog, setDialog] = useState<SwitchDialogState>(INITIAL_DIALOG);
  const [fetchedAt, setFetchedAt] = useState(() => now ?? Date.now());
  const clockNow = now ?? fetchedAt;

  const { notice, noticeUnread } = useAccountNotice(menuOpen);
  // Absent outside the app's router, where there is no thread to open a link beside.
  const router = useRouter({ warn: false });
  const openLink = useOpenLink(null);

  const menuOpenRef = useRef(menuOpen);
  const dialogOpenRef = useRef(dialog.open);
  const busyRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors latest menu/dialog/busy flags for interval polling without restarting timers
  useEffect(() => {
    menuOpenRef.current = menuOpen;
    dialogOpenRef.current = dialog.open;
    busyRef.current = Boolean(working) || Boolean(edit) || usageBusy;
  }, [menuOpen, dialog.open, working, edit, usageBusy]);

  const findAccount = (source: AccountsListResponse | null, id: string | null) => {
    if (!source || !id) return undefined;
    return (
      source.accounts.find((a) => a.id === id) ??
      source.byProvider?.gemini?.accounts.find((a) => a.id === id)
    );
  };

  const currentIdOf = (
    source: AccountsListResponse | null,
    statusFallback: AccountStatusResponse | null,
  ): string | null => {
    if (source) return source.active === "unknown" ? "personal" : source.active;
    return statusFallback?.profile ?? null;
  };

  const currentId = currentIdOf(list, fallbackStatus);

  const nameOf = (id: string | null, source: AccountsListResponse | null = list): string => {
    if (id === "pool") return gt`Pool`;
    if (id === "personal") return gt`Personal`;
    return findAccount(source, id)?.label ?? gt`Personal`;
  };

  const longNameOf = (id: string | null, source: AccountsListResponse | null = list): string => {
    if (id === "pool") return gt`the pool`;
    if (id === "personal") return gt`your personal account`;
    return nameOf(id, source);
  };

  const loadUsage = async (
    fresh: boolean,
    quiet: boolean,
    source: AccountsListResponse | null = list,
    client: AccountsApi = api,
  ) => {
    const hasAccounts =
      Boolean(source?.accounts.length) || Boolean(source?.byProvider?.gemini?.accounts.length);
    if (!hasAccounts) return;
    if (!quiet) setUsageBusy(true);
    const res = await client.getUsage(fresh);
    if (res.ok) {
      setUsage(new Map(res.data.accounts.map((entry) => [entry.id, entry])));
      setFetchedAt(Date.now());
    } else if (!quiet) {
      setMenuError({
        at: "top",
        text: gt`Couldn't check usage: ${{ reason: formatApiError(res.error, m) }}`,
      });
    }
    if (!quiet) {
      setUsageBusy(false);
      if (fresh && res.ok)
        setLiveMessage(
          res.data.accounts.some((entry) => entry.error || entry.stale)
            ? gt`Couldn't check the usage of every account`
            : gt`Usage updated`,
        );
    }
  };

  const loadList = async (client: AccountsApi = api): Promise<AccountsListResponse | null> => {
    const res = await client.listAccounts();
    let nextList: AccountsListResponse | null = null;
    if (res.ok) {
      nextList = res.data;
      setList(res.data);
      setListError("");
      setFetchedAt(Date.now());
    } else {
      setListError(gt`Couldn't load accounts: ${{ reason: formatApiError(res.error, m) }}`);
      const fallback = await client.getStatus();
      if (fallback.ok) setFallbackStatus(fallback.data);
    }
    const prov = await client.getProviders();
    if (prov.ok) setProviders(prov.data.providers);
    return nextList;
  };

  const refreshAll = useStableCallback(async (quiet: boolean, client: AccountsApi) => {
    const loaded = await loadList(client);
    await loadUsage(false, quiet, loaded, client);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches initial engine account list and polls while visible
  useEffect(() => {
    void refreshAll(true, api);
    const timer = window.setInterval(() => {
      if (document.hidden || menuOpenRef.current) return;
      void refreshAll(true, api);
    }, BACKGROUND_POLL_MS);
    const onOpenMenu = () => setMenuOpen(true);
    window.addEventListener(OPEN_ACCOUNTS_MENU_EVENT, onOpenMenu);
    // An automatic switch or its Undo (usage/announce.ts): name the new account now, not at the next poll.
    const onChanged = () => void refreshAll(true, api);
    window.addEventListener("va:account-changed", onChanged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("va:account-changed", onChanged);
      window.removeEventListener(OPEN_ACCOUNTS_MENU_EVENT, onOpenMenu);
    };
  }, [api, refreshAll]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes account list and usage on open and every 15s while open
  useEffect(() => {
    if (!menuOpen) return;
    void refreshAll(false, api);
    const timer = window.setInterval(() => {
      if (document.hidden || busyRef.current) return;
      void refreshAll(true, api);
    }, OPEN_POLL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [menuOpen, api, refreshAll]);

  const handleMenuOpenChange = (nextOpen: boolean) => {
    if (nextOpen) setMenuError(null);
    setMenuOpen(nextOpen);
  };

  /** `at`: what the person pressed, which is where an error is shown. */
  const runMenuAction = async (
    name: string,
    at: string,
    fn: () => Promise<{
      readonly ok: boolean;
      readonly error?: string;
      readonly announcement?: string;
    }>,
  ) => {
    setWorking(name);
    setMenuError(null);
    const outcome = await fn();
    if (!outcome.ok && outcome.error) {
      const verbs: Readonly<Record<string, string>> = {
        add: gt`start adding`,
        "add-cancel": gt`cancel`,
        auto: gt`change auto-switch`,
        save: gt`save the login`,
        finish: gt`finish adding`,
        rename: gt`rename`,
        update: gt`update the account`,
        "free-reset": gt`use the free reset`,
        "free-reset-web": gt`check the free reset`,
        remove: gt`remove the account`,
      };
      const verb = verbs[name] ?? name;
      const text = gt`Couldn't ${{ verb }}: ${{ reason: outcome.error }}`;
      // Nobody sees an error in a menu that was closed meanwhile, and opening it starts afresh.
      if (menuOpenRef.current) setMenuError({ at, text });
      else toastManager.add({ type: "error", title: text });
    } else if (outcome.announcement) {
      setLiveMessage(outcome.announcement);
    }
    setWorking("");
    const refreshed = await loadList();
    if (refreshed?.accounts.some((entry) => !usage.has(entry.id))) {
      await loadUsage(false, false, refreshed);
    }
  };

  const handleToggleAutoSwitch = (enabled: boolean) => {
    void runMenuAction("auto", "top", async () => {
      const res = await api.setAutoSwitch(enabled);
      if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
      return {
        ok: true,
        announcement: enabled ? gt`Auto-switch on` : gt`Auto-switch off: switches are by hand`,
      };
    });
  };

  const handleMarkWorkNetwork = (work: boolean) => {
    void runMenuAction(gt`mark the network`, "top", async () => {
      const res = await api.markWorkNetwork(work);
      if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
      return {
        ok: true,
        announcement: work ? gt`Marked as the work Wi-Fi` : gt`No longer marked as the work Wi-Fi`,
      };
    });
  };

  const handleCaptureLogin = () => {
    void runMenuAction("save", "personal", async () => {
      const res = await api.captureLogin();
      if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
      return { ok: true, announcement: gt`Login saved` };
    }).then(() => loadUsage(false, false));
  };

  const setAddStep = (provider: AddProvider, step: AddStepState | undefined) =>
    setAddSteps((prev) => ({ ...prev, [provider]: step }));

  const handleAddStart = (provider: AddProvider, at: string) => {
    setAddProvider(provider);
    void runMenuAction("add", at, async () => {
      if (provider === "gemini") {
        let res = await api.addStart({ provider: "gemini" });
        if (!res.ok && res.error.code === "add_in_progress") {
          const confirmed = window.confirm(
            gt`${{ message: res.error.message }}\n\nStart over? The sign-in in progress will be discarded.`,
          );
          if (!confirmed) return { ok: false, error: formatApiError(res.error, m) };
          res = await api.addStart({ provider: "gemini", force: true });
        }
        if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
        setAddStep("gemini", { info: res.data, label: "" });
        return {
          ok: true,
          announcement: gt`Step 2: sign in in the browser, paste the code into the terminal, then choose I've signed in`,
        };
      }
      const res = await api.addStart();
      if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
      setAddStep("claude", { info: res.data, label: "" });
      setReloginId("");
      return {
        ok: true,
        announcement: gt`Step 2: sign in, then choose I've logged in`,
      };
    });
  };

  const handleRelogin = (id: string) => {
    if (working || dialog.view === "busy") return;
    const gemini = list?.byProvider?.gemini;
    if (gemini?.accounts.some((entry) => entry.id === id)) {
      // One Google account: signing in again is the same step as adding it.
      if (!gemini.adding) handleAddStart("gemini", id);
      return;
    }
    if (list?.adding) return;
    setAddProvider("claude");
    void runMenuAction("add", id, async () => {
      const res = await api.addStart();
      if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
      setAddStep("claude", { info: res.data, label: "" });
      setReloginId(id);
      return {
        ok: true,
        announcement: gt`Step 2: sign in again, then choose I've logged in`,
      };
    });
  };

  const handleAddFinish = (provider: AddProvider) => {
    setAddProvider(provider);
    void runMenuAction("finish", `add:${provider}`, async () => {
      const res = await api.addFinish({
        label: (addSteps[provider]?.label ?? "").trim(),
        ...(provider === "gemini" ? { provider } : {}),
      });
      if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
      const wasRelogin = provider === "claude" && reloginId === res.data.account.id;
      const savedLabel = res.data.account.label;
      setAddStep(provider, undefined);
      if (provider === "claude") setReloginId("");
      return {
        ok: true,
        announcement: wasRelogin
          ? gt`Signed in again as ${{ name: savedLabel }}`
          : gt`Added ${{ name: savedLabel }}`,
      };
    });
  };

  const handleAddCancel = (provider: AddProvider) => {
    void runMenuAction("add-cancel", `add:${provider}`, async () => {
      const res = await api.addCancel(provider);
      if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
      setAddStep(provider, undefined);
      if (provider === "claude") setReloginId("");
      return { ok: true, announcement: gt`Sign-in cancelled` };
    });
  };

  const handleRowMenuAction = (action: AccountRowActionId, id: string) => {
    const account = findAccount(list, id);
    if (!account) return;
    if (action === "rename") {
      setEdit({ id, mode: "rename", value: account.label || "" });
      return;
    }
    if (action === "reserve") {
      setEdit({ id, mode: "reserve", value: String(account.weeklyReserve || 0) });
      return;
    }
    if (action === "free-reset") {
      const hasGrant = remainingGrants(usage.get(id)?.resets, clockNow).length > 0;
      if (working || !hasGrant) return;
      setEdit({ id, mode: "free-reset", value: "" });
      return;
    }
    if (action === "remove") {
      setEdit({ id, mode: "remove", value: "" });
      return;
    }
    if (action === "relogin") {
      handleRelogin(id);
      return;
    }
    if (action === "quarantine") {
      const next = !account.quarantine;
      void runMenuAction("update", id, async () => {
        const res = await api.patchAccount(id, { quarantine: next });
        if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
        return {
          ok: true,
          announcement: next
            ? gt`${{ name: account.label }} is now a quarantine account`
            : gt`${{ name: account.label }} is now a regular account`,
        };
      });
      return;
    }
    if (action === "lowpriority") {
      const next = !account.lowPriority;
      void runMenuAction("update", id, async () => {
        const res = await api.patchAccount(id, { lowPriority: next });
        if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
        return {
          ok: true,
          announcement: next
            ? gt`${{ name: account.label }} is now low priority`
            : gt`${{ name: account.label }} is now regular priority`,
        };
      });
    }
  };

  const handleRenameSubmit = (id: string, value: string) => {
    void runMenuAction("rename", id, async () => {
      const res = await api.patchAccount(id, { label: value });
      if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
      setEdit(null);
      return { ok: true, announcement: gt`Renamed` };
    });
  };

  const handleReserveSubmit = (id: string, weeklyReserve: number) => {
    const account = findAccount(list, id);
    if (!account) return;
    void runMenuAction("update", id, async () => {
      const res = await api.patchAccount(id, { weeklyReserve });
      if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
      setEdit(null);
      return {
        ok: true,
        announcement:
          weeklyReserve > 0
            ? gt`${{ name: account.label }} keeps ${{ percent: weeklyReserve }}% of its week`
            : gt`${{ name: account.label }} has no weekly reserve`,
      };
    });
  };

  const handleFreeResetConfirm = (id: string) => {
    if (working || remainingGrants(usage.get(id)?.resets, clockNow).length === 0) return;
    setEdit(null);
    void runMenuAction("free-reset", id, async () => {
      const res = await api.freeReset(id);
      if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
      toastManager.add({ type: "info", title: res.data.message });
      return { ok: true, announcement: res.data.message };
    }).then(() => loadUsage(true, true));
  };

  const handleFreeResetWeb = (id: string, systemBrowser: boolean) => {
    if (working) return;
    // Opened first, inside the click, so it is not blocked as a pop-up.
    if (!window.desktopBridge) {
      window.open(CLAUDE_USAGE_URL, "_blank", "noopener");
    } else {
      // Desktop follows the person's link setting: beside the open thread, or their own browser.
      const threadRef = resolveThreadRouteRef(router?.state.matches.at(-1)?.params ?? {});
      const opened =
        systemBrowser || !threadRef
          ? ensureLocalApi().shell.openExternal(CLAUDE_USAGE_URL)
          : openLink(CLAUDE_USAGE_URL, { threadRef });
      void opened.catch(() => toastManager.add({ type: "error", title: gt`Unable to open link.` }));
    }
    setEdit(null);
    void runMenuAction("free-reset-web", id, async () => {
      const res = await api.watchFreeReset(id);
      return res.ok ? { ok: true } : { ok: false, error: formatApiError(res.error, m) };
    }).then(() => {
      document
        .querySelector<HTMLElement>(`[data-acct-menu-pop] [data-row="${CSS.escape(id)}"]`)
        ?.focus();
    });
  };

  const handleRemoveConfirm = (id: string) => {
    void runMenuAction("remove", id, async () => {
      const res = await api.removeAccount(id);
      if (!res.ok) return { ok: false, error: formatApiError(res.error, m) };
      setEdit(null);
      setUsage((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
      return { ok: true, announcement: gt`Account removed` };
    });
  };

  const loadSwitchPlan = async (target: string) => {
    setDialog({
      ...INITIAL_DIALOG,
      open: true,
      target,
      view: "loading",
    });
    const res = await api.getStatus();
    if (!res.ok) {
      setDialog((prev) => ({
        ...prev,
        view: "error",
        loadError: res.error.network
          ? gt`The Agentville server isn't reachable.`
          : res.error.message,
      }));
      return;
    }
    setDialog((prev) => ({
      ...prev,
      status: res.data,
      view: "confirm",
      loadError: "",
      switchError: "",
    }));
  };

  /** The menu would cover it. */
  const reopenDialog = () => {
    setMenuOpen(false);
    setDialog((prev) => ({ ...prev, open: true }));
  };

  const handleSwitchTarget = (target: string) => {
    setMenuOpen(false);
    void loadSwitchPlan(target);
  };

  const handleExecuteSwitch = async () => {
    const target = dialog.target;
    const status = dialog.status;
    if (!target || !status) return;

    const notReady =
      target === "personal" && status.profile === "pool" && status.personalReady === false;
    const noStash = target === "pool" && !status.poolStashed;
    if (notReady || noStash) {
      setDialog((prev) => ({
        ...prev,
        switchError: notReady
          ? gt`Log in to your personal account first: run ${{ cmd: LOGIN_CMD }}, then check again.`
          : gt`There is no saved pool profile to restore.`,
      }));
      return;
    }

    setDialog((prev) => ({ ...prev, view: "busy", switchError: "" }));
    const res = await api.switchAccount(target, status.confirm);
    if (!res.ok) {
      const errText = gt`Couldn't switch: ${{ reason: formatApiError(res.error, m) }}`;
      let updatedStatus = status;
      if (/expired/i.test(res.error.message)) {
        const refreshed = await api.getStatus();
        if (refreshed.ok) updatedStatus = refreshed.data;
      }
      setDialog((prev) => ({
        ...prev,
        view: "confirm",
        status: updatedStatus,
        switchError: errText,
      }));
      if (!dialogOpenRef.current) {
        toastManager.add({ type: "error", title: errText });
      }
      return;
    }

    const refreshedList = await loadList();
    setDialog((prev) => ({
      ...prev,
      view: "results",
      result: res.data,
    }));
    const { restored, reason, results } = res.data;
    const succeeded = !restored && !reason;
    if (!dialogOpenRef.current) {
      toastManager.add({
        type: succeeded ? "success" : "warning",
        title: succeeded
          ? gt`Switched to ${{ name: longNameOf(res.data.to, refreshedList) }}`
          : !restored
            ? gt`The account switch failed and could not be put back`
            : results.some((entry) => entry.status === "failed")
              ? gt`Account switch rolled back: the first job failed`
              : gt`Account switch rolled back: the login of ${{ name: longNameOf(target, refreshedList) }} couldn't be confirmed`,
        ...(succeeded
          ? {}
          : {
              actionProps: {
                children: gt`Details`,
                onClick: reopenDialog,
              },
            }),
      });
    }
    const afterStatus = await api.getStatus();
    if (afterStatus.ok) {
      setDialog((prev) => ({
        ...prev,
        status: prev.status
          ? { ...afterStatus.data, ...(prev.status.plan ? { plan: prev.status.plan } : {}) }
          : afterStatus.data,
      }));
    }
  };

  const handleUndoSwitch = async () => {
    setDialog((prev) => ({ ...prev, undoBusy: true, undoError: "" }));
    const res = await api.undoSwitch();
    if (!res.ok) {
      setDialog((prev) => ({
        ...prev,
        undoBusy: false,
        undoError: gt`Couldn't undo: ${{ reason: formatApiError(res.error, m) }}`,
      }));
      return;
    }
    await loadList();
    setDialog((prev) => ({
      ...prev,
      undoBusy: false,
      undone: res.data,
    }));
  };

  const handleOpenSession = async (id: string): Promise<string | null> => {
    const res = await api.openSession(id);
    return res.ok ? null : formatApiError(res.error, m);
  };

  const isSessionLive = (id: string): boolean => {
    const agents = villageStore.getState().snapshot?.agents ?? [];
    return Boolean(agents.find((agent) => agent.id === id)?.live);
  };

  const termName = useSyncExternalStore(
    villageStore.subscribe,
    () => villageStore.getState().snapshot?.open?.terminal ?? undefined,
  );

  return (
    <>
      <AccountsMenu
        addProvider={addProvider}
        addSteps={addSteps}
        currentId={currentId}
        currentLabel={nameOf(currentId)}
        edit={edit}
        list={list}
        listError={listError}
        liveMessage={liveMessage}
        menuError={menuError}
        now={clockNow}
        onAddCancel={handleAddCancel}
        onAddFinish={handleAddFinish}
        onAddLabelChange={(provider, label) =>
          setAddSteps((prev) => ({ ...prev, [provider]: { ...prev[provider], label } }))
        }
        onAddStart={(provider) => handleAddStart(provider, `add:${provider}`)}
        onCaptureLogin={handleCaptureLogin}
        onEditCancel={() => setEdit(null)}
        onEditChange={(value) => setEdit((prev) => (prev ? { ...prev, value } : null))}
        onFreeResetConfirm={handleFreeResetConfirm}
        onFreeResetWeb={handleFreeResetWeb}
        notice={notice}
        noticeUnread={noticeUnread}
        onMarkWorkNetwork={handleMarkWorkNetwork}
        onOpenChange={handleMenuOpenChange}
        onRefreshUsage={() => void loadUsage(true, false)}
        onRelogin={handleRelogin}
        onRemoveConfirm={handleRemoveConfirm}
        onRenameSubmit={handleRenameSubmit}
        onReserveSubmit={handleReserveSubmit}
        onRowMenuAction={handleRowMenuAction}
        onShowSwitchProgress={reopenDialog}
        onSwitchTarget={handleSwitchTarget}
        onToggleAutoSwitch={handleToggleAutoSwitch}
        open={menuOpen}
        providers={providers}
        reloginId={reloginId}
        switchBusy={dialog.view === "busy"}
        termName={termName}
        usage={usage}
        usageBusy={usageBusy}
        working={working}
      />
      <AccountSwitchDialog
        currentName={longNameOf(currentId ?? dialog.status?.profile ?? null)}
        isSessionLive={isSessionLive}
        onClose={() => setDialog((prev) => ({ ...prev, open: false }))}
        onOpenSession={handleOpenSession}
        onReload={() => {
          if (dialog.target) void loadSwitchPlan(dialog.target);
        }}
        onSignIn={
          findAccount(list, dialog.result?.to ?? null)
            ? () => {
                setDialog((prev) => ({ ...prev, open: false }));
                setMenuOpen(true);
                handleRelogin(dialog.result!.to);
              }
            : undefined
        }
        onSwitch={() => void handleExecuteSwitch()}
        onUndo={() => void handleUndoSwitch()}
        restoredName={nameOf(currentId ?? dialog.undone?.profile ?? null)}
        resultLongName={longNameOf(dialog.result?.to ?? null)}
        state={dialog}
        targetLongName={longNameOf(dialog.target)}
        targetShortName={nameOf(dialog.target)}
        termName={termName}
      />
    </>
  );
}
