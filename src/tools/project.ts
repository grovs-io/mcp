import { z } from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectPost, projectRequest, instanceRequest, HEAVY_TIMEOUT_MS } from "../api-client.js";
import {
  runWithAuth,
  success,
  format,
  formatError,
  withWarning,
  registerRead,
  registerWrite,
  type ServerOptions,
  type ToolResult,
} from "./run.js";
import { val, date, yesNo, expectArray, table } from "./format-helpers.js";
import { projectId, instanceId, confirm } from "./schemas.js";
import type { Obj } from "./utils.js";

const heavy = { timeoutMs: HEAVY_TIMEOUT_MS };

export const SETTINGS_SECTIONS = [
  "redirects",
  "domain",
  "custom_domains",
  "sdk_status",
  "apps",
] as const;
type Section = (typeof SETTINGS_SECTIONS)[number];

export const SETUP_CATEGORIES = ["ios_setup", "android_setup", "web_setup", "onboarding"] as const;

// ── Formatters ──

function redirectLine(label: string, r: Obj | null | undefined): string | null {
  if (!r) return null;
  const to = r.appstore ? "app store" : r.fallback_url ? val(r.fallback_url) : "app only";
  return `- ${label}: ${r.enabled === false ? "off" : `on, without the app → ${to}`}`;
}

export function formatRedirectSection(data: Obj): string[] {
  const c = data.redirect_config as Obj | null;
  if (!c) return ["## Redirects", "Not set up yet: use configure_redirects."];
  const lines = [
    "## Redirects",
    `Default fallback: ${val(c.default_fallback)}`,
    `Preview page: iOS ${yesNo(c.show_preview_ios)}, Android ${yesNo(c.show_preview_android)} | Copy to clipboard: iOS ${yesNo(c.copy_to_clipboard_ios)}, Android ${yesNo(c.copy_to_clipboard_android)}`,
  ];
  for (const [p, slots] of Object.entries({
    iOS: c.ios,
    Android: c.android,
    Desktop: c.desktop,
  })) {
    for (const [variant, r] of Object.entries((slots as Obj | null) ?? {})) {
      const line = redirectLine(`${p} ${variant}`, r as Obj | null);
      if (line) lines.push(line);
    }
  }
  return lines;
}

export function formatDomainSection(domain: Obj, defaults: Obj): string[] {
  const d = (domain.domain as Obj | undefined) ?? {};
  return [
    "## Domain and social preview",
    `Domain: ${val(d.domain)}`,
    `Preview title: ${val(d.generic_title ?? defaults.generic_title)}`,
    `Preview subtitle: ${val(d.generic_subtitle ?? defaults.generic_subtitle)}`,
    `Preview image: ${val(d.generic_image_url ?? defaults.generic_image_url)}`,
    `Google tracking ID: ${val(d.google_tracking_id)}`,
  ];
}

export function formatCustomDomain(c: Obj): string[] {
  const lines = [
    `- ${val(c.hostname)} (${val(c.purpose)}): ${val(c.status)}${c.ssl_status ? `, SSL ${val(c.ssl_status)}` : ""}`,
  ];
  if (c.verification_errors) lines.push(`  Problems: ${JSON.stringify(c.verification_errors)}`);
  // setup_records come only for manual (self-hosted) domains; Cloudflare ones need a CNAME to cname_target.
  if (!c.setup_records && c.cname_target)
    lines.push(`  DNS: CNAME ${val(c.hostname)} → ${val(c.cname_target)}`);
  for (const r of (c.setup_records as Obj[] | undefined) ?? []) {
    if (r.type) lines.push(`  DNS: ${val(r.type)} ${val(r.name)} → ${val(r.value)}`);
    else if (r.note) lines.push(`  Note: ${val(r.note)}`);
  }
  if (c.ownership_verification_txt_name)
    lines.push(
      `  DNS: TXT ${val(c.ownership_verification_txt_name)} → ${val(c.ownership_verification_txt_value)}`,
    );
  for (const t of (c.ssl_validation_txt_records as Obj[] | undefined) ?? [])
    if (t.name) lines.push(`  DNS: TXT ${val(t.name)} → ${val(t.value)}`);
  return lines;
}

export function formatCustomDomainsSection(data: Obj): string[] {
  const lines = ["## Custom domains"];
  const rows = expectArray(data, "custom_domains", lines) ?? [];
  if (!rows.length) return [...lines, "None. Use add_custom_domain."];
  for (const c of rows) lines.push(...formatCustomDomain(c));
  return lines;
}

