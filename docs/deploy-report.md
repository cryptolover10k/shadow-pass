# ShadowPass — deploy prep report (code/config only, nothing deployed)

**Date:** 2026-12-17 · Francis approved: web on Vercel at
`shadowpass.govmind.xyz`, merchant on Render. This prep makes those deploys
mechanical. Nothing was deployed, pushed, or touched in any account here.
Topology: **web (Vercel) → merchant API (Render free) → pool contract
(Stellar testnet `CBTZOQ3XMT7UDDPYFWVE6KVT2M2RQPSCY5TA5677UPPA5ON3HVAS3EY2`)**.

## What changed in code

### Merchant production mode (`apps/merchant-demo/src/config.ts`, new)

- `MERCHANT_SEED_HEX` env: 32-byte ed25519 seed → `Keypair.fromRawEd25519Seed`
  (verified present in `@stellar/stellar-sdk` 17.5). **Both encodings are
  accepted: 64 hex chars or base64/base64url.** This matters: Render's
  blueprint `generateValue: true` mints a *base64-encoded* 256-bit value,
  not hex — a hex-only parser would crash the first deploy. With
  `generateValue`, Render generates the seed once and persists it; nobody
  pastes or needs to know it.
- Precedence: `MERCHANT_SEED_HEX` > `MERCHANT_SECRET` > local
  `.local/merchant.env` (unchanged local flow). Seed/secret never logged;
  only the public address + key source are.
- On boot, if the merchant account doesn't exist on testnet, it is
  friendbot-funded automatically (Horizon check → friendbot → poll,
  retries, race-safe, idempotent on every boot). Native XLM needs no
  trustline. If funding can't be confirmed the merchant still serves
  `/health`/stats and logs a loud warning; funding retries next boot.
- Binds `0.0.0.0:$PORT` (Render requirement).
- Unit tests (`apps/merchant-demo/test/config.test.ts`, 7 tests): known seed
  vector (`00..1f` → `GAB2CB57…Z6Q`, a published test vector, never funded),
  base64/base64url equivalence, rejection of bad lengths/garbage, precedence,
  friendbot no-op/fund paths with injected fetch.

### Settlement robustness on ephemeral Render free tier

- Auto-settle defaults now on: **threshold 3** (settle as soon as a full
  batch waits) + **60s sweep** of any remainder. Env:
  `SETTLE_THRESHOLD`, `SETTLE_INTERVAL_MS` (`0` disables either).
- Boot settle (added 2026-12-17, FIX 3): on startup the merchant loads
  the queue, reserves restored pending nullifiers immediately, and settles
  restored proofs before serving new paid requests. Paid `/ask` waits for
  that first attempt (bounded by `BOOT_SETTLE_TIMEOUT_MS`, default 30s,
  then 503 + `Retry-After`, ticket not consumed); unpaid challenges and
  `GET /health` answer during it (`/health` reports
  `settling`/`bootSettling`/`waiting`). If the attempt fails, the reason
  is logged and the proofs stay queued for the 60s sweep — never silently
  dropped. Settlement is single-flight (boot/threshold/sweep/manual join
  one in-flight batch). Tests: `packages/server/test/boot-settle.test.ts`
  (restart-mid-queue, failure, hung-settle 503, empty queue) and
  `apps/merchant-demo/test/boot-health.test.ts`.
- Honest caveat — what boot settle does **not** fix: Render free
  filesystem is ephemeral — the proof queue file
  (`/tmp/merchant-queue.json`) is wiped on restart/redeploy/spin-down, so
  on Render free there is usually nothing to restore and boot settle
  finds an empty queue. Proofs accepted but not yet settled when the
  filesystem is wiped are still lost (the ticket nullifier is *not*
  marked on-chain, so the payer could in principle re-spend elsewhere —
  including being served twice by the restarted merchant, which has no
  record of the reservation; the merchant is paid at most once). With
  threshold 3 + 60s sweep the exposure is at most ~60s of proofs, and
  only if a restart lands exactly then. Earned/batches counters shown in
  the UI also reset with the queue file. Boot settle closes the window
  only where the queue file survives (process restart without a disk
  wipe, local runs, a persistent disk). Removing the Render-free window
  needs the paid option below; for a testnet demo the trade-off is
  documented, not hidden.
- `GET /health` already existed (`{ok, payTo, pool}`); it is the Render
  `healthCheckPath` and the web wake-up ping target.
