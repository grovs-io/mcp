import { z } from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectRequest, HEAVY_TIMEOUT_MS } from "../api-client.js";
import {
  runWithAuth,
  success,
  format,
  withWarning,
  registerWrite,
  CONFIRM_RULE,
  type ServerOptions,
  type ToolResult,
} from "./run.js";
import { projectId, pathSegment } from "./schemas.js";
import { formatPush, formatInApp, formatJourney, formatEngagementSettings } from "./messaging.js";
import { humanizeBytes, type Obj } from "./utils.js";

const heavy = { timeoutMs: HEAVY_TIMEOUT_MS };
const enc = encodeURIComponent;
const ENTERPRISE = " Enterprise Edition only.";
const obj = z.record(z.string(), z.unknown());
// Plain string keeps the schema small; the backend validates the time.
const httpsUrl = z.url({ protocol: /^https$/ }).max(2048);
const identifier = z
  .string()
  .min(1)
  .max(255)
  .describe("test only: the user's own test identity in their app (SDK identifier)");
const testResult = (data: unknown, note = "") => {
  const n = Number((data as Obj | null)?.devices ?? 0);
  return withWarning(
    data,
    `# Test sent\n\nSent to ${n} device(s). Test sends are not counted in campaign stats.${note}`,
  );
};
const TEST_RULE =
  " test: send the current content to the devices of one identifier (needs identifier and confirm: true); it is not counted in stats. Use only the user's own test identity: ask them for it.";
const isoTime = z.string().describe("ISO 8601 time, e.g. 2026-10-01T09:00:00Z");

// Push conversion and journey goals: no filters.
const goal = z
  .object({
    event: z.string().min(1).optional(),
    screen: z.string().min(1).optional(),
    system: z.enum(["install", "reinstall", "app_open", "open", "view", "reactivation"]).optional(),
    purchase: z.literal(true).optional(),
    products: z.array(z.string()).min(1).max(20).optional(),
    window_hours: z.int().min(24).max(2160).multipleOf(24),
  })
  .superRefine((g, ctx) => {
    const kinds = ["event", "screen", "system", "purchase"].filter(
      (k) => g[k as keyof typeof g] !== undefined,
    );
    if (kinds.length !== 1)
      ctx.addIssue({
        code: "custom",
        message: "Set exactly one of event, screen, system, purchase",
      });
  })
  .describe("Exactly one of event, screen, system, purchase; window_hours a multiple of 24");

function assertConfirm(actions: readonly string[], a: { action: string; confirm?: boolean }) {
  if (actions.includes(a.action) && a.confirm !== true)
    throw new Error(`${a.action} needs confirm: true after the user approves it.`);
}

function needsConfirm(actions: readonly string[]) {
  return (a: { action: string; confirm?: boolean }, ctx: z.RefinementCtx) => {
    if (actions.includes(a.action) && a.confirm !== true)
      ctx.addIssue({
        code: "custom",
        path: ["confirm"],
        message: `${a.action} needs confirm: true after the user approves it`,
      });
  };
}

async function save(
  token: string,
  projectIdValue: string,
  base: string,
  id: string | undefined,
  body: Obj,
): Promise<unknown> {
  return id
    ? projectRequest(token, "PATCH", projectIdValue, `${base}/${enc(id)}`, body, heavy)
    : projectRequest(token, "POST", projectIdValue, base, body, heavy);
}

function strip<T extends Obj>(a: T, keys: string[]): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(a)) if (!keys.includes(k) && v !== undefined) out[k] = v;
  return out;
}

// ── Push ──

