"use client";

/**
 * Shared wallet/ticket state for the four app screens. All numbers come
 * from the chain (pool stats), the merchant, or this browser's local
 * ticket store — nothing is hard-coded.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  askMerchant,
  connectFreighter,
  createDemoWallet,
  detectFreighter,
  fetchBalanceXlm,
  fetchPoolStats,
  friendbotFund,
  getClient,
  loadStoredWallet,
  onSyncStatus,
  saveStoredWallet,
  signerFor,
  type AskResult,
  type PoolStatsView,
  type SpendRecord,
  type StoredWallet,
  type Ticket,
} from "@/lib/browser-client";

export interface BuyOutcome {
  depositTxs: string[];
  totalFeeStroops?: string;
  count: number;
}

interface WalletContextValue {
  ready: boolean;
  /** True once the local ticket store has actually loaded (vs still syncing). */
  ticketsLoaded: boolean;
  wallet: StoredWallet | null;
  balanceXlm: string | null;
  tickets: Ticket[];
  spends: SpendRecord[];
  unspentCount: number;
  spentCount: number;
  pendingCount: number;
  poolStats: PoolStatsView | null;
  poolError: string | null;
  /** "Syncing the ticket pool from snapshot…" while the SDK syncs the tree. */
  syncMessage: string | null;
  /** Clear tree-sync failure (snapshot + RPC events could not complete the
   *  tree); shown instead of a silent hang. Cleared on the next sync. */
  syncError: string | null;
  freighterInstalled: boolean | null;
  lastAsk: AskResult | null;
  createDemo: (onStatus: (m: string) => void) => Promise<void>;
  connectFreighterWallet: () => Promise<void>;
  forgetWallet: () => void;
  fundDemoWallet: () => Promise<void>;
  buy: (n: number) => Promise<BuyOutcome>;
  ask: (question: string) => Promise<AskResult>;
  refresh: () => Promise<void>;
  exportTickets: () => Promise<string>;
  importTickets: (json: string) => Promise<{ added: number; total: number }>;
}

const Ctx = createContext<WalletContextValue | null>(null);

export function useWallet(): WalletContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWallet outside WalletProvider");
  return ctx;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [ticketsLoaded, setTicketsLoaded] = useState(false);
  const [wallet, setWallet] = useState<StoredWallet | null>(null);
  const [balanceXlm, setBalanceXlm] = useState<string | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [spends, setSpends] = useState<SpendRecord[]>([]);
  const [poolStats, setPoolStats] = useState<PoolStatsView | null>(null);
  const [poolError, setPoolError] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [freighterInstalled, setFreighterInstalled] = useState<boolean | null>(null);
  const [lastAsk, setLastAsk] = useState<AskResult | null>(null);
  const walletRef = useRef<StoredWallet | null>(null);
  walletRef.current = wallet;

  const refresh = useCallback(async () => {
    const current = walletRef.current;
    try {
      const client = await getClient();
      const [t, s] = await Promise.all([client.tickets(), client.recentSpends(50)]);
      setTickets([...t]);
      setSpends(s);
      setTicketsLoaded(true);
    } catch {
      /* SDK load failure surfaces on the action that needs it */
    }
    try {
      const stats = await fetchPoolStats(current?.address);
      setPoolStats(stats);
      setPoolError(null);
    } catch (err) {
      setPoolError(err instanceof Error ? err.message : "pool stats unavailable");
    }
    if (current) {
      setBalanceXlm(await fetchBalanceXlm(current.address).catch(() => null));
    } else {
      setBalanceXlm(null);
    }
  }, []);

  useEffect(
    () =>
      onSyncStatus((event) => {
        if (event.phase === "syncing") {
          setSyncMessage(event.message);
          setSyncError(null);
        } else if (event.phase === "done") {
          setSyncMessage(null);
        } else {
          setSyncMessage(null);
          setSyncError(
            `Could not sync the ticket pool: ${event.message} ` +
              `Your tickets are safe in this browser; try again in a moment.`,
          );
        }
      }),
    [],
  );

  useEffect(() => {
    const stored = loadStoredWallet();
    setWallet(stored);
    walletRef.current = stored;
    setReady(true);
    void detectFreighter().then((s) => setFreighterInstalled(s.installed));
  }, []);

  useEffect(() => {
    if (!ready) return;
    void refresh();
    const id = setInterval(() => void refresh(), 15000);
    return () => clearInterval(id);
  }, [ready, wallet?.address, refresh]);

  const createDemo = useCallback(
    async (onStatus: (m: string) => void) => {
      const created = await createDemoWallet(onStatus);
      setWallet(created);
      walletRef.current = created;
      await refresh();
    },
    [refresh],
  );

  const connectFreighterWallet = useCallback(async () => {
    const connected = await connectFreighter();
    setWallet(connected);
    walletRef.current = connected;
    await refresh();
  }, [refresh]);

  const forgetWallet = useCallback(() => {
    saveStoredWallet(null);
    setWallet(null);
    walletRef.current = null;
    setBalanceXlm(null);
  }, []);

  const fundDemoWallet = useCallback(async () => {
    const current = walletRef.current;
    if (!current) throw new Error("no wallet connected");
    await friendbotFund(current.address);
    await refresh();
  }, [refresh]);

  const buy = useCallback(
    async (n: number): Promise<BuyOutcome> => {
      const current = walletRef.current;
      if (!current) throw new Error("connect a wallet first");
      const client = await getClient();
      const signer = await signerFor(current);
      const result = await client.buyTickets(n, signer);
      await refresh();
      return {
        depositTxs: result.depositTxs,
        ...(result.totalFeeStroops ? { totalFeeStroops: result.totalFeeStroops } : {}),
        count: result.tickets.length,
      };
    },
    [refresh],
  );

  const ask = useCallback(
    async (question: string): Promise<AskResult> => {
      const result = await askMerchant(question);
      setLastAsk(result);
      await refresh();
      return result;
    },
    [refresh],
  );

  const exportTickets = useCallback(async () => {
    const client = await getClient();
    return client.exportBackup();
  }, []);

  const importTickets = useCallback(
    async (json: string) => {
      const client = await getClient();
      const result = await client.importBackup(json);
      await refresh();
      return result;
    },
    [refresh],
  );

  const value = useMemo<WalletContextValue>(
    () => ({
      ready,
      ticketsLoaded,
      wallet,
      balanceXlm,
      tickets,
      spends,
      unspentCount: tickets.filter((t) => t.status === "unspent").length,
      spentCount: tickets.filter((t) => t.status === "spent").length,
      pendingCount: tickets.filter((t) => t.status === "pending").length,
      poolStats,
      poolError,
      syncMessage,
      syncError,
      freighterInstalled,
      lastAsk,
      createDemo,
      connectFreighterWallet,
      forgetWallet,
      fundDemoWallet,
      buy,
      ask,
      refresh,
      exportTickets,
      importTickets,
    }),
    [
      ready,
      ticketsLoaded,
      wallet,
      balanceXlm,
      tickets,
      spends,
      poolStats,
      poolError,
      syncMessage,
      syncError,
      freighterInstalled,
      lastAsk,
      createDemo,
      connectFreighterWallet,
      forgetWallet,
      fundDemoWallet,
      buy,
      ask,
      refresh,
      exportTickets,
      importTickets,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