export function formatSdkStatusSection(data: Obj): string[] {
  return [
    "## SDK status",
    `Last seen: iOS ${date(data.ios_seen_at)}, Android ${date(data.android_seen_at)}, Web ${date(data.web_seen_at)}`,
    `Has events: ${yesNo(data.has_events)} | Purchases: ${yesNo(data.has_purchases)} | Links: ${yesNo(data.has_links)}`,
  ];
}

export function formatAppsSection(data: Obj): string[] {
  const lines = ["## Apps"];
  const rows = expectArray(data, "configurations", lines) ?? [];
  if (!rows.length) return [...lines, "No apps configured. Use configure_sdk."];
  for (const r of rows) {
    const c = { ...((r.configuration as Obj | null) ?? {}) };
    delete c.push_configuration;
    delete c.server_api_key;
    lines.push(`- ${val(r.platform)}: ${r.enabled ? "on" : "off"} ${JSON.stringify(c)}`);
  }
  return lines;
}

export function formatMembers(data: Obj): string {
  const lines = ["# Team members", ""];
  const rows = expectArray(data, "members", lines) ?? [];
  if (!rows.length) return [...lines, "No members."].join("\n");
  lines.push(
    ...table(
      ["Name", "Email", "Role"],
      rows.map((m) => [m.name, m.email, m.pending ? `${val(m.role)} (pending)` : m.role]),
    ),
  );
  return lines.join("\n");
}

export function formatSetupProgress(data: Obj): string {
  const lines = ["# Setup progress", ""];
  const rows = expectArray(data, "steps", lines) ?? [];
  if (!rows.length) return [...lines, "No setup steps recorded yet."].join("\n");
  lines.push(
    ...table(
      ["Category", "Step", "Done"],
      rows.map((s) => [
        s.category,
        s.step_identifier,
        s.completed_at ? date(s.completed_at) : "no",
      ]),
    ),
  );
  return lines.join("\n");
}

export function formatDestinations(data: Obj): string {
  const lines = ["# Event destinations", ""];
  const rows = expectArray(data, "event_destinations", lines) ?? [];
  if (!rows.length) return [...lines, "No event destinations."].join("\n");
  lines.push(
    ...table(
      ["Name", "Kind", "Status", "Events"],
      rows.map((d) => [
        d.name,
        d.kind,
        d.paused_reason ? `${val(d.status)} (${val(d.paused_reason)})` : d.status,
        ((d.event_types as string[] | undefined) ?? []).join(", ") || "all",
      ]),
    ),
  );
  return [...lines, "", "Destinations are created and edited in the Grovs dashboard."].join("\n");
}

// ── Handlers ──

export async function handleProjectSettings(
  token: string,
  a: { project_id: string; instance_id?: string; sections?: Section[] },
): Promise<ToolResult> {
  const want = new Set<Section>(a.sections?.length ? a.sections : SETTINGS_SECTIONS);
  if (want.has("apps") && !a.instance_id) {
    if (a.sections?.includes("apps")) throw new Error("The apps section needs instance_id.");
    want.delete("apps");
  }
  const warnings = new Set<string>();
  const keepWarning = (d: unknown) => {
    const w = (d as Obj | null)?._warning;
    if (typeof w === "string") warnings.add(w);
    return d as Obj;
  };
  const p = (sub: string, opts?: { timeoutMs: number }) =>
    projectPost(token, a.project_id, sub, {}, opts).then(keepWarning);
  // Each section fails independently; one backend outage must not blank out the rest.
  const sections: Array<[string, Promise<string[]> | null]> = [
    ["Redirects", want.has("redirects") ? p("redirect_config").then(formatRedirectSection) : null],
    [
      "Domain and social preview",
      want.has("domain")
        ? Promise.all([p("domain"), p("domain/defaults")]).then(([d, def]) =>
            formatDomainSection(d, def),
          )
        : null,
    ],
    [
      "Custom domains",
      want.has("custom_domains") ? p("custom_domains/list").then(formatCustomDomainsSection) : null,
    ],
    [
      "SDK status",
      want.has("sdk_status") ? p("sdk_status", heavy).then(formatSdkStatusSection) : null,
    ],
    [
      "Apps",
      want.has("apps")
        ? instanceRequest(token, "POST", a.instance_id!, "configurations")
            .then(keepWarning)
            .then(formatAppsSection)
        : null,
    ],
  ];
  const settled = await Promise.allSettled(sections.map(([, pr]) => pr ?? Promise.resolve(null)));
  const parts = settled.map((r, i) =>
    r.status === "fulfilled"
      ? r.value
      : [`## ${sections[i][0]}`, `Not available: ${formatError(r.reason)}`],
  );
  const body = parts.filter((x): x is string[] => !!x).map((x) => x.join("\n"));
  const text = ["# Project settings", "", ...body.flatMap((b) => [b, ""])].join("\n").trimEnd();
  return success([text, ...warnings].join("\n\n"));
}

