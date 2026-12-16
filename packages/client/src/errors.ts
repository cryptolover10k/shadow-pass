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

/** A proof was made against a root the pool no longer (or does not yet) know. */
export class UnknownRootError extends PaymentRejectedError {
  constructor(status = 402) {
    super("unknown_root", status, "merchant/pool does not know the Merkle root used in the proof; re-sync and retry");
    this.name = "UnknownRootError";
  }
}
