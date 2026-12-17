# Everything I learned building ShadowPass

**Date:** 2026-12-17 · **Author:** Christian John (team GovMind) · Living document — I will update it at the final redeploy/seed before submission.

I built ShadowPass for Stellar Hacks: Full Orbit: anonymous pay-per-request for AI agents and APIs on Stellar testnet. You deposit into a pool and get fixed-value tickets (Poseidon commitments in a Merkle tree); an API's `402` is paid with a Groth16 proof that you own an unspent ticket, plus a nullifier; the API verifies off-chain in milliseconds and settles proofs in batches on-chain. Live demo: https://shadowpass.govmind.xyz · pool [`CDP6VC5I…WUABME`](https://stellar.expert/explorer/testnet/contract/CDP6VC5IKUSUZHBKZRSDS6LXIXQDM666ZANUHINW2CMBJUWCODWUABME) (0.1 XLM/ticket since 2026-12-17; previous 0.01 XLM pool `CBTZOQ3X…3EY2` in the dated findings below) · testnet only, not audited, no real funds.

This document collects **100 findings** from the build: what my brief got wrong, what the measurements actually said, where the design bent, and what I would do differently. Every number is measured and links to the phase report or transaction that backs it. Where something is unverified, it says so.

## Contents

1. [Brief assumptions that were wrong or stale](#1-brief-assumptions-that-were-wrong-or-stale)
2. [ZK circuit and trusted setup](#2-zk-circuit-and-trusted-setup)
3. [Soroban, BN254 and Poseidon](#3-soroban-bn254-and-poseidon)
4. [Encoding and cross-language parity](#4-encoding-and-cross-language-parity)
5. [The `shadow-pass` x402 scheme](#5-the-shadow-pass-x402-scheme)
6. [Client and server SDKs](#6-client-and-server-sdks)
7. [Web app](#7-web-app)
8. [Deployment and hosting](#8-deployment-and-hosting)
9. [Economics](#9-economics)
10. [Privacy and security limits](#10-privacy-and-security-limits)
11. [Testing and honesty](#11-testing-and-honesty)
12. [What I would do differently / production path](#12-what-i-would-do-differently--production-path)
13. [Timeline](#timeline)
14. [Evidence index](#evidence-index)

## 1. Brief assumptions that were wrong or stale

1. **Stellar testnet was already on protocol 30, not 25/26.** RPC `getNetwork` returned `"protocolVersion":30`, so I used soroban-sdk 30.0.0, stellar CLI 30.1.0 and the `wasm32v1-none` target. Lesson: verify the network version before writing a line of contract code ([spike report](spike-report.md)).
2. **Contracts must be built with `stellar contract build`.** Plain `cargo build` is rejected by soroban-sdk ≥28. This is a hard toolchain gate, not a preference.
3. **x402 is v2 now, with different headers than the brief assumed.** The challenge rides base64-encoded in `PAYMENT-REQUIRED`, payment in `PAYMENT-SIGNATURE`, result in `PAYMENT-RESPONSE`; the amount field is `amount` in atomic units (v1: `maxAmountRequired`), the payload echoes the chosen requirement as `accepted`, and networks are CAIP-2 (`stellar:testnet`). I support v2 first and legacy `X-PAYMENT` as a fallback ([SDK report](sdk-report.md)).
4. **There is no programmatic testnet USDC drip for Stellar.** Circle's faucet is a manual, reCAPTCHA-gated web UI, and Circle's API faucet does not support Stellar at all. So the pool runs on native XLM (0.01 XLM/ticket); USDC is constructor config only, and claiming it is a manual step I documented rather than faked ([pool report](pool-report.md)).
5. **Stellar USDC has 7 decimals, not 6.** A 0.01 USDC ticket would be 100,000 atomic units — the same denomination number as 0.01 XLM in stroops, which makes the constructor swap clean.
6. **The mockups' 1¢/10¢/$1 denomination pills were unbuyable fiction.** Only one fixed-denomination pool exists, so the UI shows the single real 0.01 XLM pill plus an explanation. Showing denominations nobody can buy would be mock data ([web report](web-report.md)).
7. **`init` became a constructor.** The brief's separate init step is one-time-by-construction instead — one less footgun (nobody can re-initialise a live pool).
8. **snarkjs 0.8.0 changed an API I relied on.** `powersOfTau.newAccumulator` takes a curve object (`snarkjs.curves.getCurveFromName("bn128")`), not the string `"bn128"`. Pin and verify proving-stack versions before the ceremony, not during it.

## 2. ZK circuit and trusted setup

9. **Depth 20 was affordable; I did not need to drop to 16.** `ticket_spend` (depth-20 Merkle membership + nullifier + merchant/request binding) is 5,388 non-linear constraints with 4 public / 42 private inputs and proves in ~2.2s in Node on a throttled 1.5-CPU VM. A million-ticket anonymity set costs seconds, not minutes ([spike report](spike-report.md)).
10. **Browser proving is genuinely usable.** In headless Chromium the same proof took 2.2–3.0s; on the live site a judge-flow proof took 4.9s including sync. "Making your proof…" with an elapsed timer is honest UX for that wait.
11. **Four public inputs is the right binding surface.** `root`, `nullifierHash`, `merchantHash`, `requestHash` — the proof is bound to one pool state, one ticket, one merchant and one exact request, and nothing else leaks. Every extra public input also costs on-chain `g1_mul`+`g1_add` work at settlement.
12. **The public Hermez Powers of Tau file moved.** The old S3 URL returns 403; the working source is circom.info (the URL in the iden3/snarkjs README). I verified blake2b-512 against the hash published in the snarkjs README and ran `powersOfTau.verify` (true, 3m37s) before trusting it ([pool report](pool-report.md)).
13. **Power 14 is plenty.** ptau14 supports 16,384 constraints against my 5,388. Phase 1 is the public Hermez file (54 contributions + beacon); phase 2 is one contribution by me, disclosed in `circuits/artifacts/setup.json`. Production needs a real multi-party ceremony — I say so everywhere.
14. **A locally generated setup is fine for a spike and nothing more.** My Phase 1 spike generated its own ptau (546s on the throttled VM) purely to answer go/no-go; the deployed pool's VK comes from the public file. The spike setup was replaced, and the README says so.
15. **Proving parameters are public and large.** zkey 5.0MB + wasm 1.8MB are committed in `circuits/artifacts/` on purpose — the web app needs them, and they are public parameters, not secrets. First proof in a fresh browser downloads ~7MB; the assets are lazy-loaded, never bundled into the landing page.
16. **Re-running setup must be a no-op by default.** A fresh phase 2 changes the verification key and would orphan the deployed pool, so `scripts/setup-circuits.mjs` refuses to redo it without `--force`.

## 3. Soroban, BN254 and Poseidon

17. **BN254 verification on Soroban works today.** CAP-0074 host functions (`env.crypto().bn254()`, `g1_add`, `g1_mul`, `pairing_check`) verified a real Groth16 proof on testnet, returning `true` in tx [`0be14225…`](https://stellar.expert/explorer/testnet/tx/0be1422583c550b81002083da8b5ed7ff4b2d79682e374396088c603abb31348); a tampered public input returned `false`. The spike was a clean GO on day one ([spike report](spike-report.md)).
18. **CAP-0075 Poseidon host functions are permutation primitives, not a hash.** The ready-made hash is Stellar's separate `soroban-poseidon` crate; its `poseidon_hash::<3, Bn254Fr>` matches circomlib/circomlibjs exactly, proven by shared vectors reproduced on-chain.
19. **G2 encoding requires swapping snarkjs coordinate pairs.** Soroban/Ethereum order is `be(c1)||be(c0)` per coordinate; snarkjs emits `[[x_c0,x_c1],[y_c0,y_c1]]`. Get this wrong and every proof fails verification for no visible reason.
20. **One on-chain proof verification costs ~27.6M CPU instructions.** Measured from the spike tx envelope (1 public input, fee 10,530 stroops). Against the 100M per-transaction instruction cap that means **at most 3 proofs per settlement transaction** — the single most consequential number in the design.
21. **The 4-public-input pool proof costs more, and batch-of-3 still settles.** `redeem_batch` ×1 simulated at 37.0M instructions (fee 87,179 stroops); ×3 simulated at 101.7M resource instructions and settled successfully (fee 239,591 stroops, tx [`dd66db7e…`](https://stellar.expert/explorer/testnet/tx/dd66db7ede2e089e80525ddab3356c728c5bb519f5406f498423c28ef41d8734)). I kept the cap at 3, conservative.
22. **Naive Tornado-style Merkle insertion blows the instruction budget.** One Poseidon hash costs ~1.1M instructions (reusing one `PoseidonSponge`); 20 hashes per leaf meant 45.9M instructions for a single leaf and 20 leaves exceeded the cap. The fix is a frontier batch insert that pairs leaves level-by-level and merges with the stored frontier ([pool report](pool-report.md)).
23. **`poseidon_hash` per call reloads 204 round-constant U256s.** That costs ~2.16M instructions per hash versus ~1.1M when reusing a sponge. In Soroban ZK work, parameter loading is a first-order cost, not overhead.
24. **A hand-rolled Poseidon over host field arithmetic is 28× more expensive** than the permutation host function (outputs matched; I benchmarked it and deleted the bench contract). Use the host function.
25. **Deposit cap is 32 tickets per transaction.** A 32-leaf frontier insert simulates at 60.4M instructions and fits; clients chunk larger buys (100 tickets = 32+32+32+4, verified in scenarios #4–#5 of the [50-test report](test-report-50.md)).
26. **Nullifier TTL extension is unaffordable at this denomination.** Extending each nullifier entry to 30 days cost ~274k stroops of rent per redeem — dwarfing the 100k-stroop ticket. I removed it: entries get the network minimum TTL (~7 days), then archive rather than delete, and simulation auto-restores on access (Protocol 23+), so double-spend protection holds and the settler pays restore rent for old nullifiers.
27. **A 64-entry roots ring buffer is the right freshness window.** Proofs against recent roots verify; a root evicted after 64 further deposits is rejected (tested). Clients must sync before proving, and the server rejects unknown roots before serving.
28. **Typed contract errors make failure modes legible.** Double-spend returns `Error(Contract, #12)` (`NullifierAlreadySpent`), out-of-field public inputs (≥ BN254 scalar modulus) are rejected with a typed error, and deposit amount is derived (`len × denomination`) so an amount mismatch cannot even be expressed — underfunding and missing auth are the only deposit failure modes, both tested. Two earlier pool deployments were abandoned during cost measurement (naive insert, then nullifier-TTL rent) before seeding the final contract; only the final one is recorded in `deployments/testnet.json`.

## 4. Encoding and cross-language parity

29. **Domain-separation constants keep Poseidon uses apart.** `commitment = Poseidon(k, s)`, `nullifierHash = Poseidon(k, 1)`, `merchantHash = Poseidon(Poseidon(hi, lo), 2)`, `requestHash = Poseidon(Poseidon(hi, lo), 3)`. Constants 1/2/3 mean a value from one context can never be replayed as another ([pool report](pool-report.md)).
30. **Addresses hash as two 16-byte halves.** `hi`/`lo` are the big-endian halves of the 32-byte strkey payload (ed25519 pubkey for G…, contract hash for C…), so both account and contract merchants work with one encoding.
31. **The contract recomputes `merchantHash` from the merchant `Address` itself.** It is never caller-supplied in `redeem_batch`, so a proof made for merchant A cannot be redeemed by merchant B — tested both ways (A's proof rejected for B, B's own proof accepted).
32. **The request hash binds method, path and body exactly.** `requestHash = Poseidon(Poseidon(hi, lo), 3)` over `sha256(UPPER(method) || 0x0a || path || 0x0a || body)`. A proof replayed with a tampered body fails as `request_hash_mismatch` before any answer is served.
33. **Shared test vectors are what make JS == Circom == Rust trustworthy.** `Poseidon(1,2) = 7853200120776062878684798364095072458815029376092732009249414926327459813530` is reproduced by circomlibjs, the circuit and the contract; encoding vectors in `test-vectors/encoding.json` are asserted in Rust tests, JS tests, and against the deployed contract's `merchant_hash` view. The local JS Merkle root matched the contract root exactly after 340 leaves, and again at 1,095 leaves in the 50-test run.

## 5. The `shadow-pass` x402 scheme

34. **A custom scheme can remove the payer entirely.** Standard x402 `exact` settles as a public transfer from the payer's wallet. My `shadow-pass` payload is a Groth16 proof + public inputs (`root`, `nullifierHash`, `requestHash`) instead of a signed transaction — there is no payer address anywhere in the payment ([SDK report](sdk-report.md)).
35. **Deferred settlement changes the receipt.** Because proofs settle in batches later, `PAYMENT-RESPONSE` reports `{ticketAccepted: true, settlement: "pending", proofHash}` instead of a settlement tx hash; batch txs surface via `/__shadowpass/batches`. Clients must treat "accepted" and "settled" as different states.
36. **`extra` is how the client finds the right tree.** The 402 carries `{pool, denomination, depth, assetDecimals}` so any client can sync the correct Merkle tree without out-of-band config. `maxAmountRequired` is emitted alongside `amount` for v1 readers, and the 402 JSON body repeats the header object for legacy clients and debugging.
37. **Legacy header support is cheap insurance.** The server accepts both `PAYMENT-SIGNATURE` and legacy `X-PAYMENT`; the client can send the legacy header with `{legacyHeader: true}` (scenario #22). The client parses the v2 header first and falls back to a v1 JSON body.
38. **Browsers preflight paid requests, and CORS must expose the payment headers.** A POST carrying `PAYMENT-SIGNATURE` triggers `OPTIONS`; the merchant answers it and exposes `PAYMENT-REQUIRED`/`PAYMENT-RESPONSE`, with a configurable origin (`WEB_ORIGIN`). Without the expose-headers list the browser hides the receipt from your own JavaScript.
39. **Behind a proxy, your 402 will advertise `http://` unless you handle forwarded proto.** On Render the merchant's `resource.url` initially said `http://shadowpass-merchant.onrender.com/ask`. Trust-proxy + `x-forwarded-proto` handling fixed it; scenario #31 verifies the https URL in production.
40. **Rejection reasons should be machine-readable and distinct.** `nullifier_reused`, `request_hash_mismatch`, `invalid_proof`, `unknown_root`, `malformed_payment`, `payment_terms_mismatch` — each is a separate, tested 402 (scenarios #17–#21, #27). A client that can tell "ticket burned" from "sync your tree" can recover instead of failing.

## 6. Client and server SDKs

41. **Persist tickets as `pending` before broadcasting the deposit.** Persisting only after confirmation loses paid-for tickets if the process dies between confirmation and the write. My client writes first, flips to `unspent` after confirmation, and reconciles leaf indices on tree sync. Symmetrically, the server persists an accepted proof to its queue before serving the response ([SDK report](sdk-report.md)).
42. **RPC event retention is ~7 days, and that bounds tree sync.** Measured `ledgerRetentionWindow = 120960` ledgers. A cold sync of the 340-leaf pool took ~4.2s (root matched exactly); a cached resync ~0.4s. Leaves are cached in the ticket store, so a client that syncs once only fetches new events afterwards.
43. **Aged-out pools must fail loudly, not prove against a partial tree.** A cold client arriving after early deposits aged out of retention needs `knownLeaves`/`startLedger`; otherwise sync throws `TreeSyncError`. Proving against a partial tree would produce proofs the contract rejects — or worse, confusion about why.
44. **`getEvents` pagination advances by cursor even on empty pages.** Each call scans a bounded range (~10k ledgers) and returns an advancing cursor; sync pages until the cursor stops moving. Assuming "empty page = done" truncates the tree.
45. **Concurrent `fetch()` calls could pick the same ticket.** Found in the 2026-12-17 audit: parallel pays from one wallet raced on ticket selection. Fixed with in-process ticket reservation; scenario #23 proves 3 parallel pays use 3 distinct nullifiers.
46. **Mark a ticket spent only on merchant acceptance — but burn it on `nullifier_reused`.** If the merchant says the nullifier is already spent, the local copy is worthless and must be marked spent locally, or the client retries a dead ticket forever. The web ask flow retries with the next ticket (up to 3) in exactly this case.
47. **The server needs a local pending-nullifier reservation, not just on-chain checks.** Between acceptance and settlement the nullifier is not yet on-chain, so the middleware reserves it in a pending/in-flight set; a replay in that window is rejected and counted (`reusedBlocked`) before any answer is served.
48. **Atomic batch failure needs bad-item isolation.** `redeem_batch` is all-or-nothing: one bad proof fails the batch and nothing is marked or paid (good proofs still redeem after — tested). The settler simulates to isolate and drop the bad item instead of retrying a poisoned batch forever.
49. **Auto-settle defaults bound the ephemeral-host loss window.** Threshold 3 (settle as soon as a full batch waits) + 60s sweep means at most ~60s of accepted-but-unsettled proofs are exposed if the host restarts. Both are env-tunable; `0` disables.
50. **Minimal dependencies kept the SDK honest.** Express 4, `@stellar/stellar-sdk` 17.5, snarkjs, circomlibjs; tests on `node:test` via tsx rather than another framework. One quirk: the suite needs `--test-force-exit` because snarkjs's worker pool keeps the event loop alive after proving. Ticket stores are file (mode 600) or in-memory; backup export/import carries integrity checks, and a tampered backup is rejected (scenario #8).

## 7. Web app

51. **A judge with nothing installed is the design constraint that matters.** The Wallet generates a testnet demo wallet in the browser and friendbot-funds it (created+funded in 4,899ms in headless verification), buys tickets with a real deposit, and proves in-browser. No extension, no faucet visit, no sign-in ([web report](web-report.md)).
52. **Plaintext localStorage is the honest choice for a testnet demo wallet.** The demo secret and ticket store live in `localStorage` (labelled testnet-only in the UI, with export/import backup and a losing-it-is-losing-it warning). Encrypting with a browser-held key would be theatre, so I don't pretend.
53. **Freighter is implemented, not verified.** Via `@stellar/freighter-api` 6.0.1, API verified against the published package, implementing the same `TransactionSigner` interface as the demo signer, with network-mismatch rejection and graceful "(not detected)" degradation. It has not been clicked through against the real extension, so I do not claim it works until that happens.
54. **Stale browser state produces already-spent tickets.** Repeat verification runs restored a ticket that was spent on-chain; the merchant correctly rejected it (`nullifier_reused`), the SDK marked it spent locally, and the ask flow now retries with the next ticket. Local state is a cache, never the truth.
55. **A false empty state is worse than a loading state.** The Live demo briefly showed "You have no unspent tickets" before wallet sync completed. Fixed with an explicit tickets-loaded state; the same principle applies to the pool count, which shows "…" while loading rather than a made-up number.
56. **Mobile tables clip silently.** The Recent private spends table clipped its proof column, and later the Merchant settlement table/code block overflowed at ~540px. Both fixed with stacking responsive CSS; touch targets ≥44px, labels/focus states/aria-live on chat and status regions.
57. **Lazy-load the proving stack or the landing page pays for it.** SDK code (snarkjs/circomlibjs/stellar-sdk) loads via dynamic `import()` only; the landing ships none of it. Largest JS chunk is 1.6MB (snarkjs, lazy); proving params are fetched on first proof, never bundled.
58. **Webpack, not Turbopack, for snarkjs in Next.js.** `next build --webpack` with fallbacks for Node builtins snarkjs references (`fs/path/net/tls/...`) and `Buffer`/`process` providers. One expected warning: snarkjs `web-worker` critical-dependency expression.
59. **Design deviations must be argued, not hidden.** Single real denomination instead of mockup pills; extra wallet/backup cards because the mockup assumed a connected wallet; a replay bonus card; an honest-label paragraph on the chain screen; request counts that include unpaid 402 probes because that is the merchant's real counter semantics. Icons/OG image are rendered from the supplied SVG mark — no generated imagery.

## 8. Deployment and hosting

60. **Render's `generateValue` mints base64, not hex.** A hex-only seed parser would have crashed the first merchant deploy. The parser accepts 64 hex chars or base64/base64url of 32 bytes, derives the keypair via `Keypair.fromRawEd25519Seed`, and the seed is generated by Render and never pasted, printed or seen by anyone ([deploy report](deploy-report.md)).
61. **A seed-derived merchant can fund itself.** On boot, if the account does not exist on testnet, the merchant friendbot-funds itself (Horizon check → friendbot → poll, retries, race-safe, idempotent). If funding cannot be confirmed it still serves `/health`/stats and logs a loud warning; funding retries next boot. Native XLM needs no trustline.
62. **Free-tier sleep is a user-facing feature you must design for.** Render free spins down after ~15 min idle; a cold `/health` measured **46.9s** on 2026-12-17 (0.76s warm). The web app pings the merchant on demo/merchant page load and shows an honest "Waking the demo merchant…" state instead of an error. A further wake-up fix was prepared in another working session and was uncommitted at the time of writing — status stated accurately rather than claimed as shipped.
63. **Ephemeral filesystems reset your counters and your queue.** On Render free, the proof queue file is wiped on restart/redeploy/spin-down: accepted-but-unsettled proofs in that window are lost (the nullifier is not marked on-chain, so the payer could re-spend elsewhere; the merchant simply never gets paid for that one), and earned/batches counters reset. I observed exactly this after a push restarted the merchant — stats returned to zero while settled batches remained on-chain permanently. Auto-settle (finding 49) bounds the exposure; a persistent disk or VPS removes it.
64. **A clean checkout is the only honest build test.** The first Vercel production build failed (`Module not found: Can't resolve '@shadowpass/client'`) because `web:build` assumed the client SDK's `dist/` already existed locally. Fix: build the client first (`tsc -b packages/client --force` — incremental `tsc -b` alone thinks it is up to date even if `dist/` was deleted). Local success with stale build artifacts proves nothing.
65. **Monorepo web deploys need the whole repo.** Vercel Root Directory is `apps/web`, but install/build run from the repo root (`cd ../.. && npm ci` / `npm run web:build`) because the app imports workspace packages, `deployments/testnet.json` and `circuits/artifacts/`.
66. **`NEXT_PUBLIC_*` values are baked in at build time.** Set the merchant URL/address before deploying, or redeploy after setting them. The production merchant is a new address (generated seed), so the chain screen's normal-trail payments had to be re-made to the production merchant (`NORMAL_TRAIL_TO=… NORMAL_TRAIL_FORCE=1`) or the "to this merchant" copy would have become false.
67. **Disable deployment protection or judges hit a login wall.** Vercel SSO/deployment protection was turned off for the project and the live site verified logged-out (all five routes 200, no sign-in, no Freighter prompt). The custom domain `shadowpass.govmind.xyz` attached cleanly because the parent domain's DNS is Vercel-managed.
68. **The Muse GitHub App cannot create or push to my repos (403).** Repo creation was done in the browser as me; pushes go through an SSH key added to my account, clearly titled and removable in Settings → SSH keys. Tooling limits shape the workflow; name them instead of working around them silently.
69. **SSH to GitHub needed port 443 through the egress proxy.** Direct port 22 was reset by the proxy; `ssh.github.com:443` via an HTTP CONNECT relay (credentials from environment, never printed or committed) works. This is a build-VM quirk, not a product issue — a normal machine needs none of it. The same proxy broke the stellar CLI's direct RPC/friendbot and Chromium's tunnel; local forwarders/relays bridged each case.
70. **Rollback has a settlement caveat.** Web rollback is a Vercel promote; merchant rollback/restart wipes the ephemeral queue, so settle first if anything is waiting. The generated seed persists across deploys, so the merchant address does not change on rollback/redeploy.

## 9. Economics

> **Update 2026-12-17:** I raised tickets from 0.01 to **0.1 XLM** (new pool
> `CDP6VC5I…WUABME`, seeded 240 tickets from 12 accounts; previous pool and
> its evidence recorded in `deployments/testnet.json` `previousPools`).
> Settlement fee per proof is still ~0.008–0.01 XLM, so it is now roughly
> 8–10% of a ticket instead of nearly all of it. Tickets in the previous
> pool are not accepted by the current merchant (testnet; buy fresh). The
> findings below are the dated 0.01 XLM measurements that motivated this.

71. **Settlement fees nearly eat a 0.01 XLM ticket.** Per-proof settlement cost is ~80k stroops (0.008 XLM) against a 100k-stroop ticket — mostly nullifier-entry rent plus BN254 pairing resource fees. Measured: batch of 1 fee 87,179–93,552 stroops; batch of 3 fee 239,591–256,991 stroops. A 3-ticket batch earns 0.03 XLM and pays ~0.024 XLM in fees ([pool report](pool-report.md), [50-test report](test-report-50.md)).
72. **Batching barely helps per-proof.** Each proof still pays its own pairing verification and its own nullifier entry; batch-of-3 amortises only the fixed transaction costs. The 3-proof cap (finding 20) also limits how much amortisation is available.
73. **Deposit fees are comparatively kind.** Seed deposits cost ≈112k stroops per 20 tickets after the first; buying 10 tickets cost 103,112 stroops in fees; 100 tickets cost 469,591 stroops total across 4 chunk transactions. The expensive side of this system is redemption, not deposit.
74. **Denomination is an economic dial, not just a price.** Staying at 0.01 XLM keeps the "one-cent-style ticket" story but leaves fees proportionally huge; 0.1 XLM makes fees ~8% instead of ~80%; 0.01 USDC tickets would make the XLM-denominated fee a small fraction of ticket value, but that comparison depends on the XLM price and must be stated carefully. All three are constructor/config changes, not code changes — the decision is still open for the final redeploy.
75. **WASM upload rent is a real deploy cost.** Uploading the 22,674-byte spike verifier cost 65,501,877 stroops in rent; the deploy itself was 382,653 stroops. Budget for contract storage rent when planning redeploys, especially a fresh final pool.

## 10. Privacy and security limits

76. **Anonymity is only as strong as the unspent set.** Privacy equals the number of unspent tickets in the pool. On testnet I seed deposits (240 seed tickets from 12 accounts, plus real buys — 1,095 deposits / 114 redeemed at the 50-test run) and the UI shows the live count rather than a flattering static number.
77. **Seed tickets are unspendable by design, and disclosed.** Seed secrets were discarded after deposit, so those tickets can never be spent; they exist purely as anonymity-set cover. Hiding that would inflate the apparent set.
78. **Timing correlation is real.** Depositing and spending a minute later can be linked by timing even though the proof reveals nothing. The app tells users to buy ahead; the cryptography cannot fix behaviour.
79. **Fixed denominations are a privacy requirement.** Mixed amounts would leak which deposit a spend came from. One denomination per pool; multiple pools if multiple prices are ever needed.
80. **The settlement race pays only the first settler.** A ticket shown to two merchants before settlement pays whoever settles first; the second merchant served for free. Acceptable for 0.01 XLM tickets with frequent settlement; it is the core trade-off of deferred settlement and is stated in the UI and README.
81. **ShadowPass hides who paid, not your IP address.** Network-level privacy needs Tor or a VPN. The merchant learns a valid proof arrived; it does not learn which ticket, which wallet, or whether the same person paid before (`payer: "unknown"` in stats, verified with interleaved wallets in scenario #24).
82. **The public settle endpoint is a deliberate demo trade-off.** `POST /__shadowpass/settle` is unauthenticated so judges can click "Settle now"; it only pays the merchant, so the harm surface is small, but it is documented and can be disabled via SDK option. Production merchants should authenticate it.
83. **Not audited, testnet only, trusted setup by me.** Those three facts appear in the README, the site and this document. The demo API's answers are canned keyword-matched text with a disclaimer on every response — not medical advice, and never presented as a real AI.

## 11. Testing and honesty

84. **50 scenarios with 16 generated wallets passed 50/50.** Wallet & tickets 12/12, payments 20/20, settlement & chain 8/8, crypto & vectors 5/5, production smoke 5/5 — against the live pool, with production touched only by labelled scenarios. Proving: n=33, min 2,098ms / median 2,405ms / max 7,133ms. Rerunnable with `npm run test:50`; machine-readable results in [`test-50-results.json`](test-50-results.json) ([report](test-report-50.md)).
85. **The mock-data audit found real drift.** A chain-screen fallback substituting recorded batches with hard-coded count/amount, recorded txs reading as current state, a duplicated suggested-questions fallback list, a stale local merchant address in web config, `api.example` placeholders, a seeded local-spend screenshot, and stale README numbers. All removed, replaced with honest empty states, or date-labelled. Verified clean: every wallet/merchant/demo number comes from contract stats, merchant stats, or the browser ticket store.
86. **Recorded is not live, and must be labelled with dates.** Real-but-static transactions on the landing/chain screens now say "recorded … 2026-12-16"; screenshots are caption-dated captures, not current state. A screenshot with old numbers presented as now is mock data with extra steps.
87. **The normal-trail column is not an x402 facilitator trail.** It is 3 real direct SAC payments of 0.01 XLM from one demo wallet to the merchant, made for contrast, with an honest-label paragraph in the UI saying exactly that. The standard x402 exact scheme settles as a public transfer; I did not fake facilitator transactions to prove the point.
88. **Cold verification undermines a "milliseconds" claim.** The first production proof check took 4,994ms on Render versus 13–25ms warm locally. Fix: verifier warm-up on boot plus verification parallel with RPC checks. Measured after: fresh-process dummy verify 774ms cold vs 16ms warm; first real verify 27ms; merchant-reported verify 27–78ms in the 50-test run. Warm up before the first judge, not during their request.
89. **Harness bugs masquerade as product bugs.** During the 50-test development, failures came from stale ticket-store reuse across runs and a manually-settled ticket being picked again — harness issues, fixed and rerun to a clean 50/50. Report the distinction; do not fudge either way.
90. **Existing suites are separate from scenario counts.** Root `npm test` 28/28, web unit 4/4, pool cargo tests 17/17 (real Groth16 proofs from deterministic labelled test tickets), spike tests 4/4. I do not pad the 50 with unit tests or vice versa.
91. **Live judge-flow verification catches what local tests cannot.** Logged-out, no Freighter: demo wallet created, 10 tickets bought (pool 347 → 357 unspent), question answered with payer hidden, replay rejected `nullifier_reused`, proof auto-settled before the Merchant screen. It also surfaced the cold-verifier, mobile-clipping and false-empty-state issues above — production is a test environment too.

## 12. What I would do differently / production path

92. **Run a proper multi-party trusted-setup ceremony.** Public Hermez phase 1 plus my single phase-2 contribution is disclosed hackathon practice, not production practice.
93. **Move to USDC or a larger denomination before real money.** The fee economics (finding 71) only work when the ticket is worth much more than ~0.008 XLM of settlement cost. USDC needs the manual faucet claim and merchant trustlines; both are documented.
94. **Give the merchant a persistent queue.** A paid disk or VPS removes the ephemeral-queue loss window and counter resets entirely (finding 63). Auto-settle is a mitigation, not a solution.
95. **Aggregate proofs per batch.** One aggregated/recursive proof for many tickets would attack both the 3-per-transaction cap and the per-proof pairing cost — the two numbers that dominate settlement economics.
96. **Consider MPP payment channels for merchant payout.** Batch settlement to a channel could cut per-batch on-chain cost further; it is a stretch item after the core submission path is safe.
97. **Time the final redeploy against RPC retention.** Deposit events age out after ~7 days (finding 42), so a fresh pool deploy + seed shortly before judging (planned 2026-12-28) resets the sync window and gives judges a fresh anonymity set. Redeploying changes pool ID, merchant config, normal trail, screenshots and README numbers — all of which must move together.
98. **Get an audit and verify Freighter before claiming either.** The contract and circuit are unaudited, and the Freighter path is implemented-not-verified (finding 53). Both claims wait for evidence.
99. **A published leaf snapshot removes the retention deadline.** Findings 42/43/97 assumed a fresh pool deploy before judging because deposit events age out of RPC after ~7 days — the Dec 17 pool would have stopped syncing for new wallets around Dec 24, mid-judging. Instead, deposit leaves (public commitments) are now published at `/leaves/<poolId>.json`, refreshed daily by a GitHub Action (`npm run snapshot:leaves`, merging with the previous snapshot and gap-checking against contract stats), and the client root-verifies the snapshot against `latest_root`/`is_known_root` before trusting it, so a wrong snapshot can break sync but never fake a proof. Proven by scenario #51 (fresh wallet, events older than the snapshot ignored, production ask accepted) in the 51/51 rerun on 2026-12-17; the harness/report filenames keep "50" for link stability, counts inside are current.

100. **The root history is a settlement deadline in disguise.** The pool keeps only the last `ROOTS_HISTORY = 64` Merkle roots, pushing one root per deposit transaction and evicting the oldest (`contracts/pool/src/lib.rs`). `redeem_batch` rejects any proof whose root is no longer in that window with `UnknownRoot` (error #11), so a proof queued while 64 more deposit transactions land becomes permanently unredeemable — the merchant already served the request and simply never gets paid for that ticket (the ticket itself is not marked spent, so the payer could spend it again elsewhere). With the demo merchant settling at 3 proofs or every 60s this needs extreme deposit load to bite on testnet, which is why I documented it instead of redeploying the contract this close to the deadline. The production fix is a larger history (256–1024 roots; each root is 32 bytes of instance storage) and/or merchants settling faster under load, ideally with the queue age bounded well inside the window. Stated in the README's Honest limits and on the landing page.

## Timeline

| Date | Milestone |
|---|---|
| 2026-12-16 | Phase 1 spike GO: Groth16/BN254 proof verified on testnet; Poseidon parity JS == Circom == Rust; depth 20 kept |
| 2026-12-16 | Phase 2 pool live + seeded (240 tickets, 12 accounts); deposit/prove/redeem ×1 and ×3; double-spend rejected |
| 2026-12-16 | Phase 3 client/server SDKs, demo merchant, CLI agent; 6 paid questions, replay rejected, 2 settlement batches |
| 2026-12-16 | Phase 4 web app (landing + 4 screens) verified locally in headless Chromium against the real pool |
| 2026-12-17 | Public deploy: GitHub repo, merchant on Render, web on Vercel at shadowpass.govmind.xyz; logged-out judge flow verified |
| 2026-12-17 | Mock-data audit + 50-scenario test run (50/50, 16 generated wallets); verifier warm-up and other fixes pushed |
| 2026-12-17 | This findings document |
| 2026-12-17 | Leaf snapshot + daily refresh Action; harness grown to 51 scenarios, rerun 51/51 on the 0.1 XLM pool (scenario #51 = aged-out-window snapshot sync) |
| Planned 2026-12-28 | Final fresh redeploy + seed, README/video finalisation |
| 2026-12-29 21:00 Lagos | Stellar Hacks: Full Orbit deadline (internal submit-by 18:00 Lagos) |

## Evidence index

- [Spike report](spike-report.md) — go/no-go, versions, per-proof on-chain cost
- [Pool report](pool-report.md) — trusted setup, encoding spec, frontier insert, token decision, seed + e2e
- [SDK report](sdk-report.md) — x402 v2 deviations, tree sync/retention, crash-safety, testnet e2e
- [Web report](web-report.md) — screens, wallet model, browser proving, design deviations, screenshots
- [Deploy report](deploy-report.md) — Render/Vercel topology, seed handling, ephemeral caveats, rollback
- [51-scenario test report](test-report-50.md) + [machine-readable results](test-50-results.json) — mock-data audit and all 51 scenarios (filenames keep "50" for link stability)
- [`deployments/testnet.json`](../deployments/testnet.json) — contract IDs, seed/e2e/normal-trail/production records
- README — status, honest limits, test-report summary
