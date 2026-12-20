"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Campaign } from "../lib/api";
import {
  EXPLORER,
  URUNAN_ADDRESS,
  countdown,
  formatEth,
  safeImageUrl,
  short,
} from "../lib/contract";

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

const STATUS_STYLES: Record<string, string> = {
  active: "bg-accent/15 text-accent border-accent/25",
  success: "bg-emerald-400/10 text-emerald-300 border-emerald-400/25",
  failed: "bg-white/5 text-muted border-line",
};

const STATUS_LABELS: Record<string, string> = {
  active: "Live",
  success: "Goal met",
  failed: "Missed goal",
};

export function StatusPill({ status }: { status: Campaign["status"] }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${STATUS_STYLES[status] ?? STATUS_STYLES.failed}`}
    >
      {status === "active" && (
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
      )}
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

export function ProgressBar({
  raised,
  goal,
  tone = "accent",
}: {
  raised: bigint;
  goal: bigint;
  tone?: "accent" | "muted";
}) {
  const pct =
    goal > 0n ? Math.min(100, Number((raised * 10000n) / goal) / 100) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-white/8">
      <div
        className={`h-full rounded-full transition-[width] duration-700 ${
          tone === "accent" ? "bg-accent" : "bg-white/40"
        }`}
        style={{ width: `${Math.max(pct, raised > 0n ? 2 : 0)}%` }}
      />
    </div>
  );
}

export function CampaignImage({
  src,
  alt,
  className = "aspect-[16/10] w-full",
}: {
  src?: string | null;
  alt: string;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const safe = safeImageUrl(src);
  if (!safe || broken) {
    return (
      <div
        className={`${className} flex items-center justify-center bg-gradient-to-br from-accent/20 via-surface-2 to-surface`}
      >
        <span className="text-4xl font-bold text-accent/50">
          {alt.trim().charAt(0).toUpperCase() || "U"}
        </span>
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={safe}
      alt={alt}
      loading="lazy"
      onError={() => setBroken(true)}
      className={`${className} object-cover`}
    />
  );
}

export function CampaignCard({ campaign, now }: { campaign: Campaign; now: number }) {
  const goal = BigInt(campaign.goal);
  const raised = BigInt(campaign.raised);
  const pct = goal > 0n ? Math.min(999, Math.floor(Number((raised * 100n) / goal))) : 0;
  const remaining = campaign.deadline * 1000 - now;

  return (
    <li className="fade-up">
      <Link
        href={`/c/${campaign.id}`}
        className="group flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-surface transition hover:border-accent/35 hover:bg-surface-2"
      >
        <div className="relative overflow-hidden">
          <CampaignImage
            src={campaign.imageUrl}
            alt={campaign.title}
            className="aspect-[16/10] w-full transition duration-500 group-hover:scale-[1.03]"
          />
          <div className="absolute left-3 top-3">
            <StatusPill status={campaign.status} />
          </div>
        </div>
        <div className="flex flex-1 flex-col gap-3 p-4">
          <div>
            <h3 className="line-clamp-1 font-semibold tracking-tight">
              {campaign.title}
            </h3>
            {campaign.description && (
              <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted">
                {campaign.description}
              </p>
            )}
          </div>
          <div className="mt-auto space-y-2">
            <ProgressBar
              raised={raised}
              goal={goal}
              tone={campaign.status === "failed" ? "muted" : "accent"}
            />
            <div className="flex items-baseline justify-between text-xs">
              <span className="font-medium">
                {formatEth(raised)}{" "}
                <span className="font-normal text-muted">/ {formatEth(goal)} ETH</span>
              </span>
              <span className="text-muted">{pct}%</span>
            </div>
            <div className="flex items-center justify-between border-t border-line pt-2.5 text-[11px] text-muted">
              <span>
                {campaign.donorCount} backer{campaign.donorCount === 1 ? "" : "s"}
              </span>
              <span className="tabular-nums">
                {campaign.status === "active"
                  ? `${countdown(remaining)} left`
                  : campaign.status === "success"
                    ? campaign.withdrawn
                      ? "Funds withdrawn"
                      : "Ready to withdraw"
                    : "Refunds open"}
              </span>
            </div>
          </div>
        </div>
      </Link>
    </li>
  );
}

export function CardSkeleton() {
  return (
    <li className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="skeleton aspect-[16/10] w-full" />
      <div className="space-y-3 p-4">
        <div className="skeleton h-4 w-2/3 rounded" />
        <div className="skeleton h-3 w-full rounded" />
        <div className="skeleton h-2 w-full rounded-full" />
      </div>
    </li>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-line">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-5 py-5 text-[11px] text-muted sm:px-8">
        <span>Sepolia testnet · test ETH only · demo project</span>
        {URUNAN_ADDRESS && (
          <a
            href={`${EXPLORER}/address/${URUNAN_ADDRESS}`}
            target="_blank"
            rel="noreferrer"
            className="font-mono underline underline-offset-2 hover:text-fg"
          >
            Contract {short(URUNAN_ADDRESS)} ↗
          </a>
        )}
      </div>
    </footer>
  );
}
