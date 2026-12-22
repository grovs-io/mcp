import { z } from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectPost, projectRequest, HEAVY_TIMEOUT_MS } from "../api-client.js";
import {
  runWithAuth,
  success,
  format,
  registerRead,
  registerWrite,
  type ServerOptions,
} from "./run.js";
import { val, num, cents, delta, expectArray, table } from "./format-helpers.js";
import { projectId, platform, startDate, endDate, filters, type Filter } from "./schemas.js";
import type { Obj } from "./utils.js";

const heavy = { timeoutMs: HEAVY_TIMEOUT_MS };

interface Range {
  project_id: string;
  start_date?: string;
  end_date?: string;
  platform?: string;
}

function body<T extends { project_id: string }>(a: T): Omit<T, "project_id"> {
  const rest: Partial<T> = { ...a };
  delete rest.project_id;
  return rest as Omit<T, "project_id">;
}

// ── Formatters ──

export function formatVersions(data: Obj): string {
  const lines = ["# App versions", ""];
  const rows = expectArray(data, "entries", lines) ?? [];
  if (!rows.length) return [...lines, "No app versions seen in this period."].join("\n");
  const platforms = [
    ...new Set(rows.flatMap((r) => Object.keys((r.platforms as Obj | undefined) ?? {}))),
  ];
  lines.push(
    ...table(
      ["Version", "Released", ...platforms, "Total"],
      rows.map((r) => [
        r.version,
        r.release_date,
        ...platforms.map((p) => num(((r.platforms as Obj | undefined) ?? {})[p])),
        num(r.total),
      ]),
    ),
  );
  return lines.join("\n");
}

export function formatUserTrends(data: Obj): string {
  const lines = ["# New users and revenue", ""];
  const rows = expectArray(data, "points", lines) ?? [];
  if (!rows.length) return [...lines, "No data for this period."].join("\n");
  const sum = (k: string) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  lines.push(
    `New users: ${num(sum("new_users"))} (previous ${num(sum("previous_new_users"))}, ${delta(sum("new_users"), sum("previous_new_users"))})`,
    `Revenue: ${cents(sum("revenue_usd_cents"))} (previous ${cents(sum("previous_revenue_usd_cents"))})`,
    "",
    ...table(
      ["Date", "New users", "Previous", "Revenue"],
      rows.map((r) => [
        r.date,
        num(r.new_users),
        num(r.previous_new_users),
        cents(r.revenue_usd_cents),
      ]),
    ),
  );
  return lines.join("\n");
}

export function formatSources(data: Obj): string {
  const lines = ["# Install sources", ""];
  const rows = expectArray(data, "sources", lines) ?? [];
  if (!rows.length) return [...lines, "No sources in this period."].join("\n");
  const total = Number(data.total) || 0;
  lines.push(
    `Total: ${num(total)}`,
    "",
    ...table(
      ["Source", "Count", "Share"],
      rows.map((r) => [
        r.name,
        num(r.value),
        total ? `${((Number(r.value) / total) * 100).toFixed(1)}%` : "—",
      ]),
    ),
  );
  return lines.join("\n");
}

export function formatVolume(data: Obj): string {
  const lines = ["# Event volume", ""];
  const rows = expectArray(data, "buckets", lines) ?? [];
  if (!rows.length) return [...lines, "No events in this period."].join("\n");
  const total = rows.reduce((s, r) => s + (Number(r.count) || 0), 0);
  lines.push(
    `Total: ${num(total)}`,
    "",
    ...table(
      ["Bucket", "Events"],
      rows.map((r) => [r.bucket, num(r.count)]),
    ),
  );
  return lines.join("\n");
}

export function formatRevenue(data: Obj): string {
  const lines = ["# Revenue by product", ""];
  const rows = expectArray(data, "data", lines) ?? [];
  if (!rows.length) return [...lines, "No purchases in this period."].join("\n");
  lines.push(
    ...table(
      ["Product", "Revenue", "Units", "First-time", "Repeat", "Cancellations", "Buyers", "ARPPU"],
      rows.map((r) => [
        r.product_id,
        cents(r.total_revenue_usd_cents),
        num(r.units_sold),
        num(r.first_time_purchases),
        num(r.repeat_purchases),
        num(r.cancellations),
        num(r.unique_purchasers),
        r.arppu_usd_cents === null || r.arppu_usd_cents === undefined
          ? "—"
          : cents(r.arppu_usd_cents),
      ]),
    ),
  );
  if (Number(data.total_pages) > Number(data.page))
    lines.push("", `Page ${val(data.page)} of ${val(data.total_pages)}: pass page for more.`);
  return lines.join("\n");
}

export function formatCampaignAnalytics(top: Obj): string {
  const lines = ["# Campaign analytics", ""];
  const rows = expectArray(top, "data", lines) ?? [];
  if (!rows.length) lines.push("No campaign activity in this range.");
  else
    lines.push(
      "Top campaigns by activity in the range (per campaign; no all-campaign totals).",
      "",
      ...table(
        ["ID", "Campaign", "Views", "Opens", "Installs", "Reinstalls", "Revenue"],
        rows.map((c) => [
          c.id,
          c.name,
          num(c.total_views),
          num(c.total_opens),
          num(c.total_installs),
          num(c.total_reinstalls),
          cents(c.total_revenue),
        ]),
      ),
    );
  return lines.join("\n");
}

// ── Handlers ──

export const handleVersions = async (token: string, a: Range & { limit?: number }) =>
  success(
    format(
      await projectPost(token, a.project_id, "analytics/versions/distribution", body(a), heavy),
      formatVersions,
    ),
  );

