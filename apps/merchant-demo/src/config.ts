/**
 * Merchant keypair resolution + testnet funding (production deploy prep).
 *
 * Precedence:
 *   1. MERCHANT_SEED_HEX — 32-byte ed25519 seed. Despite the name, both
 *      encodings are accepted: 64 hex chars, or base64/base64url of 32
 *      bytes. That second form matters: Render's blueprint
 *      `generateValue: true` mints a *base64-encoded* 256-bit value, not
 *      hex, so accepting only hex would crash the first Render deploy.
 *      With generateValue nobody ever pastes or needs to know the seed.
 *   2. MERCHANT_SECRET — Stellar secret key (S...), dashboard-pasted.
 *   3. Local `.local/merchant.env` file (created + friendbot-funded on
 *      first run) — the unchanged local-dev flow.
 *
 * The seed/secret is never logged; only the public address is.
 */
import { Keypair } from "@stellar/stellar-sdk";

export type MerchantKeySource = "seed" | "secret" | "local-file";

export interface ResolvedMerchantKey {
  keypair: Keypair;
  source: MerchantKeySource;
}

/** Parse a 32-byte ed25519 seed from hex (64 chars) or base64/base64url. */
export function parseMerchantSeed(value: string): Buffer {
  const trimmed = value.trim();
  let seed: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    seed = Buffer.from(trimmed, "hex");
  } else if (/^[A-Za-z0-9+/=_-]+$/.test(trimmed)) {
    seed = Buffer.from(trimmed.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  } else {
    throw new Error(
      "MERCHANT_SEED_HEX is neither 64 hex chars nor base64 of 32 bytes",
    );
  }
  if (seed.length !== 32) {
    throw new Error(
      `MERCHANT_SEED_HEX must decode to 32 bytes (got ${seed.length}); ` +
        "expected 64 hex chars or base64 of 32 bytes",
    );
  }
  return seed;
}

export function keypairFromSeedValue(value: string): Keypair {
  return Keypair.fromRawEd25519Seed(parseMerchantSeed(value));
}

/**
 * Resolve the merchant keypair from env, falling back to the local file
 * loader only when no env credential is set.
 */
export async function resolveMerchantKeypair(
  env: NodeJS.ProcessEnv,
  loadLocal: () => Promise<Keypair>,
): Promise<ResolvedMerchantKey> {
  if (env.MERCHANT_SEED_HEX) {
    return { keypair: keypairFromSeedValue(env.MERCHANT_SEED_HEX), source: "seed" };
  }
  if (env.MERCHANT_SECRET) {
    return { keypair: Keypair.fromSecret(env.MERCHANT_SECRET), source: "secret" };
  }
  return { keypair: await loadLocal(), source: "local-file" };
}

export interface FundResult {
  /** true if the account already existed / was already funded. */
  alreadyFunded: boolean;
  /** true if friendbot was called and the account now exists. */
  fundedNow: boolean;
}

type FetchFn = typeof fetch;

async function accountExists(
  address: string,
  horizonUrl: string,
  fetchFn: FetchFn,
): Promise<boolean> {
  const res = await fetchFn(`${horizonUrl}/accounts/${address}`);
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`horizon account check: HTTP ${res.status}`);
  return true;
}

/**
 * Idempotent, retry-safe testnet funding: if the merchant account does not
 * exist on testnet, ask friendbot to create it, then poll Horizon until it
 * appears. Safe to run on every boot (existing accounts are a no-op).
 * Native XLM needs no trustline. Testnet only — never point this at pubnet.
 */
export async function ensureMerchantFunded(
  address: string,
  opts: {
    horizonUrl?: string;
    friendbotUrl?: string;
    fetchFn?: FetchFn;
    attempts?: number;
    pollMs?: number;
    log?: (msg: string) => void;
  } = {},
): Promise<FundResult> {
  const horizonUrl = (opts.horizonUrl ?? "https://horizon-testnet.stellar.org").replace(/\/$/, "");
  const friendbotUrl = (opts.friendbotUrl ?? "https://friendbot.stellar.org").replace(/\/$/, "");
  const fetchFn = opts.fetchFn ?? fetch;
  const attempts = opts.attempts ?? 3;
  const pollMs = opts.pollMs ?? 2000;
  const log = opts.log ?? (() => {});

  if (await accountExists(address, horizonUrl, fetchFn)) {
    return { alreadyFunded: true, fundedNow: false };
  }
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      log(`merchant account ${address} not on testnet yet; asking friendbot (attempt ${attempt}/${attempts})`);
      const res = await fetchFn(`${friendbotUrl}/?addr=${encodeURIComponent(address)}`);
      // 400 usually means "already funded" (raced with another boot).
      if (!res.ok && res.status !== 400) {
        throw new Error(`friendbot: HTTP ${res.status}`);
      }
      for (let poll = 0; poll < 15; poll++) {
        if (await accountExists(address, horizonUrl, fetchFn)) {
          log(`merchant account ${address} funded by friendbot (testnet)`);
          return { alreadyFunded: false, fundedNow: true };
        }
        await new Promise((r) => setTimeout(r, pollMs));
      }
      throw new Error("friendbot funding did not appear on Horizon in time");
    } catch (err) {
      lastError = err;
      // A concurrent boot may have funded it meanwhile.
      if (await accountExists(address, horizonUrl, fetchFn).catch(() => false)) {
        return { alreadyFunded: true, fundedNow: false };
      }
      if (attempt < attempts) await new Promise((r) => setTimeout(r, pollMs * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Parse a non-negative integer env var; undefined when unset/invalid-zero handled by caller. */
export function parseNonNegativeInt(
  value: string | undefined,
  fallback: number,
): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return fallback;
  return n;
}
