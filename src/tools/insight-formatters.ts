// Formatters for the analytics, dashboard, audience and engagement tools.

import enums from "../backend-enums.json" with { type: "json" };
import type { Obj } from "./utils.js";

const IDENTITY_PROPERTY = new RegExp(`^(?:${enums.identity_property_core})$`);

/** Same rule as McpIdentityPolicy.identity_property?: snake_case the key, then match. */
export function identityProperty(key: string): boolean {
  const snake = key
    .replace(/([a-z\d])([A-Z])/g, "$1_$2")
    .replace(/[-. ]/g, "_")
    .toLowerCase();
  return IDENTITY_PROPERTY.test(snake);
}

/** A filter or grouping field whose values would point at a person. */
export function identityField(field: string): boolean {
  if (enums.identity_fields.includes(field) || field.startsWith("user.")) return true;
  if (field.startsWith("purchase.")) return false;
  return identityProperty(field.replace(/^properties\./, ""));
}

// Only these event columns reach the model; ids that point at a person never do.
const EVENT_COLUMNS = [
  "created_at",
  "event_type",
  "event_name",
  "screen_name",
  "platform",
  "app_version",
  "os",
  "os_version",
  "device_model",
  "country",
  "city",
  "language",
  "link_id",
  "campaign_id",
  "tracking_source",
  "tracking_medium",
  "tracking_campaign",
  "ads_platform",
  "engagement_time",
];

function num(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(v);
  return Number.isNaN(n) ? String(v) : n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function money(cents: unknown): string {
  const n = Number(cents);
  return Number.isNaN(n)
    ? "—"
    : `$${(n / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function change(current: unknown, previous: unknown): string {
  const c = Number(current);
  const p = Number(previous);
  if (previous === null || previous === undefined || Number.isNaN(c) || Number.isNaN(p)) return "—";
  if (p === 0) return c === 0 ? "0%" : "new";
  const d = ((c - p) / p) * 100;
  return `${d > 0 ? "+" : ""}${d.toFixed(1)}%`;
}

/** Warns instead of rendering an empty result when the API shape changed. */
function shape(data: Obj, spec: Record<string, "array" | "object">): string | null {
  for (const [key, kind] of Object.entries(spec)) {
    const v = data[key];
    const ok =
      kind === "array"
        ? Array.isArray(v)
        : v !== null && typeof v === "object" && !Array.isArray(v);
    if (!ok) {
      const got =
        v === undefined || v === null
          ? "missing"
          : `${Array.isArray(v) ? "array" : typeof v}, expected ${kind}`;
      return `⚠ Unexpected API response: "${key}" is ${got}.`;
    }
  }
  return null;
}

function list(data: Obj, key: string): Obj[] {
  const v = data[key];
  return Array.isArray(v) ? (v as Obj[]) : [];
}

function obj(data: Obj, key: string): Obj {
  const v = data[key];
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};
}

function cell(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  return String(v).replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function days(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// ── query_metric ──

export interface QueryContext {
  metric: string;
  group_by?: string;
  start_date?: string;
  end_date?: string;
}

/** Whether the previous window is shorter than the current one because retention cut it. */
export function partialPrevious(range: Obj | undefined, ctx: QueryContext): string | null {
  if (!range || typeof range.start !== "string" || typeof range.end !== "string") return null;
  const currentStart = isoDay(new Date(Date.parse(range.end) + 86_400_000));
  const currentEnd = ctx.end_date ?? isoDay(new Date());
  if (days(range.start, range.end) >= days(currentStart, currentEnd)) return null;
  return `${range.start} → ${range.end}`;
}

export function formatMetricQuery(data: Obj, ctx: QueryContext): string {
  const bad = shape(data, { total: "object", rows: "array" });
  if (bad) return bad;
  const lines: string[] = [];
  const by = ctx.group_by ? ` by ${ctx.group_by}` : "";
  lines.push(
    `# ${ctx.metric}${by}${ctx.start_date ? ` (${ctx.start_date} → ${ctx.end_date ?? "today"})` : " (last 30 days)"}`,
  );
  lines.push("");

  const total = obj(data, "total");
  const range = data.previous_range as Obj | undefined;
  const partial = partialPrevious(range, ctx);
  const compared = total.previous !== null && total.previous !== undefined;
  if (partial) {
    lines.push(
      `Total: ${num(total.value)} (previous ${num(total.previous)}, no % change: the previous period is only partly retained, ${partial})`,
    );
  } else if (compared) {
    lines.push(
      `Total: ${num(total.value)} (previous ${num(total.previous)}, ${change(total.value, total.previous)})`,
    );
  } else {
    lines.push(`Total: ${num(total.value)}`);
  }

  const rows = list(data, "rows");
  const other = data.other as Obj | null | undefined;
  const all = other ? [...rows, other] : rows;
  const series = all.some((r) => Array.isArray(r.points) && (r.points as unknown[]).length > 0);

  if (ctx.group_by && all.length > 0) {
    lines.push("");
    const showChange = compared && !partial;
    lines.push(
      `| ${ctx.group_by} | ${ctx.metric} |${compared ? " previous |" : ""}${showChange ? " change |" : ""}`,
    );
    lines.push(`|---|---|${compared ? "---|" : ""}${showChange ? "---|" : ""}`);
    for (const r of all) {
      const prev = compared ? ` ${num(r.previous)} |` : "";
      const ch = showChange ? ` ${change(r.value, r.previous)} |` : "";
      lines.push(`| ${cell(r.label ?? r.key)} | ${num(r.value)} |${prev}${ch}`);
    }
  }

  if (series) {
    const top = all.slice(0, 6);
    const first = top.find((r) => Array.isArray(r.points) && (r.points as unknown[]).length > 0);
    const dates = ((first?.points ?? []) as Obj[]).map((p) => String(p.date));
    lines.push("");
    lines.push(`| date | ${top.map((r) => cell(r.label ?? r.key)).join(" | ")} |`);
    lines.push(`|---|${top.map(() => "---").join("|")}|`);
    dates.forEach((d, i) => {
      lines.push(
        `| ${d} | ${top.map((r) => num(((r.points as Obj[])[i] ?? {}).value)).join(" | ")} |`,
      );
    });
  }
  return lines.join("\n");
}

