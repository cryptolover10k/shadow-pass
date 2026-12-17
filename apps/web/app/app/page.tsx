"use client";

/**
 * Screen 1 · Wallet, "Your passes" (mockup 03).
 * Judges need nothing installed: built-in testnet demo wallet (generated +
 * friendbot-funded in this browser) or Freighter if present.
 */
import { useRef, useState } from "react";
import Link from "next/link";
import { LogoMark } from "@/components/Logo";
import { useWallet } from "@/components/WalletProvider";
import { downloadText } from "@/lib/browser-client";
import {
  DENOMINATION_STROOPS,
  TICKET_PRICE_LABEL,
  explorerAccount,
  explorerTx,
} from "@/lib/config";
import {
  depositTxCount,
  formatCount,
  isToday,
  shortAddress,
  shortHash,
  stroopsToXlm,
  timeAgo,
} from "@/lib/format";

export default function WalletPage() {
  const {
    ready,
    wallet,
    balanceXlm,
    tickets,
    spends,
    unspentCount,
    pendingCount,
    poolStats,
    poolError,
    freighterInstalled,
    createDemo,
    connectFreighterWallet,
    forgetWallet,
    fundDemoWallet,
    buy,
    exportTickets,
    importTickets,
  } = useWallet();

  const [quantity, setQuantity] = useState(10);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [buyTxs, setBuyTxs] = useState<string[]>([]);
  const importRef = useRef<HTMLInputElement>(null);

  const spentToday = spends.filter((s) => isToday(s.at)).length;
  const txCount = depositTxCount(quantity);
  const totalStroops = DENOMINATION_STROOPS * BigInt(Math.max(0, quantity || 0));

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  const onCreateDemo = () =>
    run("Creating your testnet demo wallet…", async () => {
      await createDemo((m) => setBusy(m));
      setNotice(
        "Demo wallet created and funded by friendbot. It lives only in this browser — export a backup below.",
      );
    });

  const onConnectFreighter = () =>
    run("Waiting for Freighter…", async () => {
      await connectFreighterWallet();
      setNotice("Freighter connected (Stellar testnet). Tickets still live in this browser.");
    });

  const onBuy = () =>
    run(
      txCount > 1
        ? `Depositing in ${txCount} transactions (32 tickets max each)…`
        : "Depositing into the pool…",
      async () => {
        setBuyTxs([]);
        const outcome = await buy(quantity);
        setBuyTxs(outcome.depositTxs);
        setNotice(
          `Bought ${outcome.count} tickets. The deposit is public; what you spend them on is not.`,
        );
      },
    );

  const onExportTickets = () =>
    run("Preparing backup…", async () => {
      downloadText("shadowpass-tickets-backup.json", await exportTickets());
      setNotice(
        "Ticket backup downloaded. It contains ticket secrets — anyone with that file can spend the unspent tickets. Keep it like cash.",
      );
    });

  const onExportWallet = () => {
    if (!wallet?.secret) return;
    downloadText(
      "shadowpass-demo-wallet.json",
      JSON.stringify(
        {
          warning:
            "Stellar TESTNET demo wallet secret. Never use for real funds. Anyone with this file controls the wallet.",
          address: wallet.address,
          secret: wallet.secret,
        },
        null,
        2,
      ),
    );
    setNotice("Demo wallet backup downloaded (testnet only — never use it for real funds).");
  };

  const onImport = (file: File) =>
    run("Importing ticket backup…", async () => {
      const result = await importTickets(await file.text());
      setNotice(`Imported backup: ${result.added} new tickets, ${result.total} total.`);
    });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Your passes</h1>
          <p className="sub">Prepaid tickets your agents spend without leaving a trail.</p>
        </div>
        <a className="btn btn-primary" href="#buy">
          Buy tickets
        </a>
      </div>

      {error && (
        <div className="error-box" role="alert" style={{ marginBottom: 16 }}>
          {error}
        </div>
      )}
      {notice && (
        <div className="note note-lime" role="status" style={{ marginBottom: 16 }}>
          {notice}
          {buyTxs.length > 0 && (
            <>
              {" "}
              Deposit{" "}
              {buyTxs.map((tx, i) => (
                <span key={tx}>
                  {i > 0 && " · "}
                  <a href={explorerTx(tx)} target="_blank" rel="noreferrer" className="mono">
                    {shortHash(tx)}
                  </a>
                </span>
              ))}
            </>
          )}
        </div>
      )}
      {busy && (
        <div className="note" role="status" style={{ marginBottom: 16 }}>
          <span className="proving">
            <span className="spinner" aria-hidden="true" /> {busy}
          </span>
        </div>
      )}

      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-label">Tickets left</div>
          <div className="stat-value lime">{ready ? unspentCount : "…"}</div>
          <div className="stat-sub">
            {TICKET_PRICE_LABEL} each · {stroopsToXlm(DENOMINATION_STROOPS * BigInt(unspentCount))}{" "}
            XLM of API calls
            {pendingCount > 0 && ` · ${pendingCount} pending deposit`}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Privacy pool</div>
          <div className="stat-value">
            {poolStats ? formatCount(poolStats.unspentInPool) : "…"}
          </div>
          <div className="stat-sub">
            unspent tickets you blend in with
            {poolStats &&
              ` (${formatCount(poolStats.totalDeposits)} deposited, ${formatCount(poolStats.totalRedeemed)} redeemed)`}
            {poolError && " — pool stats unavailable right now"}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Spent today</div>
          <div className="stat-value">{spentToday}</div>
          <div className="stat-sub">0 linked to you on-chain</div>
        </div>
      </div>

      {!wallet && ready && (
        <section className="card" style={{ marginBottom: 16 }} aria-labelledby="setup">
          <div style={{ display: "flex", gap: 18, alignItems: "flex-start", flexWrap: "wrap" }}>
            <LogoMark size={72} animated />
            <div style={{ flex: 1, minWidth: 260 }}>
              <h2 id="setup">Start with a wallet — nothing to install</h2>
              <p className="muted" style={{ marginTop: 6 }}>
                Create a <b>testnet demo wallet</b> right here: a keypair is
                generated in your browser and funded by friendbot, then you buy
                real tickets with a real testnet deposit. Or connect Freighter
                if you have it. Either way, spending a ticket needs no wallet
                signature — that&apos;s the point.
              </p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
                <button className="btn btn-primary" onClick={onCreateDemo} disabled={!!busy}>
                  Create testnet demo wallet
                </button>
                <button className="btn" onClick={onConnectFreighter} disabled={!!busy}>
                  Connect Freighter
                  {freighterInstalled === false && " (not detected)"}
                </button>
              </div>
              <p className="faint" style={{ fontSize: 13, marginTop: 12 }}>
                Demo wallet secrets and ticket secrets are stored in this
                browser&apos;s localStorage, in plaintext, testnet only. Losing
                them loses the tickets — export a backup after buying. Never
                use the demo wallet for real funds.
              </p>
            </div>
          </div>
        </section>
      )}

      {wallet && (
        <section className="card" style={{ marginBottom: 16 }} aria-label="Connected wallet">
          <div className="card-head" style={{ marginBottom: 6 }}>
            <h2>
              {wallet.kind === "demo" ? "Testnet demo wallet" : "Freighter wallet"}{" "}
              <span className="pill pill-outline">Stellar testnet</span>
            </h2>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {wallet.kind === "demo" && (
                <button className="btn btn-small" onClick={() => run("Asking friendbot…", fundDemoWallet)} disabled={!!busy}>
                  Friendbot top-up
                </button>
              )}
              <button className="btn btn-small" onClick={forgetWallet} disabled={!!busy}>
                Disconnect
              </button>
            </div>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            <a href={explorerAccount(wallet.address)} target="_blank" rel="noreferrer" className="mono">
              {wallet.address}
            </a>
            <br />
            Balance:{" "}
            {balanceXlm === null
              ? "not funded yet (friendbot can fix that)"
              : `${Number(balanceXlm).toLocaleString("en-US", { maximumFractionDigits: 4 })} XLM (testnet)`}
            {wallet.kind === "demo" &&
              " · This wallet's secret lives only in this browser."}
          </p>
        </section>
      )}

      <div className="split">
        <section className="card" aria-labelledby="strip">
          <div className="card-head">
            <h2 id="strip">Ticket strip</h2>
            <span className="faint" style={{ fontSize: 13 }}>
              Spend one in the <Link href="/app/demo">live demo</Link>
            </span>
          </div>
          {tickets.length === 0 ? (
            <p className="muted">
              No tickets yet. Buy some on the right — each one is a{" "}
              {TICKET_PRICE_LABEL} pass that spends without naming you.
            </p>
          ) : (
            <>
              <div
                className="ticket-strip"
                role="img"
                aria-label={`${unspentCount} unspent tickets, ${tickets.filter((t) => t.status === "spent").length} spent, ${pendingCount} pending`}
              >
                {tickets.map((t) => (
                  <span
                    key={t.id}
                    className={`ticket-cell${t.status === "spent" ? " spent" : t.status === "pending" ? " pending" : ""}`}
                    title={
                      t.status === "spent"
                        ? "Spent (nullified)"
                        : t.status === "pending"
                          ? "Pending deposit"
                          : "Unspent"
                    }
                  />
                ))}
              </div>
              <div className="legend">
                <span>
                  <span className="swatch" style={{ background: "var(--lime)" }} />
                  Unspent
                </span>
                <span>
                  <span
                    className="swatch"
                    style={{ border: "1.5px solid var(--violet)" }}
                  />
                  Spent (nullified)
                </span>
                {pendingCount > 0 && (
                  <span>
                    <span
                      className="swatch"
                      style={{ border: "1.5px dashed var(--text-3)" }}
                    />
                    Pending
                  </span>
                )}
              </div>
            </>
          )}
        </section>

        <section className="card" id="buy" aria-labelledby="buy-title">
          <h2 id="buy-title">Buy tickets</h2>
          <div className="denom-row" role="group" aria-label="Ticket denomination">
            <button className="denom-pill selected" aria-pressed="true">
              {TICKET_PRICE_LABEL}
            </button>
          </div>
          <p className="faint" style={{ fontSize: 13, margin: "4px 0 0" }}>
            One fixed size on this pool — mixed amounts would leak. Denomination
            is pool config; USDC is a constructor swap away (see report).
          </p>
          <label className="field-label" htmlFor="quantity">
            How many
          </label>
          <input
            id="quantity"
            className="input"
            type="number"
            min={1}
            max={1000}
            value={quantity}
            onChange={(e) => setQuantity(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
          />
          <div className="total-row">
            <span>Total</span>
            <span className="total">{stroopsToXlm(totalStroops)} XLM</span>
          </div>
          {txCount > 1 && (
            <p className="faint" style={{ fontSize: 13, marginTop: -8 }}>
              The pool accepts at most 32 tickets per deposit, so this is{" "}
              {txCount} transactions.
            </p>
          )}
          <button
            className="btn btn-primary full"
            onClick={onBuy}
            disabled={!wallet || !!busy || quantity <= 0}
          >
            {wallet ? "Deposit and get tickets" : "Create a wallet first"}
          </button>
          <div className="note" style={{ marginTop: 14 }}>
            Buy ahead of time. Spending right after you buy makes you easier to
            spot.
          </div>
        </section>
      </div>

      <section className="card" style={{ marginBottom: 16 }} aria-labelledby="spends">
        <div className="card-head">
          <h2 id="spends">Recent private spends</h2>
          <span className="faint" style={{ fontSize: 13 }}>
            Only you can see this list. It lives on your device.
          </span>
        </div>
        {spends.length === 0 ? (
          <p className="muted">
            Nothing spent yet. Ask the{" "}
            <Link href="/app/demo">private health AI</Link> a question and the
            spend will appear here — and nowhere on-chain.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data spends-table">
              <thead>
                <tr>
                  <th scope="col">API</th>
                  <th scope="col">Cost</th>
                  <th scope="col">When</th>
                  <th scope="col">Proof</th>
                  <th scope="col">On-chain link to you</th>
                </tr>
              </thead>
              <tbody>
                {spends.map((s) => (
                  <tr key={`${s.at}-${s.proofHash}`}>
                    <td>
                      Private Health AI{" "}
                      <span className="faint mono">{new URL(s.resource).pathname}</span>
                      <div className="faint" style={{ fontSize: 12.5 }}>
                        merchant <span className="mono">{shortAddress(s.merchant)}</span>
                      </div>
                    </td>
                    <td>{TICKET_PRICE_LABEL}</td>
                    <td>{timeAgo(s.at)}</td>
                    <td className="mono">{shortHash(s.proofHash)}</td>
                    <td>
                      <span className="pill">None · unlinkable</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="backup">
        <h2 id="backup">Backup — losing these means losing the tickets</h2>
        <p className="muted">
          Tickets are bearer instruments held in this browser. Export a backup
          and keep it somewhere safe; anyone with the file can spend the
          unspent tickets, and nobody can recover them for you.
        </p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
          <button className="btn" onClick={onExportTickets} disabled={!!busy || tickets.length === 0}>
            Export ticket backup
          </button>
          <button className="btn" onClick={() => importRef.current?.click()} disabled={!!busy}>
            Import ticket backup
          </button>
          <input
            ref={importRef}
            type="file"
            accept="application/json"
            aria-label="Import ticket backup file"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onImport(file);
              e.target.value = "";
            }}
          />
          {wallet?.kind === "demo" && (
            <button className="btn" onClick={onExportWallet} disabled={!!busy}>
              Export demo wallet
            </button>
          )}
        </div>
      </section>
    </>
  );
}
