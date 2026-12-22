import { z } from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectPost, HEAVY_TIMEOUT_MS } from "../api-client.js";
import { runWithAuth, success, format, type ToolResult, registerRead } from "./run.js";
import {
  val,
  num,
  pct,
  cents,
  date,
  dateTime,
  expectKey,
  expectArray,
  table,
  untrusted,
} from "./format-helpers.js";
import {
  projectId,
  pathSegment,
  listLimit,
  after,
  reportFrom,
  reportTo,
  assertReportRange,
} from "./schemas.js";
import type { Obj } from "./utils.js";

const heavy = { timeoutMs: HEAVY_TIMEOUT_MS };
const ENTERPRISE = " Enterprise Edition only: check get_status features.";
const enc = encodeURIComponent;

interface ListArgs {
  project_id: string;
  status?: string;
  limit?: number;
  after?: string;
}
interface RangeArgs {
  from?: string;
  to?: string;
}

function listBody(a: ListArgs): Obj {
  return { status: a.status, limit: a.limit, after: a.after };
}

function morePages(data: Obj): string[] {
  return data.next_after
    ? ["", `More results: call again with after: "${val(data.next_after)}"`]
    : [];
}

function signed(v: unknown): string {
  const n = Number(v) * 100;
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}

function orDash(v: unknown, f: (x: unknown) => string): string {
  return v === null || v === undefined ? val(v) : f(v);
}

function liftLine(exp: Obj): string {
  if (exp.lift !== null && exp.lift !== undefined)
    return `Lift: ${signed(exp.lift)} | Confidence: ${orDash(exp.confidence, pct)}`;
  if (!exp.goal)
    return "Lift: needs a conversion goal. Compare variants on clicks with the Confidence column.";
  const groups = (exp.groups as Obj[] | undefined) ?? [];
  if (!groups.some((g) => g.id === "control"))
    return "Lift: needs a control group. Compare variants with the Confidence column.";
  return `Lift: not enough data | Confidence: ${orDash(exp.confidence, pct)}`;
}

export function formatExperiment(exp: Obj): string[] {
  const lines: string[] = [];
  const goal = exp.goal as Obj | null;
  lines.push(`Goal: ${goal ? JSON.stringify(goal) : "none (compared on clicks)"}`);
  lines.push(
    ...table(
      [
        "Group",
        "Exposed",
        "Clicked",
        "Click rate",
        "Converted",
        "Conversion rate",
        "Confidence",
        "Revenue / person",
      ],
      ((exp.groups as Obj[] | undefined) ?? []).map((g) => [
        g.id,
        num(g.exposed),
        g.clicked,
        orDash(g.click_rate, pct),
        g.converted,
        orDash(g.conversion_rate, pct),
        orDash(g.confidence, pct),
        orDash(g.revenue_per_person_cents, cents),
      ]),
    ),
  );
  lines.push(liftLine(exp));
  if (exp.added_conversions !== null && exp.added_conversions !== undefined)
    lines.push(`Added conversions: ${num(exp.added_conversions)}`);
  if (exp.more_people_needed)
    lines.push(`Not conclusive yet: about ${num(exp.more_people_needed)} more people needed.`);
  if (exp.revenue_lift !== null && exp.revenue_lift !== undefined)
    lines.push(
      `Revenue lift: ${signed(exp.revenue_lift)} | Added revenue: ${cents(exp.added_revenue_cents)}`,
    );
  return lines;
}

// ── Push ──

export function formatPushList(data: Obj): string {
  const lines = ["# Push campaigns", ""];
  const rows = expectArray(data, "push_campaigns", lines) ?? [];
  if (!rows.length) return [...lines, "No push campaigns found."].join("\n");
  lines.push(
    ...table(
      ["ID", "Name", "Status", "Audience", "Delivered", "Opened", "Sent"],
      rows.map((c) => {
        const r = (c.report as Obj | undefined) ?? {};
        const aud = (c.audience as Obj | undefined) ?? {};
        // recipients_count only counts frozen identifier lists; segments resolve to report.audience.persons.
        const count =
          aud.type === "segment" ? (r.audience as Obj | undefined)?.persons : aud.recipients_count;
        return [
          c.id,
          c.name,
          c.status,
          `${val(aud.type)} (${num(count)})`,
          num(r.delivered),
          num(r.opened),
          date(c.started_at ?? c.scheduled_at),
        ];
      }),
    ),
  );
  return [...lines, ...morePages(data)].join("\n");
}