export const handleMembers = async (token: string, a: { instance_id: string }) =>
  success(format(await instanceRequest(token, "POST", a.instance_id, "members"), formatMembers));

export const handleSetupProgress = async (
  token: string,
  a: { instance_id: string; category?: string },
) =>
  success(
    format(
      await instanceRequest(token, "POST", a.instance_id, "setup_progress", {
        category: a.category,
      }),
      formatSetupProgress,
    ),
  );

export const handleDestinations = async (token: string, a: { project_id: string }) =>
  success(
    format(await projectPost(token, a.project_id, "event_destinations/list"), formatDestinations),
  );

/** Runs a second PUT; if it fails after a first one succeeded, says what was saved. */
async function afterFirst<T>(firstDone: boolean, saved: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!firstDone) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`${saved}, but the second change failed: ${reason}`, { cause: err });
  }
}

export async function handleUpdateProjectSettings(
  token: string,
  a: {
    project_id: string;
    google_tracking_id?: string | null;
    social_title?: string | null;
    social_subtitle?: string | null;
    social_image_url?: string | null;
  },
): Promise<ToolResult> {
  const preview: Obj = {};
  if (a.social_title !== undefined) preview.generic_title = a.social_title;
  if (a.social_subtitle !== undefined) preview.generic_subtitle = a.social_subtitle;
  if (a.social_image_url !== undefined) preview.generic_image_url = a.social_image_url;
  const hasTracking = a.google_tracking_id !== undefined;
  if (!Object.keys(preview).length && !hasTracking) throw new Error("Nothing to change.");
  let data: unknown;
  if (Object.keys(preview).length)
    data = await projectRequest(token, "PUT", a.project_id, "domain", preview);
  if (hasTracking)
    data = await afterFirst(data !== undefined, "The social preview was saved", () =>
      projectRequest(token, "PUT", a.project_id, "domain/google_tracking_id", {
        google_tracking_id: a.google_tracking_id,
      }),
    );
  return success(
    format(data, (o) =>
      ["# Settings updated", "", ...formatDomainSection(o, {}).slice(1)].join("\n"),
    ),
  );
}

const DNS_HINT =
  "A person must add these DNS records at the domain's DNS provider. Then call verify_custom_domain (DNS can take a while to update).";
const CLOUD_DNS_HINT =
  "A person must add these DNS records at the domain's DNS provider. The domain then activates on its own (DNS can take a while to update); check its status with get_project_settings, sections custom_domains.";

function formatDomainResult(title: string, o: Obj, hint: string): string {
  const c = (o.custom_domain as Obj | undefined) ?? {};
  const lines = [`# ${title}`, "", ...formatCustomDomain(c)];
  if (c.status !== "active") lines.push("", hint);
  return lines.join("\n");
}

export async function handleAddCustomDomain(
  token: string,
  a: { project_id: string; hostname: string; purpose?: "primary" | "migration" },
): Promise<ToolResult> {
  const data = await projectRequest(token, "POST", a.project_id, "custom_domains", {
    hostname: a.hostname,
    purpose: a.purpose ?? "primary",
  });
  return success(
    format(data, (o) => {
      const manual = !!((o.custom_domain as Obj | undefined) ?? {}).setup_records;
      return formatDomainResult("Custom domain added", o, manual ? DNS_HINT : CLOUD_DNS_HINT);
    }),
  );
}

export async function handleVerifyCustomDomain(
  token: string,
  a: { project_id: string; hostname: string },
): Promise<ToolResult> {
  const data = await projectRequest(token, "POST", a.project_id, "custom_domains/verify", {
    hostname: a.hostname,
  });
  return success(
    format(data, (o) =>
      formatDomainResult(
        "Custom domain check",
        o,
        "Not verified yet. Check the DNS records above, wait for DNS to update, then try again.",
      ),
    ),
  );
}

