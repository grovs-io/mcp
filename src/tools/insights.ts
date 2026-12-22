import { z } from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectPost, HEAVY_TIMEOUT_MS } from "../api-client.js";
import { runWithAuth, success, format, formatError, type ToolResult, registerRead } from "./run.js";
import { val, num, delta, cents, pct, expectKey, expectArray, table } from "./format-helpers.js";
import {
  projectId,
  platform,
  startDate,
  endDate,
  metric,
  groupBy,
  granularity,
  queryLimit,
  filters,
  QUERY_BUILTINS,
  type Filter,
} from "./schemas.js";
import { assertNotIdentity } from "./identity.js";
import type { Obj } from "./utils.js";

export interface RangeArgs {
  project_id: string;
  start_date?: string;
  end_date?: string;
  platform?: string;
  filters?: Filter[];
}

export interface QueryMetricArgs extends RangeArgs {
  metric: string;
  group_by?: string;
  granularity?: string;
  limit?: number;
  compare?: boolean;
}

function rangeLabel(a: { start_date?: string; end_date?: string }): string {
  if (!a.start_date && !a.end_date) return "last 30 days";
  return `${a.start_date ?? "30 days ago"} to ${a.end_date ?? "today"}`;
}

export function formatMetricQuery(data: Obj, a: QueryMetricArgs): string {
  const lines = [`# ${a.metric}${a.group_by ? ` by ${a.group_by}` : ""} (${rangeLabel(a)})`, ""];
  const total = expectKey(data, "total", lines) ?? {};
  const compare = total.previous !== null && total.previous !== undefined;
  lines.push(
    `Total: ${num(total.value)}${compare ? ` | Previous: ${num(total.previous)} (${delta(total.value, total.previous)})` : ""}`,
  );
  const prev = data.previous_range as Obj | undefined;
  if (prev) lines.push(`Previous period: ${val(prev.start)} to ${val(prev.end)}`);

  const rows = expectArray(data, "rows", lines) ?? [];
  const all = data.other ? [...rows, data.other as Obj] : rows;
  if (a.group_by && all.length) {
    lines.push("");
    lines.push(
      ...(compare
        ? table(
            ["Value", "Count", "Previous", "Change"],
            all.map((r) => [r.label, num(r.value), num(r.previous), delta(r.value, r.previous)]),
          )
        : table(
            ["Value", "Count"],
            all.map((r) => [r.label, num(r.value)]),
          )),
    );
  }
  const series = all.filter((r) => Array.isArray(r.points) && (r.points as Obj[]).length);
  if (series.length) {
    lines.push("", "Time series:");
    for (const r of series) {
      lines.push(
        `- ${val(r.label)}: ${(r.points as Obj[]).map((p) => `${val(p.date)} ${num(p.value)}`).join(", ")}`,
      );
    }
  }
  if (!all.length) lines.push("", "No data for this period.");
  return lines.join("\n");
}

const REVENUE_KEYS = [
  "revenue",
  "units_sold",
  "cancellations",
  "first_time_purchases",
  "arpu",
  "arppu",
];

export function formatKeyMetrics(data: Obj): string {
  const lines = ["# Key metrics", ""];
  const m = expectKey(data, "metrics", lines);
  if (!m) return lines.join("\n");
  const unsupported = (data.unsupported_metrics as string[] | undefined) ?? [];
  lines.push(`Views: ${num(m.views)} | Link views: ${num(m.link_views)} | Opens: ${num(m.opens)}`);
  lines.push(
    `Installs: ${num(m.installs)} (from links: ${num(m.link_driven_installs)}, organic: ${num(m.organic_installs)}) | Reinstalls: ${num(m.reinstalls)}`,
  );
  lines.push(`App opens: ${num(m.app_opens)} | Referred users: ${num(m.referred_users)}`);
  lines.push(
    `Users: ${num(m.total_users)} (new ${num(m.new_users)}, returning ${num(m.returning_users)}, ${pct(m.returning_rate)} returning)`,
  );
  if (unsupported.length) {
    lines.push("", `Not available with these filters: ${unsupported.join(", ")}`);
  } else if (REVENUE_KEYS.some((k) => (Number(m[k]) || 0) !== 0)) {
    lines.push(
      `Revenue: ${cents(m.revenue)} | Units sold: ${num(m.units_sold)} | First-time purchases: ${num(m.first_time_purchases)} | Cancellations: ${num(m.cancellations)}`,
    );
    lines.push(`ARPU: ${cents(m.arpu)} | ARPPU: ${cents(m.arppu)}`);
  } else {
    lines.push("Revenue: none recorded in this period");
  }
  return lines.join("\n");
}

function rate(v: unknown, users: unknown): string {
  return v === null || v === undefined ? "not enough data" : `${v}% (of ${num(users)} users)`;
}

