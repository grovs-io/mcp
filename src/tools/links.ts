import type { SearchLinksParams } from "../api-client.js";
import { slugify, type Obj } from "./utils.js";

export const LINK_SORT_FIELDS = [
  "name",
  "title",
  "path",
  "created_at",
  "updated_at",
  "tags",
  "active",
  "sdk_generated",
  "campaign_id",
  "ads_platform",
  "views",
  "opens",
  "installs",
  "reinstalls",
  "time_spent",
  "reactivations",
  "app_opens",
  "user_referred",
  "revenue",
] as const;

export interface SearchLinksToolArgs {
  page?: number;
  limit?: number;
  search?: string;
  sort_by?: string;
  sort_order?: "asc" | "desc";
  start_date?: string;
  end_date?: string;
  platform?: string;
  campaign_id?: number;
  status?: "active" | "archived" | "all";
}

export function toSearchLinksParams(a: SearchLinksToolArgs): SearchLinksParams {
  const p: SearchLinksParams = {};
  if (a.page !== undefined) p.page = a.page;
  if (a.limit !== undefined) p.per_page = a.limit;
  if (a.search !== undefined) p.term = a.search;
  if (a.sort_by !== undefined) p.sort_by = a.sort_by;
  if (a.sort_order !== undefined) p.ascending = a.sort_order === "asc";
  if (a.start_date !== undefined) p.start_date = a.start_date;
  if (a.end_date !== undefined) p.end_date = a.end_date;
  if (a.platform !== undefined) p.platform = a.platform;
  if (a.campaign_id !== undefined) p.campaign_id = a.campaign_id;
  if (a.status === "archived") p.active = false;
  if (a.status === "all") p.active = null;
  return p;
}

// A URL string opens the app if installed, else that URL.
// open_app_if_installed: false goes to the URL without trying the app. null removes the redirect.
export type RedirectInput = string | { url: string; open_app_if_installed?: boolean } | null;
export interface Redirect {
  url: string;
  open_app_if_installed: boolean;
}

export const REDIRECT_PLATFORMS = ["ios", "android", "desktop"] as const;

function toRedirect(input: RedirectInput): Redirect | undefined {
  if (input === null) return undefined;
  if (typeof input === "string") return { url: input, open_app_if_installed: true };
  return { url: input.url, open_app_if_installed: input.open_app_if_installed ?? true };
}

export function normalizeRedirects(input: Record<string, RedirectInput>): Record<string, Redirect> {
  const out: Record<string, Redirect> = {};
  for (const p of REDIRECT_PLATFORMS) {
    if (!(p in input)) continue;
    const r = toRedirect(input[p]);
    if (r) out[p] = r;
  }
  return out;
}

// The backend removes every platform missing from the payload, so unchanged ones are sent again.
export function mergeRedirects(
  current: Obj,
  incoming: Record<string, RedirectInput>,
): Record<string, Redirect> {
  const out: Record<string, Redirect> = {};
  for (const p of REDIRECT_PLATFORMS) {
    if (p in incoming) {
      const r = toRedirect(incoming[p]);
      if (r) out[p] = r;
      continue;
    }
    const existing = current[`${p}_custom_redirect`] as Obj | null | undefined;
    if (existing?.url) {
      out[p] = {
        url: String(existing.url),
        open_app_if_installed: existing.open_app_if_installed !== false,
      };
    }
  }
  return out;
}

export function pathFromName(name: string): string | undefined {
  return /[a-z0-9]/i.test(name) ? slugify(name) : undefined;
}
