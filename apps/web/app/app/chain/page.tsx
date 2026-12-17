"use client";

/**
 * Screen 4 · "What the blockchain sees" (mockup 06).
 * Left: three real direct SAC payments from one demo wallet to the demo
 * merchant (scripts/normal-trail.mjs, recorded in deployments/testnet.json)
 * — the public trail a normal pay-per-request payment leaves. They are
 * labelled honestly: the standard x402 exact scheme settles as a public
 * transfer from the payer wallet; these are direct payments of the same
 * amount, not x402 facilitator transactions.
 * Right: real pool deposit + real settlement batches (live from merchant).
 * Every row links to stellar.expert.
 */
import { useWallet } from "@/components/WalletProvider";
import { TICKET_PRICE_LABEL, explorerTx } from "@/lib/config";
import { NORMAL_TRAIL, SDK_E2E } from "@/lib/deployments";
import { formatCount, formatDateTime, shortAddress, stroopsToXlm } from "@/lib/format";
import { useMerchant } from "@/lib/merchant";

export default function ChainPage() {
  const trail = NORMAL_TRAIL;
  const { poolStats, tickets, wallet } = useWallet();
  const { stats, batches } = useMerchant(8000, true);

  const myDepositTxs = [
    ...new Set(tickets.map((t) => t.depositTx).filter((x): x is string => Boolean(x))),
  ];
  const recentBatches = [...batches].reverse().slice(0, 4);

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

          <a
            className="tx-row"
            href={explorerTx(SDK_E2E.depositTx)}
            target="_blank"
            rel="noreferrer"
            style={{ color: "inherit" }}
          >
            <span className="addr violet">{shortAddress(SDK_E2E.agent)}</span>
            <span aria-hidden="true">→</span>
            <span>ShadowPass pool</span>
            <span className="amount">
              {stroopsToXlm(BigInt(SDK_E2E.depositTickets) * 100_000n)} XLM ·{" "}
              {SDK_E2E.depositTickets} tickets (recorded SDK run,
              previous 0.01 XLM pool)
              <br />
              <span className="faint">{formatDateTime(SDK_E2E.ranAt)}</span>
            </span>
          </a>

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

          {recentBatches.map((b) => (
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
                {stroopsToXlm(b.amountStroops)} XLM · batch of {b.count}
                <br />
                <span className="faint">{formatDateTime(b.at)}</span>
              </span>
            </a>
          ))}

          {recentBatches.length === 0 && (
            <p className="muted">
              This merchant has not settled a batch yet — ask a question in
              the live demo, then settle it from the Merchant screen and the
              batch transaction will appear here.
            </p>
          )}
          <div className="note note-lime">
            Your deposit is public. What you spent it on, and when, is not: the
            APIs are paid from the pool, in batches, by many tickets at once.
            {stats && (
              <>
                {" "}
                This merchant has settled {formatCount(stats.batches)} batch
                {stats.batches === 1 ? "" : "es"} so far; who paid is still
                unknown.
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
