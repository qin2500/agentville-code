/**
 * Typed HTTP client for the Accounts menu and switch dialog (`/api/agentville/*`).
 * Returns discriminated Result objects so callers handle errors without throwing.
 */
// oxlint-disable effecttsgo/global-fetch -- plain browser/Node HTTP wrapper, no Effect runtime.
import {
  ACCOUNT_STATUS_PATH,
  ACCOUNT_SWITCH_PATH,
  ACCOUNT_UNDO_PATH,
  ACCOUNTS_ADD_CANCEL_PATH,
  ACCOUNTS_ADD_FINISH_PATH,
  ACCOUNTS_ADD_START_PATH,
  ACCOUNTS_CAPTURE_PATH,
  ACCOUNTS_FREE_RESET_PATH,
  ACCOUNTS_FREE_RESET_WEB_PATH,
  ACCOUNTS_PATH,
  ACCOUNTS_USAGE_PATH,
  AUTOSWITCH_PATH,
  AccountAddCancelResponse,
  AccountAddFinishResponse,
  AccountAddStartResponse,
  AccountCaptureResponse,
  AccountPatchResponse,
  AccountRemoveResponse,
  AccountsListResponse,
  AccountStatusResponse,
  AccountSwitchResponse,
  AccountsUsageResponse,
  AccountUndoResponse,
  FreeResetResponse,
  FreeResetWatch,
  MessagePreviewResponse,
  MessageSendResponse,
  NETWORK_WORK_PATH,
  NetworkStatus,
  OpenTerminalResponse,
  ProvidersStatusResponse,
} from "@t3tools/agentville-contracts";
import * as Schema from "effect/Schema";

export type {
  AccountAddStartResponse,
  AccountResets,
  AccountsListResponse,
  AccountStatusResponse,
  AccountSwitchResponse,
  AccountUndoResponse,
  AccountUsageEntry,
  FreeResetGrant,
  ProviderAvailability,
  SavedAccount,
  SwitchPlanSession,
  UsageWindow,
} from "@t3tools/agentville-contracts";

export interface AccountsApiError {
  readonly message: string;
  readonly code?: string;
  readonly size?: number;
  readonly max?: number;
  readonly status?: number;
  readonly network?: boolean;
}

export type AccountsApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: AccountsApiError };

export interface AccountsApiOptions {
  readonly baseUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
}

const DEFAULT_BASE_URL = "/api/agentville";

