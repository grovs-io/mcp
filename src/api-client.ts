import type { RedirectInput, Redirect } from "./tools/links.js";

const DEFAULT_BASE_URL = "https://mcp.grovs.io";
const REQUEST_TIMEOUT_MS = 30_000;

function baseUrl(): string {
  return process.env.GROVS_API_URL || DEFAULT_BASE_URL;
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
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function errorFrom(res: Response, data: Record<string, unknown>): ApiError {
  const code = typeof data.error_code === "string" ? data.error_code : undefined;
  const header = res.headers?.get?.("Retry-After");
  const retryRaw = data.retry_after ?? header;
  const retryAfter = retryRaw === undefined || retryRaw === null ? undefined : Number(retryRaw);
  if (code === "rate_limited") {
    const wait =
      retryAfter !== undefined && !Number.isNaN(retryAfter)
        ? ` Try again in ${retryAfter} seconds.`
        : " Try again shortly.";
    return new ApiError(res.status, `Grovs rate limit reached.${wait}`, code, retryAfter);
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

  if (!res.ok) throw errorFrom(res, data as Record<string, unknown>);
  return data;
}

const UNAVAILABLE =
  "This feature is not available on this Grovs server (it may need the Enterprise Edition). Check the features list in get_status.";

export async function projectPost(
  token: string,
  projectId: string,
  subpath: string,
  body: object = {},
  opts?: RequestOptions,
): Promise<unknown> {
  try {
    return await request(
      "POST",
      `/api/v1/mcp/projects/${encodeURIComponent(projectId)}/${subpath}`,
      token,
      body,
      opts,
    );
  } catch (err) {
    // A missing EE route answers {"error":"Not Found"} as JSON, or an empty/HTML 404 without Accept.
    if (
      err instanceof ApiError &&
      err.status === 404 &&
      (err.message === "Not Found" || err.message.startsWith("Grovs server error (HTTP 404"))
    ) {
      throw new ApiError(404, UNAVAILABLE, err.code);
    }
    throw err;
  }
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
  );
}