// ── get_key_metrics ──

const MONEY_KEYS = new Set(["revenue", "arpu", "arppu"]);

export function formatKeyMetrics(data: Obj): string {
  const bad = shape(data, { metrics: "object" });
  if (bad) return bad;
  const metrics = obj(data, "metrics");
  const unsupported = new Set((data.unsupported_metrics as string[] | undefined) ?? []);
  const lines = ["# Key metrics", ""];
  for (const [k, v] of Object.entries(metrics)) {
    if (unsupported.has(k)) continue;
    const shown = MONEY_KEYS.has(k)
      ? money(v)
      : k === "returning_rate"
        ? `${num(Number(v) * 100)}%`
        : num(v);
    lines.push(`- ${k}: ${shown}`);
  }
  if (unsupported.size > 0)
    lines.push("", `Not available with these filters: ${[...unsupported].join(", ")}`);
  lines.push("", "For a comparison with the previous period, use query_metric with compare: true.");
  return lines.join("\n");
}

// ── get_retention ──

export function formatRetention(data: Obj): string {
  const pct = (v: unknown) => (v === null || v === undefined ? "—" : `${num(v)}%`);
  const lines = ["# Retention", ""];
  lines.push(`- Day 1: ${pct(data.day_1)} (${num(data.day_1_users)} users)`);
  lines.push(`- Day 7: ${pct(data.day_7)} (${num(data.day_7_users)} users)`);
  lines.push(`- Day 30: ${pct(data.day_30)} (${num(data.day_30_users)} users)`);
  if (data.median_churn_day !== null && data.median_churn_day !== undefined) {
    lines.push(`- Median churn day: ${num(data.median_churn_day)}`);
  }
  const spark = list(data, "sparkline");
  if (spark.length > 0) {
    lines.push("", "| first seen | day-1 retention |", "|---|---|");
    for (const p of spark) lines.push(`| ${cell(p.date)} | ${pct(p.rate)} |`);
  }
  return lines.join("\n");
}

// ── list_event_fields / get_field_values ──

// Mirrors McpIdentityPolicy: built-ins by name, user attributes never, properties by the shared pattern.
function fieldVisible(name: string, type: string): boolean {
  if (type === "attribute") return !enums.identity_fields.includes(name);
  if (type === "user_attribute") return false;
  if (type === "property") return !identityProperty(name);
  return true;
}

