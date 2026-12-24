import type {
  AccountUsageEntry,
  FreeResetGrant,
  SavedAccount,
  UsageWindow,
} from "@t3tools/agentville-client";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from "react";

import { Button, InlineButton } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { Deliberate } from "../deliberate";
import { MenuError } from "./MenuError";
import {
  accountMenuItems,
  formatAgo,
  formatUntil,
  glowText,
  glowTip,
  kindLabel,
  lastResortNote,
  LOW_PRIORITY_TIP,
  needsSignIn,
  PILL_Q_TIP,
  PILL_WORK_TIP,
  RESERVE_TIP,
  resetGlow,
  resetRoute,
  resetSummary,
  reserveValidation,
  signInEnds,
  watchText,
  type AccountRowActionId,
} from "./logic";

export interface RowEditState {
  readonly id: string;
  readonly mode: "rename" | "reserve" | "free-reset" | "remove";
  readonly value: string;
}

export interface AccountRowProps {
  readonly id: string;
  readonly name: string;
  readonly tip?: string | undefined;
  readonly plan?: string | undefined;
  readonly active: boolean;
  readonly canSwitch?: boolean;
  readonly switchLabel?: string | undefined;
  readonly busy?: boolean;
  readonly showUsage?: boolean;
  readonly usage?: AccountUsageEntry | undefined;
  readonly usageBusy?: boolean;
  readonly sub?: string | undefined;
  readonly showSaveLogin?: boolean;
  readonly account?: SavedAccount | undefined;
  readonly company?: boolean;
  readonly quarantine?: boolean;
  readonly lowPriority?: boolean;
  readonly weeklyReserve?: number;
  readonly hasMenu?: boolean;
  readonly freeResetGrant?: FreeResetGrant | undefined;
  readonly adding?: boolean;
  readonly edit?: RowEditState | null;
  /** Why the last thing asked of this row didn't work. */
  readonly error?: string | undefined;
  /** `resetWatch[id].state` from the account list. */
  readonly watchState?: string | undefined;
  readonly now: number;
  readonly onSwitch?: (() => void) | undefined;
  readonly onCapture?: (() => void) | undefined;
  readonly onRelogin?: ((id: string) => void) | undefined;
  readonly onMenuAction?: ((action: AccountRowActionId, id: string) => void) | undefined;
  readonly onEditChange?: ((value: string) => void) | undefined;
  readonly onEditCancel?: ((id: string) => void) | undefined;
  readonly onRenameSubmit?: ((id: string, value: string) => void) | undefined;
  readonly onReserveSubmit?: ((id: string, value: number) => void) | undefined;
  readonly onFreeResetConfirm?: ((id: string) => void) | undefined;
  /** `systemBrowser`: "Open in my browser", offered in the desktop app only. */
  readonly onFreeResetWeb?: ((id: string, systemBrowser: boolean) => void) | undefined;
  readonly onRemoveConfirm?: ((id: string) => void) | undefined;
}

