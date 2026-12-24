import type {
  AccountAddStartResponse,
  AccountsListResponse,
  AccountUsageEntry,
  FreeResetGrant,
  ProviderAvailability,
  SavedAccount,
} from "@t3tools/agentville-client";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button, InlineButton } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Switch } from "~/components/ui/switch";
import { cn } from "~/lib/utils";
import { time } from "../usage/display";
import { AccountRow, type RowEditState } from "./AccountRow";
import { MenuError, type MenuErrorState } from "./MenuError";
import {
  accountTally,
  computeTrouble,
  extraUsageTooltip,
  formatTallyText,
  formatTallyTip,
  LOGIN_CMD,
  planLabel,
  remainingGrants,
  tooBigText,
  type AccountRowActionId,
} from "./logic";

const COLLAPSED_STORAGE_KEY = "agentville.acct.collapsed";
const GEMINI_HINT = msg(
  "Antigravity CLI not found. Install: curl -fsSL https://antigravity.google/cli/install.sh | bash (Windows: irm https://antigravity.google/cli/install.ps1 | iex)",
);

function readCollapsedSections(): Readonly<Record<string, boolean>> {
  try {
    const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "boolean") out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function writeCollapsedSections(sections: Readonly<Record<string, boolean>>): void {
  try {
    localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(sections));
  } catch {
    // Private browsing or quota errors must never break the menu.
  }
}

export type AddProvider = "claude" | "gemini";
/** What this page knows of a sign-in it started; after a reload only the engine's `adding` is left. */
export interface AddStepState {
  readonly info?: AccountAddStartResponse;
  readonly label: string;
}
export type AddSteps = Readonly<Partial<Record<AddProvider, AddStepState | undefined>>>;

/** Takes the focus when its step appears. */
function AddLabelField({
  id,
  onChange,
  onFinish,
  placeholder,
  value,
}: {
  readonly id: string;
  readonly onChange: (value: string) => void;
  readonly onFinish: () => void;
  readonly placeholder: string;
  readonly value: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves focus into the step-2 account label input when the add flow opens
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  return (
    <div className="grid gap-1">
      <label className="text-muted-foreground" htmlFor={id}>
        <T>Name (optional)</T>
      </label>
      <Input
        ref={inputRef}
        autoComplete="off"
        id={id}
        maxLength={60}
        nativeInput
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onFinish();
          }
        }}
        placeholder={placeholder}
        size="compact"
        spellCheck={false}
        value={value}
      />
    </div>
  );
}

export interface AccountsMenuProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly list: AccountsListResponse | null;
  readonly listError: string;
  readonly currentId: string | null;
  readonly currentLabel: string;
  readonly usage: ReadonlyMap<string, AccountUsageEntry>;
  readonly usageBusy: boolean;
  readonly providers: ReadonlyArray<ProviderAvailability>;
  readonly working: string;
  readonly switchBusy: boolean;
  readonly menuError: MenuErrorState | null;
  readonly liveMessage: string;
  readonly edit: RowEditState | null;
  readonly addSteps: AddSteps;
  /** The provider the running `add` or `finish` action is for. */
  readonly addProvider: AddProvider;
  readonly reloginId: string;
  readonly termName?: string | undefined;
  readonly now: number;
  readonly onRefreshUsage: () => void;
  readonly onToggleAutoSwitch: (enabled: boolean) => void;
  readonly onMarkWorkNetwork: (work: boolean) => void;
  readonly onSwitchTarget: (target: string) => void;
  readonly onShowSwitchProgress: () => void;
  readonly onCaptureLogin: () => void;
  readonly onAddStart: (provider: AddProvider) => void;
  readonly onAddLabelChange: (provider: AddProvider, value: string) => void;
  readonly onAddFinish: (provider: AddProvider) => void;
  readonly onAddCancel: (provider: AddProvider) => void;
  readonly onRelogin: (id: string) => void;
  readonly onRowMenuAction: (action: AccountRowActionId, id: string) => void;
  readonly onEditChange: (value: string) => void;
  readonly onEditCancel: (id: string) => void;
  readonly onRenameSubmit: (id: string, value: string) => void;
  readonly onReserveSubmit: (id: string, value: number) => void;
  readonly onFreeResetConfirm: (id: string) => void;
  readonly onFreeResetWeb: (id: string, systemBrowser: boolean) => void;
  /** The account notice taken when the menu opened; empty for none. */
  readonly notice: string;
  /** An unread account notice marks the trigger until the menu is opened. */
  readonly noticeUnread: boolean;
  readonly onRemoveConfirm: (id: string) => void;
}

