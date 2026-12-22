import * as api from "../api-client.js";
import type {
  CreateLinkData,
  UpdateLinkData,
  SearchLinksParams,
  AnalyticsParams,
  LinkAnalyticsParams,
  TopLinksParams,
  SearchCampaignsParams,
} from "../api-client.js";
import { success, format } from "./run.js";
import {
  mergeRedirects,
  normalizeRedirects,
  REDIRECT_PLATFORMS,
  type RedirectInput,
} from "./links.js";
import type { Obj } from "./utils.js";
import type { ToolResult } from "./run.js";

export { format } from "./run.js";
import {
  formatStatus,
  formatUsage,
  formatCreateProject,
  formatLink,
  formatSearchLinks,
  formatAnalyticsOverview,
  formatLinkAnalytics,
  formatTopLinks,
  formatRedirects,
  formatSdkConfig,
  formatCampaign,
  formatListCampaigns,
} from "./formatters.js";

// --- Handlers ---
// Each handler: call API, format result, return ToolResult.
// Named async functions give readable stack traces when debugging.

export async function handleGetStatus(token: string): Promise<ToolResult> {
  return success(format(await api.getStatus(token), formatStatus));
}

export async function handleGetUsage(token: string, instanceId: string): Promise<ToolResult> {
  return success(format(await api.getUsage(token, instanceId), formatUsage));
}

export async function handleCreateProject(token: string, name: string): Promise<ToolResult> {
  return success(format(await api.createProject(token, name), formatCreateProject));
}

export async function handleCreateLink(
  token: string,
  projectId: string,
  data: CreateLinkData,
): Promise<ToolResult> {
  const body = data.custom_redirects
    ? {
        ...data,
        custom_redirects: normalizeRedirects(
          data.custom_redirects as Record<string, RedirectInput>,
        ),
      }
    : data;
  return success(
    format(await api.createLink(token, projectId, body), (o) => formatLink(o, "Created")),
  );
}

export async function handleGetLink(
  token: string,
  projectId: string,
  path: string,
): Promise<ToolResult> {
  const data = await api.getLink(token, projectId, path);
  let text = format(data, (o) => formatLink(o, "Details"));
  const id = ((data as Obj | null)?.link as Obj | undefined)?.id;
  if (id !== undefined && id !== null) {
    // Best effort: an older backend has no last_open route. Normal timeout, not the heavy one.
    const last = await api
      .projectPost(token, projectId, `links/${encodeURIComponent(String(id))}/last_open`, {})
      .catch(() => undefined);
    if (last && typeof last === "object") text += `\n\n${formatLastOpen(last as Obj)}`;
  }
  return success(text);
}

export function formatLastOpen(data: Obj): string {
  const o = data.open as Obj | null;
  if (!o) return "Last open: never opened";
  return `Last open: ${String(o.opened_at ?? "—")} on ${String(o.platform ?? "—")} (app ${String(o.app_version ?? "—")})`;
}

export interface UpdateLinkInput extends Omit<UpdateLinkData, "data" | "custom_redirects"> {
  data?: Record<string, unknown> | null;
  custom_redirects?: Record<string, RedirectInput>;
}

async function findLinkRow(token: string, projectId: string, linkId: number): Promise<Obj> {
  const today = new Date().toISOString().slice(0, 10);
  const params = { link_id: linkId, per_page: 1, start_date: today, end_date: today };
  const found = (await api.searchLinks(token, projectId, params)) as Obj;
  let row = (found.links as Obj[] | undefined)?.[0];
  if (!row) {
    // search_links defaults to active-only; archived links need an explicit active:false search.
    const archived = (await api.searchLinks(token, projectId, { ...params, active: false })) as Obj;
    row = (archived.links as Obj[] | undefined)?.[0];
  }
  // Guard against a backend that ignores link_id and returns some other link.
  if (!row || Number(row.id) !== linkId)
    throw new Error(`Link ${linkId} was not found in this project.`);
  return row;
}