export const pushFields = {
  name: z.string().min(1).max(255).optional().describe("Required to create"),
  title: z.string().min(1).max(255).optional().describe("Required to create"),
  body: z.string().min(1).max(1000).optional().describe("Required to create"),
  segment_id: pathSegment.optional().describe("Audience segment (required to create)"),
  image_url: z
    .union([httpsUrl, z.literal("")])
    .nullable()
    .optional()
    .describe(
      'https image (PNG, JPEG or GIF, ≤1 MB). Grovs downloads and hosts it; null or "" removes the image (drafts only)',
    ),
  sound: z.string().max(64).nullable().optional(),
  data: obj.optional().describe("Key-value payload for the app (under 2 KB)"),
  link_id: z.int().positive().nullable().optional().describe("Deep link to open (numeric link ID)"),
  control_group: z.int().min(1).max(50).nullable().optional().describe("% held back"),
  variants: z
    .array(
      z.object({ id: z.enum(["b", "c"]), title: z.string().max(255), body: z.string().max(1000) }),
    )
    .max(2)
    .nullable()
    .optional()
    .describe("A/B variants b then c; the campaign itself is a"),
  test_share: z
    .int()
    .min(10)
    .max(50)
    .nullable()
    .optional()
    .describe("% in the test before the winner"),
  winner_after_minutes: z
    .union([30, 60, 120, 360, 720, 1440].map((n) => z.literal(n)))
    .nullable()
    .optional(),
  winner_by: z.enum(["opens", "conversions"]).nullable().optional(),
  conversion: goal.nullable().optional(),
};

export async function handleSavePush(
  token: string,
  a: { project_id: string; campaign_id?: string; segment_id?: string } & Obj,
): Promise<ToolResult> {
  const body = strip(a, ["project_id", "campaign_id", "segment_id"]);
  if (a.segment_id) body.audience = { type: "segment", segment_id: a.segment_id };
  if (!a.campaign_id && !(body.name && body.title && body.body && body.audience))
    throw new Error("A new push campaign needs name, title, body and segment_id.");
  // "" removes like null; the backend's own image_url column only takes a real URL or null.
  const removeImage = a.image_url === null || a.image_url === "";
  if (removeImage) body.image_url = null;
  let data = await save(token, a.project_id, "push_campaigns", a.campaign_id, body);
  // null clears the link column only; the hosted file needs its own DELETE.
  if (a.campaign_id && removeImage)
    data = await projectRequest(
      token,
      "DELETE",
      a.project_id,
      `push_campaigns/${enc(a.campaign_id)}/image`,
      {},
      heavy,
    );
  return success(
    format(
      data,
      (o) => `${formatPush(o)}\n\nNext: estimate_push_audience, then push_campaign_action send.`,
    ),
  );
}

const PUSH_ACTIONS = {
  send: "send",
  send_winner: "send_winner",
  cancel: "cancel",
  test: "test",
} as const;
const PUSH_CONFIRM = ["send", "send_winner", "cancel", "test"];

export const pushActionSchema = z
  .object({
    project_id: projectId,
    campaign_id: pathSegment,
    action: z.enum(["send", "send_winner", "cancel", "test"]),
    scheduled_at: isoTime
      .optional()
      .describe("send only: schedule (within 30 days) instead of now"),
    local_time: z
      .boolean()
      .optional()
      .describe("send only: deliver at scheduled_at in each person's time zone"),
    timezone: z.string().optional().describe("send only: IANA zone for scheduled_at (default UTC)"),
    variant: z.enum(["a", "b", "c"]).optional().describe("send_winner only"),
    identifier: identifier.optional(),
    confirm: z.literal(true).optional().describe("Required for every action"),
  })
  .superRefine(needsConfirm(PUSH_CONFIRM));

export async function handlePushAction(
  token: string,
  a: z.infer<typeof pushActionSchema>,
): Promise<ToolResult> {
  assertConfirm(PUSH_CONFIRM, a);
  let body: Obj = { confirm: true };
  if (a.action === "send")
    body = {
      confirm: true,
      scheduled_at: a.scheduled_at,
      local_time: a.local_time,
      timezone: a.timezone,
    };
  if (a.action === "send_winner") {
    if (!a.variant) throw new Error("send_winner needs variant.");
    body = { confirm: true, variant: a.variant };
  }
  if (a.action === "test") {
    if (!a.identifier) throw new Error("test needs identifier.");
    body = { confirm: true, identifier: a.identifier };
  }
  const data = await projectRequest(
    token,
    "POST",
    a.project_id,
    `push_campaigns/${enc(a.campaign_id)}/${PUSH_ACTIONS[a.action]}`,
    body,
    heavy,
  );
  if (a.action === "test") return success(testResult(data));
  return success(format(data, formatPush));
}