export function formatPush(data: Obj): string {
  const lines = ["# Push campaign", ""];
  const c = expectKey(data, "push_campaign", lines) ?? {};
  const r = (c.report as Obj | undefined) ?? {};
  lines.push(
    `${val(c.name)} (ID ${val(c.id)}) | Status: ${val(c.status)} | Source: ${val(c.source)}`,
  );
  lines.push(`Title: ${val(c.title)}`, `Body: ${val(c.body)}`);
  lines.push(
    `Scheduled: ${dateTime(c.scheduled_at)} | Started: ${date(c.started_at)} | Finished: ${date(c.finished_at)}`,
  );
  if (c.failure_reason) lines.push(`Failure: ${val(c.failure_reason)}`);
  lines.push(
    "",
    `Targeted: ${num(r.targeted)} | Delivered: ${num(r.delivered)} | Opened: ${num(r.opened)} | Failed: ${num(r.failed)}`,
  );
  lines.push(
    `No device to reach: ${num(r.no_channel)} | Not found: ${num(r.not_found)} | Held back (control): ${num(r.held)} | Waiting: ${num(r.waiting)}`,
  );
  if (c.variants || c.control_group)
    lines.push("", "This campaign has an experiment: use get_experiment_results with kind push.");
  return lines.join("\n");
}

// ── In-app ──

export function formatInAppList(data: Obj): string {
  const lines = ["# In-app messages", ""];
  const rows = expectArray(data, "in_app_campaigns", lines) ?? [];
  if (!rows.length) return [...lines, "No in-app messages found."].join("\n");
  lines.push(
    ...table(
      ["ID", "Name", "Status", "Template", "Audience", "Start", "End"],
      rows.map((c) => [
        c.id,
        c.name,
        c.status,
        c.template,
        (c.audience as Obj | undefined)?.type,
        date(c.start_at),
        date(c.end_at),
      ]),
    ),
  );
  return [...lines, ...morePages(data)].join("\n");
}

function withoutHtml(content: unknown): unknown {
  if (!content || typeof content !== "object") return content;
  const { html, ...rest } = content as Obj;
  return html ? { ...rest, html: `(custom HTML, ${String(html).length} characters)` } : rest;
}

export function formatInApp(data: Obj): string {
  const lines = ["# In-app message", ""];
  const c = expectKey(data, "in_app_campaign", lines) ?? {};
  lines.push(
    `${val(c.name)} (ID ${val(c.id)}) | Status: ${val(c.status)} | Template: ${val(c.template)} | Priority: ${val(c.priority)} | lock_version ${val(c.lock_version)}`,
  );
  lines.push(`Runs: ${date(c.start_at)} to ${date(c.end_at)} | Launched: ${date(c.launched_at)}`);
  lines.push(`Audience: ${JSON.stringify(c.audience)}`);
  lines.push(
    `Triggers: ${JSON.stringify(c.triggers)}`,
    `Conditions: ${JSON.stringify(c.conditions)}`,
    `Caps: ${JSON.stringify(c.caps)}`,
  );
  lines.push(`Content: ${JSON.stringify(withoutHtml(c.content))}`);
  if (c.variants || c.control_group)
    lines.push("", "This message has an experiment: use get_experiment_results with kind in_app.");
  return lines.join("\n");
}