- Free-tier spin-down: after ~15 min idle Render sleeps the merchant; the
  next request wakes it (seconds to ~a minute). The web app now pings
  `/health` on demo/merchant page load, and while the merchant has never
  answered yet shows an honest "Waking the demo merchant…" note (after
  2.5s pending, or on first failures) instead of an error, retrying via
  the existing 5s poll until it answers (`apps/web/lib/merchant.ts`).

### Keep-alive from Dec 26 + the paid option (FIX 3, Francis's call)

- `.github/workflows/keep-alive.yml` pings
  `GET https://shadowpass-merchant.onrender.com/health` every 10 minutes,
  **date-gated**: scheduled runs before **2026-12-26** exit 0 without
  pinging (saving free instance hours while the wake-up UX is enough);
  from Dec 26 they ping, keeping the merchant awake through judging.
  Manual `workflow_dispatch` runs ping immediately on any date (wake it
  before a demo). Best effort only: Actions cron can be delayed or
  dropped under load, so an occasional spin-down remains possible and the
  web wake-up UX covers it.
- Instance-hours math: Render free includes 750 instance-hours/month per
  workspace. Pinging 24/7 from Dec 26 through ~2 weeks of judging is
  ≈336 h, inside the free allowance **if** no other free service in the
  same Render workspace eats the rest. That assumption is not verifiable
  from this repo: the GovMind backend (`govmind-gg3h.onrender.com`) is a
  separate Render service, and whether it shares this workspace (and its
  750 h) is an account fact only Francis can confirm in the dashboard.
  If the hours run out, Render suspends free services until the next
  month — check the workspace usage before Dec 26.
- Disable after judging: GitHub repo → Actions → "Keep-alive merchant" →
  `...` → Disable workflow (or delete `.github/workflows/keep-alive.yml`).