function UsageBar({
  label,
  window: win,
  now,
}: {
  readonly label: string;
  readonly window: UsageWindow | null | undefined;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  if (!win) {
    return (
      <SharedTooltipTrigger
        label={gt`${{ label }}: no data`}
        render={
          <span
            className="flex w-full items-center gap-2 text-muted-foreground"
            data-usage-bar=""
          />
        }
      >
        <span className="w-11 shrink-0 text-2xs">{label}</span>
        <span className="text-2xs">–</span>
      </SharedTooltipTrigger>
    );
  }
  if (win.none) return null;
  const used = Math.round(win.used);
  const level = used >= 90 ? "hi" : used >= 70 ? "mid" : "lo";
  const resets = win.resetsAt ? gt`resets in ${{ time: formatUntil(win.resetsAt, now, m) }}` : "";
  const valueText = resets ? gt`${{ used }}% used, ${{ resets }}` : gt`${{ used }}% used`;
  const tip = gt`${{ label }}: ${{ valueText }}`;

  return (
    <SharedTooltipTrigger
      label={tip}
      render={
        <span
          className="flex w-full items-center gap-2 text-muted-foreground"
          data-level={level}
          data-usage-bar=""
        />
      }
    >
      <span className="w-11 shrink-0 text-2xs">{label}</span>
      <span
        aria-label={gt`${{ label }} usage`}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={used}
        aria-valuetext={valueText}
        className="h-1.5 min-w-15 flex-1 overflow-hidden rounded-full bg-muted"
        role="meter"
      >
        <i
          className={cn(
            "block h-full rounded-full",
            level === "hi" ? "bg-destructive" : level === "mid" ? "bg-warning" : "bg-success",
          )}
          style={{ width: `${Math.max(0, Math.min(100, used))}%` }}
        />
      </span>
      <span className="whitespace-nowrap text-2xs tabular-nums">
        {used}%{resets ? <span className="opacity-85"> · {resets}</span> : null}
      </span>
    </SharedTooltipTrigger>
  );
}

interface ContextPoint {
  readonly x: number;
  readonly y: number;
}

export function AccountRow({
  id,
  name,
  tip,
  plan,
  active,
  canSwitch = false,
  switchLabel,
  busy = false,
  showUsage = false,
  usage,
  usageBusy = false,
  sub,
  showSaveLogin = false,
  account,
  company = false,
  quarantine = false,
  lowPriority = false,
  weeklyReserve = 0,
  hasMenu = false,
  freeResetGrant,
  adding = false,
  edit,
  error,
  watchState,
  now,
  onSwitch,
  onCapture,
  onRelogin,
  onMenuAction,
  onEditChange,
  onEditCancel,
  onRenameSubmit,
  onReserveSubmit,
  onFreeResetConfirm,
  onFreeResetWeb,
  onRemoveConfirm,
}: AccountRowProps) {
  const gt = useGT();
  const m = useMessages();
  const timestamp = now;
  const locale = useLocale();
  const [menuOpen, setMenuOpen] = useState(false);
  const [contextPoint, setContextPoint] = useState<ContextPoint | null>(null);
  const rowRef = useRef<HTMLLIElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const [nameMissing, setNameMissing] = useState(false);
  const reserveInputRef = useRef<HTMLInputElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);

  const isEditing = edit?.id === id;
  const editMode = isEditing ? edit.mode : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the newly mounted inline editor control when entering an edit mode
  useEffect(() => {
    if (editMode === "rename") {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    } else if (editMode === "reserve") {
      reserveInputRef.current?.focus();
      reserveInputRef.current?.select();
    } else if (editMode === "free-reset" || editMode === "remove") {
      confirmButtonRef.current?.focus();
    }
  }, [editMode]);

  const signedOut = showUsage && needsSignIn(usage);
  const reset = resetSummary(usage?.resets, timestamp, m, locale);
  const glow =
    showUsage && !active
      ? resetGlow(usage, timestamp, { lowPriority: lowPriority && !company })
      : null;
  const glowState = glow
    ? glow.state
    : active && !signedOut
      ? "active"
      : showUsage && usage && !usage.error
        ? "ready"
        : undefined;
  const rowStyle: CSSProperties | undefined = glow
    ? ({ "--glow-p": `${(glow.progress * 100).toFixed(1)}%` } as CSSProperties)
    : undefined;

  const menuItems =
    hasMenu && account
      ? accountMenuItems(
          {
            ...account,
            freeReset: Boolean(freeResetGrant),
          },
          m,
        )
      : [];

  const virtualAnchor = contextPoint
    ? {
        getBoundingClientRect: () => new DOMRect(contextPoint.x, contextPoint.y, 0, 0),
      }
    : undefined;

  const openMenuAtPoint = (point: ContextPoint | null) => {
    setContextPoint(point);
    setMenuOpen(true);
  };

  const handleContextMenu = (event: MouseEvent<HTMLLIElement>) => {
    if (!hasMenu) return;
    if ((event.target as HTMLElement).closest("input, textarea")) return;
    event.preventDefault();
    const isKeyboard = event.clientX === 0 && event.clientY === 0;
    openMenuAtPoint(isKeyboard ? null : { x: event.clientX, y: event.clientY });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLLIElement>) => {
    if (event.key === "Escape" && isEditing) {
      event.stopPropagation();
      onEditCancel?.(id);
      rowRef.current?.focus();
      return;
    }
    if (hasMenu && (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))) {
      if ((event.target as HTMLElement).closest("input, textarea")) return;
      event.preventDefault();
      openMenuAtPoint(null);
      return;
    }
    if (
      canSwitch &&
      !busy &&
      (event.key === "Enter" || event.key === " ") &&
      event.target === event.currentTarget
    ) {
      event.preventDefault();
      onSwitch?.();
    }
  };

  const handleRowClick = (event: MouseEvent<HTMLLIElement>) => {
    if (!canSwitch || busy) return;
    // React bubbles clicks from the portalled row menu through the row: those are not row clicks.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if ((event.target as HTMLElement).closest("button, a, input, textarea, form")) return;
    onSwitch?.();
  };

  const handleMenuOpenChange = (nextOpen: boolean) => {
    setMenuOpen(nextOpen);
    if (!nextOpen) {
      setContextPoint(null);
    }
  };

  const watched = watchText(watchState, m);
  const lastResort = company && account ? lastResortNote(account, usage, m) : null;
  const reserveCheck = editMode === "reserve" ? reserveValidation(edit?.value ?? "", m) : null;
  const reloginDisabled = busy || adding;
  const renameEmpty = nameMissing && !edit?.value.trim();
  // An ended sign-in already says so in the usage line.
  const ends = signedOut ? null : signInEnds(account?.signIn, timestamp);
  const signInAgain = account ? (
    <InlineButton
      aria-label={gt`Sign in again as ${{ name: account.email || account.label }}`}
      disabled={reloginDisabled}
      onClick={() => onRelogin?.(id)}
    >
      <T>Sign in again</T>
    </InlineButton>
  ) : null;

  return (
    <li
      ref={rowRef}
      aria-label={
        hasMenu
          ? active
            ? gt`${{ name }} (active): press the context menu key or Shift+F10 for actions`
            : gt`${{ name }}: press the context menu key or Shift+F10 for actions`
          : undefined
      }
      className={cn(
        "group relative grid gap-1 rounded-md border border-transparent px-2 py-1.5 transition-colors duration-100",
        active && "border-border bg-muted/40",
        canSwitch && "cursor-pointer hover:bg-muted/60",
        !canSwitch && hasMenu && "cursor-context-menu hover:bg-muted/50",
        menuOpen && "border-border bg-muted/70",
        "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
      )}
      data-acct-menu={hasMenu ? "" : undefined}
      data-acct-row=""
      data-active={active ? "true" : undefined}
      data-glow={glowState}
      data-row={id}
      data-switchable={canSwitch ? "true" : undefined}
      onClick={handleRowClick}
      onContextMenu={handleContextMenu}
      onKeyDown={handleKeyDown}
      style={rowStyle}
      tabIndex={hasMenu || canSwitch ? 0 : undefined}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1" data-acct-pills="">
        {/* Together, so a long name is cut short instead of wrapping below its dot. */}
        <span className="flex min-w-0 max-w-full items-center gap-x-1.5">
          <span
            aria-label={
              !active ? gt`Not active` : signedOut ? gt`Active, not signed in` : gt`Active`
            }
            className={cn(
              "size-2 shrink-0 rounded-full border",
              !active
                ? "border-border bg-muted"
                : signedOut
                  ? "border-destructive bg-destructive"
                  : "border-success bg-success",
            )}
            role="img"
          />
          <SharedTooltipTrigger
            label={tip || name}
            render={<b className="min-w-0 truncate text-sm font-semibold" dir="auto" />}
          >
            {name}
          </SharedTooltipTrigger>
        </span>
        {plan ? (
          <span
            className="shrink-0 whitespace-nowrap rounded-full bg-muted px-1.5 py-0.5 text-2xs font-semibold leading-none text-muted-foreground"
            data-pill="plan"
          >
            {plan}
          </span>
        ) : null}
        {company ? (
          <SharedTooltipTrigger
            label={m(PILL_WORK_TIP)}
            render={
              <span
                className="shrink-0 whitespace-nowrap rounded-full bg-muted px-1.5 py-0.5 text-2xs font-semibold leading-none text-foreground"
                data-pill="work"
              />
            }
          >
            <T>work</T>
          </SharedTooltipTrigger>
        ) : null}
        {lowPriority ? (
          <SharedTooltipTrigger
            label={m(LOW_PRIORITY_TIP)}
            render={
              <span
                className="shrink-0 whitespace-nowrap rounded-full bg-muted px-1.5 py-0.5 text-2xs font-semibold leading-none text-muted-foreground"
                data-pill="lp"
              />
            }
          >
            <T>Low priority</T>
          </SharedTooltipTrigger>
        ) : null}
        {weeklyReserve > 0 ? (
          <SharedTooltipTrigger
            label={m(RESERVE_TIP)}
            render={
              <span
                className="shrink-0 whitespace-nowrap rounded-full bg-muted px-1.5 py-0.5 text-2xs font-semibold leading-none text-muted-foreground"
                data-pill="rsv"
              />
            }
          >
            <T>
              Keeps <Var>{weeklyReserve}</Var>%
            </T>
          </SharedTooltipTrigger>
        ) : null}
        {quarantine ? (
          <SharedTooltipTrigger
            label={m(PILL_Q_TIP)}
            render={
              <span
                className="shrink-0 whitespace-nowrap rounded-full bg-muted px-1.5 py-0.5 text-2xs font-semibold leading-none text-info-foreground"
                data-pill="q"
              />
            }
          >
            <T>Quarantine</T>
          </SharedTooltipTrigger>
        ) : null}
        {reset ? (
          <SharedTooltipTrigger
            label={reset.tip}
            render={
              <span
                className={cn(
                  "shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-2xs font-semibold leading-none",
                  "bg-muted text-success-foreground",
                )}
                data-pill="reset"
                data-urgent={reset.urgent ? "true" : undefined}
              />
            }
          >
            {reset.pill}
          </SharedTooltipTrigger>
        ) : null}
        <span
          className={cn(
            "absolute top-1 right-1.5 z-10 flex items-center gap-0.5 rounded-md bg-popover px-0.5 py-px shadow-md ring-1 ring-border transition-opacity duration-100",
            "pointer-coarse:static pointer-coarse:ml-auto pointer-coarse:bg-transparent pointer-coarse:p-0 pointer-coarse:shadow-none pointer-coarse:ring-0",
            menuOpen
              ? "opacity-100"
              : "pointer-events-none opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100",
          )}
          data-acct-ctl=""
        >
          {canSwitch ? (
            <Button
              aria-label={gt`Switch to ${{ name: switchLabel ?? name }}`}
              disabled={busy}
              onClick={() => onSwitch?.()}
              size="xs-pill"
              variant="outline"
            >
              <T>Switch</T>
            </Button>
          ) : null}
          {hasMenu ? (
            <Menu onOpenChange={handleMenuOpenChange} open={menuOpen}>
              <MenuTrigger
                render={
                  <Button
                    ref={moreRef}
                    aria-label={gt`Actions for ${{ name }}`}
                    onClick={() => setContextPoint(null)}
                    size="icon-micro"
                    variant="ghost-muted"
                  />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end" anchor={virtualAnchor} data-acct-ctx="" side="bottom">
                <MenuGroup>
                  <MenuGroupLabel>{name}</MenuGroupLabel>
                  {menuItems.map((item) => {
                    if (item.sep) {
                      return <MenuSeparator key="remove-sep" />;
                    }
                    return (
                      <MenuItem
                        key={item.act}
                        onClick={() => {
                          setMenuOpen(false);
                          onMenuAction?.(item.act, id);
                        }}
                        variant={item.danger ? "destructive" : "default"}
                      >
                        {item.label}
                      </MenuItem>
                    );
                  })}
                </MenuGroup>
              </MenuPopup>
            </Menu>
          ) : null}
        </span>
      </div>

      {showUsage ? (
        <div
          className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-3.5 text-2xs"
          data-usage={id}
        >
          {!usage ? (
            <span className="text-muted-foreground">
              {usageBusy ? <T>Checking usage…</T> : <T>Usage not checked</T>}
            </span>
          ) : usage.error ? (
            <>
              <SharedTooltipTrigger
                label={usage.error}
                render={<span className="text-destructive-foreground" />}
              >
                {usage.error.length > 60 ? `${usage.error.slice(0, 57)}…` : usage.error}
              </SharedTooltipTrigger>
              {signedOut ? signInAgain : null}
            </>
          ) : (
            <>
              <UsageBar label={gt`5-hour`} now={timestamp} window={usage.fiveHour} />
              <UsageBar label={gt`Weekly`} now={timestamp} window={usage.weekly} />
              {usage.stale && usage.asOf ? (
                <SharedTooltipTrigger
                  label={usage.note || gt`not refreshed`}
                  render={<span className="text-muted-foreground" />}
                >
                  <T>
                    as of <Var>{formatAgo(usage.asOf, timestamp, m)}</Var>
                  </T>
                </SharedTooltipTrigger>
              ) : null}
            </>
          )}
          {lastResort ? (
            <SharedTooltipTrigger
              label={m(PILL_WORK_TIP)}
              render={
                <span
                  className="whitespace-nowrap text-muted-foreground"
                  data-never={lastResort.never ? "" : undefined}
                />
              }
            >
              {lastResort.text}
            </SharedTooltipTrigger>
          ) : null}
          {sub ? <span className="text-muted-foreground">{sub}</span> : null}
          {glow ? (
            <SharedTooltipTrigger
              label={glowTip(glow, timestamp, m)}
              render={<span className="whitespace-nowrap text-2xs" data-acct-back="" />}
            >
              {glowText(glow, timestamp, m)}
            </SharedTooltipTrigger>
          ) : null}
        </div>
      ) : sub || showSaveLogin ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-3.5 text-2xs">
          {sub ? <span className="text-muted-foreground">{sub}</span> : null}
          {showSaveLogin ? (
            <InlineButton disabled={busy} onClick={() => onCapture?.()}>
              <T>Save</T>
            </InlineButton>
          ) : null}
        </div>
      ) : null}

      {watched ? (
        <div className="pl-3.5 text-2xs">
          <span className="text-muted-foreground" data-acct-watch="" role="status">
            {watched}
          </span>
        </div>
      ) : null}

      {ends ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-3.5 text-2xs">
          <SharedTooltipTrigger
            label={ends.tip}
            render={
              <span
                className={ends.soon ? "text-warning-foreground" : "text-muted-foreground"}
                data-acct-ends={ends.soon ? "soon" : ""}
              />
            }
          >
            {ends.text}
          </SharedTooltipTrigger>
          {signInAgain}
        </div>
      ) : null}

      {editMode === "rename" ? (
        <form
          className="mt-1 flex flex-wrap items-center gap-1.5 pl-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            const value = edit?.value ?? "";
            if (value.trim()) onRenameSubmit?.(id, value);
            else setNameMissing(true);
          }}
        >
          <label className="sr-only" htmlFor="acct-rename">
            <T>
              New name for <Var>{name}</Var>
            </T>
          </label>
          <div className="min-w-0 flex-1">
            <Input
              ref={renameInputRef}
              aria-describedby={renameEmpty ? "acct-rename-error" : undefined}
              aria-invalid={renameEmpty || undefined}
              autoComplete="off"
              id="acct-rename"
              maxLength={60}
              nativeInput
              onChange={(event) => {
                setNameMissing(false);
                onEditChange?.(event.target.value);
              }}
              size="compact"
              spellCheck={false}
              value={edit?.value ?? ""}
            />
          </div>
          <Button disabled={busy} size="xs" type="submit">
            <T>Save</T>
          </Button>
          <Button onClick={() => onEditCancel?.(id)} size="xs" variant="ghost">
            <T>Cancel</T>
          </Button>
          {renameEmpty ? (
            <p
              className="basis-full text-destructive-foreground"
              id="acct-rename-error"
              role="alert"
            >
              {gt`Enter a name.`}
            </p>
          ) : null}
        </form>
      ) : null}

      {editMode === "reserve" && reserveCheck ? (
        <form
          className="mt-1 flex flex-wrap items-center gap-2 pl-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (reserveCheck.ok && reserveCheck.n !== null) {
              onReserveSubmit?.(id, reserveCheck.n);
            }
          }}
        >
          <p className="basis-full text-xs font-semibold">
            <T>
              Reserve weekly usage for <Var>{name}</Var>
            </T>
          </p>
          <label className="flex items-center gap-1">
            <span className="sr-only">
              <T>Percent of the weekly limit to keep</T>
            </span>
            <div className="w-16">
              <Input
                ref={reserveInputRef}
                aria-describedby="acct-rsv-hint"
                autoComplete="off"
                id="acct-reserve"
                inputMode="numeric"
                max={90}
                min={0}
                nativeInput
                onChange={(event) => onEditChange?.(event.target.value)}
                size="compact"
                step={5}
                type="number"
                value={edit?.value ?? ""}
              />
            </div>
            <span aria-hidden="true" className="text-xs text-muted-foreground">
              %
            </span>
          </label>
          <span className="flex gap-1">
            {[10, 20, 30, 50].map((preset) => (
              <Button
                key={preset}
                onClick={() => {
                  onEditChange?.(String(preset));
                  reserveInputRef.current?.focus();
                }}
                size="micro"
                variant="ghost"
              >
                {preset}
              </Button>
            ))}
          </span>
          <p
            aria-live="polite"
            className="basis-full text-xs text-muted-foreground"
            id="acct-rsv-hint"
          >
            {reserveCheck.hint}
          </p>
          <Button disabled={busy || !reserveCheck.ok} size="xs" type="submit">
            <T>Save</T>
          </Button>
          <Button onClick={() => onEditCancel?.(id)} size="xs" variant="ghost">
            <T>Cancel</T>
          </Button>
        </form>
      ) : null}

      {editMode === "free-reset" && freeResetGrant && resetRoute(usage) === "web" ? (
        <div className="mt-1 flex flex-wrap items-center gap-2 pl-3.5 text-xs">
          <p className="basis-full text-muted-foreground">
            {window.desktopBridge ? (
              <T>
                Opens in the Browser panel, which has its own sign-in. Sign in to claude.ai as{" "}
                <Var>{name}</Var>, go to Settings → Usage, and click the free reset. Agentville will
                check it went through.
              </T>
            ) : (
              <T>
                Open claude.ai signed in as <Var>{name}</Var>, go to Settings → Usage, and click the
                free reset. Agentville will check it went through.
              </T>
            )}
          </p>
          <Button
            ref={confirmButtonRef}
            disabled={busy}
            onClick={() => onFreeResetWeb?.(id, false)}
            size="xs"
          >
            <T>Open claude.ai</T>
          </Button>
          {window.desktopBridge ? (
            <InlineButton disabled={busy} onClick={() => onFreeResetWeb?.(id, true)}>
              <T>Open in my browser</T>
            </InlineButton>
          ) : null}
          <Button onClick={() => onEditCancel?.(id)} size="xs" variant="ghost">
            <T>Cancel</T>
          </Button>
        </div>
      ) : editMode === "free-reset" && freeResetGrant ? (
        <div className="mt-1 flex flex-wrap items-center gap-2 pl-3.5 text-xs">
          <p className="basis-full text-muted-foreground">
            <T>
              Use a free reset on <Var>{name}</Var>?{" "}
              <Var>{freeResetGrant.label || kindLabel(freeResetGrant.type, m)}</Var>. Claude Code
              will refill this account's limits. It only works while the account is at a usage
              limit; otherwise nothing is used.
            </T>
          </p>
          <Deliberate act="free-reset">
            <Button
              ref={confirmButtonRef}
              disabled={busy}
              onClick={() => onFreeResetConfirm?.(id)}
              size="xs"
            >
              <T>Use free reset</T>
            </Button>
          </Deliberate>
          <Button onClick={() => onEditCancel?.(id)} size="xs" variant="ghost">
            <T>Cancel</T>
          </Button>
        </div>
      ) : null}

      {editMode === "remove" ? (
        <div className="mt-1 flex flex-wrap items-center gap-2 pl-3.5 text-xs">
          <p className="basis-full text-muted-foreground">
            <T>
              Remove <Var>{name}</Var>? Agentville forgets its saved login; the account itself isn't
              affected.
            </T>
          </p>
          <Deliberate act="remove">
            <Button
              ref={confirmButtonRef}
              disabled={busy}
              onClick={() => onRemoveConfirm?.(id)}
              size="xs"
              variant="destructive"
            >
              <T>Remove</T>
            </Button>
          </Deliberate>
          <Button onClick={() => onEditCancel?.(id)} size="xs" variant="ghost">
            <T>Cancel</T>
          </Button>
        </div>
      ) : null}
      {error ? (
        <div className="pl-3.5">
          <MenuError key={error} text={error} />
        </div>
      ) : null}
    </li>
  );
}