export function formatInAppReport(data: Obj): string {
  const lines = ["# In-app message report", ""];
  const r = expectKey(data, "report", lines) ?? {};
  const t = (r.totals as Obj | undefined) ?? {};
  lines.push(
    `Views: ${num(t.views)} (${num(t.unique_viewers)} people) | Clicks: ${num(t.clicks)} (${num(t.unique_clickers)} people) | Click rate: ${pct(t.click_rate)} | Dismissals: ${num(t.dismissals)}`,
  );
  if (r.eligible_devices !== null && r.eligible_devices !== undefined)
    lines.push(`Eligible devices: ${num(r.eligible_devices)}`);
  const platforms = (r.platforms as Obj[] | undefined) ?? [];
  if (platforms.length)
    lines.push(
      "",
      ...table(
        ["Platform", "Views", "Clicks", "Dismissals"],
        platforms.map((p) => [p.platform, num(p.views), num(p.clicks), num(p.dismissals)]),
      ),
    );
  const buttons = (r.buttons as Obj[] | undefined) ?? [];
  if (buttons.length)
    lines.push(
      "",
      ...table(
        ["Button", "Clicks"],
        buttons.map((b) => [b.button_id ?? "(main)", num(b.clicks)]),
      ),
    );
  const answers = r.answers as Obj | null;
  if (answers) {
    lines.push(
      "",
      `Answers (${val(answers.type)}): ${num(answers.count)}${answers.score !== null && answers.score !== undefined ? `, score ${val(answers.score)}` : ""}`,
    );
    lines.push(
      ...table(
        ["Answer", "Count", "Comments"],
        ((answers.values as Obj[] | undefined) ?? []).map((v) => [
          v.label ?? v.value,
          num(v.count),
          num(v.comments),
        ]),
      ),
    );
  }
  const trend = (r.trend as Obj[] | undefined) ?? [];
  if (trend.length)
    lines.push(
      "",
      `Trend: ${trend.map((p) => `${val(p.bucket)} ${num(p.views)}v/${num(p.clicks)}c`).join(", ")}`,
    );
  return lines.join("\n");
}

export function formatComments(data: Obj): string {
  const lines = ["# Survey comments", ""];
  const rows = expectArray(data, "comments", lines) ?? [];
  if (!rows.length) return [...lines, "No comments in this range."].join("\n");
  lines.push(
    ...untrusted(
      table(
        ["When", "Answer", "Platform", "Comment"],
        rows.map((c) => [c.at, c.value, c.platform, c.comment]),
      ),
    ),
  );
  if (data.next_before)
    lines.push("", `Older comments: call again with before: "${val(data.next_before)}"`);
  return lines.join("\n");
}

// ── Journeys ──

export function formatJourneys(data: Obj): string {
  const lines = ["# Journeys", ""];
  const rows = expectArray(data, "journeys", lines) ?? [];
  if (!rows.length) return [...lines, "No journeys found."].join("\n");
  lines.push(
    ...table(
      ["ID", "Name", "Status", "Entry", "Entered", "Active", "Launched"],
      rows.map((j) => [
        j.id,
        j.name,
        j.status,
        (j.entry as Obj | undefined)?.type,
        num((j.stats as Obj | undefined)?.entered),
        num((j.stats as Obj | undefined)?.active),
        date(j.launched_at),
      ]),
    ),
  );
  return [...lines, ...morePages(data)].join("\n");
}

export function formatJourneyReport(data: Obj): string {
  const lines = ["# Journey report", ""];
  const r = expectKey(data, "report", lines) ?? {};
  const left = (r.left as Obj | undefined) ?? {};
  lines.push(
    `Entered: ${num(r.entered)} | Active now: ${num(r.active)} | Held back: ${num(r.held)}`,
  );
  lines.push(
    `Left: ${num(left.finished)} finished, ${num(left.goal)} reached the goal, ${num(left.expired)} expired`,
  );
  const steps = Object.entries((r.steps as Obj | undefined) ?? {});
  if (steps.length) {
    lines.push(
      "",
      ...table(
        ["Step", "Reached", "There now", "Branches"],
        steps.map(([id, s]) => {
          const st = s as Obj;
          const branches = Object.entries((st.branches as Obj | undefined) ?? {})
            .map(([b, n]) => `${b}: ${num(n)}`)
            .join(", ");
          return [id, num(st.reached), num(st.now), branches];
        }),
      ),
    );
  }
  if (r.goal) lines.push("", "## Goal experiment", ...formatExperiment(r.goal as Obj));
  for (const [step, exp] of Object.entries((r.paths as Obj | undefined) ?? {}))
    lines.push("", `## A/B split at step ${step}`, ...formatExperiment(exp as Obj));
  return lines.join("\n");
}

