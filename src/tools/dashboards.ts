import { z } from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectPost, projectRequest } from "../api-client.js";
import {
  runWithAuth,
  success,
  format,
  registerRead,
  registerWrite,
  type ServerOptions,
  type ToolResult,
} from "./run.js";
import { val, expectKey, expectArray } from "./format-helpers.js";
import {
  projectId,
  metric,
  groupBy,
  granularity,
  queryLimit,
  ENUMS,
  QUERY_BUILTINS,
} from "./schemas.js";
import { assertNotIdentity, isIdentityField } from "./identity.js";
import type { Obj } from "./utils.js";

type NonEmpty = [string, ...string[]];

const widgetFilter = z.object({
  field: z.string().min(1).max(100),
  operator: z.enum(ENUMS.event_filter_operators as NonEmpty),
  value: z.union([
    z.string(),
    z.number(),
    z
      .array(z.union([z.string(), z.number()]))
      .min(1)
      .max(50),
  ]),
});

const widget = z.object({
  title: z.string().min(1).max(100),
  subtitle: z.string().max(140).optional(),
  viz: z
    .enum(["number", "bar", "line", "table"])
    .optional()
    .describe(
      "number: one big value; bar/table: grouped values; line: time series (needs granularity)",
    ),
  size: z.enum(["sm", "md", "lg"]).optional(),
  query: z.object({
    metric,
    group_by: groupBy,
    granularity,
    limit: queryLimit,
    compare: z.boolean().optional(),
  }),
  filters: z.array(widgetFilter).max(25).optional(),
});

export type WidgetInput = z.infer<typeof widget>;

export interface CreateDashboardArgs {
  project_id: string;
  name: string;
  widgets?: WidgetInput[];
}

function asText(v: string | number): string {
  return String(v);
}

export function toWidgetBody(w: WidgetInput): Obj {
  if (!w.filters) return w as Obj;
  return {
    ...w,
    filters: w.filters.map((f) => ({
      ...f,
      value: Array.isArray(f.value) ? f.value.map(asText) : asText(f.value),
    })),
  };
}

function describeQuery(q: Obj): string {
  return [
    val(q.metric),
    q.group_by ? `by ${val(q.group_by)}` : "",
    q.granularity ? `per ${val(q.granularity)}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function formatDashboard(d: Obj): string[] {
  const widgets = (d.widgets as Obj[] | undefined) ?? [];
  const lines = [
    `## ${val(d.name)} (ID ${val(d.id)}, ${widgets.length} widget${widgets.length === 1 ? "" : "s"})`,
  ];
  for (const w of widgets) {
    // Panel widgets render a curated dashboard panel instead of a stored query.
    const body = w.kind === "panel" ? val(w.panel) : describeQuery((w.query as Obj) ?? {});
    lines.push(
      `- ${val(w.title)} (widget ID ${val(w.id)}, delete_item id ${val(d.id)}/${val(w.id)}): ${body} (${val(w.viz)}, ${val(w.size)})`,
    );
  }
  return lines;
}

export function formatDashboards(data: Obj): string {
  const lines = ["# Dashboards", ""];
  const dashboards = expectArray(data, "dashboards", lines) ?? [];
  if (!dashboards.length) return [...lines, "No dashboards yet. Use create_dashboard."].join("\n");
  for (const d of dashboards) lines.push(...formatDashboard(d), "");
  return lines.join("\n").trimEnd();
}

export async function handleListDashboards(
  token: string,
  a: { project_id: string },
): Promise<ToolResult> {
  return success(
    format(await projectPost(token, a.project_id, "dashboards/list"), formatDashboards),
  );
}

export async function handleCreateDashboard(
  token: string,
  a: CreateDashboardArgs,
): Promise<ToolResult> {
  (a.widgets ?? []).forEach((w, i) => {
    if (w.query.group_by && isIdentityField(w.query.group_by, QUERY_BUILTINS)) {
      throw new Error(
        `widget ${i + 1}: ${w.query.group_by} is not available through MCP because it can identify a person.`,
      );
    }
    w.filters?.forEach((f) => assertNotIdentity(f.field, QUERY_BUILTINS));
  });
  const body = { name: a.name, widgets: (a.widgets ?? []).map(toWidgetBody) };
  const data = await projectPost(token, a.project_id, "dashboards", body);
  return success(
    format(data, (o) => {
      const lines = ["# Dashboard created", ""];
      const d = expectKey(o, "dashboard", lines);
      if (d)
        lines.push(...formatDashboard(d), "", "Open it in the Grovs dashboard under Analytics.");
      return lines.join("\n");
    }),
  );
}

