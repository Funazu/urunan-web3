import { API_URL } from "./contract";

export type Campaign = {
  id: string;
  creator: string;
  title: string;
  description: string;
  imageUrl: string;
  goal: string;
  deadline: number;
  raised: string;
  donorCount: number;
  withdrawn: boolean;
  refundedTotal: string;
  status: "active" | "success" | "failed";
  txHash: string;
  blockNumber: string;
};

export type Donation = {
  donor: string;
  amount: string;
  note: string;
  blockTime: string;
  blockNumber: string;
  txHash: string;
};

export type CampaignListResponse = {
  items: Campaign[];
  total: number;
};

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { cache: "no-store" });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { message?: string | string[] };
      if (body.message) {
        message = Array.isArray(body.message) ? body.message.join(", ") : body.message;
      }
    } catch {
      // keep default message
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export function fetchCampaigns(params: {
  status?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}) {
  const q = new URLSearchParams();
  if (params.status) q.set("status", params.status);
  if (params.sort) q.set("sort", params.sort);
  if (params.limit) q.set("limit", String(params.limit));
  if (params.offset) q.set("offset", String(params.offset));
  return getJson<CampaignListResponse>(`/campaigns?${q.toString()}`);
}

export function fetchCampaign(id: string) {
  return getJson<Campaign>(`/campaigns/${id}`);
}

export function fetchDonations(id: string, limit = 50) {
  return getJson<{ items: Donation[] }>(`/campaigns/${id}/donations?limit=${limit}`);
}

export function fetchHealth() {
  return getJson<{
    ok: boolean;
    rpc: string;
    lastIndexedBlock: number | null;
    chainHead: number | null;
    lag: number | null;
    lastError: string | null;
  }>("/health");
}