export function formatRetention(data: Obj): string {
  const lines = ["# Retention", ""];
  lines.push(`Day 1: ${rate(data.day_1, data.day_1_users)}`);
  lines.push(`Day 7: ${rate(data.day_7, data.day_7_users)}`);
  lines.push(`Day 30: ${rate(data.day_30, data.day_30_users)}`);
  if (data.median_churn_day !== null && data.median_churn_day !== undefined) {
    lines.push(
      `Median churn day: ${val(data.median_churn_day)} (most users have stopped coming back by this day)`,
    );
  }
  const spark = ((data.sparkline as Obj[] | undefined) ?? [])
    .filter((p) => p.rate !== null)
    .slice(-14);
  if (spark.length)
    lines.push(
      "",
      `Day-1 retention by first-seen day: ${spark.map((p) => `${val(p.date)} ${val(p.rate)}%`).join(", ")}`,
    );
  return lines.join("\n");
}

function withoutProject<T extends { project_id: string }>(a: T): Omit<T, "project_id"> {
  const rest: Partial<T> = { ...a };
  delete rest.project_id;
  return rest as Omit<T, "project_id">;
}

export async function handleQueryMetric(token: string, a: QueryMetricArgs): Promise<ToolResult> {
  assertNotIdentity(a.group_by, QUERY_BUILTINS);
  const data = await projectPost(token, a.project_id, "analytics/query", withoutProject(a), {
    timeoutMs: HEAVY_TIMEOUT_MS,
  });
  return success(format(data, (o) => formatMetricQuery(o, a)));
}

export const SERIES_METRICS = [
  "views",
  "link_views",
  "opens",
  "installs",
  "link_driven_installs",
  "organic_installs",
  "reinstalls",
  "app_opens",
  "referred_users",
  "revenue",
] as const;

export interface KeyMetricsArgs extends RangeArgs {
  series?: (typeof SERIES_METRICS)[number];
  granularity?: string;
}

export function formatSeries(data: Obj): string {
  if (data.unsupported) return `${val(data.metric)} over time: not available with these filters`;
  const money = data.metric === "revenue";
  const points = (data.points as Obj[] | undefined) ?? [];
  return `${val(data.metric)} over time: ${points.map((p) => `${val(p.date)} ${money ? cents(p.value) : num(p.value)}`).join(", ") || "no data"}`;
}

export async function handleKeyMetrics(token: string, a: KeyMetricsArgs): Promise<ToolResult> {
  const { series, granularity, ...range } = a;
  const opts = { timeoutMs: HEAVY_TIMEOUT_MS };
  const [dataResult, seriesResult] = await Promise.allSettled([
    projectPost(token, a.project_id, "analytics/key-metrics", withoutProject(range), opts),
    series
      ? projectPost(
          token,
          a.project_id,
          "analytics/key-metrics/series",
          { ...withoutProject(range), metric: series, granularity },
          opts,
        )
      : Promise.resolve(undefined),
  ]);
  if (dataResult.status === "rejected") throw dataResult.reason;
  let text = format(dataResult.value, formatKeyMetrics);
  if (
    seriesResult.status === "fulfilled" &&
    seriesResult.value &&
    typeof seriesResult.value === "object"
  ) {
    text += `\n\n${formatSeries(seriesResult.value as Obj)}`;
  } else if (seriesResult.status === "rejected") {
    text += `\n\nSeries not available: ${formatError(seriesResult.reason)}`;
  }
  return success(text);
}

export async function handleRetention(token: string, a: RangeArgs): Promise<ToolResult> {
  const data = await projectPost(token, a.project_id, "analytics/retention", withoutProject(a), {
    timeoutMs: HEAVY_TIMEOUT_MS,
  });
  return success(format(data, formatRetention));
}

const range = {
  project_id: projectId,
  start_date: startDate,
  end_date: endDate,
  platform,
  filters,
};

export function registerInsightTools(server: McpServer): void {
  const registerReadTool = registerRead(server);
  registerReadTool(
    "query_metric",
    {
      title: "Query a Metric",
      description:
        "Count one metric over a date range, optionally split by a dimension, as a time series, compared with the previous period, and filtered. " +
        "Use it for questions like 'installs by country last month' or 'daily opens on iOS vs the month before'. " +
        "Fields that identify people (emails, user ids...) can't be used for grouping.",
      inputSchema: {
        ...range,
        metric,
        group_by: groupBy,
        granularity,
        limit: queryLimit,
        compare: z
          .boolean()
          .optional()
          .describe("Also return the previous period of the same length"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleQueryMetric(token, args)),
  );

  registerReadTool(
    "get_key_metrics",
    {
      title: "Key Metrics",
      description:
        "Headline numbers for a project: views, opens, installs (from links and organic), app opens, new and returning users, revenue, ARPU and ARPPU. " +
        "Supports platform and event filters; revenue figures are not available when filters other than platform are used. " +
        "Pass series to add a time series of one metric.",
      inputSchema: {
        ...range,
        series: z
          .enum(SERIES_METRICS)
          .optional()
          .describe("Also return this metric per day/week/month"),
        granularity,
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleKeyMetrics(token, args)),
  );

  registerReadTool(
    "get_retention",
    {
      title: "User Retention",
      description:
        "Day 1, day 7 and day 30 retention for users first seen in the date range, plus the median churn day.",
      inputSchema: range,
    },
    (args, extra) => runWithAuth(extra, (token) => handleRetention(token, args)),
  );
}