export async function handleUpdateLink(
  token: string,
  projectId: string,
  linkId: number,
  input: UpdateLinkInput,
): Promise<ToolResult> {
  const { data, custom_redirects, ...rest } = input;
  const body: UpdateLinkData = { ...rest };
  const current = await findLinkRow(token, projectId, linkId);

  const nextData = data === undefined ? (current.data as Record<string, unknown> | null) : data;
  if (nextData !== null && nextData !== undefined) body.data = JSON.stringify(nextData);

  if (custom_redirects) {
    const full = (await api.getLink(token, projectId, String(current.path))) as Obj;
    const link = (full.link as Obj) ?? {};
    const merged = mergeRedirects(link, custom_redirects);
    const hadOverride = REDIRECT_PLATFORMS.some((p) => (link[`${p}_custom_redirect`] as Obj)?.url);
    if (hadOverride && Object.keys(merged).length === 0) {
      throw new Error(
        "The last custom redirect can't be removed through MCP; remove it in the Grovs dashboard or replace it with another URL.",
      );
    }
    body.custom_redirects = merged;
  }

  return success(
    format(await api.updateLink(token, projectId, linkId, body), (o) => formatLink(o, "Updated")),
  );
}

export async function handleArchiveLink(
  token: string,
  projectId: string,
  linkId: number,
): Promise<ToolResult> {
  return success(
    format(await api.archiveLink(token, projectId, linkId), (o) => formatLink(o, "Archived")),
  );
}

export async function handleSearchLinks(
  token: string,
  projectId: string,
  params: SearchLinksParams,
): Promise<ToolResult> {
  return success(format(await api.searchLinks(token, projectId, params), formatSearchLinks));
}

export async function handleGetAnalyticsOverview(
  token: string,
  projectId: string,
  params: AnalyticsParams,
): Promise<ToolResult> {
  return success(
    format(await api.getAnalyticsOverview(token, projectId, params), formatAnalyticsOverview),
  );
}

export async function handleGetLinkAnalytics(
  token: string,
  projectId: string,
  params: LinkAnalyticsParams,
): Promise<ToolResult> {
  return success(format(await api.getLinkAnalytics(token, projectId, params), formatLinkAnalytics));
}

export async function handleGetTopLinks(
  token: string,
  projectId: string,
  params: TopLinksParams,
): Promise<ToolResult> {
  return success(format(await api.getTopLinks(token, projectId, params), formatTopLinks));
}

export async function handleConfigureRedirects(
  token: string,
  projectId: string,
  bodies: Obj[],
): Promise<ToolResult> {
  let last: unknown;
  for (const [i, body] of bodies.entries()) {
    try {
      last = await api.configureRedirects(token, projectId, body);
    } catch (err) {
      if (i === 0) throw err;
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`The phone settings were saved but the tablet update failed: ${reason}`, {
        cause: err,
      });
    }
  }
  return success(format(last, formatRedirects));
}

export async function handleConfigureSdk(
  token: string,
  instanceId: string,
  config: Record<string, unknown>,
): Promise<ToolResult> {
  return success(format(await api.configureSdk(token, instanceId, config), formatSdkConfig));
}

export async function handleCreateCampaign(
  token: string,
  projectId: string,
  name: string,
): Promise<ToolResult> {
  return success(
    format(await api.createCampaign(token, projectId, name), (o) => formatCampaign(o, "Created")),
  );
}

export async function handleListCampaigns(
  token: string,
  projectId: string,
  params: SearchCampaignsParams,
): Promise<ToolResult> {
  return success(format(await api.searchCampaigns(token, projectId, params), formatListCampaigns));
}

export async function handleArchiveCampaign(
  token: string,
  projectId: string,
  campaignId: number,
): Promise<ToolResult> {
  return success(
    format(await api.archiveCampaign(token, projectId, campaignId), (o) =>
      formatCampaign(o, "Archived"),
    ),
  );
}
