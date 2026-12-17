# ShadowPass demo video — script and shot list

> **Status: NOT yet recorded.** This is the recording plan. There is no
> demo video yet, so the README and the DoraHacks submission must not link
> one until I record it and paste the real URL in. Target length:
> **2–3 minutes**, one continuous screen recording of the live site, my
> voice over it (first person, solo — I built this alone).

Live app: https://shadowpass.govmind.xyz
Merchant API: https://shadowpass-merchant.onrender.com
Pool contract (0.1 XLM/ticket, Stellar testnet):
`CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME`

## Before recording (do these first, off camera)

1. **Wake the merchant.** Open https://shadowpass-merchant.onrender.com/health
   and wait for `{"ok":true,...}`. The merchant is on Render's free tier
   and can take ~30–60 s to cold-start; never let that happen on camera.
   Then open https://shadowpass.govmind.xyz once so the landing page and
   pool count are warm.
2. **Use a fresh incognito/private window** so the wallet is brand new and
   no earlier tickets, history or notifications show. Close other tabs;
   turn off notifications; browser zoom 100%, window maximised.
3. **Timing-privacy note:** in real use I tell people to buy tickets ahead
   of spending, because depositing and spending a minute later can be
   linked by timing. For the video I buy and spend in one take so judges
   see the whole flow — say that out loud in shot 2 (line provided) so the
   demo doesn't contradict the app's own advice.
4. Have a second tab ready at https://stellar.expert/explorer/testnet
   (you will paste/open the deposit tx there in shot 2). Do not show any
   seed phrase, ticket secret or backup file on camera — the demo wallet
   flow never needs one.
5. Rehearse once end to end in incognito (create wallet → buy 10 → ask →
   replay → settle). Proving takes ~2–5 s per question in the browser;
   the three questions plus a settle are the long poles, so don't rush
   the narration to fill them.

## Shot list, timing and narration

Total ≈ 2:30. Timings are targets, not a metronome.

### 1. Landing — the problem (0:00–0:10)

- **Clicks:** open https://shadowpass.govmind.xyz (already loaded).
  Scroll just enough to show "The problem: x402 payments are a public
  trail", then back to the top. Point at the live pool-ticket count.
- **Say:** "Pay-per-request APIs are great for AI agents, but with x402
  every payment is public — anyone can see which wallet paid a health
  AI, and when. I built ShadowPass so you can pay for any API and leave
  no trail. This is live on Stellar testnet."

### 2. Wallet — create and buy 10 tickets (0:10–0:45)

- **Clicks:** click **Wallet** (`/app`) → **Create testnet demo wallet**
  (friendbot funds it) → set "How many" to **10** → **Deposit and get
  tickets**. When "Bought 10 tickets" appears, click the deposit
  transaction link to open it on stellar.expert in the second tab; show
  the 1 XLM deposit into the pool contract, then switch back.
- **Say:** "I create a testnet wallet in the browser and buy ten tickets
  at 0.1 XLM each. That deposit is public — here it is on stellar.expert,
  going into the pool contract. The contract stores only Poseidon
  commitments, never who will spend them. In real use you'd buy ahead,
  because spending right after depositing can be linked by timing; I'm
  doing it in one take so you see the whole flow."

### 3. Live demo — 3 questions, receipt, what the API saw (0:45–1:35)

