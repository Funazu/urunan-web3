"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createConfig, http, WagmiProvider } from "wagmi";
import { sepolia } from "wagmi/chains";
import { injected } from "wagmi/connectors";

const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";

const config = createConfig({
  chains: [sepolia],
  connectors: [injected()],
  // wagmi v3 batches reads into Multicall3 by default; plain eth_call per read
  // works on every RPC (including local anvil) and we only have a few reads.
  batch: { multicall: false },
  transports: {
    [sepolia.id]: http(RPC_URL),
  },
});

const queryClient = new QueryClient();

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiProvider>
  );
}