// ── In-app ──

export const IN_APP_TEMPLATES = [
  "interstitial",
  "cover",
  "half_interstitial",
  "header",
  "footer",
  "alert",
  "cover_image",
  "interstitial_image",
  "half_interstitial_image",
  "html",
] as const;

export const inAppFields = {
  name: z.string().min(1).max(255).optional().describe("Required to create"),
  template: z.enum(IN_APP_TEMPLATES).optional(),
  priority: z.int().min(1).max(10).optional(),
  delay_seconds: z.int().min(0).max(3600).optional(),
  content: obj
    .optional()
    .describe(
      "{title, message, image:{portrait,landscape}, colors:{background,message}, close_button, dismissible, backdrop: dim|none, " +
        "buttons:[≤2 {id, text, action}], tap_action, question?}. action: {type: close|request_push_permission|request_app_rating|open_store} | {type: open_url, url} | {type: key_value, payload}. " +
        "Must be closable (dismissible, a button, tap_action or a question). Image URLs must be https",
    ),
  triggers: z
    .array(obj)
    .max(5)
    .optional()
    .describe(
      "1-5 to launch: {type: app_open} | {type: screen_view, name?} | {type: event, name, filters?}",
    ),
  conditions: z
    .array(obj)
    .max(10)
    .optional()
    .describe(
      "platform/language (eq|neq), app_version/os_version, event_count, first_seen; no identity attributes",
    ),
  caps: obj.optional().describe("{session, day, week, lifetime, ignore_global}"),
  schedule: obj.optional().describe("{days:[1-7], from:'HH:MM', to:'HH:MM'}"),
  start_at: isoTime.nullable().optional(),
  end_at: isoTime.nullable().optional(),
  control_group: z.int().min(1).max(50).nullable().optional(),
  conversion: goal.nullable().optional(),
  variants: z
    .array(z.object({ id: z.enum(["b", "c"]), content: obj }))
    .max(2)
    .nullable()
    .optional(),
  audience: z
    .object({ type: z.enum(["all", "segment"]), segment_id: pathSegment.optional() })
    .optional()
    .describe("Draft only"),
  lock_version: z
    .int()
    .optional()
    .describe("From get_in_app_message, to avoid overwriting others' edits"),
  confirm: z
    .literal(true)
    .optional()
    .describe(
      "Required to edit a message that is anything other than a draft or ended, after the user approves (an ended message cannot be edited at all)",
    ),
};

export async function handleSaveInApp(
  token: string,
  a: { project_id: string; campaign_id?: string } & Obj,
): Promise<ToolResult> {
  if (!a.campaign_id && !a.name) throw new Error("A new in-app message needs a name.");
  const data = await save(
    token,
    a.project_id,
    "in_app_campaigns",
    a.campaign_id,
    strip(a, ["project_id", "campaign_id"]),
  );
  return success(
    format(
      data,
      (o) => `${formatInApp(o)}\n\nNext: in_app_message_action launch when the user approves.`,
    ),
  );
}

const IN_APP_PATHS = {
  launch: "launch",
  pause: "pause",
  resume: "resume",
  end: "end",
  duplicate: "duplicate",
  update_audience: "update_audience",
  test: "test",
} as const;
const IN_APP_CONFIRM = ["launch", "resume", "end", "update_audience", "test"];

export const inAppActionSchema = z
  .object({
    project_id: projectId,
    campaign_id: pathSegment,
    action: z.enum(["launch", "pause", "resume", "end", "duplicate", "update_audience", "test"]),
    variant: z.enum(["a", "b", "c"]).optional().describe("duplicate only: copy just this variant"),
    identifier: identifier.optional(),
    confirm: z
      .literal(true)
      .optional()
      .describe("Required for launch, resume, end, update_audience and test"),
  })
  .superRefine(needsConfirm(IN_APP_CONFIRM));

