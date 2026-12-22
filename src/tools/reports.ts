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
  type ToolResult,
} from "./run.js";
import { val, num, pct, delta, expectKey, expectArray, table } from "./format-helpers.js";
import { projectId, pathSegment, startDate, endDate } from "./schemas.js";
import { assertNotIdentity } from "./identity.js";
import type { Obj } from "./utils.js";

const heavy = { timeoutMs: HEAVY_TIMEOUT_MS };
const enc = encodeURIComponent;
const ENTERPRISE = " Enterprise Edition only: check get_status features.";

// ── Schemas ──

const ruleFilter = z.object({
  field: z
    .string()
    .regex(/^properties\./)
    .describe("properties.<key>"),
  op: z.enum(["is", "is_not", "contains"]),
  value: z.string().max(256),
});

const goalBase = {
  event: z.string().min(1).optional().describe("Custom event name"),
  screen: z.string().min(1).max(100).optional().describe("Screen name"),
  system: z
    .enum(["install", "reinstall", "app_open", "open", "view", "reactivation"])
    .optional()
    .describe("Built-in event"),
  purchase: z.literal(true).optional().describe("Any purchase"),
  products: z.array(z.string().max(100)).min(1).max(20).optional().describe("Purchase only"),
  filters: z.array(ruleFilter).max(5).optional().describe("Event or screen goals only"),
};

function oneKind(g: Obj, ctx: z.RefinementCtx): void {
  const kinds = ["event", "screen", "system", "purchase"].filter((k) => g[k] !== undefined);
  if (kinds.length !== 1)
    ctx.addIssue({ code: "custom", message: "Set exactly one of event, screen, system, purchase" });
}

export const goal = z
  .object({
    ...goalBase,
    window_hours: z
      .int()
      .min(24)
      .max(2160)
      .multipleOf(24)
      .describe("Days to convert, in hours (24-2160, multiple of 24)"),
  })
  .superRefine(oneKind);
export type Goal = z.infer<typeof goal>;

// Goal/step filters are properties.<key>; refuse ones that identify a person.
function assertGoalFilters(g: { filters?: { field: string }[] } | null | undefined): void {
  g?.filters?.forEach((f) => assertNotIdentity(f.field, []));
}

const step = z.object(goalBase).superRefine(oneKind).describe('A step; screen "*" = any screen');

const breakdown = z
  .enum(["source", "platform", "app_version", "country", "tracking_campaign"])
  .optional()
  .describe("Split by this dimension (top 10 plus Other)");

const screenPlatform = z
  .enum(["ios", "android", "desktop", "windows", "mac", "web"])
  .optional()
  .describe("Only this platform");

// ── Formatters ──

function goalText(g: Obj | null | undefined): string {
  if (!g) return "none";
  const what = g.event
    ? `event ${val(g.event)}`
    : g.screen
      ? `screen ${val(g.screen)}`
      : g.system
        ? `${val(g.system)}`
        : g.purchase
          ? `purchase${Array.isArray(g.products) ? ` of ${(g.products as string[]).join(", ")}` : ""}`
          : JSON.stringify(g);
  const filters =
    Array.isArray(g.filters) && g.filters.length ? ` where ${JSON.stringify(g.filters)}` : "";
  const win = g.window_hours ? ` within ${Number(g.window_hours) / 24} days` : "";
  return `${what}${filters}${win}`;
}

export function formatNorthStar(data: Obj): string {
  const ns = data.north_star as Obj | null;
  if (!ns)
    return "# North star\n\nNo north star set. Use list_north_star_candidates, then set_north_star.";
  return `# North star\n\nGoal: ${goalText(ns)}`;
}

export function formatCandidates(data: Obj): string {
  const lines = ["# North star candidates", ""];
  const rows = expectArray(data, "candidates", lines) ?? [];
  if (!rows.length) return [...lines, "No events or screens in this period."].join("\n");
  lines.push(
    ...table(
      ["Kind", "Name", "People"],
      rows.map((r) => [r.kind, r.name ?? "(any purchase)", num(r.people)]),
    ),
  );
  return lines.join("\n");
}

function share(v: unknown): string {
  return v === null || v === undefined ? "—" : pct(v);
}