export function formatJourney(data: Obj): string {
  const lines = ["# Journey", ""];
  const j = expectKey(data, "journey", lines) ?? {};
  lines.push(
    `${val(j.name)} (ID ${val(j.id)}) | Status: ${val(j.status)} | Revision ${val(j.revision)} | lock_version ${val(j.lock_version)}`,
    `Runs: ${date(j.start_at)} to ${date(j.end_at)} | Launched: ${date(j.launched_at)}`,
    `Entry: ${JSON.stringify(j.entry)}`,
    `Re-entry: ${JSON.stringify(j.re_entry)} | Control group: ${val(j.control_group)}%`,
    `Goals: ${JSON.stringify(j.goals)}`,
    `First step: ${val(j.first_step)}`,
  );
  for (const [id, st] of Object.entries((j.steps as Obj | undefined) ?? {})) {
    const step = withoutHtml(st) as Obj;
    // in_app steps keep their HTML under content.
    const out = step?.content ? { ...step, content: withoutHtml(step.content) } : step;
    lines.push(`- ${id}: ${JSON.stringify(out)}`);
  }
  return lines.join("\n");
}

export function formatPushEstimate(data: Obj): string {
  const lines = [
    "# Push audience",
    "",
    `${num(data.persons)} people on ${num(data.devices)} devices`,
  ];
  if (data.reachable !== null && data.reachable !== undefined)
    lines.push(
      `Reachable now: ${num(data.reachable)} devices (on platforms without push set up: ${num(data.no_app)})`,
    );
  lines.push(`No device to reach: ${num(data.no_channel)} | Not found: ${num(data.not_found)}`);
  const platforms = Object.entries((data.platforms as Obj | undefined) ?? {});
  if (platforms.length)
    lines.push(
      platforms
        .map(([p, v]) => {
          const o = v as Obj;
          return `${p}: ${o.devices === null || o.devices === undefined ? "?" : num(o.devices)} devices${o.configured ? "" : " (push not configured)"}`;
        })
        .join(" | "),
    );
  if (data.incomplete) lines.push("The count is incomplete. Treat it as a lower bound.");
  return lines.join("\n");
}

export function formatEngagementSettings(data: Obj): string {
  const lines = ["# Engagement settings", ""];
  const s = expectKey(data, "in_app_settings", lines) ?? {};
  lines.push(
    `In-app messages: ${s.enabled ? "on" : "off"}`,
    `Caps per person: ${val(s.session_cap)} per session, ${val(s.day_cap)} per day`,
    `Global control group: ${val(s.control_group)}%`,
    `Push daily cap: ${s.push_daily_cap === null || s.push_daily_cap === undefined ? "none" : val(s.push_daily_cap)}`,
  );
  return lines.join("\n");
}

// ── Handlers ──

export const handleGetJourney = async (
  token: string,
  a: { project_id: string; journey_id: string },
): Promise<ToolResult> =>
  success(
    format(await projectPost(token, a.project_id, `journeys/${enc(a.journey_id)}`), formatJourney),
  );

export async function handleEstimatePush(
  token: string,
  a: { project_id: string; segment_id?: string; campaign_id?: string },
): Promise<ToolResult> {
  if (!a.segment_id === !a.campaign_id) throw new Error("Give segment_id or campaign_id.");
  const data = a.campaign_id
    ? await projectPost(
        token,
        a.project_id,
        `push_campaigns/${enc(a.campaign_id)}/estimate`,
        {},
        heavy,
      )
    : await projectPost(
        token,
        a.project_id,
        "push_campaigns/estimate",
        { audience: { type: "segment", segment_id: a.segment_id } },
        heavy,
      );
  return success(format(data, formatPushEstimate));
}

export const handleEngagementSettings = async (
  token: string,
  a: { project_id: string },
): Promise<ToolResult> =>
  success(
    format(await projectPost(token, a.project_id, "in_app_settings"), formatEngagementSettings),
  );

export const handleListPush = async (token: string, a: ListArgs): Promise<ToolResult> =>
  success(
    format(
      await projectPost(token, a.project_id, "push_campaigns/list", listBody(a)),
      formatPushList,
    ),
  );

export const handleGetPush = async (
  token: string,
  a: { project_id: string; campaign_id: string },
): Promise<ToolResult> =>
  success(
    format(
      await projectPost(token, a.project_id, `push_campaigns/${enc(a.campaign_id)}`),
      formatPush,
    ),
  );

