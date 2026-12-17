/**
 * Public configuration. Every value here is public (contract IDs, URLs) and
 * overridable via NEXT_PUBLIC_* env vars — see .env.example. Defaults are
 * the live Stellar testnet deployment recorded in deployments/testnet.json.
 */
export const MERCHANT_URL = (
  process.env.NEXT_PUBLIC_MERCHANT_URL ?? "http://127.0.0.1:4021"
).replace(/\/$/, "");

export const POOL_ID =
  process.env.NEXT_PUBLIC_POOL_CONTRACT_ID ??
  "CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME";

export const TOKEN_ID =
  process.env.NEXT_PUBLIC_TOKEN_CONTRACT_ID ??
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

/** Production demo merchant address (simulation source for read-only pool
 *  calls; deployments/testnet.json `production.merchantAddress`). */
export const MERCHANT_ADDRESS =
  process.env.NEXT_PUBLIC_MERCHANT_ADDRESS ??
  "GCUJWB2B5SO63STGZ4LSF62VBTHAYVFL3PLNG2MT3OUZJDKEXYJPCDTF";

export const RPC_URL =
  process.env.NEXT_PUBLIC_STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";

export const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";

/** One ticket = 0.1 XLM = 1,000,000 stroops (pool denomination on testnet,
 *  raised from 0.01 XLM on 2026-12-17; previous pool recorded in
 *  deployments/testnet.json `previousPools`). */
export const DENOMINATION_STROOPS = 1_000_000n;
export const TICKET_PRICE_LABEL = "0.1 XLM";

/** Pool contract caps (measured in Phase 2/3). */
export const DEPOSIT_CAP_PER_TX = 32;
export const REDEEM_CAP_PER_TX = 3;

/**
 * Published leaf snapshot for the pool (scripts/snapshot-leaves.mjs, refreshed
 * daily by .github/workflows/snapshot-leaves.yml). The client loads it before
 * fetching deposit events so a fresh wallet can still sync the Merkle tree
 * after early deposits age out of the RPC event-retention window (~7 days);
 * the rebuilt root is verified against the contract before it is trusted.
 */
export const LEAF_SNAPSHOT_URL =
  process.env.NEXT_PUBLIC_LEAF_SNAPSHOT_URL ?? `/leaves/${POOL_ID}.json`;

export const GITHUB_URL = "https://github.com/cryptolover10k/shadow-pass";

export const PROVER_WASM_URL = "/circuits/ticket_spend.wasm";
export const PROVER_ZKEY_URL = "/circuits/ticket_spend.zkey";

export const explorerTx = (hash: string) =>
  `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const explorerContract = (id: string) =>
  `https://stellar.expert/explorer/testnet/contract/${id}`;
export const explorerAccount = (id: string) =>
  `https://stellar.expert/explorer/testnet/account/${id}`;
