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
  "CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2";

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

/** One ticket = 0.01 XLM = 100,000 stroops (pool denomination on testnet). */
export const DENOMINATION_STROOPS = 100_000n;
export const TICKET_PRICE_LABEL = "0.01 XLM";

/** Pool contract caps (measured in Phase 2/3). */
export const DEPOSIT_CAP_PER_TX = 32;
export const REDEEM_CAP_PER_TX = 3;

export const PROVER_WASM_URL = "/circuits/ticket_spend.wasm";
export const PROVER_ZKEY_URL = "/circuits/ticket_spend.zkey";

export const explorerTx = (hash: string) =>
  `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const explorerContract = (id: string) =>
  `https://stellar.expert/explorer/testnet/contract/${id}`;
export const explorerAccount = (id: string) =>
  `https://stellar.expert/explorer/testnet/account/${id}`;