export async function handleInAppAction(
  token: string,
  a: z.infer<typeof inAppActionSchema>,
): Promise<ToolResult> {
  assertConfirm(IN_APP_CONFIRM, a);
  const body: Obj = IN_APP_CONFIRM.includes(a.action) ? { confirm: true } : {};
  if (a.action === "duplicate" && a.variant) body.variant = a.variant;
  if (a.action === "test") {
    if (!a.identifier) throw new Error("test needs identifier.");
    body.identifier = a.identifier;
  }
  const data = await projectRequest(
    token,
    "POST",
    a.project_id,
    `in_app_campaigns/${enc(a.campaign_id)}/${IN_APP_PATHS[a.action]}`,
    body,
    heavy,
  );
  if (a.action === "test")
    return success(testResult(data, " It shows at the device's next sync, within 30 minutes."));
  if (a.action === "update_audience")
    return success(
      withWarning(
        data,
        "# Audience update started\n\nThe message's audience is being refreshed from its segment.",
      ),
    );
  return success(format(data, formatInApp));
}

export const inAppImageSchema = z.object({
  project_id: projectId,
  campaign_id: pathSegment,
  target: z
    .enum(["portrait", "landscape", "media"])
    .describe(
      "portrait/landscape: the template's image slot. media: host an image for HTML messages and get its URL",
    ),
  image_url: httpsUrl
    .nullable()
    .describe(
      "https PNG, JPEG or GIF, ≤1 MB; Grovs downloads and hosts it. null removes a slot image",
    ),
  lock_version: z.int().optional().describe("media only: from get_in_app_message"),
  confirm: z
    .literal(true)
    .optional()
    .describe("Required for a slot image when the message is past draft, after the user approves"),
});

export async function handleSetInAppImage(
  token: string,
  a: z.infer<typeof inAppImageSchema>,
): Promise<ToolResult> {
  const base = `in_app_campaigns/${enc(a.campaign_id)}`;
  const c = a.confirm === true ? { confirm: true } : {};
  if (a.target === "media") {
    if (!a.image_url) throw new Error("media needs image_url.");
    const data = await projectRequest(
      token,
      "POST",
      a.project_id,
      `${base}/media`,
      { image_url: a.image_url, lock_version: a.lock_version },
      heavy,
    );
    return success(
      format(data, (o) => {
        const m = (o.media as Obj | undefined) ?? {};
        const bytes = Number(m.bytes ?? 0);
        return `# Image hosted\n\nURL: ${String(m.url ?? "-")}\nType: ${String(m.type ?? "-")}\nSize: ${humanizeBytes(bytes)}\nlock_version: ${String(o.lock_version ?? "-")}\n\nUse this URL in the message HTML.`;
      }),
    );
  }
  const path = `${base}/images/${a.target}`;
  const data = a.image_url
    ? await projectRequest(
        token,
        "POST",
        a.project_id,
        path,
        { image_url: a.image_url, ...c },
        heavy,
      )
    : await projectRequest(token, "DELETE", a.project_id, path, c, heavy);
  return success(format(data, formatInApp));
}

// ── Journeys ──

export const journeyFields = {
  name: z.string().min(1).max(255).optional().describe("Required to create"),
  entry: obj
    .optional()
    .describe(
      "{type: event, event: {name|screen|system, filters?}} or {type: segment, segment_id}",
    ),
  re_entry: obj.optional().describe("{mode: once|after_exit|after_days, days}"),
  goals: z.array(goal).max(3).optional(),
  control_group: z.int().min(1).max(50).nullable().optional(),
  start_at: isoTime.nullable().optional(),
  end_at: isoTime.nullable().optional(),
  first_step: z.string().nullable().optional().describe("ID of the first step"),
  steps: z
    .record(z.string(), obj)
    .optional()
    .describe(
      "Map of step id → {id, type, ...}; ≤60, ids [a-z0-9_]. Types: wait {minutes 5-43200, next, until?, timeout_next?}; " +
        "split {mode: condition, condition, yes_next, no_next} or {mode: percent, paths:[{percent, next}]}; " +
        "push {title, body, link_id, image_url, data, next}; in_app {template, content, valid_days 1-30, next}; set_attribute {key journey_*, value, next}",
    ),
  lock_version: z.int().optional().describe("From get_journey, to avoid overwriting others' edits"),
  confirm: z
    .literal(true)
    .optional()
    .describe("Required to edit a journey that is not a draft, after the user approves"),
};