const decodeAccountsList = Schema.decodeUnknownOption(AccountsListResponse);
const decodeAccountStatus = Schema.decodeUnknownOption(AccountStatusResponse);
const decodeProvidersStatus = Schema.decodeUnknownOption(ProvidersStatusResponse);
const decodeAccountsUsage = Schema.decodeUnknownOption(AccountsUsageResponse);
const decodeAccountCapture = Schema.decodeUnknownOption(AccountCaptureResponse);
const decodeAccountAddStart = Schema.decodeUnknownOption(AccountAddStartResponse);
const decodeAccountAddFinish = Schema.decodeUnknownOption(AccountAddFinishResponse);
const decodeAccountAddCancel = Schema.decodeUnknownOption(AccountAddCancelResponse);
const decodeAccountPatch = Schema.decodeUnknownOption(AccountPatchResponse);
const decodeAccountRemove = Schema.decodeUnknownOption(AccountRemoveResponse);
const decodeFreeReset = Schema.decodeUnknownOption(FreeResetResponse);
const decodeFreeResetWatch = Schema.decodeUnknownOption(FreeResetWatch);
const decodeAccountSwitch = Schema.decodeUnknownOption(AccountSwitchResponse);
const decodeAccountUndo = Schema.decodeUnknownOption(AccountUndoResponse);
const decodeNetworkStatus = Schema.decodeUnknownOption(NetworkStatus);
const decodeOpenTerminal = Schema.decodeUnknownOption(OpenTerminalResponse);
const decodeMessagePreview = Schema.decodeUnknownOption(MessagePreviewResponse);
const decodeMessageSend = Schema.decodeUnknownOption(MessageSendResponse);
const decodeUnknown = Schema.decodeUnknownOption(Schema.Unknown);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createAccountsApi(options: AccountsApiOptions = {}) {
  const base = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");

  async function request<A>(
    path: string,
    decode: (input: unknown) => ReturnType<typeof decodeUnknown>,
    init: RequestInit = {},
  ): Promise<AccountsApiResult<A>> {
    const send = options.fetch ?? ((input, sendInit) => globalThis.fetch(input, sendInit));
    let response: Response;
    try {
      response = await send(`${base}/${path.replace(/^\/+/, "")}`, {
        cache: "no-store",
        ...init,
      });
    } catch {
      return {
        ok: false,
        error: { message: "the Agentville server isn't reachable", network: true },
      };
    }

    const raw: unknown = await response.json().catch(() => ({}));
    if (!response.ok) {
      const body = isRecord(raw) ? raw : {};
      const message =
        typeof body.message === "string"
          ? body.message
          : typeof body.error === "string"
            ? body.error
            : `Server returned ${response.status}`;
      return {
        ok: false,
        error: {
          message,
          status: response.status,
          ...(typeof body.code === "string" ? { code: body.code } : {}),
          ...(typeof body.size === "number" ? { size: body.size } : {}),
          ...(typeof body.max === "number" ? { max: body.max } : {}),
        },
      };
    }

    const decoded = decode(raw);
    if (decoded._tag === "None") {
      return {
        ok: false,
        error: { message: `Unexpected response from ${path}`, status: response.status },
      };
    }
    return { ok: true, data: decoded.value as A };
  }

  const get = <A>(path: string, decode: (input: unknown) => ReturnType<typeof decodeUnknown>) =>
    request<A>(path, decode, { method: "GET" });

  const jsonBody = <A>(
    method: "POST" | "PATCH",
    path: string,
    body: unknown,
    decode: (input: unknown) => ReturnType<typeof decodeUnknown>,
  ) =>
    request<A>(path, decode, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });

  return {
    listAccounts: () => get<AccountsListResponse>(ACCOUNTS_PATH, decodeAccountsList),
    getStatus: () => get<AccountStatusResponse>(ACCOUNT_STATUS_PATH, decodeAccountStatus),
    getProviders: () => get<ProvidersStatusResponse>("providers", decodeProvidersStatus),
    getUsage: (fresh = false) =>
      get<AccountsUsageResponse>(
        `${ACCOUNTS_USAGE_PATH}${fresh ? "?fresh=1" : ""}`,
        decodeAccountsUsage,
      ),
    captureLogin: (label?: string) =>
      jsonBody<AccountCaptureResponse>(
        "POST",
        ACCOUNTS_CAPTURE_PATH,
        label ? { label } : {},
        decodeAccountCapture,
      ),
    addStart: (params: { readonly provider?: string; readonly force?: boolean } = {}) =>
      jsonBody<AccountAddStartResponse>(
        "POST",
        ACCOUNTS_ADD_START_PATH,
        params,
        decodeAccountAddStart,
      ),
    addFinish: (params: { readonly label?: string; readonly provider?: string }) =>
      jsonBody<AccountAddFinishResponse>(
        "POST",
        ACCOUNTS_ADD_FINISH_PATH,
        params,
        decodeAccountAddFinish,
      ),
    addCancel: (provider?: string) =>
      jsonBody<AccountAddCancelResponse>(
        "POST",
        ACCOUNTS_ADD_CANCEL_PATH,
        provider && provider !== "claude" ? { provider } : {},
        decodeAccountAddCancel,
      ),
    patchAccount: (
      id: string,
      patch: {
        readonly label?: string;
        readonly quarantine?: boolean;
        readonly lowPriority?: boolean;
        readonly weeklyReserve?: number;
      },
    ) =>
      jsonBody<AccountPatchResponse>(
        "PATCH",
        `${ACCOUNTS_PATH}/${encodeURIComponent(id)}`,
        patch,
        decodeAccountPatch,
      ),
    removeAccount: (id: string) =>
      request<AccountRemoveResponse>(
        `${ACCOUNTS_PATH}/${encodeURIComponent(id)}`,
        decodeAccountRemove,
        { method: "DELETE" },
      ),
    freeReset: (id: string) =>
      jsonBody<FreeResetResponse>("POST", ACCOUNTS_FREE_RESET_PATH, { id }, decodeFreeReset),
    /** Call after claude.ai was opened: the engine reads this account until the reset shows. */
    watchFreeReset: (id: string) =>
      jsonBody<FreeResetWatch>("POST", ACCOUNTS_FREE_RESET_WEB_PATH, { id }, decodeFreeResetWatch),
    switchAccount: (to: string, confirm: string) =>
      jsonBody<AccountSwitchResponse>(
        "POST",
        ACCOUNT_SWITCH_PATH,
        { to, confirm },
        decodeAccountSwitch,
      ),
    undoSwitch: () =>
      jsonBody<AccountUndoResponse>("POST", ACCOUNT_UNDO_PATH, {}, decodeAccountUndo),
    setAutoSwitch: (enabled: boolean) =>
      jsonBody<unknown>("POST", AUTOSWITCH_PATH, { enabled }, decodeUnknown),
    markWorkNetwork: (work: boolean) =>
      jsonBody<NetworkStatus>("POST", NETWORK_WORK_PATH, { work }, decodeNetworkStatus),
    openSession: (id: string) =>
      jsonBody<OpenTerminalResponse>(
        "POST",
        `open/${encodeURIComponent(id)}`,
        {},
        decodeOpenTerminal,
      ),
    previewContinue: (id: string) =>
      jsonBody<MessagePreviewResponse>(
        "POST",
        "message/preview",
        { id, text: "continue" },
        decodeMessagePreview,
      ),
    sendContinue: (confirm: string) =>
      jsonBody<MessageSendResponse>("POST", "message/send", { confirm }, decodeMessageSend),
  };
}

export type AccountsApi = ReturnType<typeof createAccountsApi>;

export const accountsApi: AccountsApi = createAccountsApi();