export async function handleUpdateProject(
  token: string,
  a: { instance_id: string; name?: string; revenue_collection?: boolean },
): Promise<ToolResult> {
  if (a.name === undefined && a.revenue_collection === undefined)
    throw new Error("Nothing to change.");
  const lines = ["# Project updated", ""];
  let data: unknown;
  if (a.name !== undefined) {
    data = await instanceRequest(token, "PUT", a.instance_id, "", { name: a.name });
    lines.push(`Name: ${a.name} (test project: ${a.name}-test)`);
  }
  if (a.revenue_collection !== undefined) {
    data = await afterFirst(a.name !== undefined, "The name was saved", () =>
      instanceRequest(token, "PUT", a.instance_id, "revenue_collection", {
        revenue_collection_enabled: a.revenue_collection,
      }),
    );
    lines.push(`Revenue collection: ${a.revenue_collection ? "on" : "off"}`);
  }
  return success(withWarning(data, lines.join("\n")));
}

export async function handleSetSetupStep(
  token: string,
  a: { instance_id: string; category: string; step: string; done: boolean },
): Promise<ToolResult> {
  const body = { category: a.category, step_identifier: a.step };
  const data = a.done
    ? await instanceRequest(token, "POST", a.instance_id, "setup_progress/complete", body)
    : await instanceRequest(token, "DELETE", a.instance_id, "setup_progress", body);
  return success(
    withWarning(
      data,
      `# Setup step updated\n\n${a.category} / ${a.step}: ${a.done ? "done" : "not done"}`,
    ),
  );
}

// ── Team ──

const memberRole = z.enum(["admin", "member"]);
const memberEmail = z.email().max(255);

type MemberArgs = { instance_id: string; email: string; role?: "admin" | "member"; confirm?: true };

// Builds the whole message first, then calls format() once, so a backend _warning lands at the bottom.
function memberLine(title: string, data: unknown, note?: string): string {
  return format(data, (o) => {
    const m = (o.member as Obj | undefined) ?? {};
    const role = m.pending ? `${val(m.role)} (pending)` : val(m.role);
    const head = `# ${title}\n\n${val(m.email)}${m.name ? ` (${val(m.name)})` : ""}: ${role}`;
    return note ? `${head}\n\n${note}` : head;
  });
}

function assertMemberConfirm(a: MemberArgs, what: string) {
  if (a.confirm !== true)
    throw new Error(`${what} needs confirm: true after the user approves it.`);
}

export async function handleInviteMember(token: string, a: MemberArgs): Promise<ToolResult> {
  assertMemberConfirm(a, "Inviting a member");
  const data = await instanceRequest(token, "POST", a.instance_id, "members/invite", {
    email: a.email,
    role: a.role,
    confirm: true,
  });
  const sent = (data as Obj | null)?.email_sent === true;
  const emailLine = sent
    ? "Grovs emailed them the invite."
    : "No email was sent (email isn't set up on this server, or delivery failed).";
  return success(memberLine("Invite sent", data, emailLine));
}

export async function handleUpdateMemberRole(token: string, a: MemberArgs): Promise<ToolResult> {
  assertMemberConfirm(a, "Changing a role");
  const data = await instanceRequest(token, "PATCH", a.instance_id, "members", {
    email: a.email,
    role: a.role,
    confirm: true,
  });
  return success(memberLine("Role updated", data));
}

export async function handleRemoveMember(token: string, a: MemberArgs): Promise<ToolResult> {
  assertMemberConfirm(a, "Removing a member");
  const data = await instanceRequest(token, "DELETE", a.instance_id, "members", {
    email: a.email,
    confirm: true,
  });
  return success(withWarning(data, `# Member removed\n\n${a.email} no longer has access.`));
}

const TEAM_RULE =
  " Admins only. Before calling, show the user the email and role and ask them to approve. Then call with confirm: true.";
const TEAM_RULE_REMOVE =
  " Admins only. Before calling, show the user the email and ask them to approve. Then call with confirm: true.";

// ── Registration ──