export async function handleSaveJourney(
  token: string,
  a: { project_id: string; journey_id?: string } & Obj,
): Promise<ToolResult> {
  if (!a.journey_id && !a.name) throw new Error("A new journey needs a name.");
  const data = await save(
    token,
    a.project_id,
    "journeys",
    a.journey_id,
    strip(a, ["project_id", "journey_id"]),
  );
  return success(
    format(
      data,
      (o) => `${formatJourney(o)}\n\nNext: journey_action launch when the user approves.`,
    ),
  );
}

const JOURNEY_CONFIRM = ["launch", "resume", "end"];

export const journeyActionSchema = z
  .object({
    project_id: projectId,
    journey_id: pathSegment,
    action: z.enum(["launch", "pause", "resume", "end", "duplicate"]),
    confirm: z.literal(true).optional().describe("Required for launch, resume and end"),
  })
  .superRefine(needsConfirm(JOURNEY_CONFIRM));

export async function handleJourneyAction(
  token: string,
  a: z.infer<typeof journeyActionSchema>,
): Promise<ToolResult> {
  assertConfirm(JOURNEY_CONFIRM, a);
  const body = JOURNEY_CONFIRM.includes(a.action) ? { confirm: true } : {};
  const data = await projectRequest(
    token,
    "POST",
    a.project_id,
    `journeys/${enc(a.journey_id)}/${a.action}`,
    body,
    heavy,
  );
  return success(format(data, formatJourney));
}

// ── Engagement settings ──

export const engagementSchema = z
  .object({
    project_id: projectId,
    enabled: z.boolean().optional().describe("false turns in-app messages off; needs confirm"),
    session_cap: z.int().min(1).max(1000).optional(),
    day_cap: z.int().min(1).max(1000).optional(),
    control_group: z.int().min(0).max(20).optional().describe("% of people who never get messages"),
    push_daily_cap: z.int().min(1).max(50).nullable().optional(),
    confirm: z.literal(true).optional().describe("Required with enabled: false"),
  })
  .superRefine((a, ctx) => {
    if (a.enabled === false && a.confirm !== true)
      ctx.addIssue({
        code: "custom",
        path: ["confirm"],
        message: "enabled: false needs confirm: true after the user approves it",
      });
  });

export async function handleUpdateEngagement(
  token: string,
  a: { project_id: string; enabled?: boolean; confirm?: true } & Obj,
): Promise<ToolResult> {
  if (a.enabled === false && a.confirm !== true)
    throw new Error("Turning messaging off needs confirm: true after the user approves it.");
  const body = strip(a, ["project_id"]);
  if (!Object.keys(strip(body, ["confirm"])).length) throw new Error("Nothing to change.");
  return success(
    format(
      await projectRequest(token, "PATCH", a.project_id, "in_app_settings", body),
      formatEngagementSettings,
    ),
  );
}

// ── Registration ──

const SEND_RULE =
  " Before send, launch, resume or update_audience: call estimate_push_audience (push) or estimate_segment with the segment_id (in-app, journeys) and show the user the count." +
  CONFIRM_RULE;

