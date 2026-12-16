/**
 * Headless end-to-end verification of the web app against the real
 * testnet pool + local demo merchant. No mocks: it creates a demo wallet
 * in the browser, friendbot-funds it, buys tickets with a real deposit,
 * asks a question (real Groth16 proof in Chromium), replays the payment
 * (must be rejected), settles on the Merchant screen (real redeem_batch),
 * and screenshots all five routes desktop + mobile.
 *
 * Prereqs: merchant on :4021 (`npm run merchant`), web on :3000
 * (`npm run web:build && npm run web:start`, or web:dev).
 * Usage: node apps/web/scripts/e2e.mjs [--screenshots-only]
 * Evidence JSON is printed and written to docs/screenshots/e2e-evidence.json.
 * The browser profile (demo wallet + tickets) persists in
 * .local/web-e2e-profile/ so reruns reuse tickets.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import http from "node:http";
import net from "node:net";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "../../..");
const shotsDir = join(repoRoot, "docs/screenshots");
mkdirSync(shotsDir, { recursive: true });
const WEB = process.env.WEB_URL ?? "http://127.0.0.1:3000";
const MERCHANT = process.env.MERCHANT_URL ?? "http://127.0.0.1:4021";
const screenshotsOnly = process.argv.includes("--screenshots-only");
const evidence = { web: WEB, merchant: MERCHANT, at: new Date().toISOString() };

async function merchantStats() {
  const res = await fetch(`${MERCHANT}/__shadowpass/stats`);
  if (!res.ok) throw new Error(`merchant stats HTTP ${res.status} — is npm run merchant running?`);
  return res.json();
}

// Respect an egress proxy from the environment (some CI/VM setups route
// outbound HTTPS through an authenticated proxy; Node fetch picks it up,
// Chromium's proxy auth against it fails with ERR_TUNNEL_CONNECTION_FAILED).
// Workaround: a tiny local CONNECT relay — Chromium talks to 127.0.0.1
// without auth, the relay chains to the upstream proxy with credentials
// from the environment (never printed). The relay also means Chromium
// sees the proxy's TLS interception CA, so certificate errors are ignored
// for this local verification run only. No proxy env -> plain Chromium.
async function startProxyRelay() {
  const raw = process.env.HTTPS_PROXY ?? process.env.https_proxy;
  if (!raw) return null;
  let upstream;
  try {
    upstream = new URL(raw);
  } catch {
    return null;
  }
  const auth =
    upstream.username
      ? "Proxy-Authorization: Basic " +
        Buffer.from(
          `${decodeURIComponent(upstream.username)}:${decodeURIComponent(upstream.password)}`,
        ).toString("base64") +
        "\r\n"
      : "";
  const server = http.createServer((_req, res) => {
    res.writeHead(405).end();
  });
  server.on("connect", (req, clientSocket, head) => {
    const upstreamSocket = net.connect(
      Number(upstream.port || 3128),
      upstream.hostname,
      () => {
        upstreamSocket.write(
          `CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\n${auth}Proxy-Connection: Keep-Alive\r\n\r\n`,
        );
      },
    );
    let buffered = Buffer.alloc(0);
    const onData = (chunk) => {
      buffered = Buffer.concat([buffered, chunk]);
      const idx = buffered.indexOf("\r\n\r\n");
      if (idx === -1) return;
      upstreamSocket.off("data", onData);
      const statusLine = buffered.subarray(0, idx).toString().split("\r\n")[0];
      if (!/ 200 /.test(statusLine)) {
        clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        upstreamSocket.destroy();
        return;
      }
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      const rest = buffered.subarray(idx + 4);
      if (rest.length) clientSocket.write(rest);
      if (head.length) upstreamSocket.write(head);
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    };
    upstreamSocket.on("data", onData);
    upstreamSocket.on("error", () => clientSocket.destroy());
    clientSocket.on("error", () => upstreamSocket.destroy());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: server.address().port };
}

const relay = await startProxyRelay();
const browser = await chromium.launch(
  relay
    ? {
        proxy: { server: `http://127.0.0.1:${relay.port}`, bypass: "localhost,127.0.0.1" },
        args: ["--ignore-certificate-errors"],
      }
    : {},
);
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  deviceScaleFactor: 1,
});
// Persist localStorage across runs via a storage-state file in .local.
const statePath = join(repoRoot, ".local/web-e2e-state.json");
try {
  const { readFileSync } = await import("node:fs");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  await context.addInitScript((entries) => {
    for (const [k, v] of Object.entries(entries)) if (!localStorage.getItem(k)) localStorage.setItem(k, v);
  }, state);
  evidence.reusedBrowserState = true;
} catch {
  evidence.reusedBrowserState = false;
}
const page = await context.newPage();
page.on("console", (msg) => {
  if (msg.type() === "error") console.log(`  [browser console.error] ${msg.text().slice(0, 300)}`);
});
page.on("pageerror", (err) => console.log(`  [browser pageerror] ${String(err).slice(0, 300)}`));

const shot = async (name, p = page) => {
  await p.waitForTimeout(1600);
  await p.screenshot({ path: join(shotsDir, name), fullPage: true });
  console.log(`  screenshot docs/screenshots/${name}`);
};

console.log("== landing ==");
await page.goto(`${WEB}/`, { waitUntil: "networkidle" });
await shot("01-landing-desktop.png");

console.log("== wallet ==");
await page.goto(`${WEB}/app`, { waitUntil: "networkidle" });
const createBtn = page.getByRole("button", { name: /Create testnet demo wallet/ });
if (await createBtn.isVisible().catch(() => false)) {
  console.log("  creating demo wallet (friendbot)...");
  const t0 = Date.now();
  await createBtn.click();
  await page.getByText(/Demo wallet created/).waitFor({ timeout: 90_000 });
  evidence.walletCreatedMs = Date.now() - t0;
}
const walletText = await page.locator("main").innerText();
evidence.walletAddress = walletText.match(/G[A-Z2-7]{55}/)?.[0] ?? null;
console.log(`  wallet ${evidence.walletAddress}`);

if (!screenshotsOnly) {
  const ticketsLeft = async () => {
    const text = await page.locator("main").innerText();
    const m = text.match(/Tickets left\s*\n(\d+)/);
    return m ? Number(m[1]) : -1;
  };
  let left = await ticketsLeft();
  console.log(`  tickets left before buy: ${left}`);
  if (left < 3) {
    await page.getByLabel("How many").fill("10");
    const t0 = Date.now();
    await page.getByRole("button", { name: /Deposit and get tickets/ }).click();
    await page.getByText(/Bought 10 tickets/).waitFor({ timeout: 180_000 });
    evidence.buyMs = Date.now() - t0;
    const notice = await page.locator("main").innerText();
    evidence.depositTxs = [...notice.matchAll(/stellar\.expert[^\s]*/g)].map((m) => m[0]);
    const links = await page.locator('a[href*="stellar.expert/explorer/testnet/tx/"]').evaluateAll(
      (els) => els.map((e) => e.href),
    );
    evidence.depositTxLinks = [...new Set(links)];
    left = await ticketsLeft();
    console.log(`  bought 10 tickets in ${evidence.buyMs}ms, left=${left}, txs=${evidence.depositTxLinks.join(" ")}`);
  }
  evidence.ticketsLeftAfterBuy = left;
}
await shot("02-wallet-desktop.png");

