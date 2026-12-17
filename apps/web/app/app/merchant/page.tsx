"use client";

/**
 * Screen 3 · Merchant, "Get paid privately" (mockup 05).
 * Earned / waiting / reused-blocked and the batch table are the demo
 * merchant's real server state; Settle now triggers a real redeem_batch.
 */
import { useState } from "react";
import {
  POOL_ID,
  REDEEM_CAP_PER_TX,
  explorerAccount,
  explorerTx,
} from "@/lib/config";
import { formatCount, shortAddress, shortHash, stroopsToXlm, timeAgo } from "@/lib/format";
import { settleNow, useMerchant } from "@/lib/merchant";
import { SETTLEMENT_FEE_MEASURED } from "@/lib/deployments";

export default function MerchantPage() {
  const { stats, batches, error, waking, refresh } = useMerchant(5000, true);
  const [settling, setSettling] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);
  const [settleNotice, setSettleNotice] = useState<string | null>(null);

  async function onSettle() {
    setSettling(true);
    setSettleError(null);
    setSettleNotice(null);
    try {
      const result = await settleNow();
      setSettleNotice(
        result.settled > 0
          ? `Settled ${result.settled} proof${result.settled === 1 ? "" : "s"} in ${result.batches.length} batch transaction${result.batches.length === 1 ? "" : "s"} (max ${REDEEM_CAP_PER_TX} proofs each). The merchant was paid from the pool — no payer was named.`
          : "Nothing was waiting to settle.",
      );
      await refresh();
    } catch (err) {
      setSettleError(err instanceof Error ? err.message : String(err));
    } finally {
      setSettling(false);
    }
  }

  const waiting = stats?.waiting ?? 0;
  const sortedBatches = [...batches].reverse();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Get paid privately</h1>
          <p className="sub">
            Accept ShadowPass tickets on any API. Check proofs instantly, settle
            on Stellar in batches.
          </p>
        </div>
      </div>

      {waking && !stats ? (
        <div className="note" role="status" style={{ marginBottom: 16 }}>
          Waking the demo merchant… it runs on a free-tier host that sleeps
          when idle, so the first answer can take up to a minute. This page
          keeps retrying on its own.
        </div>
      ) : (
        error && (
          <div className="error-box" role="alert" style={{ marginBottom: 16 }}>
            {error} If you are running locally, start it with{" "}
            <span className="mono">npm run merchant</span> from the repo root.
          </div>
        )
      )}
      {settleError && (
        <div className="error-box" role="alert" style={{ marginBottom: 16 }}>
          Settlement failed: {settleError}
        </div>
      )}
      {settleNotice && (
        <div className="note note-lime" role="status" style={{ marginBottom: 16 }}>
          {settleNotice}
        </div>
      )}

      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-label">Earned (settled)</div>
          <div className="stat-value">
            {stats ? `${stroopsToXlm(stats.earnedSettledStroops)} XLM` : "…"}
          </div>
          <div className="stat-sub">testnet, paid from the pool</div>
        </div>
        <div className="stat-card highlight">
          <div className="stat-label">Waiting to settle</div>
          <div className="stat-value lime">
            {stats ? `${formatCount(waiting)} proof${waiting === 1 ? "" : "s"}` : "…"}
          </div>
          <div className="stat-sub">
            {stats ? `${stroopsToXlm(stats.waitingStroops)} XLM ready to claim` : ""}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Reused tickets blocked</div>
          <div className="stat-value">{stats ? formatCount(stats.reusedBlocked) : "…"}</div>
          <div className="stat-sub">rejected by nullifier check</div>
        </div>
      </div>

      <div className="split">
        <section className="card" aria-labelledby="batches">
          <div className="card-head">
            <h2 id="batches">Settlement batches</h2>
            <button
              className="btn btn-primary"
              onClick={() => void onSettle()}
              disabled={!stats || waiting === 0 || settling}
            >
              {settling
                ? "Settling on Stellar…"
                : waiting > 0
                  ? `Settle ${waiting} proof${waiting === 1 ? "" : "s"} now`
                  : "Nothing to settle"}
            </button>
          </div>
          {sortedBatches.length === 0 ? (
            <p className="muted">
              No batches settled yet by this merchant. Paid questions queue up
              as proofs; settling pays the merchant from the pool in batches of
              up to {REDEEM_CAP_PER_TX} proofs per transaction.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Transaction</th>
                    <th scope="col">Proofs</th>
                    <th scope="col">Amount</th>
                    <th scope="col">When</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedBatches.map((b) => (
                    <tr key={b.txHash}>
                      <td className="mono">
                        <a href={explorerTx(b.txHash)} target="_blank" rel="noreferrer">
                          {shortHash(b.txHash)}
                        </a>
                      </td>
                      <td>{b.count}</td>
                      <td>{stroopsToXlm(b.amountStroops)} XLM</td>
                      <td>{timeAgo(b.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {SETTLEMENT_FEE_MEASURED && (
            <p className="faint" style={{ fontSize: 13 }}>
              Settlement economics, measured: network fee ≈
              {(SETTLEMENT_FEE_MEASURED.perProofStroops / 10_000_000).toFixed(4)} XLM
              per proof in a batch of {SETTLEMENT_FEE_MEASURED.batchCount} (≈
              {SETTLEMENT_FEE_MEASURED.pctOfTicket.toFixed(1)}% of a{" "}
              {stroopsToXlm(SETTLEMENT_FEE_MEASURED.denominationStroops)} XLM
              ticket; batch fee {stroopsToXlm(SETTLEMENT_FEE_MEASURED.batchFeeStroops)}{" "}
              XLM, measured {SETTLEMENT_FEE_MEASURED.at.slice(0, 10)} in{" "}
              <a href={explorerTx(SETTLEMENT_FEE_MEASURED.tx)} target="_blank" rel="noreferrer">
                this settlement transaction
              </a>
              ). The merchant pays the fee and keeps the ticket value minus it.
            </p>
          )}
          {stats && (
            <p className="faint" style={{ fontSize: 13, marginBottom: 0 }}>
              Merchant{" "}
              <a
                href={explorerAccount(stats.payTo)}
                target="_blank"
                rel="noreferrer"
                className="mono"
              >
                {shortAddress(stats.payTo)}
              </a>{" "}
              · proofs bind to this address, so a proof made for one merchant
              can&apos;t be replayed at another.
            </p>
          )}
        </section>

        <section className="card" aria-labelledby="add-api">
          <h2 id="add-api">Add it to your API</h2>
          <pre className="code" aria-label="Server SDK example">{`import { shadowPass } from "@shadowpass/server";

const pay = shadowPass({
  price: "0.1",
  payTo: "${stats ? stats.payTo : "G…"}",
  pool: "${POOL_ID}",
  network: "stellar:testnet",
  vk, settler, queueFile,
});
app.use(pay.router);
app.post("/ask", pay, handler);`}</pre>
          <p className="muted" style={{ fontSize: 14 }}>
            Unpaid calls get <b>402</b> with the{" "}
            <span className="mono lime">shadow-pass</span> scheme. Paid calls
            arrive with a proof, already checked.
          </p>
          <div className="note">
            Settle often. Until a batch settles, a ticket shown to two APIs at
            once pays only the first to settle.
          </div>
        </section>
      </div>
    </>
  );
}
