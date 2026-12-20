"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { decodeEventLog, parseEther } from "viem";
import {
  useAccount,
  useChainId,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import {
  CHAIN_ID,
  EXPLORER,
  MAX_DESCRIPTION_LENGTH,
  MAX_DURATION_SECONDS,
  MAX_IMAGE_URL_LENGTH,
  MAX_TITLE_LENGTH,
  MIN_DURATION_SECONDS,
  URUNAN_ABI,
  URUNAN_ADDRESS,
} from "../../lib/contract";
import { ConnectPrompt, TopBar } from "../../components/WalletGate";
import { CampaignImage } from "../../components/ui";

const DURATIONS = [
  { label: "5 min", minutes: 5 },
  { label: "30 min", minutes: 30 },
  { label: "1 hour", minutes: 60 },
  { label: "1 day", minutes: 1440 },
  { label: "7 days", minutes: 10080 },
  { label: "30 days", minutes: 43200 },
];

function errorText(err: unknown) {
  if (!err) return null;
  const e = err as { shortMessage?: string; message?: string };
  return (e.shortMessage ?? e.message ?? String(err)).split("\n")[0];
}

export default function CreatePage() {
  const router = useRouter();
  const { isConnected } = useAccount();
  const chainId = useChainId();
  const { switchChain, isPending: isSwitching } = useSwitchChain();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [goal, setGoal] = useState("0.01");
  const [minutes, setMinutes] = useState(60);
  const [touched, setTouched] = useState(false);

  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash });
  const receiptPending = Boolean(hash) && receipt.isPending;

  const wrongChain = isConnected && chainId !== CHAIN_ID;

  // Once mined, read the new campaign id from CampaignCreated and jump to it.
  useEffect(() => {
    if (!receipt.isSuccess || !receipt.data) return;
    for (const log of receipt.data.logs) {
      if (log.address.toLowerCase() !== URUNAN_ADDRESS?.toLowerCase()) continue;
      try {
        const ev = decodeEventLog({
          abi: URUNAN_ABI,
          eventName: "CampaignCreated",
          data: log.data,
          topics: log.topics,
        });
        const id = (ev.args as unknown as { id: bigint }).id;
        router.push(`/c/${id.toString()}` as `/c/${string}`);
        return;
      } catch {
        // try next log
      }
    }
  }, [receipt.isSuccess, receipt.data, router]);

  const durationSeconds = Math.round(minutes * 60);
  const trimmedImage = imageUrl.trim();
  const imageValid =
    trimmedImage === "" ||
    (/^https:\/\//i.test(trimmedImage) && trimmedImage.length <= MAX_IMAGE_URL_LENGTH);

  let goalWei = 0n;
  let goalValid = false;
  try {
    goalWei = parseEther(goal.trim());
    goalValid = goalWei > 0n;
  } catch {
    goalValid = false;
  }

  const titleValid = title.trim().length > 0 && title.length <= MAX_TITLE_LENGTH;
  const descValid = description.length <= MAX_DESCRIPTION_LENGTH;
  const durationValid =
    Number.isFinite(minutes) &&
    durationSeconds >= MIN_DURATION_SECONDS &&
    durationSeconds <= MAX_DURATION_SECONDS;
  const valid = titleValid && descValid && imageValid && goalValid && durationValid;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!valid || !URUNAN_ADDRESS) return;
    reset();
    writeContract({
      address: URUNAN_ADDRESS,
      abi: URUNAN_ABI,
      functionName: "createCampaign",
      args: [title.trim(), description.trim(), trimmedImage, goalWei, BigInt(durationSeconds)],
    });
  };

  const problem = touched
    ? !titleValid
      ? "Give your campaign a title (max 100 characters)."
      : !descValid
        ? "Description is too long (max 500 characters)."
        : !imageValid
          ? "Image URL must start with https:// and stay under 300 characters."
          : !goalValid
            ? "Enter a goal above 0 ETH."
            : !durationValid
              ? "Duration must be between 1 minute and 30 days."
              : null
    : null;

  return (
    <>
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-5 sm:px-8">
        <TopBar>
          <span className="text-muted">/</span>
          <Link href="/" className="text-xs text-muted hover:text-fg">
            All campaigns
          </Link>
        </TopBar>

        <main className="flex-1 pb-16">
          <div className="mb-6">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Start a campaign
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              One transaction creates the campaign on-chain. Backers donate until
              the deadline — if the goal is met, you withdraw; if not, backers claim
              refunds.
            </p>
          </div>

          {!URUNAN_ADDRESS && (
            <p className="mb-5 rounded-xl border border-warn/30 bg-warn/10 p-3 text-xs text-warn">
              Contract address not configured. Set{" "}
              <code className="font-mono">NEXT_PUBLIC_URUNAN_ADDRESS</code> in{" "}
              <code className="font-mono">.env.local</code>.
            </p>
          )}

          {!isConnected ? (
            <div className="space-y-3 rounded-2xl border border-line bg-surface p-5">
              <h2 className="text-sm font-semibold">Connect your wallet first</h2>
              <p className="text-xs leading-relaxed text-muted">
                Use the Connect Wallet button in the top right. You&apos;ll be
                recorded as the campaign creator — donations go to that wallet if
                the goal is met.
              </p>
              <ConnectPrompt label="Sepolia testnet only. You need a small amount of Sepolia ETH for gas." />
            </div>
          ) : (
            <form
              onSubmit={submit}
              className="space-y-5 rounded-2xl border border-line bg-surface p-5"
            >
              <label className="block text-xs text-muted">
                Title
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={MAX_TITLE_LENGTH}
                  placeholder="Books for a village school"
                  className="mt-1.5 w-full rounded-lg border border-line bg-bg px-3 py-2.5 text-sm text-fg placeholder:text-muted/50"
                />
                <span className="mt-1 block text-right text-[10px]">
                  {title.length}/{MAX_TITLE_LENGTH}
                </span>
              </label>

              <label className="block text-xs text-muted">
                Description
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={MAX_DESCRIPTION_LENGTH}
                  rows={4}
                  placeholder="What is this for, and how will the funds be used?"
                  className="mt-1.5 w-full resize-none rounded-lg border border-line bg-bg px-3 py-2.5 text-sm leading-relaxed text-fg placeholder:text-muted/50"
                />
                <span className="mt-1 block text-right text-[10px]">
                  {description.length}/{MAX_DESCRIPTION_LENGTH}
                </span>
              </label>

              <div>
                <label className="block text-xs text-muted">
                  Image URL <span className="text-muted/60">(optional, https only)</span>
                  <input
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    maxLength={MAX_IMAGE_URL_LENGTH}
                    placeholder="https://example.com/photo.jpg"
                    className={`mt-1.5 w-full rounded-lg border bg-bg px-3 py-2.5 font-mono text-xs text-fg placeholder:text-muted/50 ${
                      imageValid ? "border-line" : "border-danger/60"
                    }`}
                  />
                </label>
                {!imageValid && (
                  <p className="mt-1 text-[10px] text-danger">
                    Must start with https:// and be at most {MAX_IMAGE_URL_LENGTH}{" "}
                    characters.
                  </p>
                )}
                {imageValid && trimmedImage && (
                  <div className="mt-3 overflow-hidden rounded-xl border border-line">
                    <CampaignImage
                      src={trimmedImage}
                      alt={title || "Preview"}
                      className="aspect-[16/9] w-full"
                    />
                  </div>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs text-muted">
                  Goal (ETH)
                  <input
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    inputMode="decimal"
                    placeholder="0.01"
                    className={`mt-1.5 w-full rounded-lg border bg-bg px-3 py-2.5 font-mono text-sm text-fg ${
                      goalValid || goal === "" ? "border-line" : "border-danger/60"
                    }`}
                  />
                </label>
                <label className="block text-xs text-muted">
                  Duration (minutes)
                  <input
                    type="number"
                    min={1}
                    max={43200}
                    value={minutes}
                    onChange={(e) => setMinutes(Number(e.target.value))}
                    className={`mt-1.5 w-full rounded-lg border bg-bg px-3 py-2.5 font-mono text-sm text-fg ${
                      durationValid ? "border-line" : "border-danger/60"
                    }`}
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DURATIONS.map((d) => (
                  <button
                    type="button"
                    key={d.minutes}
                    onClick={() => setMinutes(d.minutes)}
                    className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                      minutes === d.minutes
                        ? "border-accent/50 bg-accent/15 text-accent"
                        : "border-line text-muted hover:text-fg"
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              <p className="-mt-2 text-[10px] text-muted">
                Min 1 minute, max 30 days. Deadline is set from the block
                timestamp when your transaction is mined.
              </p>

              {wrongChain && (
                <button
                  type="button"
                  onClick={() => switchChain({ chainId: CHAIN_ID })}
                  disabled={isSwitching}
                  className="w-full rounded-lg border border-warn/40 bg-warn/10 px-4 py-2.5 text-sm font-medium text-warn"
                >
                  {isSwitching ? "Switching…" : "Switch to Sepolia to continue"}
                </button>
              )}

              <button
                type="submit"
                disabled={!valid || isPending || receiptPending || wrongChain}
                className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-fg transition hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPending
                  ? "Check your wallet…"
                  : receiptPending
                    ? "Creating campaign…"
                    : "Create campaign"}
              </button>

              {problem && (
                <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
                  {problem}
                </p>
              )}
              {error && (
                <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
                  {errorText(error)}
                </p>
              )}
              {receipt.isSuccess && hash && (
                <p className="rounded-xl border border-accent/30 bg-accent/10 p-3 text-xs text-accent">
                  Campaign created.{" "}
                  <a
                    href={`${EXPLORER}/tx/${hash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2"
                  >
                    View transaction ↗
                  </a>
                </p>
              )}
              <p className="text-center text-[10px] text-muted">
                Sepolia testnet · test ETH only
              </p>
            </form>
          )}
        </main>
      </div>
    </>
  );
}