export const handleListInApp = async (token: string, a: ListArgs): Promise<ToolResult> =>
  success(
    format(
      await projectPost(token, a.project_id, "in_app_campaigns/list", listBody(a)),
      formatInAppList,
    ),
  );

export const handleGetInApp = async (
  token: string,
  a: { project_id: string; campaign_id: string },
): Promise<ToolResult> =>
  success(
    format(
      await projectPost(token, a.project_id, `in_app_campaigns/${enc(a.campaign_id)}`),
      formatInApp,
    ),
  );

export async function handleInAppReport(
  token: string,
  a: { project_id: string; campaign_id: string; by?: "day" | "hour" } & RangeArgs,
): Promise<ToolResult> {
  assertReportRange(a.from, a.to);
  const body = { from: a.from, to: a.to, by: a.by };
  return success(
    format(
      await projectPost(
        token,
        a.project_id,
        `in_app_campaigns/${enc(a.campaign_id)}/report`,
        body,
        heavy,
      ),
      formatInAppReport,
    ),
  );
}

export async function handleInAppComments(
  token: string,
  a: { project_id: string; campaign_id: string; values?: string[]; before?: string } & RangeArgs,
): Promise<ToolResult> {
  assertReportRange(a.from, a.to);
  const body = {
    from: a.from,
    to: a.to,
    before: a.before,
    ...(a.values?.length ? { values: a.values.slice(0, 10).join(",") } : {}),
  };
  return success(
    format(
      await projectPost(
        token,
        a.project_id,
        `in_app_campaigns/${enc(a.campaign_id)}/comments`,
        body,
        heavy,
      ),
      formatComments,
    ),
  );
}

export const handleListJourneys = async (token: string, a: ListArgs): Promise<ToolResult> =>
  success(
    format(await projectPost(token, a.project_id, "journeys/list", listBody(a)), formatJourneys),
  );

export async function handleJourneyReport(
  token: string,
  a: { project_id: string; journey_id: string } & RangeArgs,
): Promise<ToolResult> {
  assertReportRange(a.from, a.to);
  return success(
    format(
      await projectPost(
        token,
        a.project_id,
        `journeys/${enc(a.journey_id)}/report`,
        { from: a.from, to: a.to },
        heavy,
      ),
      formatJourneyReport,
    ),
  );
}

export async function handleExperiment(
  token: string,
  a: { project_id: string; kind: "push" | "in_app"; campaign_id: string } & RangeArgs,
): Promise<ToolResult> {
  assertReportRange(a.from, a.to);
  const base = a.kind === "push" ? "push_campaigns" : "in_app_campaigns";
  const data = await projectPost(
    token,
    a.project_id,
    `${base}/${enc(a.campaign_id)}/experiment`,
    { from: a.from, to: a.to },
    heavy,
  );
  return success(
    format(data, (o) => {
      const exp = o.experiment as Obj | null;
      if (!exp)
        return "# Experiment results\n\nThis campaign has no experiment or control group, so there is nothing to compare.";
      return ["# Experiment results", "", ...formatExperiment(exp)].join("\n");
    }),
  );
}

// ── Registration ──

// live/paused only exist for journey-step campaigns, which the backend list excludes.
const pushStatus = z
  .enum(["draft", "scheduled", "evaluating", "sending", "sent", "failed", "cancelled"])
  .optional();
const inAppStatus = z
  .enum(["draft", "preparing", "scheduled", "live", "paused", "ended"])
  .optional();
const journeyStatus = z.enum(["draft", "live", "paused", "ended"]).optional();
const range = { from: reportFrom, to: reportTo };