export function AccountsMenu({
  open,
  onOpenChange,
  list,
  listError,
  currentId,
  currentLabel,
  usage,
  usageBusy,
  providers,
  working,
  switchBusy,
  menuError,
  liveMessage,
  edit,
  addSteps,
  addProvider,
  reloginId,
  termName,
  now,
  onRefreshUsage,
  onToggleAutoSwitch,
  onMarkWorkNetwork,
  onSwitchTarget,
  onShowSwitchProgress,
  onCaptureLogin,
  onAddStart,
  onAddLabelChange,
  onAddFinish,
  onAddCancel,
  onRelogin,
  onRowMenuAction,
  onEditChange,
  onEditCancel,
  onRenameSubmit,
  onReserveSubmit,
  onFreeResetConfirm,
  onFreeResetWeb,
  notice,
  noticeUnread,
  onRemoveConfirm,
}: AccountsMenuProps) {
  const gt = useGT();
  const m = useMessages();
  const timestamp = now;
  const [collapsed, setCollapsed] = useState<Readonly<Record<string, boolean>>>(() =>
    readCollapsedSections(),
  );
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");

  const claudeAdding = Boolean(list?.adding);
  const geminiAdding = Boolean(list?.byProvider?.gemini?.adding);
  const claudeInfo = addSteps.claude?.info;
  const geminiInfo = addSteps.gemini?.info;

  const toggleSection = (sectionId: string) => {
    setCollapsed((prev) => {
      const next = { ...prev, [sectionId]: !prev[sectionId] };
      writeCollapsedSections(next);
      return next;
    });
  };

  const trouble = computeTrouble(list, usage, currentId, m);
  const busy = switchBusy || Boolean(working);
  const accounts = list?.accounts ?? [];
  const tally = list ? accountTally(accounts, usage, timestamp) : null;
  const tallyText = tally ? formatTallyText(tally, m) : "";

  const geminiGroup = list?.byProvider?.gemini;
  const geminiAccounts = geminiGroup?.accounts ?? [];
  const geminiProvider = providers.find((entry) => entry.id === "gemini");
  const geminiHint =
    geminiProvider && geminiProvider.available === false
      ? !geminiProvider.why || /not found/i.test(geminiProvider.why)
        ? m(GEMINI_HINT)
        : geminiProvider.why
      : "";

  const findAccount = (id: string): SavedAccount | undefined =>
    accounts.find((a) => a.id === id) ?? geminiAccounts.find((a) => a.id === id);

  const reloginAccount = reloginId ? findAccount(reloginId) : undefined;
  const activeAccount = currentId ? findAccount(currentId) : undefined;
  const onWorkWifi = Boolean(list?.network?.current.work);

  const grantFor = (id: string): FreeResetGrant | undefined => {
    const isClaude = accounts.some(
      (entry) => entry.id === id && (!entry.provider || entry.provider === "claude"),
    );
    if (!isClaude) return undefined;
    return remainingGrants(usage.get(id)?.resets, timestamp)[0];
  };

  const handleCopyLogin = async () => {
    let copied = true;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      copied = await navigator.clipboard.writeText(LOGIN_CMD).then(
        () => true,
        () => false,
      );
    } else {
      copied = false;
    }
    setCopyStatus(copied ? "copied" : "failed");
    window.setTimeout(() => setCopyStatus("idle"), 1500);
  };

  const claudeOpen = !collapsed.claude;
  const geminiOpen = !collapsed.gemini;
  const showPoolRow = Boolean(list && (list.pool.available || currentId === "pool"));
  const showPersonalRow = Boolean(
    list && !list.login.id && (list.login.present || currentId === "personal"),
  );
  const hasClaudeRows = showPoolRow || showPersonalRow || accounts.length > 0;
  const addDisabled = busy || !list;

  const autoSwitch = list?.autoSwitch;
  const blockedTooBig = autoSwitch?.blocked?.reason === "too_big" ? autoSwitch.blocked : null;
  const lowHeadroom =
    !blockedTooBig &&
    !trouble.text &&
    autoSwitch?.headroom &&
    autoSwitch.headroom.left !== null &&
    autoSwitch.headroom.left < 300
      ? autoSwitch.headroom
      : null;

  // Beside what was pressed; at the top once that is gone or folded away.
  const rowIds = [
    ...(claudeOpen
      ? [showPoolRow && "pool", showPersonalRow && "personal", ...accounts.map(({ id }) => id)]
      : []),
    ...(geminiOpen ? geminiAccounts.map(({ id }) => id) : []),
  ];
  const pressed = menuError?.at ?? "";
  const errorAt = pressed.startsWith("add:")
    ? (pressed === "add:gemini" ? geminiAdding : claudeAdding)
      ? pressed
      : "add"
    : rowIds.includes(pressed)
      ? pressed
      : "top";
  const errorFor = (place: string) => (errorAt === place ? menuError?.text : undefined);
  const showError = (place: string) => {
    const text = errorFor(place);
    return text ? <MenuError key={text} text={text} /> : null;
  };

  if (!currentId && !open) {
    return null;
  }

  return (
    <Popover onOpenChange={onOpenChange} open={open}>
      <PopoverTrigger
        render={
          <Button
            aria-label={
              trouble.text
                ? gt`Account: ${{ name: currentLabel }}. Switch account. Warning: ${{ warning: trouble.text }}`
                : gt`Account: ${{ name: currentLabel }}. Switch account`
            }
            data-acct-trigger=""
            data-notice={noticeUnread ? "" : undefined}
            size="compact"
            variant="ghost"
          />
        }
      >
        {trouble.text ? (
          <TriangleAlertIcon aria-hidden="true" className="size-3.5 text-destructive" />
        ) : null}
        <span className="hidden text-muted-foreground sm:inline">
          <T>Account:</T>
        </span>
        <span className="max-w-36 truncate" dir="auto">
          {currentLabel}
        </span>
        <ChevronDownIcon aria-hidden="true" className="size-3.5 opacity-70" />
      </PopoverTrigger>

      <PopoverPopup align="end" data-acct-menu-pop="" padding="compact" side="bottom" width="lg">
        <div className="grid gap-2 text-xs">
          {notice ? (
            <p
              className="rounded-md bg-muted px-2.5 py-2 text-xs text-foreground"
              data-acct-notice=""
              role="status"
            >
              {notice}
            </p>
          ) : null}
          <div className="flex items-center gap-2">
            <h4 className="text-sm font-semibold" id="acct-menu-h">
              <T>Accounts</T>
            </h4>
            {autoSwitch ? (
              <SharedTooltipTrigger
                label={
                  autoSwitch.enabled
                    ? gt`Agentville switches accounts (and the pool) by itself when one runs out.`
                    : gt`Off: Agentville never switches accounts by itself. You switch by hand.`
                }
                render={
                  <label className="ml-auto flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs" />
                }
              >
                <Switch
                  aria-label={gt`Auto-switch`}
                  checked={autoSwitch.enabled}
                  disabled={working === "auto"}
                  onCheckedChange={(checked) => onToggleAutoSwitch(checked)}
                  size="sm"
                />
                <span>
                  <T>Auto-switch</T>
                </span>
              </SharedTooltipTrigger>
            ) : (
              <span className="ml-auto" />
            )}
            <InlineButton
              aria-busy={usageBusy || undefined}
              aria-label={gt`Refresh usage`}
              disabled={usageBusy}
              onClick={onRefreshUsage}
              tone="muted"
            >
              {usageBusy ? <T>Checking…</T> : <T>↻ Refresh</T>}
            </InlineButton>
            {tally && tallyText ? (
              <SharedTooltipTrigger
                label={formatTallyTip(tally, m)}
                render={
                  <span
                    aria-label={tallyText}
                    className={cn(
                      "whitespace-nowrap rounded-full border px-2 py-0.5 text-2xs tabular-nums",
                      tally.known > 0 && tally.up === 0
                        ? "border-destructive/45 text-foreground"
                        : "border-border text-muted-foreground",
                    )}
                    data-acct-tally=""
                    role="status"
                  />
                }
              >
                {tallyText}
              </SharedTooltipTrigger>
            ) : null}
          </div>

          {showError("top")}

          {list?.network ? (
            <div
              className={cn(
                "flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 border-b border-border pb-2 text-xs",
                onWorkWifi ? "text-foreground" : "text-muted-foreground",
              )}
              data-acct-net=""
            >
              <span>
                <T>Network:</T>{" "}
                {!list.network.current.id ? (
                  <T>No network found</T>
                ) : onWorkWifi ? (
                  <T>
                    <b>Work Wi-Fi</b> · quarantine accounts are off limits here
                  </T>
                ) : (
                  <T>Not the work Wi-Fi · quarantine accounts come first</T>
                )}
              </span>
              {list.network.current.id ? (
                <InlineButton disabled={busy} onClick={() => onMarkWorkNetwork(!onWorkWifi)}>
                  {onWorkWifi ? <T>Not the work Wi-Fi</T> : <T>This is the work Wi-Fi</T>}
                </InlineButton>
              ) : null}
            </div>
          ) : null}

          {onWorkWifi && activeAccount?.quarantine ? (
            <p
              className="rounded-md bg-destructive/15 px-2.5 py-2 text-xs text-foreground"
              role="alert"
            >
              <T>
                <b>
                  <Var>{currentLabel}</Var> is a quarantine account and you're on the work Wi-Fi.
                </b>{" "}
                No regular account has room to switch to. Switch to one as soon as it frees up, or
                add one.
              </T>
            </p>
          ) : null}

          {blockedTooBig ? (
            <p
              className="rounded-md bg-destructive/15 px-2.5 py-2 text-xs font-semibold text-foreground"
              data-too-big=""
              role="alert"
            >
              {tooBigText(blockedTooBig.size, blockedTooBig.max, m)}
            </p>
          ) : trouble.text ? (
            <p
              className="rounded-md bg-destructive/15 px-2.5 py-1.5 text-2xs font-semibold text-foreground"
              data-trouble=""
              role="alert"
            >
              {trouble.text}
            </p>
          ) : lowHeadroom ? (
            <p className="text-xs text-muted-foreground" data-headroom="">
              <T>
                Login entry room: <Var>{lowHeadroom.left}</Var> characters left (
                <Var>{lowHeadroom.size}</Var> of <Var>{lowHeadroom.max}</Var>).
              </T>
            </p>
          ) : null}

          {list ? (
            <div className="grid gap-1" data-provider="claude">
              <button
                aria-expanded={claudeOpen}
                aria-label={
                  claudeOpen
                    ? gt`Claude · ${{ count: accounts.length }} accounts, collapse`
                    : gt`Claude · ${{ count: accounts.length }} accounts, expand`
                }
                className="flex w-full cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-left text-2xs font-semibold uppercase tracking-wider text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                onClick={() => toggleSection("claude")}
                type="button"
              >
                {claudeOpen ? (
                  <ChevronDownIcon aria-hidden="true" className="size-3" />
                ) : (
                  <ChevronRightIcon aria-hidden="true" className="size-3" />
                )}
                <span>
                  <T>
                    Claude · <Var>{accounts.length}</Var>
                  </T>
                </span>
              </button>

              {claudeOpen ? (
                hasClaudeRows ? (
                  <ul aria-labelledby="acct-menu-h" className="grid gap-0.5">
                    {showPoolRow ? (
                      <AccountRow
                        active={currentId === "pool"}
                        busy={busy}
                        canSwitch={currentId !== "pool" && list.pool.available}
                        error={errorFor("pool")}
                        id="pool"
                        name={gt`Pool`}
                        now={timestamp}
                        onSwitch={() => onSwitchTarget("pool")}
                        sub={gt`Shared gateway`}
                        switchLabel={gt`the pool`}
                      />
                    ) : null}
                    {showPersonalRow ? (
                      <AccountRow
                        active={currentId === "personal"}
                        busy={busy}
                        canSwitch={currentId === "pool"}
                        error={errorFor("personal")}
                        id="personal"
                        name={gt`Claude login`}
                        now={timestamp}
                        onCapture={onCaptureLogin}
                        onSwitch={() => onSwitchTarget("personal")}
                        showSaveLogin={list.login.present}
                        sub={
                          list.login.present
                            ? gt`Not saved yet. Save it to see its usage`
                            : gt`Signed in with claude auth login`
                        }
                        switchLabel={gt`your personal account`}
                      />
                    ) : null}
                    {accounts.map((account) => {
                      const banned = onWorkWifi && Boolean(account.quarantine);
                      const tip =
                        account.email && account.email !== account.label
                          ? `${account.label} (${account.email})`
                          : account.email || account.label;
                      return (
                        <AccountRow
                          key={account.id}
                          account={account}
                          active={currentId === account.id}
                          adding={claudeAdding}
                          busy={busy}
                          canSwitch={currentId !== account.id && !banned}
                          company={Boolean(account.orgKind && account.orgKind !== "personal")}
                          edit={edit}
                          error={errorFor(account.id)}
                          freeResetGrant={grantFor(account.id)}
                          hasMenu
                          id={account.id}
                          lowPriority={Boolean(account.lowPriority)}
                          name={account.label}
                          now={timestamp}
                          onEditCancel={onEditCancel}
                          onEditChange={onEditChange}
                          onFreeResetConfirm={onFreeResetConfirm}
                          onFreeResetWeb={onFreeResetWeb}
                          onMenuAction={onRowMenuAction}
                          onRelogin={onRelogin}
                          onRemoveConfirm={onRemoveConfirm}
                          onRenameSubmit={onRenameSubmit}
                          onReserveSubmit={onReserveSubmit}
                          onSwitch={() => onSwitchTarget(account.id)}
                          plan={planLabel(account.subscriptionType)}
                          quarantine={Boolean(account.quarantine)}
                          showUsage
                          sub={banned ? gt`Not on the work Wi-Fi` : undefined}
                          tip={tip}
                          usage={usage.get(account.id)}
                          usageBusy={usageBusy}
                          watchState={list.resetWatch?.[account.id]?.state}
                          weeklyReserve={account.weeklyReserve ?? 0}
                        />
                      );
                    })}
                  </ul>
                ) : (
                  <p className="px-2 py-0.5 text-muted-foreground">
                    <T>Not signed in</T> ·{" "}
                    <InlineButton disabled={addDisabled} onClick={() => onAddStart("claude")}>
                      <T>Add</T>
                    </InlineButton>
                  </p>
                )
              ) : null}
            </div>
          ) : (
            <p className="text-muted-foreground">{listError || gt`Loading…`}</p>
          )}

          {switchBusy ? (
            <Button onClick={onShowSwitchProgress} size="xs" variant="ghost">
              <T>Switching… show progress</T>
            </Button>
          ) : null}

          {geminiGroup ? (
            <div className="grid gap-1" data-provider="gemini">
              <button
                aria-expanded={geminiOpen}
                aria-label={
                  geminiOpen
                    ? gt`Gemini (Antigravity) · ${{ count: geminiAccounts.length }} accounts, collapse`
                    : gt`Gemini (Antigravity) · ${{ count: geminiAccounts.length }} accounts, expand`
                }
                className="flex w-full cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-left text-2xs font-semibold uppercase tracking-wider text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                onClick={() => toggleSection("gemini")}
                type="button"
              >
                {geminiOpen ? (
                  <ChevronDownIcon aria-hidden="true" className="size-3" />
                ) : (
                  <ChevronRightIcon aria-hidden="true" className="size-3" />
                )}
                <span>
                  <T>
                    Gemini (Antigravity) · <Var>{geminiAccounts.length}</Var>
                  </T>
                </span>
                {geminiGroup.exhausted ? (
                  <span className="ml-auto font-normal normal-case tracking-normal">
                    <T>
                      out until <Var>{time(geminiGroup.exhausted.until)}</Var>
                    </T>
                  </span>
                ) : null}
              </button>

              {geminiOpen ? (
                geminiAccounts.length > 0 ? (
                  <ul aria-label={gt`Gemini accounts`} className="grid gap-0.5">
                    {geminiAccounts.map((account) => {
                      const baseName =
                        account.email && account.email !== account.label
                          ? `${account.label} (${account.email})`
                          : account.email || account.label;
                      const extra = extraUsageTooltip(usage.get(account.id), timestamp, m);
                      return (
                        <AccountRow
                          key={account.id}
                          account={account}
                          active={Boolean(account.signedIn || geminiGroup.active === account.id)}
                          adding={geminiAdding}
                          busy={busy}
                          edit={edit}
                          error={errorFor(account.id)}
                          hasMenu
                          id={account.id}
                          lowPriority={Boolean(account.lowPriority)}
                          name={account.label}
                          now={timestamp}
                          onEditCancel={onEditCancel}
                          onEditChange={onEditChange}
                          onMenuAction={onRowMenuAction}
                          onRelogin={onRelogin}
                          onRemoveConfirm={onRemoveConfirm}
                          onRenameSubmit={onRenameSubmit}
                          onReserveSubmit={onReserveSubmit}
                          quarantine={Boolean(account.quarantine)}
                          showUsage
                          tip={extra ? `${baseName}\n${extra}` : baseName}
                          usage={usage.get(account.id)}
                          usageBusy={usageBusy}
                        />
                      );
                    })}
                  </ul>
                ) : (
                  <>
                    <p className="px-2 py-0.5 text-muted-foreground">
                      <T>Not signed in</T> ·{" "}
                      <InlineButton
                        disabled={addDisabled || geminiAdding}
                        onClick={() => onAddStart("gemini")}
                      >
                        <T>Add</T>
                      </InlineButton>
                    </p>
                    {geminiHint ? (
                      <p className="px-2 text-2xs text-muted-foreground">{geminiHint}</p>
                    ) : null}
                  </>
                )
              ) : null}
            </div>
          ) : null}

          {claudeAdding ? (
            <div
              aria-labelledby="acct-add-h"
              className="grid gap-2 rounded-md border border-border bg-muted/30 p-2.5"
              data-acct-add=""
              role="group"
            >
              <p className="font-semibold" id="acct-add-h">
                {reloginAccount ? (
                  <T>
                    Sign in as <Var>{reloginAccount.email || reloginAccount.label}</Var> · step 2 of
                    2
                  </T>
                ) : (
                  <T>Add account · step 2 of 2</T>
                )}
              </p>
              <p className="text-muted-foreground">
                {claudeInfo?.opened ? (
                  <T>
                    A <Var>{termName || gt`terminal`}</Var> window is running{" "}
                    <code className="font-mono text-foreground" dir="ltr">
                      <Var>{LOGIN_CMD}</Var>
                    </code>
                    .
                  </T>
                ) : (
                  <T>
                    Run{" "}
                    <code className="font-mono text-foreground" dir="ltr">
                      <Var>{LOGIN_CMD}</Var>
                    </code>{" "}
                    in a terminal
                    <Var>{claudeInfo?.error ? ` (${claudeInfo.error})` : ""}</Var>.
                  </T>
                )}{" "}
                {reloginAccount ? (
                  <T>
                    Sign in as <Var>{reloginAccount.email || reloginAccount.label}</Var> in your
                    browser (sign out of claude.ai there first if it picks another account), then
                    come back. Its saved login is renewed; what's running doesn't change.
                  </T>
                ) : (
                  <T>
                    Sign in with the other account in your browser (sign out of claude.ai there
                    first if it picks the current one), then come back.
                  </T>
                )}
              </p>
              {!claudeInfo?.opened ? (
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => void handleCopyLogin()} size="xs" variant="ghost">
                    {copyStatus === "copied" ? (
                      <T>Copied</T>
                    ) : copyStatus === "failed" ? (
                      <T>Couldn't copy</T>
                    ) : (
                      <T>Copy</T>
                    )}
                  </Button>
                </div>
              ) : null}
              {!reloginAccount ? (
                <AddLabelField
                  id="acct-add-label"
                  onChange={(value) => onAddLabelChange("claude", value)}
                  onFinish={() => onAddFinish("claude")}
                  placeholder={gt`e.g. Work`}
                  value={addSteps.claude?.label ?? ""}
                />
              ) : null}
              {showError("add:claude")}
              <div className="flex flex-wrap gap-2">
                <Button
                  // Brings the step into view, as the name field does for a new account.
                  autoFocus={Boolean(reloginAccount)}
                  disabled={Boolean(working)}
                  onClick={() => onAddFinish("claude")}
                  size="xs"
                >
                  {working === "finish" && addProvider === "claude" ? (
                    <T>Saving…</T>
                  ) : (
                    <T>I've logged in</T>
                  )}
                </Button>
                <Button
                  disabled={Boolean(working)}
                  onClick={() => onAddCancel("claude")}
                  size="xs"
                  variant="ghost"
                >
                  <T>Cancel</T>
                </Button>
              </div>
            </div>
          ) : null}

          {geminiAdding ? (
            <div
              aria-labelledby="acct-gadd-h"
              className="grid gap-2 rounded-md border border-border bg-muted/30 p-2.5"
              data-acct-add=""
              role="group"
            >
              <p className="font-semibold" id="acct-gadd-h">
                <T>Add Gemini account · step 2 of 2</T>
              </p>
              <p className="text-muted-foreground">
                {geminiInfo?.opened ? (
                  <T>
                    A <Var>{termName || gt`terminal`}</Var> window is running{" "}
                    <code className="font-mono text-foreground" dir="ltr">
                      agy
                    </code>
                    .
                  </T>
                ) : (
                  <T>
                    Run{" "}
                    <code className="font-mono text-foreground" dir="ltr">
                      agy
                    </code>{" "}
                    in a terminal
                    <Var>{geminiInfo?.error ? ` (${geminiInfo.error})` : ""}</Var>.
                  </T>
                )}{" "}
                <T>
                  Sign in in the browser, then paste the code Google shows into the terminal. Then
                  come back.
                </T>
              </p>
              <AddLabelField
                id="acct-gadd-label"
                onChange={(value) => onAddLabelChange("gemini", value)}
                onFinish={() => onAddFinish("gemini")}
                placeholder={gt`Google account`}
                value={addSteps.gemini?.label ?? ""}
              />
              {showError("add:gemini")}
              <div className="flex flex-wrap gap-2">
                <Button disabled={Boolean(working)} onClick={() => onAddFinish("gemini")} size="xs">
                  {working === "finish" && addProvider === "gemini" ? (
                    <T>Saving…</T>
                  ) : (
                    <T>I've signed in</T>
                  )}
                </Button>
                <Button
                  disabled={Boolean(working)}
                  onClick={() => onAddCancel("gemini")}
                  size="xs"
                  variant="ghost"
                >
                  <T>Cancel</T>
                </Button>
              </div>
            </div>
          ) : null}

          {showError("add")}
          <div className="flex items-center gap-2 border-t border-border pt-2">
            <SharedTooltipTrigger
              label={gt`Sign in to another Claude account in a terminal. What's running doesn't change.`}
              render={
                <Button
                  aria-label={gt`Add account (Claude)`}
                  disabled={addDisabled || claudeAdding}
                  onClick={() => onAddStart("claude")}
                  size="xs"
                  variant="ghost"
                />
              }
            >
              {working === "add" && addProvider !== "gemini" ? <T>Opening…</T> : <T>+ Claude</T>}
            </SharedTooltipTrigger>
            {geminiGroup ? (
              <SharedTooltipTrigger
                label={gt`Opens agy in a terminal. One Google account for now.`}
                render={
                  <Button
                    aria-label={
                      geminiAccounts.length > 0
                        ? gt`Sign in to Gemini again`
                        : gt`Add Gemini account`
                    }
                    disabled={addDisabled || geminiAdding}
                    onClick={() => onAddStart("gemini")}
                    size="xs"
                    variant="ghost"
                  />
                }
              >
                {working === "add" && addProvider === "gemini" ? <T>Opening…</T> : <T>+ Gemini</T>}
              </SharedTooltipTrigger>
            ) : null}
          </div>

          <p aria-live="polite" className="sr-only">
            {liveMessage}
          </p>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