- **Clicks:** click **Live demo** (`/app/demo`). Ask the three suggested
  questions one at a time (e.g. the ibuprofen one, anxiety at night,
  chest pain). On the first, let the "Making your proof…" state show —
  that is the Groth16 proof being made in the browser (~2.5 s). After
  each answer, hover/point at the receipt line under the answer
  ("Paid 0.1 XLM with a ticket · proof … · payer hidden · settlement
  pending · proved in …s in your browser"). After the third, point at
  the **What the API saw** panel: valid payment proofs counting up,
  "Who paid: Unknown", "Same person as before? Can't tell".
- **Say:** "Now I ask a private health AI three questions. Each one is
  paid with one ticket: the API answers 402, my browser makes a
  zero-knowledge proof that I own an unspent ticket — that took about
  two and a half seconds — and the API checks it and answers straight
  away. Look at the receipt: paid, payer hidden. And look at what the
  API saw: three valid proofs, who paid — unknown, same person as
  before — it can't tell. The answers are canned demo answers, not
  medical advice; the payment is the real part."

### 4. Replay a ticket — rejected (1:35–1:50)

- **Clicks:** still on `/app/demo`, scroll to the bonus card and click
  **Replay the last payment**. Wait for the rejection message
  (`nullifier_reused`).
- **Say:** "A ticket can only be spent once. If I resend the exact same
  payment proof, the merchant rejects it — HTTP 402, nullifier reused.
  The nullifier marks the ticket spent without revealing which ticket
  it was."

### 5. Merchant — settle now, real batch tx (1:50–2:10)

- **Clicks:** click **Merchant** (`/app/merchant`). Show "Waiting to
  settle" (the 3 proofs, unless the 60-second auto-settle already took
  them — if it did, show the batch row and say so). Click
  **Settle 3 proofs now**, wait for "Settled 3 proofs…", then click the
  batch transaction hash to open it on stellar.expert: pool paying the
  merchant 0.3 XLM, no payer named.
- **Say:** "The merchant settles in batches. I settle those three proofs
  now, and here is the real transaction: the pool pays the merchant
  0.3 XLM. No payer address anywhere in it."

### 6. What the chain sees — the contrast (2:10–2:30)

- **Clicks:** click **What the chain sees** (`/app/chain`). Point down
  the left column (one wallet paying Private Health AI three times, each
  row a real transaction), then the right column: deposit, "tickets
  mixed together", batch payout to the merchant. Mention the honest
  label under the left column if time allows.
- **Say:** "This is the whole idea on one page. On the left, normal
  pay-per-request: one wallet, visibly paying a health AI three times.
  On the right, ShadowPass: a deposit, hundreds of tickets mixed
  together, then a batch payout. There is no link between who deposited
  and who got paid. Every row here is a real testnet transaction you can
  open."

### 7. SDK — 15 seconds (2:30–2:45)

- **Clicks:** go back to the landing page and scroll to "Two SDKs, one
  scheme", showing the `client.fetch` snippet and the `shadowPass()`
  middleware snippet. (Or show the same snippets in the GitHub README.)
- **Say:** "For developers it's two SDKs around the x402 flow: the
  client pays 402s automatically with a proof, and the server side is
  one middleware — `shadowPass()` — on your API. The code, the circuit
  and the pool contract are all open source. I built ShadowPass for
  Stellar Hacks: Full Orbit. Testnet only, not audited."

## Recording tips

- Record at 1080p if possible; the receipt line and "What the API saw"
  panel must stay readable — zoom the browser to 110–125% if your screen
  is small, and check a test frame before the real take.
- If proving or settlement runs long, keep talking (the lines above have
  slack) or cut the wait in editing — but never cut in a way that makes
  a step look instant when it isn't; judges run the same flow.
- If the merchant has gone back to sleep between rehearsal and the take,
  re-open `/health` and wait for `ok:true` before recording.
- One take is fine; small stumbles are fine. Re-record only if a step
  actually fails on camera.
- After recording: upload, then add the real video URL to the README top
  section and the DoraHacks submission. Until then, no placeholder links
  anywhere.

## YouTube title and description (draft)

**Title:** ShadowPass — pay for any API, leave no trail (Stellar testnet demo)

**Description** (no links, per my standing rule for video descriptions):

> I built ShadowPass for Stellar Hacks: Full Orbit. It is anonymous
> pay-per-request for AI agents and APIs on Stellar testnet: deposit once
> for fixed-value tickets, then pay each request with a zero-knowledge
> proof, so the API is paid but never learns who paid or whether two
> requests came from the same agent. In this demo I create a browser
> wallet, buy ten 0.1 XLM tickets, ask a private health AI three
> questions, replay a spent ticket and watch it get rejected, settle the
> batch on-chain, and compare what the blockchain sees with and without
> ShadowPass. The demo answers are canned and are not medical advice.
> Testnet only, not audited, no real funds.
