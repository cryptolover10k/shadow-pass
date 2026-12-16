/**
 * ShadowPass CLI agent demo.
 *
 *   npm run agent                # buy/reuse tickets, ask 3 paid questions, settle
 *   npm run agent -- --replay    # also replay the first payment header to show
 *                                # the merchant rejecting a reused ticket
 *
 * The agent account and its tickets live in gitignored `.local/` (created +
 * friendbot-funded on first run; reruns reuse stored tickets). The merchant
 * sees valid proofs and a nullifier per question — never this account.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  FileTicketStore,
  KeypairSigner,
  ensureTestnetKeypair,
  findRepoRoot,
} from "@shadowpass/client/node";
import { ShadowPassClient } from "@shadowpass/client";

const root = findRepoRoot();
const merchantUrl = (process.env.MERCHANT_URL ?? "http://127.0.0.1:4021").replace(/\/$/, "");
const replayDemo = process.argv.includes("--replay");

const deployments = JSON.parse(readFileSync(join(root, "deployments/testnet.json"), "utf8")) as {
  pool: { contractId: string };
};
const poolId = process.env.POOL_CONTRACT_ID ?? deployments.pool.contractId;

const { keypair: agentKeypair, created } = await ensureTestnetKeypair(
  process.env.AGENT_ENV_FILE ?? join(root, ".local/agent.env"),
  "AGENT_SECRET",
);
console.log(`agent account: ${agentKeypair.publicKey()}${created ? " (new, friendbot-funded)" : ""}`);
console.log(`merchant:      ${merchantUrl}`);
console.log(`pool:          ${poolId}`);

const client = new ShadowPassClient({
  poolId,
  store: new FileTicketStore(
    process.env.AGENT_TICKETS_FILE ?? join(root, ".local/agent-tickets.json"),
    poolId,
  ),
  prover: {
    wasm: join(root, "circuits/artifacts/ticket_spend.wasm"),
    zkey: join(root, "circuits/artifacts/ticket_spend.zkey"),
  },
  signer: new KeypairSigner(agentKeypair),
  ...(process.env.STELLAR_RPC_URL ? { rpcUrl: process.env.STELLAR_RPC_URL } : {}),
});
await client.init();

const QUESTIONS_NEEDED = 3;
let unspent = await client.unspentCount();
console.log(`tickets: ${unspent} unspent`);
if (unspent < QUESTIONS_NEEDED) {
  const buy = Math.max(10, QUESTIONS_NEEDED - unspent);
  console.log(`buying ${buy} tickets (deposit into pool)...`);
  const t0 = Date.now();
  const result = await client.buyTickets(buy);
  for (const hash of result.depositTxs)
    console.log(`  deposit tx https://stellar.expert/explorer/testnet/tx/${hash}`);
  console.log(`  bought in ${Date.now() - t0}ms, fee ${result.totalFeeStroops ?? "?"} stroops`);
  unspent = await client.unspentCount();
  console.log(`tickets: ${unspent} unspent`);
}

const suggested = (await (await fetch(`${merchantUrl}/suggested-questions`)).json()) as {
  questions: string[];
};
const questions = suggested.questions.slice(0, QUESTIONS_NEEDED);

interface ReceiptLine {
  question: string;
  answer: string;
  proofHash: string;
  proveMs: number;
  paymentHeader: string;
  paymentHeaderName: string;
  body: string;
}
const receipts: ReceiptLine[] = [];

for (const q of questions) {
  const body = JSON.stringify({ q });
  const { response, receipt } = await client.fetch(`${merchantUrl}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  const data = (await response.json()) as { answer?: string; disclaimer?: string };
  if (!response.ok || !receipt) throw new Error(`paid request failed: HTTP ${response.status}`);
  receipts.push({
    question: q,
    answer: data.answer ?? "",
    proofHash: receipt.proofHash,
    proveMs: receipt.proveMs,
    paymentHeader: receipt.paymentHeader,
    paymentHeaderName: receipt.paymentHeaderName,
    body,
  });
  console.log(`\nQ: ${q}`);
  console.log(`A: ${(data.answer ?? "").slice(0, 160)}...`);
  console.log(
    `   Paid 0.01 XLM with a ticket · proof 0x${receipt.proofHash.slice(0, 12)}… · ` +
      `payer hidden · settlement ${receipt.settlement} · proved in ${receipt.proveMs}ms`,
  );
}
console.log(`\ntickets left: ${await client.unspentCount()}`);

if (replayDemo && receipts[0]) {
  console.log("\nreplaying the first payment header (same ticket again)...");
  const res = await fetch(`${merchantUrl}/ask`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [receipts[0].paymentHeaderName]: receipts[0].paymentHeader,
    },
    body: receipts[0].body,
  });
  const data = (await res.json()) as { error?: string };
  console.log(`  merchant responded HTTP ${res.status}, error=${data.error ?? "(none)"} — reused ticket blocked`);
}

const statsBefore = (await (await fetch(`${merchantUrl}/__shadowpass/stats`)).json()) as {
  waiting: number;
  payTo: string;
  reusedBlocked: number;
};
console.log(
  `\nmerchant stats before settlement: waiting=${statsBefore.waiting} reusedBlocked=${statsBefore.reusedBlocked} payer=unknown`,
);

async function merchantBalanceStroops(): Promise<bigint> {
  const res = await fetch(`https://horizon-testnet.stellar.org/accounts/${statsBefore.payTo}`);
  const j = (await res.json()) as { balances: { asset_type: string; balance: string }[] };
  const native = j.balances.find((b) => b.asset_type === "native");
  return BigInt(Math.round(parseFloat(native?.balance ?? "0") * 1e7));
}
const balanceBefore = await merchantBalanceStroops();

console.log("triggering settlement (redeem_batch on testnet)...");
const settleRes = await fetch(`${merchantUrl}/__shadowpass/settle`, { method: "POST" });
const settle = (await settleRes.json()) as {
  batches?: { txHash: string; count: number; amountStroops: string; feeStroops?: string }[];
  settled?: number;
  waiting?: number;
  error?: string;
  message?: string;
};
if (!settleRes.ok) throw new Error(`settlement failed: ${settle.error} ${settle.message ?? ""}`);
for (const batch of settle.batches ?? []) {
  console.log(
    `  settled ${batch.count} proof(s), ${batch.amountStroops} stroops, fee ${batch.feeStroops ?? "?"} stroops`,
  );
  console.log(`  batch tx https://stellar.expert/explorer/testnet/tx/${batch.txHash}`);
}
const balanceAfter = await merchantBalanceStroops();
console.log(
  `merchant balance: ${balanceBefore} -> ${balanceAfter} stroops (delta ${balanceAfter - balanceBefore} = tickets - settlement fee)`,
);
const statsAfter = (await (await fetch(`${merchantUrl}/__shadowpass/stats`)).json()) as Record<
  string,
  unknown
>;
console.log(`merchant stats after settlement: ${JSON.stringify(statsAfter)}`);

// snarkjs keeps a worker pool alive; exit explicitly when done.
process.exit(0);