export function formatEventFields(data: Obj): string {
  const bad = shape(data, { fields: "array" });
  if (bad) return bad;
  const fields = list(data, "fields");
  const byType = new Map<string, string[]>();
  for (const f of fields) {
    const name = String(f.name);
    const type = String(f.type ?? "other");
    if (!fieldVisible(name, type)) continue;
    byType.set(type, [...(byType.get(type) ?? []), name]);
  }
  const lines = ["# Event fields", ""];
  for (const [type, names] of byType) lines.push(`- ${type}: ${names.join(", ")}`);
  lines.push(
    "",
    'Event names: get_field_values(field: "event_name"). Property values: get_field_values(field: "<key>").',
    'To group by a property in query_metric use group_by: "properties.<key>".',
  );
  return lines.join("\n");
}

export function formatFieldValues(data: Obj, field: string): string {
  const bad = shape(data, { values: "array" });
  if (bad) return bad;
  const values = (data.values as unknown[] | undefined) ?? [];
  const lines = [`# Values of ${field}`, ""];
  if (values.length === 0) return [...lines, "No values seen in this range."].join("\n");
  lines.push(
    values
      .map((v) => {
        if (!v || typeof v !== "object") return String(v);
        const o = v as Obj;
        return o.name !== undefined ? `${o.name} (${o.id})` : String(o.value);
      })
      .join(", "),
  );
  if (data.next_cursor) lines.push("", "(more values exist; narrow with q)");
  return lines.join("\n");
}

// ── search_events ──

/** Drops identity-looking keys at any depth, so { user: { email } } loses the email too. */
export function safeProperties(props: unknown, nested = false): Obj {
  if (!props || typeof props !== "object" || Array.isArray(props)) return {};
  return Object.fromEntries(
    Object.entries(props as Obj)
      // A bare "name" inside an object (product.name) names a thing, not the person.
      .filter(([k]) => !identityProperty(k) || (nested && k.toLowerCase() === "name"))
      .map(([k, v]) => [
        k,
        v && typeof v === "object" && !Array.isArray(v) ? safeProperties(v, true) : v,
      ]),
  );
}

export function formatEvents(data: Obj): string {
  const bad = shape(data, { data: "array" });
  if (bad) return bad;
  const rows = list(data, "data");
  const lines = [
    `# Events (${rows.length}${data.total_count !== null && data.total_count !== undefined ? ` of ${num(data.total_count)}` : ""})`,
    "",
  ];
  if (rows.length === 0) return [...lines, "No events match."].join("\n");
  for (const r of rows) {
    const parts = EVENT_COLUMNS.filter(
      (c) => r[c] !== null && r[c] !== undefined && r[c] !== "" && r[c] !== 0,
    ).map((c) => `${c}=${r[c]}`);
    const props = safeProperties(r.properties);
    if (Object.keys(props).length > 0) parts.push(`properties=${JSON.stringify(props)}`);
    lines.push(`- ${parts.join(" ")}`);
  }
  return lines.join("\n");
}

// ── dashboards ──

function widgetLine(w: Obj): string {
  const q = obj(w, "query");
  const filters = list(w, "filters").map((f) => {
    const value = Array.isArray(f.value) ? f.value.join("/") : f.value;
    return `${f.field} ${f.operator} ${identityField(String(f.field)) ? "[hidden]" : value}`;
  });
  const desc = q.metric
    ? `${q.metric}${q.group_by ? ` by ${q.group_by}` : ""}${q.granularity ? ` per ${q.granularity}` : ""}`
    : `panel ${w.panel}`;
  return `  - ${cell(w.title)}: ${desc}${filters.length ? ` [${filters.join(", ")}]` : ""}`;
}

export function formatDashboards(data: Obj): string {
  const bad = shape(data, { dashboards: "array" });
  if (bad) return bad;
  const dashboards = list(data, "dashboards");
  const lines = ["# Dashboards", ""];
  if (dashboards.length === 0)
    return [...lines, "No dashboards yet. Use create_dashboard."].join("\n");
  for (const d of dashboards) {
    lines.push(`- ${cell(d.name)} (ID: ${d.id})`);
    for (const w of list(d, "widgets")) lines.push(widgetLine(w));
  }
  return lines.join("\n");
}

export function formatDashboard(data: Obj): string {
  const bad = shape(data, { dashboard: "object" });
  if (bad) return bad;
  const d = obj(data, "dashboard");
  return [
    `# Dashboard created: ${cell(d.name)} (ID: ${d.id})`,
    "",
    ...list(d, "widgets").map(widgetLine),
    "",
    "Open it in the Grovs dashboard under Analytics → Dashboards.",
  ].join("\n");
}

