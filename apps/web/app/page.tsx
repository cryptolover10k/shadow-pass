import Link from "next/link";
import { LogoLockup, LogoMark } from "@/components/Logo";
import { PoolCount } from "@/components/PoolCount";
import { GITHUB_URL, POOL_ID, TICKET_PRICE_LABEL, explorerContract, explorerTx } from "@/lib/config";
import { CURRENT_POOL_EVIDENCE } from "@/lib/deployments";
import { shortHash } from "@/lib/format";
import { fetchUnspentTicketsServer } from "@/lib/server-pool";

// ISR: the pool count is rendered server-side from contract stats and
// revalidated at most every 60s, so it is in the HTML (never blank,
// works with JavaScript off); the client then refreshes it live.
export const revalidate = 60;

export default async function LandingPage() {
  const initialPoolCount = await fetchUnspentTicketsServer();
  return (
    <div className="landing">
      <header className="landing-nav">
        <Link href="/" aria-label="ShadowPass home">
          <LogoLockup markSize={36} textSize={19} />
        </Link>
        <nav aria-label="Site">
          <Link className="nav-link" href="/app">Wallet</Link>
          <Link className="nav-link" href="/app/demo">Live demo</Link>
          <Link className="nav-link" href="/app/merchant">Merchant</Link>
          <Link className="nav-link" href="/app/chain">What the chain sees</Link>
          <a className="nav-link" href={GITHUB_URL} target="_blank" rel="noreferrer">GitHub</a>
        </nav>
      </header>

      <section className="hero">
        <LogoMark size={150} animated />
        <h1>
          Pay for any API.
          <br />
          Leave no trail.
        </h1>
        <p className="lede">
          With x402, every API call is a public on-chain payment — anyone can
          see which wallet paid a health AI, and when. I built ShadowPass so
          agents and APIs can pay per request anonymously on Stellar, with
          prepaid zero-knowledge tickets.
        </p>
        <div className="hero-ctas">
          <Link className="btn btn-primary" href="/app/demo">
            Try the live demo
          </Link>
          <a
            className="btn"
            href="https://youtu.be/1-tAz6vrnDQ"
            target="_blank"
            rel="noreferrer"
          >
            Watch the demo (1:32)
          </a>
          <Link className="btn" href="/app/chain">
            See what the chain sees
          </Link>
        </div>
        <p style={{ marginTop: 22 }}>
          <span className="pill">Stellar testnet · {TICKET_PRICE_LABEL} per ticket</span>{" "}
          <span className="pill pill-violet">
            <PoolCount initial={initialPoolCount} /> unspent tickets in the pool right now
          </span>
        </p>
      </section>

      <section className="section" aria-labelledby="proof-strip" style={{ paddingTop: 0 }}>
        <h2 id="proof-strip">Tested against the live pool, then attacked</h2>
        <p className="sub">Every report is in the repo with its harness, so a judge can rerun it.</p>
        <div className="grid-3">
          {[
            ["100/100 scenarios", "Wallet, payment, settlement, crypto and production flows against the live pool, after fixing the 6 findings from a 94/100 first run.", "docs/FEEDBACK-100-SCENARIOS.md"],
            ["48/48 stress cases", "Concurrency, settlement backlog drain, privacy inspection and failure recovery under load.", "docs/FEEDBACK-STRESS-TEST.md"],
            ["40 attacks, 0 broke", "Linkability, forged proofs, double-spend races and settlement front-running tried against the submitted system; 7 documented limits reproduced.", "docs/FEEDBACK-ATTACK-TEST.md"],
          ].map(([title, body, doc]) => (
            <div className="card" key={title}>
              <h3>{title}</h3>
              <p className="muted">{body}</p>
              <p>
                <a href={`${GITHUB_URL}/blob/main/${doc}`} target="_blank" rel="noreferrer">
                  Read the report
                </a>
              </p>
            </div>
          ))}
        </div>
      </section>

      <section className="section" aria-labelledby="problem">
        <h2 id="problem">The problem: x402 payments are a public trail</h2>
        <p className="sub">
          Pay-per-request is the right model for AI agents, but the standard
          payment flow publishes the payer. A wallet that pays a health AI,
          a legal-advice API or a trading feed three times tonight can be
          read by anyone, forever, and linked to everything else it ever paid
          for.
        </p>
        <div className="grid-3">
          <div className="card">
            <h3>Who paid is public</h3>
            <p className="muted">
              The payer address sits in every settlement transaction. The API
              knows, and so does every observer.
            </p>
          </div>
          <div className="card">
            <h3>Requests link together</h3>
            <p className="muted">
              Same wallet, same API, three times — a pattern of life, built
              from payment metadata alone.
            </p>
          </div>
          <div className="card">
            <h3>Agents can&apos;t opt out</h3>
            <p className="muted">
              An agent paying per call has no cash option. ShadowPass is the
              cash: prepaid tickets, spent with a proof, not an identity.
            </p>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="how">
        <h2 id="how">How it works</h2>
        <p className="sub">
          Deposit once, prove per request, settle in batches. The API is
          paid, but it can&apos;t tell who paid or link two requests together.
        </p>
        <div className="grid-3">
          <div className="card">
            <div className="step-num">1 · Deposit</div>
            <h3>Buy fixed-value tickets</h3>
            <p className="muted">
              Deposit into the pool contract and get {TICKET_PRICE_LABEL} tickets. The
              contract stores only Poseidon commitments in a Merkle tree —
              never who will spend them, or where.
            </p>
          </div>
          <div className="card">
            <div className="step-num">2 · Prove</div>
            <h3>Pay with a zero-knowledge proof</h3>
            <p className="muted">
              When an API answers <span className="mono">402 Payment Required</span>{" "}
              with the <span className="mono lime">shadow-pass</span> scheme,
              your agent proves &ldquo;I own an unspent ticket&rdquo; plus a
              nullifier that marks it spent — without revealing which ticket
              it was. No payer address anywhere.
            </p>
          </div>
          <div className="card">
            <div className="step-num">3 · Settle</div>
            <h3>Merchants settle in batches</h3>
            <p className="muted">
              The API verifies the proof off-chain in milliseconds and answers
              straight away, then settles proofs in batches on Stellar and is
              paid from the pool. On-chain: deposits in, batch payouts out,
              no link between them.
            </p>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="sdk">
        <h2 id="sdk">Two SDKs, one scheme</h2>
        <p className="sub">
          I built <span className="mono">@shadowpass/client</span> and{" "}
          <span className="mono">@shadowpass/server</span> around the x402 v2
          flow with a custom <span className="mono lime">shadow-pass</span>{" "}
          scheme. This is the real API from this repo:
        </p>
        <div className="grid-2">
          <pre className="code" aria-label="Client SDK example">{`import { ShadowPassClient } from "@shadowpass/client";

const client = new ShadowPassClient({
  poolId, store, signer,
  prover: { wasm, zkey },
});
await client.buyTickets(10);

// Pays the 402 automatically, with a proof:
const { response, receipt } = await client.fetch(
  "https://shadowpass-merchant.onrender.com/ask",
  { method: "POST", body: JSON.stringify({ q }) },
);`}</pre>
          <pre className="code" aria-label="Server SDK example">{`import { shadowPass } from "@shadowpass/server";

const pay = shadowPass({
  price: "0.1",           // one ticket per request
  payTo: merchantAddress, // proofs bind to it
  pool: poolContractId,
  asset: tokenSacId,
  network: "stellar:testnet",
  vk, settler, queueFile,
});
app.use(pay.router);      // stats / batches / settle
app.post("/ask", pay, handler);`}</pre>
        </div>
      </section>

      <section className="section" aria-labelledby="proof">
        <h2 id="proof">Live on Stellar testnet</h2>
        <p className="sub">
          Every number in this app comes from the chain, the demo merchant, or
          your own browser wallet. The pool contract is live; the two
          transactions below are recorded from a real flow on the current
          pool against the production demo merchant (a fresh wallet deposited
          tickets, asked three questions paid with proofs, and the merchant
          settled one batch), labelled recorded with their date — not a live
          read:
        </p>
        <div className="card">
          <div className="kv">
            <span className="k">Pool contract</span>
            <span className="v mono">
              <a href={explorerContract(POOL_ID)} target="_blank" rel="noreferrer">
                {POOL_ID.slice(0, 8)}…{POOL_ID.slice(-6)}
              </a>
            </span>
          </div>
          <div className="kv">
            <span className="k">Ticket denomination</span>
            <span className="v">{TICKET_PRICE_LABEL} (native SAC, testnet)</span>
          </div>
          <div className="kv">
            <span className="k">
              Recorded deposit, {CURRENT_POOL_EVIDENCE?.ranAt.slice(0, 10)} (
              {CURRENT_POOL_EVIDENCE?.depositTickets} tickets, current pool)
            </span>
            <span className="v mono">
              {CURRENT_POOL_EVIDENCE ? (
                <a href={explorerTx(CURRENT_POOL_EVIDENCE.depositTx)} target="_blank" rel="noreferrer">
                  {shortHash(CURRENT_POOL_EVIDENCE.depositTx)}
                </a>
              ) : (
                "not recorded yet"
              )}
            </span>
          </div>
          <div className="kv">
            <span className="k">
              Recorded settlement batch, {CURRENT_POOL_EVIDENCE?.ranAt.slice(0, 10)} (
              {CURRENT_POOL_EVIDENCE?.settlementCount} proofs to Private Health AI)
            </span>
            <span className="v mono">
              {CURRENT_POOL_EVIDENCE ? (
                <a
                  href={explorerTx(CURRENT_POOL_EVIDENCE.settlementTx)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {shortHash(CURRENT_POOL_EVIDENCE.settlementTx)}
                </a>
              ) : (
                "not recorded yet"
              )}
            </span>
          </div>
          <div className="kv">
            <span className="k">Unspent tickets in pool</span>
            <span className="v">
              <PoolCount initial={initialPoolCount} /> (contract stats, refreshed live in your browser)
            </span>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="limits">
        <h2 id="limits">Honest limits</h2>
        <p className="sub">
          Judges should not have to guess. These are the real limits of what I
          built:
        </p>
        <div className="limits">
          {[
            ["Anonymity set", "Privacy is only as strong as the number of unspent tickets in the pool. On testnet I seeded many deposits; I say so."],
            ["Timing", "Depositing and spending a minute later can be linked by timing. The app tells you to buy ahead."],
            ["Fixed denominations", "Every ticket is the same size (0.1 XLM here). Mixed amounts would leak which deposit a spend came from."],
            ["Settlement race", "Until a batch settles, a ticket shown to two APIs at once pays only the first to settle. Acceptable for 0.1 XLM tickets; merchants settle often."],
            ["Network privacy", "ShadowPass hides who paid, not your IP address. Use Tor or a VPN for that."],
            ["Root history", "The pool remembers the last 64 Merkle roots. A proof queued through 64 more deposit transactions after it was made can no longer settle (UnknownRoot) — merchants settle in seconds, so this only bites under extreme deposit load. Production would keep a larger history (256–1024) or settle faster under load."],
            ["Trusted setup", "Groth16 needs one. Phase 1 is the public Hermez Powers of Tau; phase 2 is one contribution by me for this hackathon. Production needs a proper ceremony."],
            ["Not audited", "Testnet only, no real funds. The demo API's answers are canned, not medical advice."],
          ].map(([title, body]) => (
            <div className="card" key={title}>
              <b>{title}.</b> <span className="muted">{body}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="section" aria-labelledby="try-it" style={{ textAlign: "center" }}>
        <h2 id="try-it">Try it, then read the code</h2>
        <p className="sub" style={{ margin: "0 auto 24px" }}>
          The demo runs on Stellar testnet with a browser wallet — no install,
          no real funds. Everything behind it (circuit, pool contract, SDKs,
          merchant, this app) is open source.
        </p>
        <div className="hero-ctas">
          <Link className="btn btn-primary" href="/app/demo">
            Try the live demo
          </Link>
          <a className="btn" href={GITHUB_URL} target="_blank" rel="noreferrer">
            View the code
          </a>
        </div>
      </section>

      <footer className="footer">
        <span>
          ShadowPass · team GovMind · Built for Stellar Hacks: Full Orbit ·
          testnet only ·{" "}
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </span>
        <span>
          Soroban BN254 + Poseidon · Circom/snarkjs · x402 · Next.js ·{" "}
          <Link href="/app/demo">live demo</Link>
        </span>
      </footer>
    </div>
  );
}
