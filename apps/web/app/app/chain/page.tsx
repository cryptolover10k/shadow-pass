"use client";

/**
 * Screen 4 · "What the blockchain sees" (mockup 06).
 * Left: three real direct SAC payments from one demo wallet to the demo
 * merchant (scripts/normal-trail.mjs, recorded in deployments/testnet.json)
 * — the public trail a normal pay-per-request payment leaves. They are
 * labelled honestly: the standard x402 exact scheme settles as a public
 * transfer from the payer wallet; these are direct payments of the same
 * amount, not x402 facilitator transactions.
 * Right: recorded current-pool deposit + settlement (FIX 1 evidence flow,
 * labelled recorded with date, rendered server-side so a cold visit is
 * full), plus the merchant's real settled batches live from its batches
 * endpoint when reachable. When the merchant is asleep/unreachable — or
 * has restarted and reports no batches in its current session — the
 * recorded settlement row stays, labelled as recorded, never as live.
 * The previous pool's rows live only under a "History (previous pool)"
 * fold. Every row links to stellar.expert.
 */
import { useWallet } from "@/components/WalletProvider";
import { TICKET_PRICE_LABEL, explorerTx } from "@/lib/config";
import { CURRENT_POOL_EVIDENCE, HISTORY_SDK_E2E, NORMAL_TRAIL } from "@/lib/deployments";
import { formatCount, formatDateTime, shortAddress, stroopsToXlm } from "@/lib/format";
import { useMerchant } from "@/lib/merchant";

