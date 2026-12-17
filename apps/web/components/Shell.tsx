"use client";

/** App shell: left sidebar per mockups (stacks on top on mobile). */
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { LogoLockup } from "./Logo";
import { useWallet } from "./WalletProvider";
import { shortAddress } from "@/lib/format";
import { GITHUB_URL } from "@/lib/config";

const NAV = [
  { href: "/app", label: "Wallet" },
  { href: "/app/demo", label: "Live demo" },
  { href: "/app/merchant", label: "Merchant" },
  { href: "/app/chain", label: "What the chain sees" },
];

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { wallet, unspentCount, ready, syncMessage, syncError } = useWallet();
  const isMerchant = pathname.startsWith("/app/merchant");
  return (
    <div className="shell">
      <aside className="sidebar">
        <Link href="/" aria-label="ShadowPass home">
          <LogoLockup markSize={34} textSize={18} />
        </Link>
        <nav aria-label="ShadowPass app">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={
                pathname === item.href ? "nav-link active" : "nav-link"
              }
              aria-current={pathname === item.href ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-card">
            {isMerchant ? (
              <>
                Merchant
                <div style={{ color: "var(--text)", fontWeight: 600, fontSize: 14 }}>
                  Private Health AI
                </div>
              </>
            ) : ready && wallet ? (
              <>
                {wallet.kind === "demo" ? "Testnet demo wallet" : "Freighter"} ·{" "}
                <span className="mono">{shortAddress(wallet.address)}</span>
                <div>
                  Tickets left <span className="big">{unspentCount}</span>
                </div>
              </>
            ) : (
              <>
                Stellar testnet
                <div style={{ color: "var(--text-2)" }}>No wallet yet</div>
              </>
            )}
          </div>
          <div style={{ padding: "10px 4px 0", fontSize: 12.5 }}>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
              Source on GitHub
            </a>
          </div>
        </div>
      </aside>
      <main className="main">
        {syncMessage && (
          <div className="note" role="status" style={{ marginBottom: 16 }}>
            {syncMessage}
          </div>
        )}
        {syncError && (
          <div className="error-box" role="alert" style={{ marginBottom: 16 }}>
            {syncError}
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