// ── segments ──

export function formatSegments(data: Obj): string {
  const bad = shape(data, { segments: "array" });
  if (bad) return bad;
  const segments = list(data, "segments");
  const lines = ["# Segments", ""];
  if (segments.length === 0) return [...lines, "No segments yet."].join("\n");
  lines.push("| Name | ID | People | Devices | As of |", "|---|---|---|---|---|");
  for (const s of segments) {
    const size = (s.size ?? {}) as Obj;
    lines.push(
      `| ${cell(s.name)} | ${s.id} | ${num(size.persons)} | ${num(size.devices)} | ${cell(size.date)} |`,
    );
  }
  if (data.truncated) lines.push("", "(list truncated)");
  return lines.join("\n");
}

export function formatSegmentFields(data: Obj): string {
  const bad = shape(data, { conditions: "array" });
  if (bad) return bad;
  return [
    "# Segment conditions",
    "",
    "Limits: " + JSON.stringify(data.limits ?? {}),
    "",
    "Condition catalogue:",
    "```json",
    JSON.stringify(data.conditions ?? [], null, 1),
    "```",
  ].join("\n");
}

export function formatSegmentEstimate(data: Obj): string {
  const lines = [`# Estimate: ${num(data.persons)} people on ${num(data.devices)} devices`];
  if (data.incomplete)
    lines.push("", "Some conditions reach past data retention, so the count may be low.");
  return lines.join("\n");
}

export function formatSegment(data: Obj): string {
  const bad = shape(data, { segment: "object" });
  if (bad) return bad;
  const s = obj(data, "segment");
  return `# Segment created: ${cell(s.name)} (ID: ${s.id})\n\nUse get_segment_breakdown with this ID to see who is in it.`;
}

export function formatBreakdown(data: Obj): string {
  const bad = shape(data, { buckets: "array" });
  if (bad) return bad;
  const buckets = list(data, "buckets");
  const total = Number(data.total_persons) || 0;
  const lines = [
    `# Segment breakdown by ${data.by} (${num(total)} people)`,
    "",
    `| ${data.by} | people | share |`,
    "|---|---|---|",
  ];
  for (const b of buckets)
    lines.push(
      `| ${cell(b.label ?? b.value)} | ${num(b.persons)} | ${total ? `${((Number(b.persons) / total) * 100).toFixed(1)}%` : "—"} |`,
    );
  return lines.join("\n");
}

// ── messaging ──

const LIST_KEYS: Record<string, string> = {
  push: "push_campaigns",
  in_app: "in_app_campaigns",
  journey: "journeys",
};

export function formatMessagingList(data: Obj, type: string): string {
  const bad = shape(data, { [LIST_KEYS[type]]: "array" });
  if (bad) return bad;
  const items = list(data, LIST_KEYS[type]);
  const lines = [`# ${type} campaigns`, ""];
  if (items.length === 0) return [...lines, "None found."].join("\n");
  lines.push("| Name | ID | Status | Created |", "|---|---|---|---|");
  for (const c of items)
    lines.push(
      `| ${cell(c.name)} | ${c.id} | ${cell(c.status)} | ${cell(String(c.created_at ?? "").slice(0, 10))} |`,
    );
  if (data.next_after)
    lines.push("", `More campaigns: call again with after: "${data.next_after}".`);
  return lines.join("\n");
}

function formatExperiment(exp: Obj | null | undefined, period: string): string[] {
  if (!exp) return [];
  const lines = ["", `## Experiment (${period})`];
  const sure = (v: unknown) =>
    v === null || v === undefined ? "not enough data yet" : `${num(Number(v) * 100)}%`;
  const summary: string[] = [];
  if (exp.lift !== null && exp.lift !== undefined)
    summary.push(`lift vs control ${num(Number(exp.lift) * 100)}%`);
  if ((exp.confidence !== null && exp.confidence !== undefined) || summary.length > 0)
    summary.push(`confidence ${sure(exp.confidence)}`);
  if (summary.length > 0) lines.push(summary.join(" · "));
  if (exp.more_people_needed)
    lines.push(`Needs about ${num(exp.more_people_needed)} more people to be conclusive.`);
  lines.push(
    "| group | exposed | clicked | converted | conversion | revenue | confidence vs A |",
    "|---|---|---|---|---|---|---|",
  );
  for (const g of list(exp, "groups")) {
    const rate =
      g.conversion_rate === null || g.conversion_rate === undefined
        ? "—"
        : `${num(Number(g.conversion_rate) * 100)}%`;
    lines.push(
      `| ${g.id} | ${num(g.exposed)} | ${num(g.clicked)} | ${num(g.converted)} | ${rate} | ${money(g.revenue_cents)} | ${g.id === "a" || String(g.id).includes("control") ? "—" : sure(g.confidence)} |`,
    );
  }
  return lines;
}