export function formatNorthStarReport(data: Obj): string {
  const r = data.north_star as Obj | null;
  if (!r) return "# North star report\n\nNo north star set. Use set_north_star first.";
  const lines = ["# North star report", ""];
  const prev = r.previous_people;
  lines.push(
    `People who reached it: ${num(r.people)}${prev !== null && prev !== undefined ? ` (previous ${num(prev)}, ${delta(r.people, prev)})` : ""}`,
    `Rate: ${share(r.rate)}${r.previous_rate !== null && r.previous_rate !== undefined ? ` (previous ${share(r.previous_rate)})` : ""}`,
  );
  const series = (r.series as Obj[] | undefined) ?? [];
  if (series.length)
    lines.push("", `Daily: ${series.map((p) => `${val(p.date)} ${num(p.people)}`).join(", ")}`);
  const bd = (r.breakdown as Obj[] | null) ?? [];
  if (bd.length)
    lines.push(
      "",
      ...table(
        ["Group", "People", "Share"],
        bd.map((b) => [b.label, num(b.people), share(b.share)]),
      ),
    );
  return lines.join("\n");
}

export function formatFunnels(data: Obj): string {
  const lines = ["# Funnels", ""];
  const one = data.funnel as Obj | undefined;
  const rows = one ? [one] : (expectArray(data, "funnels", lines) ?? []);
  if (!rows.length) return [...lines, "No saved funnels. Use save_funnel."].join("\n");
  for (const f of rows) {
    lines.push(
      `## ${val(f.name)} (ID ${val(f.id)})`,
      `Counts ${val(f.count_mode)} within ${num(f.window_hours)} hours${f.hold_property ? `, same ${val(f.hold_property)} across steps` : ""}`,
    );
    ((f.steps as Obj[] | undefined) ?? []).forEach((s, i) =>
      lines.push(`${i + 1}. ${goalText(s)}`),
    );
    for (const e of (f.exclusions as Obj[] | undefined) ?? [])
      lines.push(`Excludes ${goalText(e.goal as Obj)} after step ${val(e.after_step)}`);
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

function seconds(v: unknown): string {
  if (v === null || v === undefined) return "—";
  const s = Number(v);
  if (s < 120) return `${Math.round(s)}s`;
  if (s < 7200) return `${Math.round(s / 60)}m`;
  return `${(s / 3600).toFixed(1)}h`;
}

export function formatFunnelReport(data: Obj): string {
  const lines = ["# Funnel report", ""];
  const r = expectKey(data, "report", lines);
  if (!r) return lines.join("\n");
  lines.push(`Counting ${val(r.count_mode)}`);
  for (const g of (r.groups as Obj[] | undefined) ?? []) {
    lines.push(
      "",
      `## ${val(g.label)}`,
      ...table(
        ["Step", "Count", "From start", "From previous", "Drop-off", "Median time"],
        ((g.steps as Obj[] | undefined) ?? []).map((s, i, all) => {
          const prev = i ? Number(all[i - 1].count) : null;
          return [
            `${i + 1}. ${val(s.label)}`,
            num(s.count),
            share(s.rate_from_start),
            share(s.rate_from_prev),
            prev === null ? "—" : num(prev - Number(s.count)),
            seconds(s.median_seconds_from_prev),
          ];
        }),
      ),
    );
  }
  return lines.join("\n");
}

export function formatScreens(data: Obj): string {
  const lines = ["# Screens", ""];
  const r = expectKey(data, "report", lines);
  if (!r) return lines.join("\n");
  const t = (r.totals as Obj | undefined) ?? {};
  lines.push(`Views: ${num(t.views)} | Screens per session: ${val(t.screens_per_session)}`);
  const rows = [...((r.screens as Obj[] | undefined) ?? [])].sort(
    (a, b) => Number(b.views) - Number(a.views),
  );
  if (!rows.length) return [...lines, "", "No screen views in this period."].join("\n");
  lines.push(
    "",
    ...table(
      ["Screen", "Views", "People", "Avg time", "Exit rate", "North star rate"],
      rows.map((s) => [
        s.name,
        num(s.views),
        num(s.people),
        seconds(s.avg_seconds),
        share(s.exit_rate),
        share(s.north_star_rate),
      ]),
    ),
  );
  return lines.join("\n");
}

function screenName(s: unknown): string {
  const v = String(s);
  if (v === "\u0000left") return "(left the app)";
  if (v === "\u0000north_star") return "(north star)";
  return v;
}

export function formatPaths(data: Obj, top = 20): string {
  const lines = ["# Paths", ""];
  const r = expectKey(data, "report", lines);
  if (!r) return lines.join("\n");
  lines.push(`Sessions: ${num(r.total_sessions)}`);
  if (r.too_few) return [...lines, "Too few sessions (under 50) to show paths."].join("\n");
  if (r.median_seconds !== undefined && r.median_seconds !== null)
    lines.push(
      `Median time to the north star: ${seconds(r.median_seconds)} over ${val(r.median_screens)} screens`,
    );
  const paths = ((r.paths as Obj[] | undefined) ?? []).slice(0, top);
  if (!paths.length) return [...lines, "", "No paths in this period."].join("\n");
  lines.push(
    "",
    ...table(
      ["Path", "Sessions", "Share"],
      paths.map((p) => [
        ((p.screens as unknown[]) ?? []).map(screenName).join(" > "),
        num(p.sessions),
        Number(r.total_sessions) ? pct(Number(p.sessions) / Number(r.total_sessions)) : "—",
      ]),
    ),
  );
  return lines.join("\n");
}

// ── Handlers ──

interface Range {
  project_id: string;
  start_date?: string;
  end_date?: string;
}

const dates = (a: Range) => ({ start_date: a.start_date, end_date: a.end_date });

export const handleGetNorthStar = async (token: string, a: { project_id: string }) =>
  success(format(await projectPost(token, a.project_id, "north_star"), formatNorthStar));

export const handleCandidates = async (token: string, a: Range) =>
  success(
    format(
      await projectPost(token, a.project_id, "north_star/candidates", dates(a), heavy),
      formatCandidates,
    ),
  );

export const handleNorthStarReport = async (
  token: string,
  a: Range & { breakdown?: string; goal?: Goal },
) => {
  assertGoalFilters(a.goal);
  return success(
    format(
      await projectPost(
        token,
        a.project_id,
        "analytics/north-star",
        { ...dates(a), breakdown: a.breakdown, goal: a.goal },
        heavy,
      ),
      formatNorthStarReport,
    ),
  );
};

export const handleListFunnels = async (
  token: string,
  a: { project_id: string; funnel_id?: string },
) =>
  success(
    format(
      await projectPost(
        token,
        a.project_id,
        a.funnel_id ? `funnels/${enc(a.funnel_id)}` : "funnels/list",
      ),
      formatFunnels,
    ),
  );

export const handleFunnelReport = async (
  token: string,
  a: Range & { funnel_id?: string; breakdown?: string },
) =>
  success(
    format(
      await projectPost(
        token,
        a.project_id,
        `funnels/${enc(a.funnel_id ?? "default")}/report`,
        { ...dates(a), breakdown: a.breakdown },
        heavy,
      ),
      formatFunnelReport,
    ),
  );

export const handleScreens = async (token: string, a: Range & { platform?: string }) =>
  success(
    format(
      await projectPost(
        token,
        a.project_id,
        "analytics/screens",
        { ...dates(a), platform: a.platform },
        heavy,
      ),
      formatScreens,
    ),
  );

export async function handlePaths(
  token: string,
  a: Range & { mode: "after" | "before"; anchor?: string; platform?: string },
): Promise<ToolResult> {
  if (a.mode === "after" && !a.anchor) throw new Error("mode after needs anchor (a screen name).");
  const body = { mode: a.mode, anchor: a.anchor, platform: a.platform, ...dates(a) };
  return success(
    format(await projectPost(token, a.project_id, "analytics/paths", body, heavy), (o) =>
      formatPaths(o),
    ),
  );
}

export async function handleSetNorthStar(
  token: string,
  a: { project_id: string; goal: Goal | null },
): Promise<ToolResult> {
  assertGoalFilters(a.goal);
  const data = await projectRequest(token, "PUT", a.project_id, "north_star", {
    north_star: a.goal,
  });
  return success(format(data, formatNorthStar));
}

export interface SaveFunnelArgs {
  project_id: string;
  funnel_id?: string;
  name?: string;
  steps?: z.infer<typeof step>[];
  exclusions?: { goal: z.infer<typeof step>; after_step: number }[];
  window_hours?: number;
  count_mode?: "people" | "conversions";
  hold_property?: string | null;
}

export async function handleSaveFunnel(token: string, a: SaveFunnelArgs): Promise<ToolResult> {
  const { project_id, funnel_id, ...body } = a;
  body.steps?.forEach(assertGoalFilters);
  body.exclusions?.forEach((e) => assertGoalFilters(e.goal));
  if (body.hold_property) assertNotIdentity(body.hold_property, []);
  if (!funnel_id && (!body.name || !body.steps))
    throw new Error("A new funnel needs name and steps.");
  const data = funnel_id
    ? await projectRequest(token, "PATCH", project_id, `funnels/${enc(funnel_id)}`, body)
    : await projectRequest(token, "POST", project_id, "funnels", body);
  return success(
    format(
      data,
      (o) =>
        `${formatFunnels(o).replace("# Funnels", funnel_id ? "# Funnel updated" : "# Funnel created")}\n\nNext: get_funnel_report with this funnel_id.`,
    ),
  );
}

// ── Registration ──

const range = { project_id: projectId, start_date: startDate, end_date: endDate };

export function registerReportTools(server: McpServer, opts: ServerOptions): void {
  const read = registerRead(server);
  const write = registerWrite(server, opts);

  read(
    "get_north_star",
    {
      title: "Get North Star",
      description:
        "Show the project's north star: the one goal (event, screen or purchase within N days) that defines an engaged user." +
        ENTERPRISE,
      inputSchema: { project_id: projectId },
    },
    (args, extra) => runWithAuth(extra, (token) => handleGetNorthStar(token, args)),
  );

  read(
    "list_north_star_candidates",
    {
      title: "North Star Candidates",
      description:
        "Suggest north star goals: the events, screens and purchases reached by the most people in a range (up to 90 days). Can take up to a minute." +
        ENTERPRISE,
      inputSchema: range,
    },
    (args, extra) => runWithAuth(extra, (token) => handleCandidates(token, args)),
  );

  read(
    "get_north_star_report",
    {
      title: "North Star Report",
      description:
        "How many people reached the north star and at what rate, against the previous period, daily, optionally split by a dimension. " +
        "Pass goal to try a what-if goal without saving it." +
        ENTERPRISE,
      inputSchema: {
        ...range,
        breakdown,
        goal: goal.optional().describe("What-if goal (not saved)"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleNorthStarReport(token, args)),
  );

  read(
    "list_funnels",
    {
      title: "List Funnels",
      description:
        "List saved conversion funnels and their steps, or show one with funnel_id." + ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        funnel_id: pathSegment.optional().describe("Show only this funnel"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleListFunnels(token, args)),
  );

  read(
    "get_funnel_report",
    {
      title: "Funnel Report",
      description:
        "Step-by-step conversion of a funnel: count, conversion from start and from the previous step, drop-off and median time (up to 90 days). " +
        'funnel_id "default" (or none) is install → north star.' +
        ENTERPRISE,
      inputSchema: {
        ...range,
        funnel_id: pathSegment.optional().describe('Funnel ID from list_funnels, or "default"'),
        breakdown,
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleFunnelReport(token, args)),
  );

  read(
    "get_screens_report",
    {
      title: "Screens Report",
      description:
        "Screens by views: people, average time, exit rate and how often each leads to the north star (up to 90 days)." +
        ENTERPRISE,
      inputSchema: { ...range, platform: screenPlatform },
    },
    (args, extra) => runWithAuth(extra, (token) => handleScreens(token, args)),
  );

  read(
    "get_paths_report",
    {
      title: "Paths Report",
      description:
        "Top screen sequences (3 deep). mode after: where people go after anchor screen. mode before: the paths that lead to the north star (up to 90 days)." +
        ENTERPRISE,
      inputSchema: {
        ...range,
        mode: z.enum(["after", "before"]),
        anchor: z
          .string()
          .min(1)
          .max(255)
          .optional()
          .describe("Screen name, needed for mode after"),
        platform: screenPlatform,
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handlePaths(token, args)),
  );

  write(
    "set_north_star",
    {
      title: "Set North Star",
      description:
        "Save the project's north star goal, or clear it with goal: null. Try it first with get_north_star_report and its goal parameter. " +
        "Changes the default funnel and north star numbers for everyone in the project." +
        ENTERPRISE,
      inputSchema: { project_id: projectId, goal: goal.nullable() },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSetNorthStar(token, args)),
  );

  write(
    "save_funnel",
    {
      title: "Save Funnel",
      description:
        "Create a funnel (name and 2-10 steps), or update one with funnel_id (only the fields you pass change; arrays replace). " +
        "Each step is exactly one of event, screen, system or purchase, with optional property filters." +
        ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        funnel_id: pathSegment.optional().describe("Funnel to update; leave out to create"),
        name: z.string().min(1).max(120).optional(),
        steps: z.array(step).min(2).max(10).optional(),
        exclusions: z
          .array(z.object({ goal: step, after_step: z.int().min(1) }))
          .max(3)
          .optional()
          .describe("Drop people who do this after the given step"),
        window_hours: z
          .int()
          .min(1)
          .max(720)
          .optional()
          .describe("Time to finish, 1-720 hours (default 168)"),
        count_mode: z.enum(["people", "conversions"]).optional(),
        hold_property: z
          .string()
          .regex(/^properties\./)
          .nullable()
          .optional()
          .describe("properties.<key> that must stay the same across steps"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSaveFunnel(token, args)),
  );
}
