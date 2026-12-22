import type { RedirectInput, Redirect } from "./tools/links.js";

const DEFAULT_BASE_URL = "https://mcp.grovs.io";
const REQUEST_TIMEOUT_MS = 30_000;

function baseUrl(): string {
  return (process.env.GROVS_API_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

export const HEAVY_TIMEOUT_MS = 95_000;

export interface RequestOptions {
  timeoutMs?: number;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public retryAfter?: number,
    public body?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const WRITE_SCOPE_REQUIRED =
  "This connection is read-only. To get write access, revoke the app under Account → Connected Apps, then reconnect and tick Allow changes.";

const CONFIRMATION_REQUIRED =
  "This action needs the user's approval. Show the user what will happen, ask them to approve, then call again with confirm: true.";

const QUOTA_EXCEEDED =
  "Messaging is paused: this project is over its free MAU quota. Upgrade the plan in the Grovs dashboard to send again.";

const NO_NORTH_STAR = "No north star is set — set one with set_north_star or in the dashboard.";

function errorFrom(res: Response, body: unknown): ApiError {
  const data = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const code = typeof data.error_code === "string" ? data.error_code : undefined;
  const header = res.headers?.get?.("Retry-After");
  const retryRaw = data.retry_after ?? header;
  const retryAfter = retryRaw === undefined || retryRaw === null ? undefined : Number(retryRaw);
  // Funnel/paths reports answer the bare code "no_north_star" (no error_code), not a sentence.
  if (data.error === "no_north_star") {
    return new ApiError(res.status, NO_NORTH_STAR, "no_north_star");
  }
  if (code === "rate_limited") {
    const wait =
      retryAfter !== undefined && !Number.isNaN(retryAfter)
        ? ` Try again in ${retryAfter} seconds.`
        : " Try again shortly.";
    return new ApiError(res.status, `Grovs rate limit reached.${wait}`, code, retryAfter);
  }
  if (code === "write_scope_required") {
    return new ApiError(res.status, WRITE_SCOPE_REQUIRED, code);
  }
  if (code === "confirmation_required") {
    return new ApiError(res.status, CONFIRMATION_REQUIRED, code, undefined, data);
  }
  if (code === "quota_exceeded") {
    return new ApiError(res.status, QUOTA_EXCEEDED, code);
  }
  const msg = data.error || data.message || res.statusText;
  return new ApiError(res.status, String(msg), code, retryAfter);
}

async function request(
  method: string,
  path: string,
  token: string,
  body?: unknown,
  opts: RequestOptions = {},
): Promise<unknown> {
  const timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        // Without this, Rails can't resolve a JSON format and falls back to an empty public/404.html.
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") {
      throw new ApiError(0, `Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw new ApiError(0, `Network error: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (res.status === 204) return {};

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    if (!res.ok) {
      const reason = res.statusText ? ` ${res.statusText}` : "";
      throw new ApiError(res.status, `Grovs server error (HTTP ${res.status}${reason})`);
    }
    throw new ApiError(res.status, "Invalid JSON response from server");
  }

  if (!res.ok) throw errorFrom(res, data);
  return data;
}

const UNAVAILABLE =
  "This feature is not available on this Grovs server (it may need the Enterprise Edition). Check the features list in get_status.";

// Project subpaths that exist only on Enterprise Edition servers.
const EE_PREFIXES = [
  "segments",
  "push_campaigns",
  "in_app_campaigns",
  "in_app_settings",
  "journeys",
  "purchases",
  "event_destinations",
  "north_star",
  "funnels",
  "analytics/north-star",
  "analytics/screens",
  "analytics/paths",
];

function isEeSubpath(subpath: string): boolean {
  return EE_PREFIXES.some((p) => subpath === p || subpath.startsWith(`${p}/`));
}

function assertSegments(id: string, subpath: string): void {
  const bad = (s: string) => s === "" || s === "." || s === "..";
  if (bad(id) || (subpath !== "" && subpath.split("/").some(bad)))
    throw new ApiError(0, "Invalid ID in request path");
}

function unavailable(err: unknown): unknown {
  // A missing EE route answers {"error":"Not Found"} as JSON, or an empty/HTML 404 without Accept.
  if (
    err instanceof ApiError &&
    err.status === 404 &&
    (err.message === "Not Found" || err.message.startsWith("Grovs server error (HTTP 404"))
  ) {
    return new ApiError(404, UNAVAILABLE, err.code);
  }
  return err;
}

export type Method = "POST" | "PUT" | "PATCH" | "DELETE";

/** Any verb on /mcp/projects/:id/<subpath>; writes use the dashboard's verbs. */
export async function projectRequest(
  token: string,
  method: Method,
  projectId: string,
  subpath: string,
  body: object = {},
  opts?: RequestOptions,
): Promise<unknown> {
  assertSegments(projectId, subpath);
  try {
    return await request(
      method,
      `/api/v1/mcp/projects/${encodeURIComponent(projectId)}/${subpath}`,
      token,
      body,
      opts,
    );
  } catch (err) {
    throw isEeSubpath(subpath) ? unavailable(err) : err;
  }
}

export function projectPost(
  token: string,
  projectId: string,
  subpath: string,
  body: object = {},
  opts?: RequestOptions,
): Promise<unknown> {
  return projectRequest(token, "POST", projectId, subpath, body, opts);
}

/** Any verb on /mcp/instances/:id[/<subpath>]; :id is the instance hashid from get_status. */
export async function instanceRequest(
  token: string,
  method: Method,
  instanceId: string,
  subpath: string,
  body: object = {},
  opts?: RequestOptions,
): Promise<unknown> {
  assertSegments(instanceId, subpath);
  const tail = subpath ? `/${subpath}` : "";
  return request(
    method,
    `/api/v1/mcp/instances/${encodeURIComponent(instanceId)}${tail}`,
    token,
    body,
    opts,
  );
}

// --- Status ---

export async function getStatus(token: string): Promise<unknown> {
  return request("GET", "/api/v1/mcp/status", token, undefined, { timeoutMs: HEAVY_TIMEOUT_MS });
}

// --- Usage ---

export async function getUsage(token: string, instanceId: string): Promise<unknown> {
  return request("GET", `/api/v1/mcp/usage?instance_id=${encodeURIComponent(instanceId)}`, token);
}

// --- Projects ---

export async function createProject(token: string, name: string): Promise<unknown> {
  return request("POST", "/api/v1/mcp/projects", token, { name });
}

// --- Links ---

export type CustomRedirect = RedirectInput | Redirect;

export interface CreateLinkData {
  name: string;
  path?: string;
  title?: string;
  subtitle?: string;
  image_url?: string;
  tags?: string[];
  data?: Record<string, unknown>;
  custom_redirects?: Record<string, CustomRedirect>;
  campaign_id?: number;
  show_preview_ios?: boolean;
  show_preview_android?: boolean;
  ads_platform?: string;
  tracking_source?: string;
  tracking_medium?: string;
  tracking_campaign?: string;
  hidden?: boolean;
}

export async function createLink(
  token: string,
  projectId: string,
  data: CreateLinkData,
): Promise<unknown> {
  return request(
    "POST",
    `/api/v1/mcp/links?project_id=${encodeURIComponent(projectId)}`,
    token,
    data,
  );
}

export async function getLink(token: string, projectId: string, path: string): Promise<unknown> {
  assertSegments(path, "");
  return request(
    "GET",
    `/api/v1/mcp/links/by-path/${encodeURIComponent(path)}?project_id=${encodeURIComponent(projectId)}`,
    token,
  );
}

export interface UpdateLinkData {
  name?: string;
  path?: string;
  title?: string;
  subtitle?: string;
  image_url?: string;
  tags?: string[];
  data?: string;
  custom_redirects?: Record<string, CustomRedirect>;
  campaign_id?: number;
  show_preview_ios?: boolean;
  show_preview_android?: boolean;
  ads_platform?: string;
  tracking_source?: string;
  tracking_medium?: string;
  tracking_campaign?: string;
  hidden?: boolean;
}

export async function updateLink(
  token: string,
  projectId: string,
  linkId: number,
  data: UpdateLinkData,
): Promise<unknown> {
  return request(
    "PATCH",
    `/api/v1/mcp/links/${encodeURIComponent(linkId)}?project_id=${encodeURIComponent(projectId)}`,
    token,
    data,
  );
}

export async function archiveLink(
  token: string,
  projectId: string,
  linkId: number,
): Promise<unknown> {
  return request(
    "DELETE",
    `/api/v1/mcp/links/${encodeURIComponent(linkId)}?project_id=${encodeURIComponent(projectId)}`,
    token,
    { confirm: true },
  );
}

export interface SearchLinksParams {
  page?: number;
  per_page?: number;
  term?: string;
  sort_by?: string;
  ascending?: boolean;
  start_date?: string;
  end_date?: string;
  platform?: string;
  campaign_id?: number;
  active?: boolean;
  link_id?: number;
}

export async function searchLinks(
  token: string,
  projectId: string,
  params: SearchLinksParams,
): Promise<unknown> {
  return request(
    "POST",
    `/api/v1/mcp/links/search?project_id=${encodeURIComponent(projectId)}`,
    token,
    params,
  );
}

// --- Analytics ---

export interface AnalyticsParams {
  start_date?: string;
  end_date?: string;
  platform?: string;
}

export async function getAnalyticsOverview(
  token: string,
  projectId: string,
  params: AnalyticsParams,
): Promise<unknown> {
  return request(
    "POST",
    `/api/v1/mcp/analytics/overview?project_id=${encodeURIComponent(projectId)}`,
    token,
    params,
    { timeoutMs: HEAVY_TIMEOUT_MS },
  );
}

export interface LinkAnalyticsParams {
  path: string;
  start_date?: string;
  end_date?: string;
}

export async function getLinkAnalytics(
  token: string,
  projectId: string,
  params: LinkAnalyticsParams,
): Promise<unknown> {
  return request(
    "POST",
    `/api/v1/mcp/analytics/link?project_id=${encodeURIComponent(projectId)}`,
    token,
    params,
    { timeoutMs: HEAVY_TIMEOUT_MS },
  );
}

export interface TopLinksParams {
  start_date?: string;
  end_date?: string;
  platform?: string;
  limit?: number;
}

export async function getTopLinks(
  token: string,
  projectId: string,
  params: TopLinksParams,
): Promise<unknown> {
  return request(
    "POST",
    `/api/v1/mcp/analytics/top_links?project_id=${encodeURIComponent(projectId)}`,
    token,
    params,
    { timeoutMs: HEAVY_TIMEOUT_MS },
  );
}

// --- Configuration ---

export async function configureRedirects(
  token: string,
  projectId: string,
  config: Record<string, unknown>,
): Promise<unknown> {
  return request(
    "PUT",
    `/api/v1/mcp/redirects?project_id=${encodeURIComponent(projectId)}`,
    token,
    config,
  );
}

export async function configureSdk(
  token: string,
  instanceId: string,
  config: Record<string, unknown>,
): Promise<unknown> {
  return request(
    "PUT",
    `/api/v1/mcp/sdk?instance_id=${encodeURIComponent(instanceId)}`,
    token,
    config,
  );
}

// --- Campaigns ---

export async function createCampaign(
  token: string,
  projectId: string,
  name: string,
): Promise<unknown> {
  return request(
    "POST",
    `/api/v1/mcp/campaigns?project_id=${encodeURIComponent(projectId)}`,
    token,
    { name },
  );
}

export interface SearchCampaignsParams {
  page?: number;
  per_page?: number;
  term?: string;
  sort_by?: string;
  ascendent?: boolean;
  start_date?: string;
  end_date?: string;
  platform?: string;
  archived?: boolean;
}

export async function searchCampaigns(
  token: string,
  projectId: string,
  params: SearchCampaignsParams,
): Promise<unknown> {
  return request(
    "POST",
    `/api/v1/mcp/campaigns/search?project_id=${encodeURIComponent(projectId)}`,
    token,
    params,
  );
}

export async function archiveCampaign(
  token: string,
  projectId: string,
  campaignId: number,
): Promise<unknown> {
  return request(
    "DELETE",
    `/api/v1/mcp/campaigns/${encodeURIComponent(campaignId)}?project_id=${encodeURIComponent(projectId)}`,
    token,
    { confirm: true },
  );
}
