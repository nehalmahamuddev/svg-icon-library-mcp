import type { CollectionRecord, IconRecord, LibraryStats } from "./types";

const API_BASE = "/api";

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  }
  return res.json() as Promise<T>;
}

export async function fetchStats(): Promise<LibraryStats> {
  return fetchJson<LibraryStats>(`${API_BASE}/stats`);
}

export async function fetchLicenses(): Promise<{ name: string; count: number }[]> {
  const data = await fetchJson<{ licenses: { name: string; count: number }[] }>(
    `${API_BASE}/licenses`
  );
  return data.licenses;
}

export interface IconsQueryParams {
  q?: string;
  license?: string;
  style?: string;
  collection_id?: number | null;
  limit?: number;
  offset?: number;
  include_svg?: boolean;
}

export interface IconsResponse {
  icons: IconRecord[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

export async function fetchIcons(params: IconsQueryParams = {}): Promise<IconsResponse> {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.license && params.license !== "any") qs.set("license", params.license);
  if (params.style && params.style !== "any") qs.set("style", params.style);
  if (params.collection_id != null) qs.set("collection_id", String(params.collection_id));
  if (params.limit != null) qs.set("limit", String(params.limit));
  if (params.offset != null) qs.set("offset", String(params.offset));
  qs.set("include_svg", params.include_svg === false ? "0" : "1");
  return fetchJson<IconsResponse>(`${API_BASE}/icons?${qs.toString()}`);
}

export async function fetchIconById(id: number): Promise<IconRecord> {
  const data = await fetchJson<{ icon: IconRecord }>(`${API_BASE}/icons/${id}`);
  return data.icon;
}

export async function fetchRandomIcon(): Promise<IconRecord> {
  const data = await fetchJson<{ icon: IconRecord }>(`${API_BASE}/icons/random`);
  return data.icon;
}

export async function saveIconToLibrary(
  id: number,
  svg: string,
  title?: string
): Promise<{ ok: boolean; id: number; byte_size: number }> {
  return fetchJson(`${API_BASE}/icons/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ svg, title }),
  });
}

export async function fetchCollections(
  q = "",
  limit = 40,
  offset = 0,
  includeSvg = true
): Promise<{ collections: CollectionRecord[]; total: number; has_more: boolean }> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (q) qs.set("q", q);
  if (!includeSvg) qs.set("include_svg", "0");
  return fetchJson(`${API_BASE}/collections?${qs.toString()}`);
}

export async function fetchCollectionById(id: number): Promise<CollectionRecord> {
  const data = await fetchJson<{ collection: CollectionRecord }>(`${API_BASE}/collections/${id}`);
  return data.collection;
}