- **Paid option (not taken; spending is Francis's decision):** Render
  Starter plan (**$7/month**) removes spin-down entirely, and attaching a
  Render Disk (billed per GB/month on top; confirm the current rate in
  the dashboard) with `MERCHANT_QUEUE_FILE` pointed at the disk (e.g.
  `/var/data/merchant-queue.json`) makes the queue survive restarts, at
  which point boot settle above closes the loss window for real. Until
  then the merchant stays on the free plan with the keep-alive + the
  documented ~60s ephemeral-queue window.

### Mobile polish

Recent private spends table no longer clips the Proof column on mobile:
below 640px each spend stacks as a block (`table.spends-table` in
`apps/web/app/globals.css`). (A layout-check screenshot made with a seeded
local spend record was removed in the 2026-12-17 mock-data audit — seeded
records do not belong in the evidence set.)

## Env var table (everything the code reads)

### Merchant (Render)

| Var | Set by | Purpose |
|---|---|---|
| `PORT` | Render | Listen port (binds `0.0.0.0:$PORT`) |
| `MERCHANT_SEED_HEX` | Render `generateValue` | 32-byte seed (base64 as minted; hex also accepted). Never paste/print |
| `MERCHANT_SECRET` | — (unused on Render) | Alternative S... secret; only if not using seed |
| `MERCHANT_ENV_FILE` | — (local only) | Local `.local/merchant.env` path |
| `WEB_ORIGIN` | render.yaml | CORS origin(s), comma-separated: `https://shadowpass.govmind.xyz` |
| `POOL_CONTRACT_ID` | render.yaml | Pool contract ID |
| `STELLAR_RPC_URL` | render.yaml | Soroban RPC (testnet) |
| `STELLAR_HORIZON_URL` | optional | Horizon for funding check (default testnet Horizon) |
| `VK_PATH` | optional | Verification key path (default `circuits/artifacts/verification_key.json`) |
| `MERCHANT_QUEUE_FILE` | render.yaml | `/tmp/merchant-queue.json` (ephemeral, see caveat) |
| `SETTLE_THRESHOLD` | render.yaml | Auto-settle at N waiting proofs (default 3, 0=off) |
| `SETTLE_INTERVAL_MS` | render.yaml | Auto-settle sweep interval (default 60000, 0=off) |
| `BOOT_SETTLE_TIMEOUT_MS` | optional | Max ms a paid request waits for boot settle (default 30000, then 503 + retry hint) |
| `NODE_VERSION` | render.yaml | `22` |

### Web (Vercel, all public `NEXT_PUBLIC_*`)

| Var | Value | Purpose |
|---|---|---|
| `NEXT_PUBLIC_MERCHANT_URL` | Render merchant URL | Demo merchant API base. **Set after Render deploy, then redeploy web** |
| `NEXT_PUBLIC_SITE_URL` | `https://shadowpass.govmind.xyz` | Absolute OG/canonical URLs (`metadataBase`) |
| `NEXT_PUBLIC_POOL_CONTRACT_ID` | pool ID (default in code) | Override only on pool redeploy |
| `NEXT_PUBLIC_TOKEN_CONTRACT_ID` | native SAC (default in code) | Override only on token change |
| `NEXT_PUBLIC_MERCHANT_ADDRESS` | production merchant address | Read-only simulation source; update after Render deploy (see below) |
| `NEXT_PUBLIC_STELLAR_RPC_URL` | testnet RPC (default in code) | Soroban RPC |
| `NEXT_PUBLIC_LEAF_SNAPSHOT_URL` | `/leaves/<poolId>.json` (default in code) | Published leaf snapshot for cold tree sync after RPC event retention (~7 days) ages out early deposits |

Leaf snapshot refresh (added 2026-12-17): `.github/workflows/snapshot-leaves.yml`
runs `npm run snapshot:leaves` daily (03:17 UTC) and on manual dispatch,
committing `apps/web/public/leaves/<poolId>.json` only when leaves changed.
Vercel's git integration deploys on push regardless of author, so the site
picks up each snapshot; if that integration were disconnected, the repo
snapshot still stays current and the next deploy picks it up (the client
only needs events from the snapshot ledger onward, root-verified).

Workflow verification (Round 2 FIX 2, checked 2026-12-17 evening): CI is
green on the latest commit `363bb42` (both jobs,
[run 50126687342](https://github.com/cryptolover10k/shadow-pass/actions/runs/50126687342));
`main` has no branch protection, the snapshot workflow declares
`permissions: contents: write`, and the keep-alive workflow's manual
`workflow_dispatch` runs bypass the Dec 26 date gate (only scheduled runs
are gated). **Proven end to end on 2026-12-17 evening** by manual
dispatch from the Actions tab: "Keep-alive merchant"
([run 50131838358](https://github.com/cryptolover10k/shadow-pass/actions/runs/50131838358))
succeeded and printed "Merchant is awake."; "Snapshot leaves"
([run 50132739778](https://github.com/cryptolover10k/shadow-pass/actions/runs/50132739778),
after a fresh 1-ticket deposit made the snapshot change) succeeded and
`github-actions[bot]` pushed commit `9fb8074` ("chore: daily leaf
snapshot", 472 leaves), which Vercel deployed — the live
`/leaves/<poolId>.json` then served `generatedAt
2026-12-17T19:00:38Z` with 472 leaves. The daily scheduled snapshot
(03:17 UTC) and the Dec 26 keep-alive schedule can therefore be relied
on; the manual fallback remains `npm run snapshot:leaves` + commit.

## Verified locally (exact commands Render/Vercel will run)

Render build + start, from `npm ci` clean state, booted with a throwaway
base64 seed exactly as `generateValue` would mint (seed not printed; the
derived testnet account was friendbot-funded by the boot code):

```bash
npm ci && npm run build
# start: node apps/merchant-demo/dist/index.js   (PORT/WEB_ORIGIN/etc. as render.yaml)
```

Output (2026-12-17):

```
merchant key source: seed
merchant address (payTo): GD4EEU4OHFA4U6BKQSD5QSHVF2IMMLUTE3VBKGPPSR7OV44PHQWY7KPR
[merchant] merchant account GD4EE… not on testnet yet; asking friendbot (attempt 1/3)
[merchant] merchant account GD4EE… funded by friendbot (testnet)
Private Health AI merchant on http://0.0.0.0:40299
  auto-settle: threshold=3 intervalMs=60000
GET /health            -> {"ok":true,"payTo":"GD4EE…","pool":"CBTZOQ…"}
GET /__shadowpass/stats -> {"payTo":"GD4EE…",...,"waiting":0,"payer":"unknown"}
POST /ask (unpaid)     -> HTTP 402
```

Web production build with a dummy merchant URL:

```bash
NEXT_PUBLIC_MERCHANT_URL=https://shadowpass-merchant.example.com npm run web:build
# ✓ 5 static routes; public/circuits/ticket_spend.wasm 1.8MB + .zkey 5.0MB
#   copied by prebuild; served 200 from production server at /circuits/*
```

Tests: root `npm test` **28/28** (21 previous + 7 new config tests),
web unit **4/4**.

## Deploy steps (parent/Francis, in order)

### 1. GitHub repo + push

1. Create public repo `cryptolover10k/shadow-pass` (browser as Francis —
   the Muse GitHub App cannot create/push).
2. Push local `~/workspace/shadow-pass` `main` to it. Before pushing:
   secret scan (`.local/`, `*.secret`, seeds — all gitignored; verify with
   `git status` clean and a grep for `MERCHANT_SEED_HEX=` values).
   Note `circuits/artifacts/*.wasm|*.zkey` are committed on purpose
   (public proving parameters, ~6.8MB).

### 2. Render merchant (blueprint)

1. Render Dashboard → **Blueprints → New Blueprint Instance** → connect
   `cryptolover10k/shadow-pass`. Render reads root `render.yaml` and
   previews one free web service `shadowpass-merchant`.
2. Apply. No env values to paste: `MERCHANT_SEED_HEX` is generated,
   everything else is in the blueprint. (If the service name is taken,
   Render suffixes the URL — note the actual URL.)
3. Watch logs: expect `merchant key source: seed`, a `payTo` address,
   friendbot funding line, then listening. **Record the production
   merchant address** (public) from logs or `GET /health`.
4. Verify: `curl https://<merchant>.onrender.com/health` →
   `{"ok":true,"payTo":"G…","pool":"CBTZOQ…"}` and
   `/__shadowpass/stats` → waiting 0, payer unknown. First hit may take
   ~a minute if it already spun down.

### 3. Vercel web

Project settings (monorepo): **Root Directory `apps/web`**,
`apps/web/vercel.json` already sets install `cd ../.. && npm ci` and
build `cd ../.. && npm run web:build` (build needs the monorepo root:
workspace packages, `deployments/testnet.json`, `circuits/artifacts/`).
Framework preset: Next.js. Output: default (`.next`).

1. Vercel → Add New Project → import `cryptolover10k/shadow-pass` →
   Root Directory `apps/web`.
2. Env vars (Production): `NEXT_PUBLIC_MERCHANT_URL=https://<merchant>.onrender.com`,
   `NEXT_PUBLIC_SITE_URL=https://shadowpass.govmind.xyz`,
   `NEXT_PUBLIC_MERCHANT_ADDRESS=<production payTo from Render logs>`.
3. Deploy. Then **disable SSO/deployment protection** for the project
   (Settings → Deployment Protection → off / only preview), so judges
   are not login-walled — this bit previous projects; verify logged-out.
4. Attach domain `shadowpass.govmind.xyz` (Project → Settings → Domains;
   govmind.xyz DNS is Vercel-managed, so no manual record). Wait for
   Valid Configuration + HTTPS.
5. If `NEXT_PUBLIC_MERCHANT_URL` was set after the first deploy, redeploy
   (NEXT_PUBLIC_* values are baked in at build time).

### 4. Post-deploy updates (new production merchant address)

The production merchant is a **new address** (generated seed), different
from the local merchant `GB2BG4…56GS` in `deployments/testnet.json`.
Implications and exact fixes:

- **Chain screen normal trail:** the 3 direct payments went to the *old*
  local merchant. Copy currently says "to this merchant" — that becomes
  inaccurate. Recommended fix, in order of preference:
  1. After Render deploy, run
     `NORMAL_TRAIL_TO=<production payTo> NORMAL_TRAIL_FORCE=1 npm run normal-trail`
     (env override + force added in this prep; the script otherwise exits
     idempotently). It makes 3 new direct payments to the production
     merchant and overwrites `normalTrail` in `deployments/testnet.json`.
     Commit, push, redeploy web. Copy stays true.
  2. Or, if skipping that, change copy to "to the demo merchant" →
     "to a demo merchant address" and note the production merchant
     differs. Weaker; prefer (1) — it costs 0.03 testnet XLM.
- **Merchant screen / stats / batches:** start at zero on production
  (fresh queue). That's honest; numbers grow as judges use it. The chain
  screen falls back to recorded SDK-E2E batches until production batches
  exist — those paid the old merchant; the "This merchant has settled…"
  line only renders from live stats, so it stays accurate.
- **`NEXT_PUBLIC_MERCHANT_ADDRESS`:** set to production payTo (step 3.2)
  so read-only simulations source from the real merchant.
- Record production merchant address + URLs in `deployments/testnet.json`
  (new `production` section) and README, push.

### 5. Logged-out verification checklist

- [ ] `https://shadowpass.govmind.xyz` loads in a private window (no
      Vercel login), landing shows live pool count
- [ ] `/app` Wallet: create demo wallet (friendbot), buy 10 tickets,
      deposit tx links resolve on stellar.expert
- [ ] `/app/demo`: ask a question — if merchant was asleep, "Waking the
      demo merchant…" shows, then answer + receipt "payer hidden";
      What-the-API-saw panel updates; replay button → `nullifier_reused`
- [ ] `/app/merchant`: waiting ≥1, Settle now → real batch tx, earned
      increases; auto-settle also fires at 3 waiting / 60s sweep
- [ ] `/app/chain`: every row links to a real tx; normal-trail label
      accurate for production merchant (see step 4)
- [ ] Mobile width: spends table stacks, proof visible; sidebar stacks
- [ ] OG image resolves: `https://shadowpass.govmind.xyz/og.png`

### 6. Rollback

- Web: Vercel → Deployments → previous deployment → Promote. Domain
  follows the production deployment.
- Merchant: Render → service → Rollback to previous deploy. Note:
  rollback/restart wipes the ephemeral queue (unsettled proofs lost,
  counters reset) — settle first via `POST /__shadowpass/settle` if
  anything is waiting. The generated seed persists across deploys, so
  the merchant address does **not** change on rollback/redeploy.
- Full teardown: delete Render service + Vercel project + remove domain;
  pool contract and testnet history are unaffected.

## Risks / caveats

- **Render free spin-down** (~15 min idle, wake seconds–~1 min): mitigated
  by web wake ping + honest waking state, and from 2026-12-26 by the
  keep-alive Action (best effort; Actions cron can be delayed/dropped).
  Starter plan ($7/mo) would remove it entirely — Francis's decision,
  not taken.
- **Ephemeral queue**: see settlement caveat above. Threshold + sweep
  bound it to ~60s of proofs; boot settle only helps when the queue file
  survives, which Render free `/tmp` does not. A paid disk removes it.
- **Public settle endpoint**: unauthenticated by design for the demo
  (anyone can trigger settlement; it only pays the merchant). Documented
  in server README; can be disabled via SDK option if Francis prefers.
- **Friendbot dependence** on first boot and for judge demo wallets:
  testnet-only, rate limits possible under load; boot retries, UI surfaces
  failures.
- **RPC event retention** (~7 days): fresh browsers sync the Merkle tree
  from the published leaf snapshot (refreshed daily, root-verified
  client-side) plus newer deposit events, so sync survives the early
  deposits ageing out of RPC. If the daily snapshot job stopped for over
  a week, new wallets could not sync until it resumed.
- **Freighter** still implemented-not-verified against the real extension;
  Francis click-through needed before claiming it.
- Denomination is 0.1 XLM since 2026-12-17 (pool `CDP6VC5I…WUABME`);
  the previous 0.01 XLM pool is recorded under `previousPools`.

## TTL extension + Dec 28 housekeeping (FIX 6)

**TTL extension — done early, 2026-12-17.** Measured via Soroban RPC
`getLedgerEntries` at ledger 6,301,610 (2026-12-17 18:21 UTC): current
pool instance/wasm and previous pool instance expired ~2027-01-16
(~30 days); the spike contract instance/wasm expired ~2026-12-23
(~5.9 days) — before the submission deadline, which would have broken
the linked spike evidence. All five entries (current pool instance,
previous pool instance, spike instance, pool wasm `8547977a…`, spike
wasm `3559c49b…`) were extended by 1,555,200 ledgers (~90 days) and now
live until ledger ~7,856,815–7,856,819, expiry ~2027-03-17 at
5 s/ledger — comfortably past judging. The stellar CLI (30.1.0, at
`~/.local/bin/stellar`) could not connect through this machine's egress
proxy (`client error (Connect)`, the known quirk in findings #69), so
the identical `ExtendFootprintTTL` operation was submitted via
`@stellar/stellar-sdk`, signed by the pool deployer account; the five
transaction hashes are recorded in `deployments/testnet.json`
(`ttlExtensions`). Re-check TTLs if judging slips past February 2027.

**Dec 28 checklist (not done yet — do on 2026-12-28):**

- [ ] Leaf snapshot fresh: confirm the daily snapshot Action ran and
      `/leaves/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME.json`
      covers a recent ledger; run `npm run snapshot:leaves` manually if stale.
- [ ] Cold incognito visit (logged out, no Freighter): create demo
      wallet → buy tickets → ask a question → settle; confirm the
      merchant answers without a cold-start stall (keep-alive runs from
      2026-12-26) and the pool count renders server-side.
- [ ] Final scenario rerun against production: `npm run test:50`
      (51 scenarios; filenames keep "50" for link stability), then
      update README numbers and the dated screenshots from the new run.
- [ ] Demo video recorded and linked from the README top section
      (script: docs/demo-video-script.md).
- [ ] DoraHacks submission under team name **GovMind** (consistent with
      README, site footer and govmind.xyz), submitted by 18:00 Lagos on
      2026-12-29 (deadline 20:00 UTC).