export function registerProjectTools(server: McpServer, opts: ServerOptions): void {
  const read = registerRead(server);
  const write = registerWrite(server, opts);

  read(
    "get_project_settings",
    {
      title: "Project Settings",
      description:
        "Show a project's settings: redirects, domain and social preview, custom domains (with DNS records), SDK status and, with instance_id, the configured apps.",
      inputSchema: {
        project_id: projectId,
        instance_id: instanceId
          .optional()
          .describe("Instance ID from get_status, for the apps section"),
        sections: z
          .array(z.enum(SETTINGS_SECTIONS))
          .optional()
          .describe("Only these sections (default all)"),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleProjectSettings(token, args)),
  );

  read(
    "list_members",
    {
      title: "List Team Members",
      description: "List the people on an instance: name, email and role.",
      inputSchema: { instance_id: instanceId },
    },
    (args, extra) => runWithAuth(extra, (token) => handleMembers(token, args)),
  );

  read(
    "get_setup_progress",
    {
      title: "Setup Progress",
      description:
        "Show which setup checklist steps (iOS, Android, web, onboarding) are done for an instance.",
      inputSchema: { instance_id: instanceId, category: z.enum(SETUP_CATEGORIES).optional() },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSetupProgress(token, args)),
  );

  read(
    "list_event_destinations",
    {
      title: "List Event Destinations",
      description:
        "List where events are forwarded (webhooks, S3) with status and event types. Read-only; no credentials are shown. Enterprise Edition only.",
      inputSchema: { project_id: projectId },
    },
    (args, extra) => runWithAuth(extra, (token) => handleDestinations(token, args)),
  );

  write(
    "update_project_settings",
    {
      title: "Update Project Settings",
      description:
        "Change the default social preview (title, subtitle, image URL) shown when links are shared, or the Google tracking ID. Pass null to clear a value.",
      inputSchema: {
        project_id: projectId,
        social_title: z.string().nullable().optional(),
        social_subtitle: z.string().nullable().optional(),
        social_image_url: z.url().nullable().optional(),
        google_tracking_id: z.string().nullable().optional(),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleUpdateProjectSettings(token, args)),
  );

  write(
    "add_custom_domain",
    {
      title: "Add Custom Domain",
      annotations: { destructiveHint: false },
      description:
        "Add a custom link domain (like links.example.com). Returns the DNS records a person must add at their DNS provider. " +
        "On Grovs Cloud the domain activates on its own once DNS is in place; on self-hosted servers call verify_custom_domain after.",
      inputSchema: {
        project_id: projectId,
        hostname: z.string().min(3).describe("Domain, e.g. links.example.com"),
        purpose: z
          .enum(["primary", "migration"])
          .optional()
          .describe(
            "primary (default): new links use it; migration: serves old links from another provider",
          ),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleAddCustomDomain(token, args)),
  );

  write(
    "verify_custom_domain",
    {
      title: "Verify Custom Domain",
      annotations: { destructiveHint: false },
      description:
        "Self-hosted servers only: check the DNS of a custom domain added with add_custom_domain and activate it when it is right. " +
        "On Grovs Cloud domains activate on their own once DNS is in place; this fails for them.",
      inputSchema: { project_id: projectId, hostname: z.string().min(3) },
    },
    (args, extra) => runWithAuth(extra, (token) => handleVerifyCustomDomain(token, args)),
  );

  write(
    "update_project",
    {
      title: "Update Project",
      description:
        "Rename an instance (the test project becomes <name>-test) or turn revenue collection on or off. Admins only.",
      inputSchema: {
        instance_id: instanceId,
        name: z.string().min(1).max(255).optional(),
        revenue_collection: z.boolean().optional(),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleUpdateProject(token, args)),
  );

  write(
    "set_setup_step",
    {
      title: "Mark Setup Step",
      annotations: { destructiveHint: true },
      description:
        "Mark a setup checklist step done or not done (see get_setup_progress). Steps include register_app, add_sdk, initialize_sdk, push_notifications, intent_filters, register_domains, integrate_sdk, link_domain.",
      inputSchema: {
        instance_id: instanceId,
        category: z.enum(SETUP_CATEGORIES),
        step: z.string().min(1).describe("Step identifier"),
        done: z.boolean(),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleSetSetupStep(token, args)),
  );

  write(
    "invite_member",
    {
      title: "Invite Team Member",
      description:
        "Invite someone to an instance as admin or member. Grovs emails them; no invite link is returned. Re-inviting a pending invitee re-sends the email and applies the role you give. " +
        "Self-hosted without email set up: refused with invite_email_unavailable — invite from the dashboard instead, which can show a link." +
        TEAM_RULE,
      inputSchema: { instance_id: instanceId, email: memberEmail, role: memberRole, confirm },
    },
    (args, extra) => runWithAuth(extra, (token) => handleInviteMember(token, args)),
  );

  write(
    "update_member_role",
    {
      title: "Change Member Role",
      description:
        "Make a team member an admin or a member (see list_members). You can't change your own role." +
        TEAM_RULE,
      inputSchema: { instance_id: instanceId, email: memberEmail, role: memberRole, confirm },
    },
    (args, extra) => runWithAuth(extra, (token) => handleUpdateMemberRole(token, args)),
  );

  write(
    "remove_member",
    {
      title: "Remove Team Member",
      description:
        "Remove someone from an instance; they lose access to both projects. You can't remove yourself." +
        TEAM_RULE_REMOVE,
      inputSchema: { instance_id: instanceId, email: memberEmail, confirm },
    },
    (args, extra) => runWithAuth(extra, (token) => handleRemoveMember(token, args)),
  );
}
