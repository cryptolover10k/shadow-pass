/** Pure formatting helpers (unit-tested in test/format.test.ts). */

export function shortAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export function shortHash(hash: string, head = 8, tail = 4): string {
  const h = hash.replace(/^0x/, "");
  if (h.length <= head + tail + 1) return `0x${h}`;
  return `0x${h.slice(0, head)}…${h.slice(-tail)}`;
}

/** Stroops (7 decimals) -> trimmed XLM string, e.g. 100000n -> "0.01". */
export function stroopsToXlm(stroops: bigint | string | number): string {
  const v = BigInt(stroops);
  const sign = v < 0n ? "-" : "";
  const abs = v < 0n ? -v : v;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${sign}${whole}.${frac}` : `${sign}${whole}`;
}

export function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}

export function timeAgo(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime();
  const secs = Math.max(0, Math.floor((now.getTime() - then) / 1000));
  if (secs < 60) return "just now";
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** How many deposit transactions buying `n` tickets needs (cap 32/tx). */
export function depositTxCount(n: number, cap = 32): number {
  if (!Number.isInteger(n) || n <= 0) return 0;
  return Math.ceil(n / cap);
}

export function isToday(iso: string, now: Date = new Date()): boolean {
  const d = new Date(iso);
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}
