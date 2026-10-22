const DEFAULT_BASE_URL = "https://mcp.grovs.io";
const REQUEST_TIMEOUT_MS = 30_000;

function baseUrl(): string {
  return process.env.GROVS_API_URL || DEFAULT_BASE_URL;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public errorCode?: string,
    public retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// Turns the backend's error_code into advice the model can act on.
function errorMessage(
  msg: string,
  code: string | undefined,
  retryAfter: number | undefined,
): string {
  switch (code) {
    case "rate_limited":
      return `Rate limited by Grovs. Wait ${retryAfter ?? 60}s before calling again.`;
    case "clickhouse_unavailable":
      return "Grovs analytics are temporarily unavailable. Try again in a few minutes.";
    case "segment_busy":
      return `${msg} Wait a few seconds and retry.`;
    case "query_too_heavy":
    case "retention_window_exceeded":
    case "heavy_filter_in_cold":
      return `${msg} Narrow the date range or drop a filter.`;
    case "field_not_allowed":
      return `${msg} Identifiers and identity-like properties are not exposed through MCP.`;
    default:
      return msg;
  }
}

async function request(
  method: string,
  path: string,
  token: string,
  body?: unknown,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") {
      throw new ApiError(0, "Request timed out");
    }
    throw new ApiError(0, `Network error: ${err instanceof Error ? err.message : String(err)}`);
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    if (!res.ok) {
      throw new ApiError(res.status, res.statusText || "Unknown error");
    }
    throw new ApiError(res.status, "Invalid JSON response from server");
  }

  if (!res.ok) {
    const obj = (data ?? {}) as Record<string, unknown>;
    const msg = String(obj.error || obj.message || res.statusText);
    const code = typeof obj.error_code === "string" ? obj.error_code : undefined;
    const header = res.headers?.get?.("Retry-After");
    // Retry-After may also be an HTTP date; a non-number falls back to the default wait.
    const headerSeconds = header && Number.isFinite(Number(header)) ? Number(header) : undefined;
    const retryAfter = typeof obj.retry_after === "number" ? obj.retry_after : headerSeconds;
    throw new ApiError(res.status, errorMessage(msg, code, retryAfter), code, retryAfter);
  }

  return data;
}

// --- Status ---

export async function getStatus(token: string): Promise<unknown> {
  return request("GET", "/api/v1/mcp/status", token);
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

// Per-platform redirect:
//   • string                                       → app + custom URL (open app if installed, else this URL)
//   • { url, open_app_if_installed?: boolean }    → explicit form; false skips the app-open attempt
export type CustomRedirect = string | { url: string; open_app_if_installed?: boolean };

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
  data?: Record<string, unknown>;
  custom_redirects?: Record<string, CustomRedirect>;
  campaign_id?: number;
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
  limit?: number;
  search?: string;
  sort_by?: string;
  sort_order?: string;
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

// --- Project-scoped routes (analytics, dashboards, audience, engagement) ---

// Segment materialization and breakdowns may take 40s each on the backend.
const SLOW_TIMEOUT_MS = 90_000;

function projectPost(
  token: string,
  projectId: string,
  path: string,
  body: object = {},
  timeoutMs?: number,
): Promise<unknown> {
  return request(
    "POST",
    `/api/v1/mcp/projects/${encodeURIComponent(projectId)}/${path}`,
    token,
    body,
    timeoutMs,
  );
}

export type Filter = {
  field: string;
  operator: "is" | "is_not" | "contains";
  value: string | string[];
};

export interface DateRange {
  start_date?: string;
  end_date?: string;
  platform?: string;
}

export interface MetricQueryParams extends DateRange {
  metric: string;
  group_by?: string;
  granularity?: string;
  compare?: boolean;
  limit?: number;
  filters?: Filter[];
}

export const queryMetric = (token: string, projectId: string, params: MetricQueryParams) =>
  projectPost(token, projectId, "analytics/query", params);

export const getKeyMetrics = (token: string, projectId: string, params: DateRange) =>
  projectPost(token, projectId, "analytics/key-metrics", params);

export const getRetention = (
  token: string,
  projectId: string,
  params: DateRange & { granularity?: string },
) => projectPost(token, projectId, "analytics/retention", params);

export const listEventFields = (token: string, projectId: string, params: DateRange) =>
  projectPost(token, projectId, "analytics/events/fields", params);

export const getFieldValues = (
  token: string,
  projectId: string,
  params: DateRange & { field: string; q?: string },
) => projectPost(token, projectId, "analytics/events/field-values", params);

export const searchEvents = (
  token: string,
  projectId: string,
  params: {
    start_date?: string;
    end_date?: string;
    filters?: Filter[];
    search?: string;
    limit?: number;
  },
) => projectPost(token, projectId, "analytics/events", params);

export const listDashboards = (token: string, projectId: string) =>
  projectPost(token, projectId, "dashboards/list");

export interface WidgetInput {
  title: string;
  viz: string;
  size: string;
  query: {
    metric: string;
    group_by?: string;
    granularity?: string;
    compare?: boolean;
    limit?: number;
  };
  filters: Filter[];
}

export const createDashboard = (
  token: string,
  projectId: string,
  name: string,
  widgets: WidgetInput[],
) => projectPost(token, projectId, "dashboards", { name, widgets });

export const listSegments = (token: string, projectId: string) =>
  projectPost(token, projectId, "segments/list");

export const getSegmentFields = (token: string, projectId: string) =>
  projectPost(token, projectId, "segments/fields");

export const estimateSegment = (token: string, projectId: string, definition: object) =>
  projectPost(token, projectId, "segments/estimate", { definition }, SLOW_TIMEOUT_MS);

export const createSegment = (
  token: string,
  projectId: string,
  name: string,
  definition: object,
  description?: string,
) => projectPost(token, projectId, "segments", { name, definition, description }, SLOW_TIMEOUT_MS);

export const getSegmentBreakdown = (
  token: string,
  projectId: string,
  segmentId: string,
  by: string,
) =>
  projectPost(
    token,
    projectId,
    `segments/${encodeURIComponent(segmentId)}/breakdown`,
    { by },
    SLOW_TIMEOUT_MS,
  );

export type MessagingType = "push" | "in_app" | "journey";

const MESSAGING_PATH: Record<MessagingType, string> = {
  push: "push_campaigns",
  in_app: "in_app_campaigns",
  journey: "journeys",
};

export const listMessaging = (
  token: string,
  projectId: string,
  type: MessagingType,
  params: { status?: string; limit?: number; after?: string },
) => projectPost(token, projectId, `${MESSAGING_PATH[type]}/list`, params);

export const getMessaging = (
  token: string,
  projectId: string,
  type: Exclude<MessagingType, "journey">,
  id: string,
) => projectPost(token, projectId, `${MESSAGING_PATH[type]}/${encodeURIComponent(id)}`);

export const getMessagingSection = (
  token: string,
  projectId: string,
  type: MessagingType,
  id: string,
  section: "report" | "experiment" | "comments",
  params: { from?: string; to?: string },
) =>
  projectPost(
    token,
    projectId,
    `${MESSAGING_PATH[type]}/${encodeURIComponent(id)}/${section}`,
    params,
  );
