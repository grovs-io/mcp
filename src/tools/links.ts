import type { SearchLinksParams } from "../api-client.js";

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
