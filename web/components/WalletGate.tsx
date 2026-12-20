"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import {
  useAccount,
  useConnect,
  useConnectors,
  useDisconnect,
  useSwitchChain,
  useChainId,
} from "wagmi";
import { CHAIN_ID, short } from "../lib/contract";

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-sm font-bold text-accent-fg">
        U
      </span>
      <span className="text-sm font-semibold tracking-tight">
        Urunan
        <span className="ml-1.5 hidden text-[10px] font-normal uppercase tracking-widest text-muted sm:inline">
          Sepolia
        </span>
      </span>
    </Link>
  );
}

const emptySubscribe = () => () => {};

/// False on the server and during hydration, true afterwards. Keeps wallet
/// state (which depends on the injected provider) from mismatching SSR.
export function useHydrated() {
  return useSyncExternalStore(emptySubscribe, () => true, () => false);
}

export function ConnectButton() {
  const hydrated = useHydrated();
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const connectors = useConnectors();
  const { connect, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: isSwitching } = useSwitchChain();

  if (!hydrated) {
    return (
      <span className="rounded-lg border border-line bg-surface px-3.5 py-2 text-xs font-semibold text-muted">
        Connect Wallet
      </span>
    );
  }

  if (isConnected && address) {
    const wrongChain = chainId !== CHAIN_ID;
    return (
      <div className="flex items-center gap-2">
        {wrongChain && (
          <button
            onClick={() => switchChain({ chainId: CHAIN_ID })}
            disabled={isSwitching}
            className="rounded-lg border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-xs font-medium text-warn"
          >
            {isSwitching ? "Switching…" : "Switch to Sepolia"}
          </button>
        )}
        <span className="rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-muted">
          {short(address)}
        </span>
        <button
          onClick={() => disconnect()}
          className="text-xs text-muted underline underline-offset-2 hover:text-fg"
        >
          Disconnect
        </button>
      </div>
    );
  }

  const connector = connectors[0];
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        disabled={isPending || !connector}
        onClick={() => connector && connect({ connector })}
        className="rounded-lg bg-accent px-3.5 py-2 text-xs font-semibold text-accent-fg transition hover:bg-accent-strong disabled:opacity-50"
      >
        {isPending ? "Check your wallet…" : "Connect Wallet"}
      </button>
      {!connector && (
        <span className="text-[10px] text-muted">Install MetaMask or Rabby</span>
      )}
      {error && <span className="max-w-[220px] text-right text-[10px] text-danger">{error.message.split("\n")[0]}</span>}
    </div>
  );
}

export function TopBar({ children }: { children?: React.ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-3 py-5">
      <div className="flex items-center gap-4">
        <Logo />
        {children}
      </div>
      <ConnectButton />
    </header>
  );
}

/// Rendered in place of forms when the wallet is not connected yet.
export function ConnectPrompt({ label }: { label: string }) {
  const { isConnected } = useAccount();
  if (isConnected) return null;
  return (
    <p className="rounded-xl border border-line bg-surface-2/60 p-3 text-xs leading-relaxed text-muted">
      {label}
    </p>
  );
}
