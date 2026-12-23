/** Typed errors surfaced by the ShadowPass client SDK. */
export class ShadowPassError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

/** No unspent ticket is available to pay with. Buy tickets first. */
export class NoTicketsError extends ShadowPassError {
  constructor(message = "no unspent ShadowPass tickets; buy tickets first") {
    super("no_tickets", message);
  }
}

/**
 * The local Merkle tree could not be synced to the pool's latest root
 * (e.g. deposit events older than the RPC retention window and no cached
 * or supplied leaf list). See docs on tree sync / retention.
 */
export class TreeSyncError extends ShadowPassError {
  constructor(message: string) {
    super("tree_sync_failed", message);
  }
}

/** The 402 challenge did not offer a usable `shadow-pass` option. */
export class UnsupportedPaymentError extends ShadowPassError {
  constructor(message: string) {
    super("unsupported_payment", message);
  }
}

/** The merchant rejected the payment proof (see `reason` for the server code). */
export class PaymentRejectedError extends ShadowPassError {
  readonly reason: string;
  readonly status: number;
  constructor(reason: string, status: number, message?: string) {
    super("payment_rejected", message ?? `payment rejected by merchant: ${reason} (HTTP ${status})`);
    this.reason = reason;
    this.status = status;
  }
}

/**
 * The Soroban RPC endpoint could not be reached (connection refused,
 * DNS, timeout, HTTP 429/5xx). Distinct from the account/contract
 * actually being absent: the Stellar SDK's `getAccount` collapses
 * transport failures into "Account not found", which sent users
 * debugging the wrong thing (stress finding #31, 2026-12-23). Retryable:
 * nothing was submitted, reserved or burned.
 */
export class RpcUnavailableError extends ShadowPassError {
  readonly rpcUrl: string;
  constructor(rpcUrl: string, detail?: string) {
    super(
      "rpc_unavailable",
      `Stellar RPC endpoint unreachable (${rpcUrl})${detail ? `: ${detail}` : ""}. ` +
        `This is a network/RPC failure, not a missing account or contract; retry shortly.`,
    );
    this.rpcUrl = rpcUrl;
  }
}

/** The account does not exist on-chain (never funded), RPC itself healthy. */
export class AccountNotFoundError extends ShadowPassError {
  readonly account: string;
  constructor(account: string) {
    super(
      "account_not_found",
      `account ${account} not found on-chain — it has never been funded ` +
        `(friendbot-fund it on testnet, then retry)`,
    );
    this.account = account;
  }
}

/** The buying wallet cannot cover the tickets (plus reserve/fees). */
export class InsufficientBalanceError extends ShadowPassError {
  constructor(message: string) {
    super("insufficient_balance", message);
  }
}

/**
 * Heuristic transport-failure detection for RPC errors. The SDK surfaces
 * these as AxiosError/fetch failures with assorted codes and causes;
 * contract/simulation errors arrive as values or `Error(Contract, #n)`
 * strings and must NOT match.
 */
export function isRpcTransportError(err: unknown): boolean {
  if (err instanceof RpcUnavailableError) return true;
  const seen = new Set<unknown>();
  let cur: unknown = err;
  while (cur && typeof cur === "object" && !seen.has(cur)) {
    seen.add(cur);
    const e = cur as {
      code?: unknown;
      name?: unknown;
      message?: unknown;
      response?: { status?: unknown };
      cause?: unknown;
    };
    if (typeof e.response?.status === "number" && (e.response.status === 429 || e.response.status >= 500))
      return true;
    const code = typeof e.code === "string" ? e.code : "";
    if (
      [
        "ECONNREFUSED",
        "ECONNRESET",
        "ENOTFOUND",
        "EAI_AGAIN",
        "ETIMEDOUT",
        "ECONNABORTED",
        "EPIPE",
        "UND_ERR_CONNECT_TIMEOUT",
        "UND_ERR_SOCKET",
        "ERR_NETWORK",
      ].includes(code)
    )
      return true;
    const msg = typeof e.message === "string" ? e.message : "";
    if (
      /fetch failed|network error|socket hang up|connection refused|getaddrinfo|timed? ?out|ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(
        msg,
      )
    )
      return true;
    cur = e.cause;
  }
  return false;
}

/** A proof was made against a root the pool no longer (or does not yet) know. */
export class UnknownRootError extends PaymentRejectedError {
  constructor(status = 402) {
    super("unknown_root", status, "merchant/pool does not know the Merkle root used in the proof; re-sync and retry");
    this.name = "UnknownRootError";
  }
}
