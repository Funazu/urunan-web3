import type { Abi, Address } from "viem";
import urunanAbiJson from "./urunan-abi.json";

export const URUNAN_ABI = urunanAbiJson as unknown as Abi;

/// Filled in after deploy (scripts write web/.env.local).
export const URUNAN_ADDRESS =
  (process.env.NEXT_PUBLIC_URUNAN_ADDRESS as Address | undefined) ?? null;

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3101").replace(
  /\/$/,
  ""
);

export const CHAIN_ID = 11155111; // Sepolia
export const EXPLORER = "https://sepolia.etherscan.io";

export const MIN_DURATION_SECONDS = 60;
export const MAX_DURATION_SECONDS = 30 * 24 * 3600;
export const MAX_TITLE_LENGTH = 100;
export const MAX_DESCRIPTION_LENGTH = 500;
export const MAX_IMAGE_URL_LENGTH = 300;
export const MAX_NOTE_LENGTH = 200;

export function short(addr?: string | null) {
  if (!addr) return "—";
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function safeImageUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!/^https:\/\//i.test(trimmed)) return null;
  return trimmed;
}

export function formatEth(wei: bigint | string | null | undefined) {
  if (wei === null || wei === undefined) return "0";
  const n = Number(formatEthPrecise(wei));
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function formatEthPrecise(wei: bigint | string) {
  const value = typeof wei === "bigint" ? wei : BigInt(wei);
  const whole = value / 1_000_000_000_000_000_000n;
  const frac = value % 1_000_000_000_000_000_000n;
  const fracStr = frac.toString().padStart(18, "0").slice(0, 6).replace(/0+$/, "");
  return fracStr ? `${whole}.${fracStr}` : `${whole}`;
}

export type CampaignOnChain = {
  creator: Address;
  title: string;
  description: string;
  imageUrl: string;
  goal: bigint;
  deadline: bigint;
  raised: bigint;
  withdrawn: boolean;
};

/// viem returns struct tuples as arrays for public getters, but objects for
/// some call paths. Normalise both shapes.
export function parseCampaign(raw: unknown): CampaignOnChain | null {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    if (raw.length < 8) return null;
    return {
      creator: raw[0] as Address,
      title: String(raw[1]),
      description: String(raw[2]),
      imageUrl: String(raw[3]),
      goal: raw[4] as bigint,
      deadline: raw[5] as bigint,
      raised: raw[6] as bigint,
      withdrawn: Boolean(raw[7]),
    };
  }
  if (typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if (!o.creator) return null;
    return {
      creator: o.creator as Address,
      title: String(o.title),
      description: String(o.description),
      imageUrl: String(o.imageUrl),
      goal: o.goal as bigint,
      deadline: o.deadline as bigint,
      raised: o.raised as bigint,
      withdrawn: Boolean(o.withdrawn),
    };
  }
  return null;
}

export function statusFromChain(c: CampaignOnChain, nowMs: number): "active" | "success" | "failed" {
  if (nowMs / 1000 < Number(c.deadline)) return "active";
  return c.raised >= c.goal ? "success" : "failed";
}

export function countdown(remainingMs: number) {
  if (remainingMs <= 0) return "Ended";
  const total = Math.floor(remainingMs / 1000);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${pad(h)}h ${pad(m)}m`;
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}