console.log("== live demo ==");
const statsBefore = await merchantStats();
evidence.merchantBefore = statsBefore;
await page.goto(`${WEB}/app/demo`, { waitUntil: "networkidle" });
if (!screenshotsOnly) {
  const t0 = Date.now();
  await page.getByRole("button", { name: /ibuprofen/ }).first().click();
  await page.getByText(/Paid 0\.01 XLM with a ticket/).waitFor({ timeout: 180_000 });
  evidence.askTotalMs = Date.now() - t0;
  const chatText = await page.locator("main").innerText();
  evidence.receiptLine = chatText.match(/Paid 0\.01 XLM[^\n]*/)?.[0] ?? null;
  const proveMatch = chatText.match(/proved in ([\d.]+)s/);
  evidence.browserProveSeconds = proveMatch ? Number(proveMatch[1]) : null;
  console.log(`  ${evidence.receiptLine} (total ${evidence.askTotalMs}ms)`);

  console.log("== replay (must be rejected) ==");
  await page.getByRole("button", { name: /Replay the last payment/ }).click();
  await page.getByText(/Rejected by the merchant/).waitFor({ timeout: 60_000 });
  evidence.replayRejected = true;
  console.log("  replay rejected: nullifier_reused");
}
await shot("03-live-demo-desktop.png");
const statsAfterAsk = await merchantStats();
evidence.merchantAfterAsk = statsAfterAsk;
console.log(`  merchant waiting=${statsAfterAsk.waiting} validProofs=${statsAfterAsk.validProofs} reusedBlocked=${statsAfterAsk.reusedBlocked} lastVerifyMs=${statsAfterAsk.lastVerifyMs}`);

console.log("== merchant ==");
await page.goto(`${WEB}/app/merchant`, { waitUntil: "networkidle" });
if (!screenshotsOnly && statsAfterAsk.waiting > 0) {
  const t0 = Date.now();
  await page.getByRole("button", { name: /Settle .* now/ }).click();
  await page.getByText(/Settled \d+ proof/).waitFor({ timeout: 180_000 });
  evidence.settleMs = Date.now() - t0;
  const links = await page.locator('a[href*="stellar.expert/explorer/testnet/tx/"]').evaluateAll(
    (els) => els.map((e) => e.href),
  );
  evidence.settlementTxLinks = [...new Set(links)];
  console.log(`  settled in ${evidence.settleMs}ms: ${evidence.settlementTxLinks[0]}`);
}
await shot("04-merchant-desktop.png");
evidence.merchantAfterSettle = await merchantStats();

console.log("== chain ==");
await page.goto(`${WEB}/app/chain`, { waitUntil: "networkidle" });
await shot("05-chain-desktop.png");

console.log("== mobile screenshots ==");
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const mPage = await mobile.newPage();
// Carry the same localStorage so mobile shots show the real wallet state.
const entries = await page.evaluate(() => ({ ...localStorage }));
await mPage.addInitScript((e) => {
  for (const [k, v] of Object.entries(e)) if (!localStorage.getItem(k)) localStorage.setItem(k, v);
}, entries);
for (const [route, name] of [
  ["/", "01-landing-mobile.png"],
  ["/app", "02-wallet-mobile.png"],
  ["/app/demo", "03-live-demo-mobile.png"],
  ["/app/merchant", "04-merchant-mobile.png"],
  ["/app/chain", "05-chain-mobile.png"],
]) {
  await mPage.goto(`${WEB}${route}`, { waitUntil: "networkidle" });
  await shot(name, mPage);
}

// Save browser state for reruns (demo wallet + tickets; .local is gitignored).
mkdirSync(join(repoRoot, ".local"), { recursive: true });
writeFileSync(statePath, JSON.stringify(entries), { mode: 0o600 });
writeFileSync(join(shotsDir, "e2e-evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
await browser.close();
relay?.server.close();
console.log("\nEVIDENCE");
console.log(JSON.stringify(evidence, null, 2));
