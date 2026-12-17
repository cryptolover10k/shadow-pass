"use client";

/**
 * Screen 2 · Live demo, "Ask a private health AI" (mockup 04).
 * Each question is paid with one ticket via the client SDK: 402 -> proof
 * in this browser -> answer + receipt. Side panel is the merchant's real
 * stats view.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useWallet } from "@/components/WalletProvider";
import { replayPayment, type AskResult } from "@/lib/browser-client";
import { MERCHANT_URL, TICKET_PRICE_LABEL } from "@/lib/config";
import { formatCount, shortHash } from "@/lib/format";
import { useMerchant } from "@/lib/merchant";

interface ChatEntry {
  question: string;
  answer?: string;
  receipt?: AskResult["receipt"];
  error?: string;
}

export default function DemoPage() {
  const { unspentCount, ready, ticketsLoaded, ask, lastAsk, refresh } = useWallet();
  const { stats, error: merchantError, waking, refresh: refreshMerchant } = useMerchant(5000);
  const [chat, setChat] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState("");
  const [asking, setAsking] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  // Suggested questions come only from the merchant; no local fallback list.
  const [suggested, setSuggested] = useState<string[]>([]);
  const [disclaimer, setDisclaimer] = useState(
    "This is general health information from a demo with canned answers, not medical advice.",
  );
  const [replayState, setReplayState] = useState<string | null>(null);
  const [replaying, setReplaying] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    fetch(`${MERCHANT_URL}/suggested-questions`)
      .then((r) => r.json())
      .then((body: { questions?: string[]; disclaimer?: string }) => {
        if (body.questions?.length) setSuggested(body.questions.slice(0, 4));
        if (body.disclaimer) setDisclaimer(body.disclaimer);
      })
      .catch(() => {
        /* merchant offline: panel below says so; no suggestions shown */
      });
  }, []);

  async function onAsk(question: string) {
    const q = question.trim();
    if (!q || asking) return;
    setAsking(true);
    setElapsed(0);
    setReplayState(null);
    const started = Date.now();
    timer.current = setInterval(() => setElapsed(Date.now() - started), 100);
    setChat((c) => [...c, { question: q }]);
    setInput("");
    try {
      const result = await ask(q);
      setChat((c) =>
        c.map((entry, i) =>
          i === c.length - 1
            ? { ...entry, answer: result.answer, receipt: result.receipt }
            : entry,
        ),
      );
      if (result.disclaimer) setDisclaimer(result.disclaimer);
    } catch (err) {
      setChat((c) =>
        c.map((entry, i) =>
          i === c.length - 1
            ? { ...entry, error: err instanceof Error ? err.message : String(err) }
            : entry,
        ),
      );
    } finally {
      if (timer.current) clearInterval(timer.current);
      setAsking(false);
      void refreshMerchant();
      void refresh();
    }
  }

  async function onReplay() {
    if (!lastAsk || replaying) return;
    setReplaying(true);
    setReplayState(null);
    try {
      const verdict = await replayPayment(lastAsk.replay);
      setReplayState(
        verdict.status === 402 && verdict.error === "nullifier_reused"
          ? "Rejected by the merchant: HTTP 402, nullifier_reused. The same ticket cannot be spent twice — the nullifier check caught it before any answer was served."
          : `Merchant answered HTTP ${verdict.status}${verdict.error ? ` (${verdict.error})` : ""}.`,
      );
    } catch (err) {
      setReplayState(err instanceof Error ? err.message : String(err));
    } finally {
      setReplaying(false);
      void refreshMerchant();
    }
  }

  const noTickets = ready && ticketsLoaded && unspentCount === 0;

  return (
    <>
      <div style={{ marginBottom: 18 }}>
        <span className="pill">
          Demo API · accepts ShadowPass · {TICKET_PRICE_LABEL} per question
        </span>
        <h1 style={{ fontSize: 30, marginTop: 12 }}>Ask a private health AI</h1>
        <p className="sub muted" style={{ marginTop: 4 }}>
          Each question is paid with one ticket. The API is paid, but never
          learns who asked.
        </p>
      </div>

      {waking && !stats ? (
        <div className="note" role="status" style={{ marginBottom: 16 }}>
          Waking the demo merchant… it runs on a free-tier host that sleeps
          when idle, so the first answer can take up to a minute. This page
          keeps retrying on its own.
        </div>
      ) : (
        merchantError && (
          <div className="error-box" role="alert" style={{ marginBottom: 16 }}>
            {merchantError} If you are running locally, start it with{" "}
            <span className="mono">npm run merchant</span> from the repo root.
          </div>
        )
      )}
      {ready && !ticketsLoaded && (
        <div className="note" role="status" style={{ marginBottom: 16 }}>
          Loading your tickets from this browser…
        </div>
      )}
      {noTickets && !merchantError && (
        <div className="note" role="status" style={{ marginBottom: 16 }}>
          You have no unspent tickets in this browser.{" "}
          <Link href="/app">Buy tickets in the Wallet</Link> first (testnet demo
          wallet, nothing to install), then come back and ask.
        </div>
      )}

      <div className="split">
        <section className="card chat-card" aria-label="Chat with Private Health AI">
          <div className="chat-scroll" aria-live="polite">
            {chat.length === 0 && (
              <p className="muted" style={{ margin: 0 }}>
                Ask a question below. Your browser will make a zero-knowledge
                proof that you own an unspent ticket — the API checks it and
                answers, without learning who you are.
              </p>
            )}
            {chat.map((entry, i) => (
              <div key={i} style={{ display: "contents" }}>
                <div className="bubble-user">{entry.question}</div>
                {entry.answer && (
                  <div className="bubble-ai">
                    {entry.answer}
                    {entry.receipt && (
                      <div className="receipt">
                        <span className="dot" aria-hidden="true">●</span>
                        Paid {TICKET_PRICE_LABEL} with a ticket · proof{" "}
                        <span className="mono">{shortHash(entry.receipt.proofHash)}</span>{" "}
                        · payer hidden · settlement {entry.receipt.settlement} ·
                        proved in {(entry.receipt.proveMs / 1000).toFixed(1)}s in
                        your browser
                      </div>
                    )}
                  </div>
                )}
                {entry.error && (
                  <div className="error-box" role="alert">
                    {entry.error}
                  </div>
                )}
              </div>
            ))}
            {asking && (
              <div className="proving" role="status">
                <span className="spinner" aria-hidden="true" />
                Making your proof… {(elapsed / 1000).toFixed(1)}s
                <span className="faint">(Groth16, in this browser)</span>
              </div>
            )}
          </div>

          <div className="suggested" aria-label="Suggested questions">
            {suggested.map((q) => (
              <button key={q} onClick={() => void onAsk(q)} disabled={asking || noTickets}>
                {q}
              </button>
            ))}
          </div>

          <form
            className="ask-row"
            onSubmit={(e) => {
              e.preventDefault();
              void onAsk(input);
            }}
          >
            <label htmlFor="question" className="faint" style={{ position: "absolute", left: -9999 }}>
              Your question
            </label>
            <input
              id="question"
              className="input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask something private…"
              disabled={asking}
            />
            <button
              className="btn btn-primary"
              type="submit"
              disabled={asking || noTickets || !input.trim()}
            >
              Ask · {TICKET_PRICE_LABEL}
            </button>
          </form>
          <p className="faint" style={{ fontSize: 13, margin: 0 }}>
            {disclaimer} Tickets left in this browser:{" "}
            <b style={{ color: "var(--lime)" }}>{ticketsLoaded ? unspentCount : "…"}</b>
          </p>

          {lastAsk && (
            <div className="note">
              <b>Bonus: try to reuse that ticket.</b> This resends the exact
              same payment proof for the same question. A ticket can only be
              spent once — watch the nullifier check reject it.
              <div style={{ marginTop: 10 }}>
                <button className="btn btn-violet btn-small" onClick={() => void onReplay()} disabled={replaying}>
                  {replaying ? "Replaying…" : "Replay the last payment"}
                </button>
              </div>
              {replayState && (
                <p role="status" style={{ marginBottom: 0 }}>
                  {replayState}
                </p>
              )}
            </div>
          )}
        </section>

        <div style={{ display: "grid", gap: 16 }}>
          <section
            className="card"
            style={{ background: "var(--violet-bg)", borderColor: "var(--violet)" }}
            aria-labelledby="api-saw"
          >
            <h2 id="api-saw">What the API saw</h2>
            {stats ? (
              <>
                <div className="kv">
                  <span className="k">Requests</span>
                  <span className="v">{formatCount(stats.requests)}</span>
                </div>
                <div className="kv">
                  <span className="k">Valid payment proofs</span>
                  <span className="v lime">
                    {formatCount(stats.validProofs)} of {formatCount(stats.requests)}
                  </span>
                </div>
                <div className="kv">
                  <span className="k">Who paid</span>
                  <span className="v">Unknown</span>
                </div>
                <div className="kv">
                  <span className="k">Same person as before?</span>
                  <span className="v">Can&apos;t tell</span>
                </div>
                <div className="kv">
                  <span className="k">Proof check time</span>
                  <span className="v">
                    {stats.lastVerifyMs === null ? "—" : `~${stats.lastVerifyMs} ms`}
                  </span>
                </div>
                <div className="kv">
                  <span className="k">Reused tickets blocked</span>
                  <span className="v">{formatCount(stats.reusedBlocked)}</span>
                </div>
              </>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                Waiting for the merchant&apos;s real stats…
              </p>
            )}
          </section>

          <section className="card" aria-labelledby="how-one">
            <h2 id="how-one">How one request works</h2>
            <ol className="steps">
              <li>
                The API answers <b>402 Payment Required</b>, scheme{" "}
                <span className="mono lime">shadow-pass</span>.
              </li>
              <li>Your agent proves it owns one unspent ticket, without saying which.</li>
              <li>The API checks the proof and answers straight away.</li>
              <li>
                Later it settles a batch of proofs on Stellar and gets paid from
                the pool.
              </li>
            </ol>
          </section>
        </div>
      </div>
    </>
  );
}
