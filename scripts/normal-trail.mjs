/**
 * "Normal pay-per-request" contrast trail for the What-the-chain-sees screen.
 *
 * Makes 3 real direct SAC transfer payments of one ticket's worth of XLM
 * (amount read from deployments.pool.denomination; currently 0.1 XLM)
 * from one demo wallet
 * to the demo merchant on Stellar testnet — the public trail a normal
 * pay-per-request payment leaves (the standard x402 `exact` scheme on
 * Stellar settles as a public transfer from the payer's wallet; these are
 * direct payments of the same amount made for contrast, NOT x402
 * facilitator transactions, and the UI labels them that way).
 *
 * Idempotent: if deployments/testnet.json already has normalTrail txs to
 * the same merchant, it prints them and exits. Target merchant defaults to
 * deployments.production.merchantAddress; override with NORMAL_TRAIL_TO=<G-address>
 * (e.g. the production Render merchant) and NORMAL_TRAIL_FORCE=1 to re-run
 * and overwrite the recorded trail. The demo keypair lives in gitignored
 * .local/normal-trail.env (mode 600), friendbot-funded, testnet only.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  BASE_FEE,
  nativeToScVal,
  rpc,
  Address,
} from "@stellar/stellar-sdk";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const deploymentsPath = join(root, "deployments/testnet.json");
const deployments = JSON.parse(readFileSync(deploymentsPath, "utf8"));

const merchant =
  process.env.NORMAL_TRAIL_TO ?? deployments.production?.merchantAddress ?? deployments.history?.sdkE2e?.merchant;
if (
  deployments.normalTrail?.txs?.length >= 3 &&
  deployments.normalTrail.to === merchant &&
  deployments.normalTrail.amountStroops === deployments.pool.denomination &&
  process.env.NORMAL_TRAIL_FORCE !== "1"
) {
  console.log("normalTrail already recorded:");
  for (const t of deployments.normalTrail.txs)
    console.log(`  https://stellar.expert/explorer/testnet/tx/${t.hash}`);
  process.exit(0);
}

const token = deployments.pool.token; // native XLM SAC
const amountStroops = BigInt(deployments.pool.denomination);
const amountXlm = Number(amountStroops) / 1e7;
const rpcUrl = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const server = new rpc.Server(rpcUrl);

// Demo payer keypair: .local only, never printed.
const envFile = join(root, ".local/normal-trail.env");
let keypair;
if (existsSync(envFile)) {
  const m = readFileSync(envFile, "utf8").match(/NORMAL_TRAIL_SECRET=(\S+)/);
  keypair = Keypair.fromSecret(m[1]);
} else {
  keypair = Keypair.random();
  mkdirSync(join(root, ".local"), { recursive: true });
  writeFileSync(envFile, `NORMAL_TRAIL_SECRET=${keypair.secret()}\n`, { mode: 0o600 });
}
const from = keypair.publicKey();
console.log(`demo payer: ${from}`);
console.log(`merchant:   ${merchant}`);

// Friendbot-fund if the account does not exist yet.
try {
  await server.getAccount(from);
} catch {
  console.log("friendbot funding demo payer...");
  const res = await fetch(`https://friendbot.stellar.org/?addr=${from}`);
  if (!res.ok) throw new Error(`friendbot failed: HTTP ${res.status}`);
  for (let i = 0; i < 30; i++) {
    try {
      await server.getAccount(from);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

const txs = [];
for (let i = 0; i < 3; i++) {
  const account = await server.getAccount(from);
  const contract = new Contract(token);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      contract.call(
        "transfer",
        new Address(from).toScVal(),
        new Address(merchant).toScVal(),
        nativeToScVal(amountStroops, { type: "i128" }),
      ),
    )
    .setTimeout(120)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulate failed: ${sim.error}`);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(keypair);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error(`send failed: ${JSON.stringify(sent)}`);
  let got = await server.getTransaction(sent.hash);
  for (let j = 0; j < 60 && got.status === "NOT_FOUND"; j++) {
    await new Promise((r) => setTimeout(r, 1000));
    got = await server.getTransaction(sent.hash);
  }
  if (got.status !== "SUCCESS") throw new Error(`tx ${sent.hash} status ${got.status}`);
  const at = new Date().toISOString();
  txs.push({ hash: sent.hash, ledger: got.ledger, at });
  console.log(
    `payment ${i + 1}/3: https://stellar.expert/explorer/testnet/tx/${sent.hash} (ledger ${got.ledger})`,
  );
}

deployments.normalTrail = {
  from,
  to: merchant,
  token,
  amountStroops: amountStroops.toString(),
  amountNote: `${amountXlm} XLM per payment, same as one ShadowPass ticket`,
  note:
    "Three real direct SAC transfer payments from one demo wallet to the demo merchant, " +
    "made for the What-the-chain-sees contrast column. The standard x402 exact scheme on " +
    "Stellar settles as a public transfer from the payer wallet; these are direct payments " +
    "of the same amount, not x402 facilitator transactions, and the UI says so.",
  txs,
  ranAt: new Date().toISOString(),
};
writeFileSync(deploymentsPath, JSON.stringify(deployments, null, 1) + "\n");
console.log("recorded in deployments/testnet.json (normalTrail)");