export const handleUserTrends = async (
  token: string,
  a: Range & { filters?: Filter[]; granularity?: string },
) =>
  success(
    format(
      await projectPost(token, a.project_id, "analytics/user-trends", body(a), heavy),
      formatUserTrends,
    ),
  );

export const handleSources = async (token: string, a: Range) =>
  success(
    format(
      await projectPost(token, a.project_id, "analytics/sources", body(a), heavy),
      formatSources,
    ),
  );

export const handleVolume = async (
  token: string,
  a: Range & { filters?: Filter[]; bucket?: string; search?: string; timezone?: string },
) =>
  success(
    format(
      await projectPost(token, a.project_id, "analytics/events/volume", body(a), heavy),
      formatVolume,
    ),
  );

export const handleRevenue = async (
  token: string,
  a: Range & {
    page?: number;
    per_page?: number;
    sort_by?: string;
    ascendent?: boolean;
    term?: string;
  },
) =>
  success(
    format(
      await projectPost(token, a.project_id, "purchases/revenue", body(a), heavy),
      formatRevenue,
    ),
  );

export async function handleCampaignAnalytics(
  token: string,
  a: Range & { archived?: boolean; sort_by?: string; limit?: number },
) {
  const data = await projectPost(
    token,
    a.project_id,
    "campaigns/search",
    {
      start_date: a.start_date,
      end_date: a.end_date,
      platform: a.platform,
      archived: a.archived ?? false,
      sort_by: a.sort_by ?? "installs",
      ascending: false,
      per_page: a.limit ?? 10,
    },
    heavy,
  );
  return success(format(data, formatCampaignAnalytics));
}

export async function handleUpdateCampaign(
  token: string,
  a: { project_id: string; campaign_id: number; name: string },
) {
  const data = await projectRequest(token, "PATCH", a.project_id, `campaigns/${a.campaign_id}`, {
    name: a.name,
  });
  return success(
    format(data, (o) => {
      const c = (o.campaign as Obj | undefined) ?? {};
      return `# Campaign updated\n\n${val(c.name)} (ID ${val(c.id)})`;
    }),
  );
}

// ── Registration ──

const range = { project_id: projectId, start_date: startDate, end_date: endDate, platform };

export function registerOverviewTools(server: McpServer, opts: ServerOptions): void {
  const read = registerRead(server);
  const write = registerWrite(server, opts);

  read(
    "get_version_distribution",
    {
      title: "App Version Distribution",
      description: "Active app versions by platform, with release dates, most used first.",
      inputSchema: {
        ...range,
        limit: z.int().min(1).max(100).optional().describe("Versions to return (default 10)"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleVersions(token, args)),
  );

  read(
    "get_user_trends",
    {
      title: "New Users Trend",
      description:
        "New users and revenue per day (or week/month) against the previous period of the same length.",
      inputSchema: {
        ...range,
        filters,
        granularity: z.enum(["day", "week", "month"]).optional(),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleUserTrends(token, args)),
  );

  read(
    "get_sources_breakdown",
    {
      title: "Install Sources",
      description:
        "Where new users came from (organic, links, campaigns...) with counts and shares.",
      inputSchema: range,
    },
    (args, extra) => runWithAuth(extra, (token) => handleSources(token, args)),
  );

  read(
    "get_event_volume",
    {
      title: "Event Volume",
      description:
        "How many events arrived per hour, day, week or month (up to 90 days), optionally filtered or searched. Use it to spot tracking gaps or spikes.",
      inputSchema: {
        project_id: projectId,
        start_date: startDate,
        end_date: endDate,
        filters,
        bucket: z
          .enum(["hour", "day", "week", "month"])
          .optional()
          .describe("Default depends on range"),
        search: z.string().optional().describe("Text search over event names"),
        timezone: z.string().optional().describe("IANA time zone (default UTC)"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleVolume(token, args)),
  );

  read(
    "get_revenue",
    {
      title: "Revenue by Product",
      description:
        "Revenue per product: units, first-time and repeat purchases, cancellations, buyers and ARPPU. Enterprise Edition only.",
      inputSchema: {
        ...range,
        page: z.int().min(1).optional(),
        per_page: z.int().min(1).max(100).optional(),
        sort_by: z
          .enum([
            "product_id",
            "units_sold",
            "first_time_purchases",
            "repeat_purchases",
            "cancellations",
            "total_revenue_usd_cents",
          ])
          .optional(),
        ascendent: z.boolean().optional().describe("Sort ascending (default descending)"),
        term: z.string().optional().describe("Match product id"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleRevenue(token, args)),
  );

  read(
    "get_campaign_analytics",
    {
      title: "Campaign Analytics",
      description:
        "Top link campaigns ranked by a metric, with per-campaign views, opens, installs, reinstalls and revenue for activity in the range (honours platform). " +
        "No all-campaign totals; use get_analytics_overview for project totals. For a paged campaign list use list_campaigns.",
      inputSchema: {
        ...range,
        archived: z.boolean().optional().describe("Archived campaigns instead of active"),
        sort_by: z
          .enum(["views", "opens", "installs", "reinstalls", "app_opens", "revenue"])
          .optional()
          .describe("Rank top campaigns by this (default installs)"),
        limit: z.int().min(1).max(50).optional().describe("Top campaigns to show (default 10)"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleCampaignAnalytics(token, args)),
  );

  write(
    "update_campaign",
    {
      title: "Rename Campaign",
      description: "Rename a link campaign.",
      inputSchema: {
        project_id: projectId,
        campaign_id: z.int().positive().describe("Campaign ID from list_campaigns"),
        name: z.string().min(1).max(255),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleUpdateCampaign(token, args)),
  );
}