export async function handleUpdateDashboard(
  token: string,
  a: { project_id: string; dashboard_id: number; name?: string; widget_order?: number[] },
): Promise<ToolResult> {
  if (a.name === undefined && !a.widget_order) throw new Error("Nothing to change.");
  const data = await projectRequest(token, "PATCH", a.project_id, `dashboards/${a.dashboard_id}`, {
    name: a.name,
    widget_order: a.widget_order,
  });
  return success(
    format(data, (o) => {
      const lines = ["# Dashboard updated", ""];
      const d = expectKey(o, "dashboard", lines);
      if (d) lines.push(...formatDashboard(d));
      return lines.join("\n");
    }),
  );
}

export interface SaveWidgetArgs extends Partial<WidgetInput> {
  project_id: string;
  dashboard_id: number;
  widget_id?: number;
}

export async function handleSaveWidget(token: string, a: SaveWidgetArgs): Promise<ToolResult> {
  const { project_id, dashboard_id, widget_id, ...w } = a;
  if (w.query?.group_by && isIdentityField(w.query.group_by, QUERY_BUILTINS))
    throw new Error(
      `${w.query.group_by} is not available through MCP because it can identify a person.`,
    );
  w.filters?.forEach((f) => assertNotIdentity(f.field, QUERY_BUILTINS));
  if (!widget_id && !(w.title && w.viz && w.size && w.query))
    throw new Error("A new widget needs title, viz, size and query.");
  const body = toWidgetBody(w as WidgetInput);
  const base = `dashboards/${dashboard_id}/widgets`;
  const data = widget_id
    ? await projectRequest(token, "PATCH", project_id, `${base}/${widget_id}`, body)
    : await projectRequest(token, "POST", project_id, base, body);
  return success(
    format(data, (o) => {
      const lines = [widget_id ? "# Widget updated" : "# Widget added", ""];
      const wd = expectKey(o, "widget", lines);
      if (wd)
        lines.push(
          `${val(wd.title)} (ID ${val(wd.id)}): ${describeQuery((wd.query as Obj) ?? {})} (${val(wd.viz)}, ${val(wd.size)})`,
        );
      return lines.join("\n");
    }),
  );
}

export function registerDashboardTools(server: McpServer, opts: ServerOptions): void {
  const registerWriteTool = registerWrite(server, opts);
  const registerReadTool = registerRead(server);
  registerReadTool(
    "list_dashboards",
    {
      title: "List Dashboards",
      description: "List the project's custom analytics dashboards and the widgets on each.",
      inputSchema: { project_id: projectId },
    },
    (args, extra) => runWithAuth(extra, (token) => handleListDashboards(token, args)),
  );

  registerWriteTool(
    "create_dashboard",
    {
      title: "Create Dashboard",
      annotations: { destructiveHint: false },
      description:
        "Create a custom analytics dashboard with up to 20 metric widgets in one step (a project can have up to 10 dashboards). " +
        "Each widget is a query_metric query without dates; the dashboard picks the date range. If any widget is invalid nothing is created. " +
        "Try the queries with query_metric first.",
      inputSchema: {
        project_id: projectId,
        name: z.string().min(1).max(100).describe("Dashboard name"),
        widgets: z.array(widget).max(20).optional().describe("Widgets in display order"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleCreateDashboard(token, args)),
  );

  registerWriteTool(
    "update_dashboard",
    {
      title: "Update Dashboard",
      description:
        "Rename a custom dashboard or reorder its widgets (widget_order lists widget IDs; missing ones go last).",
      inputSchema: {
        project_id: projectId,
        dashboard_id: z.int().positive().describe("ID from list_dashboards"),
        name: z.string().min(1).max(100).optional(),
        widget_order: z.array(z.int().positive()).optional(),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleUpdateDashboard(token, args)),
  );

  registerWriteTool(
    "save_dashboard_widget",
    {
      title: "Save Dashboard Widget",
      description:
        "Add a metric widget to a dashboard (title, viz, size and query required; up to 20 per dashboard), or change one with widget_id (only passed fields change). " +
        "Remove a widget with delete_item type dashboard_widget.",
      inputSchema: {
        project_id: projectId,
        dashboard_id: z.int().positive(),
        widget_id: z.int().positive().optional().describe("Widget to change; leave out to add"),
        title: widget.shape.title.optional(),
        subtitle: widget.shape.subtitle,
        viz: widget.shape.viz,
        size: widget.shape.size,
        query: widget.shape.query.optional(),
        filters: widget.shape.filters,
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSaveWidget(token, args)),
  );
}
