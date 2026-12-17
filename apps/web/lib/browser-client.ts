"use client";

/**
 * Browser wiring for @shadowpass/client.
 *
 * Storage, exactly (documented for judges; testnet only):
 * - localStorage `shadowpass.wallet.v1`: { kind, address, secret? } — the
 *   secret is present only for the built-in testnet demo wallet, stored in
 *   plaintext. Encrypting it with a key that also lives in the browser
 *   would be theatre, so I don't pretend: the UI labels it a testnet demo
 *   wallet, warns never to use it for real funds, and offers export/backup.
 *   Freighter wallets store no secret at all, only the address.
 * - localStorage `shadowpass.tickets.v1`: the client SDK ticket store state
 *   (ticket secrets k/s, statuses, spend log, cached Merkle leaves). Ticket
 *   secrets are bearer instruments: whoever holds them can spend the
 *   tickets, and losing them loses the tickets. Export/backup is in the UI.
 * Nothing here is sent anywhere except deposit transactions (commitments
 * only) and payment proofs (no payer address, by design).
 *
 * The heavy SDK (snarkjs, circomlibjs, stellar-sdk) is loaded with dynamic
 * import() so the landing page never ships it.
 */
import {
  LEAF_SNAPSHOT_URL,
  MERCHANT_ADDRESS,
  MERCHANT_URL,
  NETWORK_PASSPHRASE,
  POOL_ID,
  PROVER_WASM_URL,
  PROVER_ZKEY_URL,
  RPC_URL,
} from "./config";
import type {
  PaymentReceipt,
  ShadowPassClient,
  SpendRecord,
  Ticket,
  TicketStore,
  SyncStatusEvent,
  TicketStoreState,
  TransactionSigner,
} from "@shadowpass/client";

export type { SyncStatusEvent };

export type { PaymentReceipt, SpendRecord, Ticket };

export interface StoredWallet {
  kind: "demo" | "freighter";
  address: string;
  /** Demo wallet only. Testnet, plaintext in localStorage — see header. */
  secret?: string;
}

const WALLET_KEY = "shadowpass.wallet.v1";
const TICKETS_KEY = "shadowpass.tickets.v1";

export function loadStoredWallet(): StoredWallet | null {
  try {
    const raw = localStorage.getItem(WALLET_KEY);
    return raw ? (JSON.parse(raw) as StoredWallet) : null;
  } catch {
    return null;
  }
}

export function saveStoredWallet(wallet: StoredWallet | null): void {
  if (wallet) localStorage.setItem(WALLET_KEY, JSON.stringify(wallet));
  else localStorage.removeItem(WALLET_KEY);
}

/** localStorage-backed TicketStore for the client SDK. */
class LocalStorageTicketStore implements TicketStore {
  async load(): Promise<TicketStoreState> {
    const { emptyState } = await import("@shadowpass/client");
    try {
      const raw = localStorage.getItem(TICKETS_KEY);
      if (raw) {
        const state = JSON.parse(raw) as TicketStoreState;
        if (state.pool === POOL_ID) return state;
      }
    } catch {
      /* fall through to empty */
    }
    return emptyState(POOL_ID);
  }
  async save(state: TicketStoreState): Promise<void> {
    localStorage.setItem(TICKETS_KEY, JSON.stringify(state));
  }
}

let clientPromise: Promise<ShadowPassClient> | null = null;

/**
 * Tree-sync status listeners (WalletProvider registers one to show
 * "Syncing the ticket pool from snapshot…" / a clear sync error instead of
 * a silent hang when the snapshot + RPC events cannot complete the tree).
 */
const syncListeners = new Set<(event: SyncStatusEvent) => void>();
export function onSyncStatus(
  listener: (event: SyncStatusEvent) => void,
): () => void {
  syncListeners.add(listener);
  return () => syncListeners.delete(listener);
}

