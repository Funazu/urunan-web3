"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { parseEther, zeroAddress } from "viem";
import {
  useAccount,
  useReadContract,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import {
  fetchCampaign,
  fetchDonations,
  type Campaign,
  type Donation,
} from "../lib/api";
import {
  EXPLORER,
  MAX_NOTE_LENGTH,
  URUNAN_ABI,
  URUNAN_ADDRESS,
  countdown,
  formatEth,
  parseCampaign,
  short,
  statusFromChain,
} from "../lib/contract";
import { ConnectPrompt, TopBar } from "./WalletGate";
import { CampaignImage, ProgressBar, SiteFooter, StatusPill, useNow } from "./ui";

const PRESETS = ["0.001", "0.005", "0.01"];

function errorText(err: unknown) {
  if (!err) return null;
  const e = err as { shortMessage?: string; message?: string };
  return (e.shortMessage ?? e.message ?? String(err)).split("\n")[0];
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export default function CampaignDetail({ id }: { id: string }) {
  const campaignId = useMemo(() => {
    try {
      return BigInt(id);
    } catch {
      return null;
    }
  }, [id]);

  const now = useNow();
  const { address, isConnected } = useAccount();
  const contractReady = Boolean(URUNAN_ADDRESS && campaignId !== null);

  const [apiCampaign, setApiCampaign] = useState<Campaign | null>(null);
  const [apiMissing, setApiMissing] = useState(false);
  const [donations, setDonations] = useState<Donation[]>([]);
  const [donationsLoaded, setDonationsLoaded] = useState(false);

  const loadApi = useCallback(async () => {
    try {
      const c = await fetchCampaign(id);
      setApiCampaign(c);
      setApiMissing(false);
    } catch {
      setApiMissing(true);
    }
    try {
      const d = await fetchDonations(id, 60);
      setDonations(d.items);
    } catch {
      // keep previous list
    } finally {
      setDonationsLoaded(true);
    }
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadApi();
    const t = setInterval(() => void loadApi(), 6000);
    return () => clearInterval(t);
  }, [loadApi]);

  const readQuery = { enabled: contractReady, refetchInterval: 6000 } as const;

  const campaignRead = useReadContract({
    address: URUNAN_ADDRESS ?? zeroAddress,
    abi: URUNAN_ABI,
    functionName: "getCampaign",
    args: [campaignId ?? 0n],
    query: readQuery,
  });

  const refundableRead = useReadContract({
    address: URUNAN_ADDRESS ?? zeroAddress,
    abi: URUNAN_ABI,
    functionName: "refundable",
    args: [campaignId ?? 0n, address ?? zeroAddress],
    query: readQuery,
  });

  const pendingRead = useReadContract({
    address: URUNAN_ADDRESS ?? zeroAddress,
    abi: URUNAN_ABI,
    functionName: "pendingProceeds",
    args: [campaignId ?? 0n],
    query: readQuery,
  });

  const chainCampaign = useMemo(
    () => parseCampaign(campaignRead.data),
    [campaignRead.data]
  );
  const refundable = (refundableRead.data as bigint | undefined) ?? 0n;
  const pendingProceeds = (pendingRead.data as bigint | undefined) ?? 0n;

  const readsSettled = !campaignRead.isLoading || !contractReady;

  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [action, setAction] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const { writeContract, data: hash, isPending: isWriting, error: writeError, reset } =
    useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash });

  useEffect(() => {
    if (!receipt.isSuccess) return;
    void campaignRead.refetch();
    void refundableRead.refetch();
    void pendingRead.refetch();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadApi();
    setAmount("");
    setNote("");
    setFormError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt.isSuccess]);

  const startWrite = (label: string, run: () => void) => {
    setFormError(null);
    setAction(label);
    reset();
    run();
  };

  const submitDonate = (e: React.FormEvent) => {
    e.preventDefault();
    const contract = URUNAN_ADDRESS;
    const cid = campaignId;
    if (!contract || cid === null) return;
    let value: bigint;
    try {
      value = parseEther(amount.trim());
    } catch {
      setFormError("Enter a valid ETH amount, e.g. 0.005");
      return;
    }
    if (value <= 0n) {
      setFormError("Donation must be greater than 0.");
      return;
    }
    if (note.length > MAX_NOTE_LENGTH) {
      setFormError(`Note must be ${MAX_NOTE_LENGTH} characters or fewer.`);
      return;
    }
    startWrite("donate", () =>
      writeContract({
        address: contract,
        abi: URUNAN_ABI,
        functionName: "donate",
        args: [cid, note.trim()],
        value,
      })
    );
  };

  const submitWithdraw = () => {
    const contract = URUNAN_ADDRESS;
    const cid = campaignId;
    if (!contract || cid === null) return;
    startWrite("withdraw", () =>
      writeContract({
        address: contract,
        abi: URUNAN_ABI,
        functionName: "withdraw",
        args: [cid],
      })
    );
  };

  const submitClaimProceeds = () => {
    const contract = URUNAN_ADDRESS;
    const cid = campaignId;
    if (!contract || cid === null) return;
    startWrite("claimProceeds", () =>
      writeContract({
        address: contract,
        abi: URUNAN_ABI,
        functionName: "claimProceeds",
        args: [cid],
      })
    );
  };

  const submitRefund = () => {
    const contract = URUNAN_ADDRESS;
    const cid = campaignId;
    if (!contract || cid === null) return;
    startWrite("claimRefund", () =>
      writeContract({
        address: contract,
        abi: URUNAN_ABI,
        functionName: "claimRefund",
        args: [cid],
      })
    );
  };

  // ---- Loading / not found ------------------------------------------------
  const notFound =
    (apiMissing && !chainCampaign && (readsSettled || !contractReady)) ||
    (contractReady && readsSettled && !chainCampaign && apiMissing);

  if (notFound) {
    return (
      <>
        <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-5 sm:px-8">
          <TopBar />
          <main className="flex flex-1 flex-col items-center justify-center gap-3 py-24 text-center">
            <p className="text-5xl font-bold text-muted/40">404</p>
            <h1 className="text-xl font-semibold">Campaign not found</h1>
            <p className="text-sm text-muted">
              There is no campaign #{id} on this contract.
            </p>
            <Link
              href="/"
              className="mt-2 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-fg"
            >
              Browse campaigns
            </Link>
          </main>
        </div>
        <SiteFooter />
      </>
    );
  }

  const title = chainCampaign?.title ?? apiCampaign?.title ?? "";
  const description = chainCampaign?.description ?? apiCampaign?.description ?? "";
  const imageUrl = chainCampaign?.imageUrl ?? apiCampaign?.imageUrl ?? "";
  const creator = chainCampaign?.creator ?? apiCampaign?.creator ?? "";
  const goal = chainCampaign?.goal ?? (apiCampaign ? BigInt(apiCampaign.goal) : 0n);
  const raised = chainCampaign?.raised ?? (apiCampaign ? BigInt(apiCampaign.raised) : 0n);
  const deadline = chainCampaign?.deadline ?? BigInt(apiCampaign?.deadline ?? 0);
  const withdrawn = chainCampaign?.withdrawn ?? apiCampaign?.withdrawn ?? false;
  const status = chainCampaign
    ? statusFromChain(chainCampaign, now)
    : (apiCampaign?.status ?? "active");
  const remaining = Number(deadline) * 1000 - now;
  const pct = goal > 0n ? Math.min(999, Math.floor(Number((raised * 100n) / goal))) : 0;
  const isCreator =
    Boolean(address && creator) && address!.toLowerCase() === creator.toLowerCase();
  const refundedTotal = apiCampaign?.refundedTotal ?? "0";
  const loading = !title && !readsSettled;

  const receiptPending = Boolean(hash) && receipt.isPending;
  const busy = isWriting || receiptPending;
  const actionLabel =
    action === "donate"
      ? "Donating"
      : action === "withdraw"
        ? "Withdrawing"
        : action === "claimProceeds"
          ? "Claiming proceeds"
          : action === "claimRefund"
            ? "Claiming refund"
            : "Sending";

  return (
    <>
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-5 sm:px-8">
        <TopBar>
          <span className="text-muted">/</span>
          <Link href="/" className="text-xs text-muted hover:text-fg">
            All campaigns
          </Link>
        </TopBar>

        <main className="flex-1 pb-16">
          {loading ? (
            <div className="space-y-4">
              <div className="skeleton aspect-[16/7] w-full rounded-2xl" />
              <div className="skeleton h-7 w-1/2 rounded" />
              <div className="skeleton h-4 w-full rounded" />
              <div className="skeleton h-4 w-2/3 rounded" />
            </div>
          ) : (
            <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
              {/* Left: story + donor wall */}
              <div className="min-w-0 space-y-6">
                <div className="overflow-hidden rounded-2xl border border-line bg-surface">
                  <CampaignImage
                    src={imageUrl}
                    alt={title || "Campaign image"}
                    className="aspect-[16/9] w-full"
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill status={status} />
                    <span className="text-xs text-muted">Campaign #{id}</span>
                  </div>
                  <h1 className="text-2xl font-semibold leading-snug tracking-tight sm:text-3xl">
                    {title}
                  </h1>
                  <p className="text-xs text-muted">
                    Created by{" "}
                    <a
                      href={`${EXPLORER}/address/${creator}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-fg underline underline-offset-2 hover:text-accent"
                    >
                      {short(creator)}
                    </a>{" "}
                    · {status === "active" ? "ends" : "ended"}{" "}
                    {new Date(Number(deadline) * 1000).toLocaleString("en-US", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </p>
                </div>

                <section className="rounded-2xl border border-line bg-surface p-5">
                  <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                    About this campaign
                  </h2>
                  <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-fg/85">
                    {description || "No description provided."}
                  </p>
                </section>

                <section className="rounded-2xl border border-line bg-surface">
                  <div className="flex items-center justify-between border-b border-line px-5 py-4">
                    <h2 className="text-sm font-semibold">Donor wall</h2>
                    <span className="text-xs text-muted">
                      {donations.length} donation{donations.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  {!donationsLoaded ? (
                    <div className="space-y-3 p-5">
                      <div className="skeleton h-10 w-full rounded-lg" />
                      <div className="skeleton h-10 w-full rounded-lg" />
                    </div>
                  ) : donations.length === 0 ? (
                    <p className="px-5 py-8 text-center text-sm text-muted">
                      No donations yet. Be the first backer.
                    </p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {donations.map((d, i) => (
                        <li
                          key={`${d.txHash}-${i}`}
                          className="flex items-start gap-3 px-5 py-3.5"
                        >
                          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent/15 text-xs font-semibold uppercase text-accent">
                            {d.donor.slice(2, 4)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <a
                                href={`${EXPLORER}/address/${d.donor}`}
                                target="_blank"
                                rel="noreferrer"
                                className="font-mono text-xs text-fg hover:text-accent"
                              >
                                {short(d.donor)}
                              </a>
                              <span className="text-xs font-semibold text-accent">
                                {formatEth(d.amount)} ETH
                              </span>
                            </div>
                            {d.note && (
                              <p className="mt-1 break-words text-sm text-fg/80">
                                “{d.note}”
                              </p>
                            )}
                            <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                              <span>{timeAgo(d.blockTime)}</span>
                              <span>·</span>
                              <a
                                href={`${EXPLORER}/tx/${d.txHash}`}
                                target="_blank"
                                rel="noreferrer"
                                className="underline underline-offset-2 hover:text-fg"
                              >
                                tx
                              </a>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>

              {/* Right: money state + actions */}
              <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
                <section className="rounded-2xl border border-line bg-surface p-5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                    Raised so far
                  </p>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-3xl font-semibold tracking-tight">
                      {formatEth(raised)}
                    </span>
                    <span className="text-sm text-muted">ETH</span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    of {formatEth(goal)} ETH goal · {pct}%
                  </p>
                  <div className="mt-4">
                    <ProgressBar
                      raised={raised}
                      goal={goal}
                      tone={status === "failed" ? "muted" : "accent"}
                    />
                  </div>

                  <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-4 text-xs">
                    <div>
                      <dt className="text-muted">Backers</dt>
                      <dd className="mt-0.5 font-medium">
                        {chainCampaign
                          ? apiCampaign?.donorCount ?? "—"
                          : apiCampaign?.donorCount ?? "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">
                        {status === "active" ? "Time left" : "Deadline"}
                      </dt>
                      <dd className="mt-0.5 font-mono tabular-nums">
                        {status === "active"
                          ? countdown(remaining)
                          : new Date(Number(deadline) * 1000).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                            })}
                      </dd>
                    </div>
                  </dl>
                </section>

                {contractReady ? (
                  <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
                    {/* ---------- Active: donate ---------- */}
                    {status === "active" && (
                      <>
                        <h2 className="text-sm font-semibold">Back this campaign</h2>
                        {!isConnected ? (
                          <ConnectPrompt label="Connect your wallet to donate. You can browse campaigns without connecting." />
                        ) : isCreator ? (
                          <p className="rounded-xl border border-line bg-surface-2/60 p-3 text-xs leading-relaxed text-muted">
                            You created this campaign, so you can&apos;t donate to
                            it. Share the link to get backers.
                          </p>
                        ) : (
                          <form onSubmit={submitDonate} className="space-y-3">
                            <label className="block text-xs text-muted">
                              Amount (ETH)
                              <input
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                inputMode="decimal"
                                placeholder="0.005"
                                className="mt-1.5 w-full rounded-lg border border-line bg-bg px-3 py-2.5 font-mono text-sm text-fg placeholder:text-muted/50"
                              />
                            </label>
                            <div className="flex flex-wrap gap-1.5">
                              {PRESETS.map((p) => (
                                <button
                                  type="button"
                                  key={p}
                                  onClick={() => setAmount(p)}
                                  className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                                    amount === p
                                      ? "border-accent/50 bg-accent/15 text-accent"
                                      : "border-line text-muted hover:text-fg"
                                  }`}
                                >
                                  {p} ETH
                                </button>
                              ))}
                            </div>
                            <label className="block text-xs text-muted">
                              Leave a note{" "}
                              <span className="text-muted/60">(optional)</span>
                              <textarea
                                value={note}
                                onChange={(e) => setNote(e.target.value)}
                                maxLength={MAX_NOTE_LENGTH}
                                rows={2}
                                placeholder="Good luck!"
                                className="mt-1.5 w-full resize-none rounded-lg border border-line bg-bg px-3 py-2 text-sm text-fg placeholder:text-muted/50"
                              />
                            </label>
                            <div className="flex justify-between text-[10px] text-muted">
                              <span>Test ETH only — Sepolia</span>
                              <span>{note.length}/{MAX_NOTE_LENGTH}</span>
                            </div>
                            <button
                              disabled={busy}
                              className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-fg transition hover:bg-accent-strong disabled:opacity-50"
                            >
                              {busy && action === "donate"
                                ? `${actionLabel}…`
                                : `Donate ${amount ? `${amount} ETH` : ""}`}
                            </button>
                          </form>
                        )}
                      </>
                    )}

                    {/* ---------- Success ---------- */}
                    {status === "success" && (
                      <>
                        <h2 className="text-sm font-semibold">
                          {withdrawn ? "Funds withdrawn" : "Goal reached"}
                        </h2>
                        {!withdrawn ? (
                          <>
                            <p className="text-xs leading-relaxed text-muted">
                              The goal was met. Anyone can finalize the campaign to
                              send the funds to the creator&apos;s wallet.
                            </p>
                            {!isConnected ? (
                              <ConnectPrompt label="Connect your wallet to finalize the campaign. The payout goes to the creator." />
                            ) : (
                              <button
                                onClick={submitWithdraw}
                                disabled={busy}
                                className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-fg transition hover:bg-accent-strong disabled:opacity-50"
                              >
                                {busy && action === "withdraw"
                                  ? `${actionLabel}…`
                                  : "Withdraw for creator"}
                              </button>
                            )}
                          </>
                        ) : pendingProceeds > 0n ? (
                          <>
                            <p className="text-xs leading-relaxed text-muted">
                              The creator&apos;s wallet rejected the payout, so{" "}
                              {formatEth(pendingProceeds)} ETH is held for them to pull.
                            </p>
                            {isConnected && isCreator ? (
                              <button
                                onClick={submitClaimProceeds}
                                disabled={busy}
                                className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-fg transition hover:bg-accent-strong disabled:opacity-50"
                              >
                                {busy && action === "claimProceeds"
                                  ? `${actionLabel}…`
                                  : `Claim proceeds (${formatEth(pendingProceeds)} ETH)`}
                              </button>
                            ) : (
                              <p className="text-xs text-muted">
                                Only the creator can claim pending proceeds.
                              </p>
                            )}
                          </>
                        ) : (
                          <p className="text-xs leading-relaxed text-muted">
                            The campaign succeeded and the creator already received{" "}
                            {formatEth(raised)} ETH.
                          </p>
                        )}
                      </>
                    )}

                    {/* ---------- Failed ---------- */}
                    {status === "failed" && (
                      <>
                        <h2 className="text-sm font-semibold">Campaign missed its goal</h2>
                        {refundable > 0n ? (
                          <>
                            <p className="text-xs leading-relaxed text-muted">
                              You can claim back what you donated. The refund goes
                              straight to your wallet.
                            </p>
                            {!isConnected ? (
                              <ConnectPrompt label="Connect the wallet you donated with to claim your refund." />
                            ) : (
                              <button
                                onClick={submitRefund}
                                disabled={busy}
                                className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-fg transition hover:bg-accent-strong disabled:opacity-50"
                              >
                                {busy && action === "claimRefund"
                                  ? `${actionLabel}…`
                                  : `Claim refund (${formatEth(refundable)} ETH)`}
                              </button>
                            )}
                          </>
                        ) : (
                          <p className="text-xs leading-relaxed text-muted">
                            Donations were never sent to the creator. Each donor
                            claims their own refund from the contract.
                          </p>
                        )}
                        {BigInt(refundedTotal) > 0n && (
                          <p className="text-[11px] text-muted">
                            Refunded so far: {formatEth(refundedTotal)} ETH
                          </p>
                        )}
                      </>
                    )}

                    {/* ---------- Transaction feedback ---------- */}
                    {receipt.isSuccess && hash && (
                      <div className="rounded-xl border border-accent/30 bg-accent/10 p-3 text-xs text-accent">
                        Transaction confirmed.{" "}
                        <a
                          href={`${EXPLORER}/tx/${hash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="underline underline-offset-2"
                        >
                          View on Etherscan ↗
                        </a>
                      </div>
                    )}
                    {hash && receiptPending && (
                      <p className="text-xs text-muted">Waiting for confirmation…</p>
                    )}
                    {receipt.isError && (
                      <p className="text-xs text-danger">
                        Transaction failed:{" "}
                        {errorText(receipt.error)?.slice(0, 140)}
                      </p>
                    )}
                    {(writeError || formError) && (
                      <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
                        {formError ?? errorText(writeError)}
                      </p>
                    )}
                  </section>
                ) : (
                  <p className="rounded-2xl border border-warn/30 bg-warn/10 p-4 text-xs text-warn">
                    Contract address not configured. Set{" "}
                    <code className="font-mono">NEXT_PUBLIC_URUNAN_ADDRESS</code>.
                  </p>
                )}

                <p className="px-1 text-[11px] leading-relaxed text-muted">
                  Balance figures are read straight from the contract. If the goal
                  is met by the deadline, the creator withdraws. If it falls
                  short, each donor claims their own refund.
                </p>
              </aside>
            </div>
          )}
        </main>
      </div>
      <SiteFooter />
    </>
  );
}