export interface ReportSections {
  campaign?: Obj;
  report?: Obj;
  experiment?: Obj | null;
  comments?: Obj[];
  period: string;
}

export function formatPushReport(s: ReportSections): string {
  const bad = shape(s.campaign ?? {}, { report: "object" });
  if (bad) return bad;
  const c = s.campaign ?? {};
  const r = obj(c, "report");
  const lines = [
    `# Push: ${cell(c.name)} (${cell(c.status)})`,
    "",
    "## Lifetime totals (not limited to the date range)",
  ];
  const openRate =
    Number(r.delivered) > 0
      ? ` (${((Number(r.opened) / Number(r.delivered)) * 100).toFixed(1)}% of delivered)`
      : "";
  lines.push(
    `Targeted ${num(r.targeted)} · delivered ${num(r.delivered)} · failed ${num(r.failed)} · opened ${num(r.opened)}${openRate}`,
  );
  lines.push(
    `No channel ${num(r.no_channel)} · not found ${num(r.not_found)} · held back ${num(r.held)} · cancelled ${num(r.cancelled)}`,
  );
  return [...lines, ...formatExperiment(s.experiment, s.period)].join("\n");
}

export function formatInAppReport(s: ReportSections): string {
  const bad = shape(s.report ?? {}, { totals: "object" });
  if (bad) return bad;
  const c = s.campaign ?? {};
  const r = s.report ?? {};
  const t = obj(r, "totals");
  const lines = [`# In-app: ${cell(c.name)} (${cell(c.status)})`, "", `## ${s.period}`];
  lines.push(
    `Views ${num(t.views)} (${num(t.unique_viewers)} people) · clicks ${num(t.clicks)} · dismissals ${num(t.dismissals)} · click rate ${num(Number(t.click_rate) * 100)}%`,
  );
  const platforms = list(r, "platforms");
  if (platforms.length)
    lines.push(
      `By platform: ${platforms.map((p) => `${p.platform} ${num(p.views)} views/${num(p.clicks)} clicks`).join("; ")}`,
    );
  const answers = r.answers as Obj | null | undefined;
  if (answers) {
    lines.push(
      "",
      `## Answers (${num(answers.count)}${answers.score !== null && answers.score !== undefined ? `, score ${num(answers.score)}` : ""})`,
    );
    for (const v of list(answers, "values"))
      lines.push(
        `- ${cell(v.label)}: ${num(v.count)}${Number(v.comments) ? ` (${num(v.comments)} comments)` : ""}`,
      );
  }
  if (s.comments && s.comments.length) {
    lines.push("", "## Recent comments (as written by users)");
    for (const cm of s.comments) lines.push(`- [${cell(cm.value)}] ${cell(cm.comment)}`);
  }
  return [...lines, ...formatExperiment(s.experiment, s.period)].join("\n");
}

export function formatJourneyReport(s: ReportSections): string {
  const bad = shape(s.report ?? {}, { left: "object", steps: "object" });
  if (bad) return bad;
  const r = s.report ?? {};
  const left = obj(r, "left");
  const lines = [`# Journey report (${s.period})`, ""];
  lines.push(`Entered ${num(r.entered)} · active ${num(r.active)} · held back ${num(r.held)}`);
  lines.push(
    `Left: finished ${num(left.finished)} · reached goal ${num(left.goal)} · expired ${num(left.expired)}`,
  );
  const steps = obj(r, "steps");
  if (Object.keys(steps).length) {
    lines.push("", "| step | reached | now |", "|---|---|---|");
    for (const [id, st] of Object.entries(steps))
      lines.push(`| ${id} | ${num((st as Obj).reached)} | ${num((st as Obj).now)} |`);
  }
  const paths = Object.entries(obj(r, "paths")).flatMap(([step, exp]) =>
    formatExperiment(exp as Obj, `split ${step}, ${s.period}`),
  );
  return [...lines, ...formatExperiment(r.goal as Obj | null, s.period), ...paths].join("\n");
}