/** Singleton SDK client (prover assets are URLs, fetched lazily by snarkjs). */
export function getClient(): Promise<ShadowPassClient> {
  clientPromise ??= (async () => {
    const { ShadowPassClient } = await import("@shadowpass/client");
    const wallet = loadStoredWallet();
    const client = new ShadowPassClient({
      poolId: POOL_ID,
      store: new LocalStorageTicketStore(),
      prover: { wasm: PROVER_WASM_URL, zkey: PROVER_ZKEY_URL },
      rpcUrl: RPC_URL,
      networkPassphrase: NETWORK_PASSPHRASE,
      simulationSource: wallet?.address ?? MERCHANT_ADDRESS,
      // Same-origin published leaf snapshot: keeps cold tree sync working
      // after early deposits age out of RPC event retention (root-verified
      // by the SDK; 404 falls back to event-only sync).
      snapshotUrl: LEAF_SNAPSHOT_URL,
      onSyncStatus: (event) => {
        for (const listener of syncListeners) listener(event);
      },
    });
    await client.init();
    return client;
  })();
  return clientPromise;
}

/** Signer for the built-in demo wallet (keypair generated in this browser). */
export async function demoSigner(wallet: StoredWallet): Promise<TransactionSigner> {
  if (!wallet.secret) throw new Error("demo wallet has no secret stored");
  const { Keypair, TransactionBuilder } = await import("@stellar/stellar-sdk");
  const keypair = Keypair.fromSecret(wallet.secret);
  return {
    publicKey: () => keypair.publicKey(),
    async signTransaction(xdr, opts) {
      const tx = TransactionBuilder.fromXDR(xdr, opts.networkPassphrase);
      tx.sign(keypair);
      return tx.toXDR();
    },
  };
}

/**
 * Signer backed by the Freighter extension via @stellar/freighter-api
 * (v6: isConnected / requestAccess / signTransaction returning
 * { signedTxXdr, signerAddress, error? }).
 */
export async function freighterSigner(address: string): Promise<TransactionSigner> {
  const freighter = await import("@stellar/freighter-api");
  return {
    publicKey: () => address,
    async signTransaction(xdr, opts) {
      const result = await freighter.signTransaction(xdr, {
        networkPassphrase: opts.networkPassphrase,
        address: opts.address,
      });
      if (result.error) throw new Error(`Freighter: ${result.error.message ?? "signing failed"}`);
      if (!result.signedTxXdr) throw new Error("Freighter returned no signed transaction");
      return result.signedTxXdr;
    },
  };
}

export async function signerFor(wallet: StoredWallet): Promise<TransactionSigner> {
  return wallet.kind === "demo" ? demoSigner(wallet) : freighterSigner(wallet.address);
}

/** Generate a fresh testnet demo wallet in the browser and friendbot-fund it. */
export async function createDemoWallet(
  onStatus: (msg: string) => void,
): Promise<StoredWallet> {
  const { Keypair } = await import("@stellar/stellar-sdk");
  const keypair = Keypair.random();
  const wallet: StoredWallet = {
    kind: "demo",
    address: keypair.publicKey(),
    secret: keypair.secret(),
  };
  onStatus("Asking friendbot for testnet XLM…");
  await friendbotFund(wallet.address);
  saveStoredWallet(wallet);
  return wallet;
}

export async function friendbotFund(address: string): Promise<void> {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
  if (!res.ok && res.status !== 400) throw new Error(`friendbot: HTTP ${res.status}`);
  // 400 usually means "already funded"; either way wait until Horizon sees it.
  for (let i = 0; i < 30; i++) {
    const acct = await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`);
    if (acct.ok) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("friendbot funding did not land within 30s — try again");
}

/** Native XLM balance from Horizon testnet (null when account is unfunded). */
export async function fetchBalanceXlm(address: string): Promise<string | null> {
  const res = await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`);
  if (!res.ok) return null;
  const body = (await res.json()) as {
    balances: { asset_type: string; balance: string }[];
  };
  return body.balances.find((b) => b.asset_type === "native")?.balance ?? null;
}

export interface FreighterStatus {
  installed: boolean;
  address?: string;
  error?: string;
}