export default function ChainPage() {
  const trail = NORMAL_TRAIL;
  const { poolStats, tickets, wallet } = useWallet();
  const { stats, batches, error, waking } = useMerchant(8000, true);
  const evidence = CURRENT_POOL_EVIDENCE;
  const history = HISTORY_SDK_E2E;
  // Live batches from the merchant, newest first. The recorded settlement
  // row is shown separately unless the merchant's live list already
  // contains that exact transaction (then it is shown once, as live).
  const liveBatches = [...batches].reverse().slice(0, 4);
  const recordedInLive = evidence
    ? liveBatches.some((b) => b.txHash === evidence.settlementTx)
    : false;
  const merchantReachable = stats !== null;
  const recordedLabel = evidence
    ? merchantReachable
      ? `recorded ${evidence.ranAt.slice(0, 10)} · not in the merchant's current session`
      : error || waking
        ? `recorded ${evidence.ranAt.slice(0, 10)} · merchant asleep/unreachable`
        : `recorded ${evidence.ranAt.slice(0, 10)}`
    : "";

  const myDepositTxs = [
    ...new Set(tickets.map((t) => t.depositTx).filter((x): x is string => Boolean(x))),
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>What the blockchain sees</h1>
          <p className="sub">
            The same questions to a health AI, paid two ways. This is what
            anyone can read on Stellar. Every row is a real testnet
            transaction.
          </p>
        </div>
      </div>

      <div className="split-even">
        <section className="chain-col" aria-labelledby="normal">
          <div className="chain-title">
            <span className="chain-dot" style={{ background: "var(--danger)" }} aria-hidden="true" />
            <span id="normal">Normal pay-per-request</span>
          </div>
          {trail ? (
            <>
              {trail.txs.map((tx) => (
                <a
                  key={tx.hash}
                  className="tx-row"
                  href={explorerTx(tx.hash)}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: "inherit" }}
                >
                  <span className="addr">{shortAddress(trail.from)}</span>
                  <span aria-hidden="true">→</span>
                  <span>Private Health AI</span>
                  <span className="amount">
                    {TICKET_PRICE_LABEL}
                    <br />
                    <span className="faint">{formatDateTime(tx.at)}</span>
                  </span>
                </a>
              ))}
              <div className="note note-danger">
                Anyone can see that wallet{" "}
                <span className="mono">{shortAddress(trail.from)}</span>{" "}
                paid a health AI three times, and look up everything else it
                has ever paid for.
              </div>
              <p className="faint" style={{ fontSize: 13 }}>
                Honest label: the standard x402 <span className="mono">exact</span>{" "}
                scheme on Stellar settles as a public transfer from your wallet
                to the API. These are three real direct payments of the same{" "}
                {TICKET_PRICE_LABEL} from one demo wallet to this merchant,
                made for contrast on {formatDateTime(trail.ranAt)} — not x402
                facilitator transactions.
              </p>
            </>
          ) : (
            <p className="muted">
              Normal-trail payments not recorded yet — run{" "}
              <span className="mono">npm run normal-trail</span>.
            </p>
          )}
        </section>

        <section className="chain-col shadow" aria-labelledby="shadow">
          <div className="chain-title">
            <span className="chain-dot" style={{ background: "var(--lime)" }} aria-hidden="true" />
            <span id="shadow">ShadowPass</span>
          </div>

          {evidence ? (
            <a
              className="tx-row"
              href={explorerTx(evidence.depositTx)}
              target="_blank"
              rel="noreferrer"
              style={{ color: "inherit" }}
            >
              <span className="addr violet">{shortAddress(evidence.wallet)}</span>
              <span aria-hidden="true">→</span>
              <span>ShadowPass pool</span>
              <span className="amount">
                {stroopsToXlm(
                  BigInt(evidence.depositTickets) * BigInt(evidence.denominationStroops),
                )}{" "}
                XLM · {evidence.depositTickets} tickets (recorded{" "}
                {evidence.ranAt.slice(0, 10)}, current pool)
                <br />
                <span className="faint">{formatDateTime(evidence.depositAt)}</span>
              </span>
            </a>
          ) : (
            <p className="muted">
              Current-pool evidence not recorded yet — run{" "}
              <span className="mono">npm run evidence:current-pool</span>.
            </p>
          )}

          {myDepositTxs.map((tx) => (
            <a
              key={tx}
              className="tx-row"
              href={explorerTx(tx)}
              target="_blank"
              rel="noreferrer"
              style={{ color: "inherit" }}
            >
              <span className="addr violet">
                {wallet ? shortAddress(wallet.address) : "you"}
              </span>
              <span aria-hidden="true">→</span>
              <span>ShadowPass pool</span>
              <span className="amount">
                your deposit
                <br />
                <span className="faint">from this browser</span>
              </span>
            </a>
          ))}

          <div className="mixed-line" aria-label="Tickets mixed together in the pool">
            · · ·{" "}
            {poolStats ? formatCount(poolStats.unspentInPool) : "…"} tickets
            mixed together · · ·
          </div>

          {liveBatches.map((b) => (
            <a
              key={b.txHash}
              className="tx-row"
              href={explorerTx(b.txHash)}
              target="_blank"
              rel="noreferrer"
              style={{ color: "inherit" }}
            >
              <span className="addr lime-chip">Pool</span>
              <span aria-hidden="true">→</span>
              <span>Private Health AI</span>
              <span className="amount">
                {stroopsToXlm(b.amountStroops)} XLM · batch of {b.count} (live
                from merchant)
                <br />
                <span className="faint">{formatDateTime(b.at)}</span>
              </span>
            </a>
          ))}

          {evidence && !recordedInLive && (
            <a
              className="tx-row"
              href={explorerTx(evidence.settlementTx)}
              target="_blank"
              rel="noreferrer"
              style={{ color: "inherit" }}
            >
              <span className="addr lime-chip">Pool</span>
              <span aria-hidden="true">→</span>
              <span>Private Health AI</span>
              <span className="amount">
                {stroopsToXlm(evidence.settlementAmountStroops)} XLM · batch of{" "}
                {evidence.settlementCount} ({recordedLabel})
                <br />
                <span className="faint">{formatDateTime(evidence.settlementAt)}</span>
              </span>
            </a>
          )}

          {evidence && (
            <p className="faint" style={{ fontSize: 13 }}>
              Recorded {evidence.ranAt.slice(0, 10)}: a fresh wallet deposited{" "}
              {evidence.depositTickets} tickets, asked three questions paid with
              proofs, and the merchant settled one batch of{" "}
              {evidence.settlementCount} to Private Health AI (
              <span className="mono">{shortAddress(evidence.merchant)}</span>).
              {merchantReachable
                ? " Batches marked live come from the merchant right now."
                : " The merchant is asleep or unreachable right now, so the settlement above is the recorded transaction, not a live read."}
            </p>
          )}

          {history && (
            <details className="history-fold">
              <summary>History (previous pool)</summary>
              <a
                className="tx-row"
                href={explorerTx(history.depositTx)}
                target="_blank"
                rel="noreferrer"
                style={{ color: "inherit" }}
              >
                <span className="addr violet">{shortAddress(history.agent)}</span>
                <span aria-hidden="true">→</span>
                <span>ShadowPass pool</span>
                <span className="amount">
                  {stroopsToXlm(BigInt(history.depositTickets) * 100_000n)} XLM ·{" "}
                  {history.depositTickets} tickets (recorded SDK run, previous
                  0.01 XLM pool)
                  <br />
                  <span className="faint">{formatDateTime(history.ranAt)}</span>
                </span>
              </a>
              {history.settleBatchTxs.map((tx) => (
                <a
                  key={tx}
                  className="tx-row"
                  href={explorerTx(tx)}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: "inherit" }}
                >
                  <span className="addr lime-chip">Pool</span>
                  <span aria-hidden="true">→</span>
                  <span>Private Health AI</span>
                  <span className="amount">
                    {history.settleAmountStroopsPerBatch
                      ? `${stroopsToXlm(BigInt(history.settleAmountStroopsPerBatch))} XLM · batch of ${history.settleProofsPerBatch ?? "?"} · `
                      : ""}
                    batch payout (recorded, previous 0.01 XLM pool)
                    <br />
                    <span className="faint">{formatDateTime(history.ranAt)}</span>
                  </span>
                </a>
              ))}
            </details>
          )}

          <div className="note note-lime">
            Your deposit is public. What you spent it on, and when, is not: the
            APIs are paid from the pool, in batches, by many tickets at once.
            {stats && (
              <>
                {" "}
                This merchant reports {formatCount(stats.batches)} settled
                batch{stats.batches === 1 ? "" : "es"} in its current
                session; who paid is still unknown.
              </>
            )}
          </div>
        </section>
      </div>

      <section className="card" aria-labelledby="stay-hidden">
        <h2 id="stay-hidden">Stay hidden</h2>
        <div className="tips-grid">
          <div className="tip">
            <b>Buy ahead.</b> Spending minutes after a deposit makes it easier
            to guess which deposit was yours.
          </div>
          <div className="tip">
            <b>Standard sizes only.</b> Every ticket on this pool is{" "}
            {TICKET_PRICE_LABEL}, so amounts can&apos;t give you away.
          </div>
          <div className="tip">
            <b>Payments, not networks.</b> ShadowPass hides who paid. It
            doesn&apos;t hide your IP address — use Tor or a VPN for that.
          </div>
        </div>
      </section>
    </>
  );
}
