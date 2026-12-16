/**
 * x402 wire types for the custom `shadow-pass` scheme.
 *
 * Follows x402 protocol v2 (verified against current x402 docs, Dec 2026):
 *   - 402 challenge: `PAYMENT-REQUIRED` header, base64 JSON `PaymentRequired`
 *     { x402Version: 2, error?, resource: {url, ...}, accepts: [...] }.
 *     (v1 put the same object in the response body; we read both.)
 *   - Payment: `PAYMENT-SIGNATURE` header, base64 JSON `PaymentPayload`
 *     { x402Version: 2, resource?, accepted: <chosen accepts entry>, payload }.
 *     (v1 used `X-PAYMENT` with {scheme, network, payload}; we can send that
 *     as a legacy option and the server accepts both.)
 *   - Settlement response: `PAYMENT-RESPONSE` header, base64 JSON.
 *     (v1: `X-PAYMENT-RESPONSE`.)
 *   - `PaymentRequirements.amount` is in atomic units (v1: `maxAmountRequired`).
 *   - `network` is a CAIP-2 identifier; Stellar testnet is "stellar:testnet".
 *
 * `shadow-pass` deviations from the standard `exact` scheme (by design):
 *   - `payload` carries a Groth16 proof + public inputs instead of a signed
 *     transaction/authorization; there is no payer address anywhere.
 *   - Settlement is deferred/batched, so `PAYMENT-RESPONSE` reports
 *     { ticketAccepted: true, settlement: "pending", proofHash, ... } rather
 *     than a settlement tx hash. The batch tx appears later via the
 *     merchant's stats/batches endpoints.
 *   - `extra` carries { pool, denomination, depth, assetDecimals } so the
 *     client can sync the right Merkle tree.
 */
import type { SnarkProof } from "./encoding.js";

export const SHADOW_PASS_SCHEME = "shadow-pass";
export const STELLAR_TESTNET = "stellar:testnet";

export interface ResourceInfo {
  url: string;
  description?: string;
  mimeType?: string;
}

export interface ShadowPassExtra {
  /** Pool contract id (C...). */
  pool: string;
  /** Ticket denomination in atomic units, as a decimal string. */
  denomination: string;
  /** Merkle tree depth of the pool. */
  depth: number;
  assetDecimals?: number;
  [key: string]: unknown;
}

export interface PaymentRequirements {
  scheme: string;
  network: string;
  /** Atomic units (x402 v2). */
  amount: string;
  /** v1 name for `amount`; emitted for legacy readers, ignored by v2. */
  maxAmountRequired?: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra?: ShadowPassExtra;
  [key: string]: unknown;
}

export interface PaymentRequired {
  x402Version: number;
  error?: string;
  resource?: ResourceInfo;
  accepts: PaymentRequirements[];
  extensions?: Record<string, unknown>;
}

/** Scheme-specific payload: a ticket-spend proof and its public inputs. */
export interface ShadowPassPayload {
  proof: SnarkProof;
  /** Merkle root the proof was made against (0x-prefixed 32-byte hex). */
  root: string;
  /** Revealed nullifier hash (0x hex). Marks the ticket spent, unlinkably. */
  nullifierHash: string;
  /** Hash binding the proof to this exact method+path+body (0x hex). */
  requestHash: string;
}

export interface PaymentPayload {
  x402Version: number;
  resource?: ResourceInfo;
  accepted: PaymentRequirements;
  payload: ShadowPassPayload;
  extensions?: Record<string, unknown>;
}

export interface PaymentResponse {
  ticketAccepted: boolean;
  settlement: "pending" | "settled" | string;
  proofHash: string;
  nullifierHash?: string;
  network?: string;
  amount?: string;
  [key: string]: unknown;
}

export function base64EncodeJson(value: unknown): string {
  const json = JSON.stringify(value);
  if (typeof Buffer !== "undefined") return Buffer.from(json, "utf8").toString("base64");
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function base64DecodeJson<T>(value: string): T {
  let json: string;
  if (typeof Buffer !== "undefined") {
    json = Buffer.from(value, "base64").toString("utf8");
  } else {
    const bin = atob(value);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    json = new TextDecoder().decode(bytes);
  }
  return JSON.parse(json) as T;
}

/**
 * Parse a 402 challenge from response headers and/or body text.
 * Header (`PAYMENT-REQUIRED`, v2) wins; body JSON is the v1 fallback.
 * Returns null when neither parses as a PaymentRequired object.
 */
export function parsePaymentRequired(
  headers: { get(name: string): string | null },
  bodyText?: string,
): PaymentRequired | null {
  const header = headers.get("payment-required");
  if (header) {
    try {
      const parsed = base64DecodeJson<PaymentRequired>(header);
      if (parsed && Array.isArray(parsed.accepts)) return normalizeRequired(parsed);
    } catch {
      /* fall through to body */
    }
  }
  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText) as PaymentRequired;
      if (parsed && Array.isArray(parsed.accepts)) return normalizeRequired(parsed);
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeRequired(req: PaymentRequired): PaymentRequired {
  for (const a of req.accepts) {
    // v1 servers send maxAmountRequired instead of amount.
    if (!a.amount && a.maxAmountRequired) a.amount = a.maxAmountRequired;
    if (a.maxTimeoutSeconds === undefined) a.maxTimeoutSeconds = 60;
  }
  return req;
}

/** Pick the `shadow-pass` option for the expected pool/network, if offered. */
export function selectShadowPassOption(
  required: PaymentRequired,
  opts: { pool?: string; network?: string } = {},
): PaymentRequirements | null {
  const candidates = required.accepts.filter((a) => a.scheme === SHADOW_PASS_SCHEME);
  const match =
    candidates.find(
      (a) =>
        (!opts.pool || a.extra?.pool === opts.pool) &&
        (!opts.network || a.network === opts.network),
    ) ?? null;
  return match;
}

/** Parse a `PAYMENT-RESPONSE` / `X-PAYMENT-RESPONSE` header, if present. */
export function parsePaymentResponse(headers: {
  get(name: string): string | null;
}): PaymentResponse | null {
  const header = headers.get("payment-response") ?? headers.get("x-payment-response");
  if (!header) return null;
  try {
    return base64DecodeJson<PaymentResponse>(header);
  } catch {
    return null;
  }
}