/** Detect Freighter without prompting (isConnected), degrade gracefully. */
export async function detectFreighter(): Promise<FreighterStatus> {
  try {
    const freighter = await import("@stellar/freighter-api");
    const result = await Promise.race([
      freighter.isConnected(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), 2500),
      ),
    ]);
    return { installed: Boolean(result.isConnected) };
  } catch {
    return { installed: false };
  }
}

/** Prompt Freighter for access (requestAccess) and check the network. */
export async function connectFreighter(): Promise<StoredWallet> {
  const freighter = await import("@stellar/freighter-api");
  const connected = await freighter.isConnected();
  if (!connected.isConnected)
    throw new Error("Freighter extension not detected in this browser");
  const access = await freighter.requestAccess();
  if (access.error || !access.address)
    throw new Error(`Freighter: ${access.error?.message ?? "access denied"}`);
  const network = await freighter.getNetworkDetails().catch(() => null);
  if (network && network.networkPassphrase !== NETWORK_PASSPHRASE)
    throw new Error(
      `Freighter is on "${network.network}", ShadowPass demo runs on Stellar testnet — switch network in Freighter and retry`,
    );
  const wallet: StoredWallet = { kind: "freighter", address: access.address };
  saveStoredWallet(wallet);
  return wallet;
}

export interface PoolStatsView {
  totalDeposits: number;
  totalRedeemed: number;
  unspentInPool: number;
  latestRoot: string;
}

export async function fetchPoolStats(source?: string): Promise<PoolStatsView> {
  const client = await getClient();
  if (source) client.pool.setSimulationSource(source);
  const stats = await client.pool.stats(source);
  return {
    totalDeposits: stats.totalDeposits,
    totalRedeemed: stats.totalRedeemed,
    unspentInPool: stats.totalDeposits - stats.totalRedeemed,
    latestRoot: stats.latestRoot,
  };
}

export interface AskResult {
  answer: string;
  disclaimer: string;
  receipt: PaymentReceipt;
  /** Exact request body + payment header, kept for the replay demo. */
  replay: { body: string; headerName: string; headerValue: string };
}

/**
 * Ask the demo merchant one question, paid with one ticket via the SDK.
 * If the picked ticket turns out to be already spent (e.g. restored from
 * an old backup), the SDK marks it spent locally and we retry with the
 * next ticket, up to 3 attempts.
 */
export async function askMerchant(question: string): Promise<AskResult> {
  const client = await getClient();
  const body = JSON.stringify({ q: question });
  let response: Response;
  let receipt: PaymentReceipt | undefined;
  for (let attempt = 1; ; attempt++) {
    try {
      ({ response, receipt } = await client.fetch(`${MERCHANT_URL}/ask`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }));
      break;
    } catch (err) {
      const reason = (err as { reason?: string }).reason;
      if (reason !== "nullifier_reused" || attempt >= 3) throw err;
    }
  }
  const data = (await response.clone().json().catch(() => ({}))) as {
    answer?: string;
    disclaimer?: string;
    error?: string;
  };
  if (!response.ok || !receipt)
    throw new Error(data.error ?? `merchant answered HTTP ${response.status}`);
  return {
    answer: data.answer ?? "",
    disclaimer: data.disclaimer ?? "",
    receipt,
    replay: {
      body,
      headerName: receipt.paymentHeaderName,
      headerValue: receipt.paymentHeader,
    },
  };
}

/**
 * Bonus demo: resend the exact same payment header (same ticket again).
 * The merchant must reject it with nullifier_reused. Returns the real
 * server verdict; never fakes a rejection.
 */
export async function replayPayment(replay: AskResult["replay"]): Promise<{
  status: number;
  error: string | null;
}> {
  const res = await fetch(`${MERCHANT_URL}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", [replay.headerName]: replay.headerValue },
    body: replay.body,
  });
  const data = (await res.clone().json().catch(() => ({}))) as { error?: string };
  return { status: res.status, error: data.error ?? null };
}

export function downloadText(filename: string, text: string): void {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