export function registerMessagingWriteTools(server: McpServer, opts: ServerOptions): void {
  const write = registerWrite(server, opts);

  write(
    "save_push_campaign",
    {
      title: "Save Push Campaign",
      annotations: { destructiveHint: false },
      description:
        "Create a draft push campaign (name, title, body, segment_id) or edit a draft with campaign_id (only passed fields change). Saving never sends. " +
        "image_url is downloaded and attached (https only, PNG/JPEG/GIF up to 1 MB), not linked; null removes the image." +
        ENTERPRISE,
      inputSchema: { project_id: projectId, campaign_id: pathSegment.optional(), ...pushFields },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSavePush(token, args)),
  );

  write(
    "push_campaign_action",
    {
      title: "Send or Cancel Push",
      description:
        "send: send a draft now, or schedule it with scheduled_at. send_winner: send the winning A/B variant to the people still waiting. cancel: stop a draft, scheduled or sending campaign. Every action needs confirm: true." +
        TEST_RULE +
        SEND_RULE +
        ENTERPRISE,
      inputSchema: pushActionSchema,
      annotations: { destructiveHint: true },
    },
    (args, extra) => runWithAuth(extra, (token) => handlePushAction(token, args)),
  );

  write(
    "save_in_app_message",
    {
      title: "Save In-App Message",
      description:
        "Create a draft in-app message (banner, modal, survey) or edit one with campaign_id (only passed fields change). Drafts are checked loosely; launch checks everything. Saving a draft never shows it. " +
        "Editing anything other than a draft or ended message changes what people see: show the user the change, ask them to approve, then call with confirm: true. An ended message cannot be edited at all." +
        ENTERPRISE,
      inputSchema: { project_id: projectId, campaign_id: pathSegment.optional(), ...inAppFields },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSaveInApp(token, args)),
  );

  write(
    "in_app_message_action",
    {
      title: "In-App Message Lifecycle",
      description:
        "launch a draft, pause, resume, end, duplicate (optionally one variant), or update_audience (refresh a live message's audience after its segment changed). launch, resume, end, update_audience and test need confirm: true." +
        TEST_RULE +
        SEND_RULE +
        ENTERPRISE,
      inputSchema: inAppActionSchema,
      annotations: { destructiveHint: true },
    },
    (args, extra) => runWithAuth(extra, (token) => handleInAppAction(token, args)),
  );

  write(
    "set_in_app_image",
    {
      title: "Set In-App Image",
      description:
        "Set or remove an in-app message's portrait or landscape image from an https URL, or host an image (target media) and get a URL to use in an HTML message. " +
        "Grovs downloads the file (PNG, JPEG or GIF, up to 1 MB). Changing a slot image on a message past draft changes what people see: show the user, ask them to approve, then call with confirm: true." +
        ENTERPRISE,
      inputSchema: inAppImageSchema,
      annotations: { destructiveHint: true },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSetInAppImage(token, args)),
  );

  write(
    "save_journey",
    {
      title: "Save Journey",
      description:
        "Create a draft journey or edit one with journey_id (only passed fields change). After launch only content and timing can change. Read it first with get_journey. " +
        "Editing a journey that is not a draft needs confirm: true after the user approves the change. An ended journey cannot be edited at all." +
        ENTERPRISE,
      inputSchema: { project_id: projectId, journey_id: pathSegment.optional(), ...journeyFields },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSaveJourney(token, args)),
  );

  write(
    "journey_action",
    {
      title: "Journey Lifecycle",
      description:
        "launch a draft journey, pause, resume, end, or duplicate it. launch, resume and end need confirm: true." +
        SEND_RULE +
        ENTERPRISE,
      inputSchema: journeyActionSchema,
      annotations: { destructiveHint: true },
    },
    (args, extra) => runWithAuth(extra, (token) => handleJourneyAction(token, args)),
  );

  write(
    "update_engagement_settings",
    {
      title: "Update Engagement Settings",
      description:
        "Change project-wide messaging settings: turn in-app messages on or off, per-person caps, global control group, push daily cap. " +
        "Turning messages off (enabled: false) needs confirm: true after the user approves." +
        ENTERPRISE,
      inputSchema: engagementSchema,
    },
    (args, extra) => runWithAuth(extra, (token) => handleUpdateEngagement(token, args)),
  );
}
