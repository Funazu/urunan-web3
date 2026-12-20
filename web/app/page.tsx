"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchCampaigns, type Campaign } from "../lib/api";
import { URUNAN_ADDRESS } from "../lib/contract";
import { ConnectButton, Logo } from "../components/WalletGate";
import {
  CampaignCard,
  CardSkeleton,
  SiteFooter,
  useNow,
} from "../components/ui";

const TABS = [
  { key: "", label: "All" },
  { key: "active", label: "Live" },
  { key: "success", label: "Goal met" },
  { key: "failed", label: "Missed goal" },
] as const;

const SORTS = [
  { key: "newest", label: "Newest" },
  { key: "ending", label: "Ending soon" },
  { key: "most-funded", label: "Most funded" },
] as const;

export default function Home() {
  const now = useNow();
  const [status, setStatus] = useState<string>("");
  const [sort, setSort] = useState<string>("newest");
  const [items, setItems] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    fetchCampaigns({ status: status || undefined, sort, limit: 60 })
      .then((res) => {
        if (!alive) return;
        setItems(res.items);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [status, sort]);

  return (
    <>
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-5 sm:px-8">
        <header className="flex items-center justify-between gap-3 py-5">
          <Logo />
          <div className="flex items-center gap-3">
            <Link
              href="/create"
              className="rounded-lg bg-accent px-3.5 py-2 text-xs font-semibold text-accent-fg transition hover:bg-accent-strong"
            >
              Start a campaign
            </Link>
            <ConnectButton />
          </div>
        </header>

        <main className="flex-1 pb-16">
          <section className="relative overflow-hidden rounded-3xl border border-line bg-surface/70 px-6 py-10 sm:px-10 sm:py-12">
            <div
              aria-hidden
              className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-accent/15 blur-3xl"
            />
            <div className="relative max-w-2xl space-y-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-accent">
                Crowdfunding with rules in code
              </p>
              <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
                Fund it together. Kept fair by the contract.
              </h1>
              <p className="text-sm leading-relaxed text-muted sm:text-base">
                Set a goal and a deadline. Donations stay in the smart contract — if
                the goal is met, the creator withdraws. If it falls short, every
                donor claims their own refund. No middleman holding your ETH.
              </p>
              <div className="flex flex-wrap gap-2 pt-1 text-xs text-muted">
                <span className="rounded-full border border-line bg-surface-2 px-3 py-1">
                  Goal or refund
                </span>
                <span className="rounded-full border border-line bg-surface-2 px-3 py-1">
                  Pull refunds
                </span>
                <span className="rounded-full border border-line bg-surface-2 px-3 py-1">
                  Sepolia testnet
                </span>
              </div>
            </div>
          </section>

          {!URUNAN_ADDRESS && (
            <p className="mt-6 rounded-xl border border-warn/30 bg-warn/10 p-3 text-xs text-warn">
              Contract address not configured. Set{" "}
              <code className="font-mono">NEXT_PUBLIC_URUNAN_ADDRESS</code> in{" "}
              <code className="font-mono">.env.local</code>.
            </p>
          )}

          <section className="mt-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-surface p-1">
                {TABS.map((t) => (
                  <button
                    key={t.key}
                    onClick={() => setStatus(t.key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      status === t.key
                        ? "bg-accent text-accent-fg"
                        : "text-muted hover:text-fg"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-xs text-muted">
                Sort
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-fg"
                >
                  {SORTS.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {error && (
              <div className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-xs text-danger">
                Could not load campaigns: {error}. Make sure the API is running at{" "}
                <code className="font-mono">NEXT_PUBLIC_API_URL</code>.
              </div>
            )}

            {loading ? (
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <CardSkeleton key={i} />
                ))}
              </ul>
            ) : items.length === 0 && !error ? (
              <div className="rounded-2xl border border-dashed border-line p-10 text-center">
                <p className="text-sm font-medium">
                  {status ? "No campaigns in this view yet." : "No campaigns yet."}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {status
                    ? "Try another filter, or start the first one."
                    : "Be the first — create a campaign straight from your wallet."}
                </p>
                <Link
                  href="/create"
                  className="mt-4 inline-block rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-fg transition hover:bg-accent-strong"
                >
                  Start a campaign
                </Link>
              </div>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((c) => (
                  <CampaignCard key={c.id} campaign={c} now={now} />
                ))}
              </ul>
            )}
          </section>
        </main>
      </div>
      <SiteFooter />
    </>
  );
}