export function registerMessagingTools(server: McpServer): void {
  const registerReadTool = registerRead(server);
  registerReadTool(
    "list_push_campaigns",
    {
      title: "List Push Campaigns",
      description:
        "List push notification campaigns, newest first, with delivery and open counts." +
        ENTERPRISE,
      inputSchema: { project_id: projectId, status: pushStatus, limit: listLimit, after },
    },
    (args, extra) => runWithAuth(extra, (token) => handleListPush(token, args)),
  );

  registerReadTool(
    "get_push_campaign",
    {
      title: "Push Campaign Details",
      description:
        "Show one push campaign: content, timing, audience and the delivery report (targeted, delivered, opened, failed)." +
        ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        campaign_id: pathSegment.describe("ID from list_push_campaigns"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleGetPush(token, args)),
  );

  registerReadTool(
    "list_in_app_messages",
    {
      title: "List In-App Messages",
      description: "List in-app messages (banners, modals, surveys), newest first." + ENTERPRISE,
      inputSchema: { project_id: projectId, status: inAppStatus, limit: listLimit, after },
    },
    (args, extra) => runWithAuth(extra, (token) => handleListInApp(token, args)),
  );

  registerReadTool(
    "get_in_app_message",
    {
      title: "In-App Message Details",
      description:
        "Show one in-app message: content, triggers, targeting, caps and schedule." + ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        campaign_id: pathSegment.describe("ID from list_in_app_messages"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleGetInApp(token, args)),
  );

  registerReadTool(
    "get_in_app_report",
    {
      title: "In-App Message Report",
      description:
        "Views, clicks, click rate, dismissals, per-platform and per-button numbers, and survey answers for one in-app message (range up to 92 days)." +
        ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        campaign_id: pathSegment,
        ...range,
        by: z.enum(["day", "hour"]).optional().describe("Trend bucket size (default day)"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleInAppReport(token, args)),
  );

  registerReadTool(
    "list_in_app_comments",
    {
      title: "Survey Comments",
      description:
        "Read the free-text comments people left on an in-app survey, newest first, 25 per page." +
        ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        campaign_id: pathSegment,
        ...range,
        values: z
          .array(z.string())
          .max(10)
          .optional()
          .describe("Only comments with these answers, e.g. ['1','2'] for low star ratings"),
        before: z.string().optional().describe("next_before from the previous page"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleInAppComments(token, args)),
  );

  registerReadTool(
    "list_journeys",
    {
      title: "List Journeys",
      description:
        "List multi-step journeys (push and in-app flows), newest first, with how many people entered and are active." +
        ENTERPRISE,
      inputSchema: { project_id: projectId, status: journeyStatus, limit: listLimit, after },
    },
    (args, extra) => runWithAuth(extra, (token) => handleListJourneys(token, args)),
  );

  registerReadTool(
    "get_journey_report",
    {
      title: "Journey Report",
      description:
        "How people move through a journey: entered, active, finished, per-step counts, goal results and A/B path results (range up to 92 days)." +
        ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        journey_id: pathSegment.describe("ID from list_journeys"),
        ...range,
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleJourneyReport(token, args)),
  );

  registerReadTool(
    "get_journey",
    {
      title: "Journey Details",
      description:
        "Show one journey's setup: entry, re-entry, goals and every step (waits, splits, push, in-app). Use before save_journey." +
        ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        journey_id: pathSegment.describe("ID from list_journeys"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleGetJourney(token, args)),
  );

  registerReadTool(
    "estimate_push_audience",
    {
      title: "Estimate Push Audience",
      description:
        "Count the people and devices a push would reach: for a segment (segment_id) or a saved campaign (campaign_id). Call it before sending and show the user the count." +
        ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        segment_id: pathSegment.optional().describe("Segment ID from list_segments"),
        campaign_id: pathSegment.optional().describe("Push campaign ID"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleEstimatePush(token, args)),
  );

  registerReadTool(
    "get_engagement_settings",
    {
      title: "Engagement Settings",
      description:
        "Show project-wide messaging settings: in-app on/off, per-person caps, global control group and push daily cap." +
        ENTERPRISE,
      inputSchema: { project_id: projectId },
    },
    (args, extra) => runWithAuth(extra, (token) => handleEngagementSettings(token, args)),
  );

  registerReadTool(
    "get_experiment_results",
    {
      title: "Experiment Results",
      description:
        "A/B test and control group results of a push campaign or in-app message: per-variant conversion, lift, confidence and revenue (range up to 92 days)." +
        ENTERPRISE,
      inputSchema: {
        project_id: projectId,
        kind: z.enum(["push", "in_app"]),
        campaign_id: pathSegment.describe("ID from list_push_campaigns or list_in_app_messages"),
        ...range,
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleExperiment(token, args)),
  );
}
