import { z } from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectPost, projectRequest, HEAVY_TIMEOUT_MS } from "../api-client.js";
import {
  runWithAuth,
  success,
  format,
  formatError,
  registerRead,
  registerWrite,
  type ServerOptions,
  type ToolResult,
} from "./run.js";
import { val, num, pct, date, yesNo, expectKey, expectArray, table } from "./format-helpers.js";
import { projectId } from "./schemas.js";
import type { Obj } from "./utils.js";

const heavy = { timeoutMs: HEAVY_TIMEOUT_MS };
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
const urlPaths = z.array(z.string().regex(/^\//).max(256)).max(20);

export const bannerFields = {
  name: z.string().min(1).max(100).optional().describe("Required to create"),
  title: z.string().min(1).max(80).optional().describe("Required to create"),
  subtitle: z.string().max(120).nullable().optional(),
  button_text: z.string().max(24).optional(),
  status: z
    .enum(["draft", "live", "paused"])
    .optional()
    .describe("live shows it on your website; paused hides it"),
  position: z.enum(["top", "bottom"]).optional(),
  background_color: color.optional(),
  text_color: color.optional(),
  button_color: color.optional(),
  button_text_color: color.optional(),
  dismiss_days: z.int().min(0).max(365).optional().describe("Days hidden after a dismiss"),
  open_hide_days: z.int().min(0).max(365).optional().describe("Days hidden after opening the app"),
  platforms: z
    .array(z.enum(["ios", "android"]))
    .min(1)
    .optional(),
  url_include: urlPaths.optional().describe("Only on these website paths (start with /)"),
  url_exclude: urlPaths.optional().describe("Never on these website paths"),
  icon_url: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .optional()
    .describe("https icon (PNG, JPEG or WebP, ≤1 MB); Grovs downloads and hosts it"),
  remove_icon: z.boolean().optional().describe("Remove the icon (update only)"),
  confirm: z
    .literal(true)
    .optional()
    .describe(
      "Required when status is live, and for any edit (including pausing) of a banner that is already live, after the user approves",
    ),
};

function bannerLine(b: Obj): string[] {
  const s = (b.stats as Obj | undefined) ?? {};
  return [
    `## ${val(b.name)} (ID ${val(b.id)}) | ${val(b.status)} | priority ${val(b.priority)}`,
    `"${val(b.title)}"${b.subtitle ? ` / "${val(b.subtitle)}"` : ""} [${val(b.button_text)}] at the ${val(b.position)} on ${((b.platforms as string[]) ?? []).join(", ")}`,
    `Paths: include ${JSON.stringify(b.url_include ?? [])}, exclude ${JSON.stringify(b.url_exclude ?? [])} | Colors: bg ${val(b.background_color)}, text ${val(b.text_color)}, button ${val(b.button_color)}/${val(b.button_text_color)}`,
    `Views ${num(s.views)} | Clicks ${num(s.clicks)} (CTR ${pct(s.ctr)}) | Dismisses ${num(s.dismisses)} | Opens ${num(s.opens)} | Installs ${num(s.installs)}`,
  ];
}

export function formatBanners(data: Obj, status?: Obj, statusError?: string): string {
  const lines = ["# Smart banners", ""];
  if (status)
    lines.push(
      `Web configured: ${yesNo(status.web_configured)} | Domains: ${((status.domains as string[]) ?? []).join(", ") || "none"} | Web SDK last seen: ${date(status.sdk_last_seen_at)}`,
      "",
    );
  else if (statusError) lines.push(`Web status not available: ${statusError}`, "");
  const one = data.smart_banner as Obj | undefined;
  const rows = one ? [one] : (expectArray(data, "smart_banners", lines) ?? []);
  if (!rows.length) return [...lines, "No smart banners. Use save_smart_banner."].join("\n");
  for (const b of rows) lines.push(...bannerLine(b), "");
  return lines.join("\n").trimEnd();
}

export async function handleListBanners(
  token: string,
  a: { project_id: string; banner_id?: number },
): Promise<ToolResult> {
  const [dataResult, statusResult] = await Promise.allSettled([
    projectPost(
      token,
      a.project_id,
      a.banner_id ? `smart_banners/${a.banner_id}` : "smart_banners/list",
      {},
      heavy,
    ),
    a.banner_id
      ? Promise.resolve(undefined)
      : projectPost(token, a.project_id, "smart_banners/status", {}, heavy),
  ]);
  if (dataResult.status === "rejected") throw dataResult.reason;
  const status =
    statusResult.status === "fulfilled" ? (statusResult.value as Obj | undefined) : undefined;
  const statusError =
    statusResult.status === "rejected" ? formatError(statusResult.reason) : undefined;
  return success(format(dataResult.value, (o) => formatBanners(o, status, statusError)));
}

export async function handleSaveBanner(
  token: string,
  a: { project_id: string; banner_id?: number } & Record<string, unknown>,
): Promise<ToolResult> {
  const { project_id, banner_id, confirm, ...fields } = a;
  if (!banner_id && (!fields.name || !fields.title))
    throw new Error("A new smart banner needs name and title.");
  if (fields.status === "live" && confirm !== true)
    throw new Error("Setting status live needs confirm: true after the user approves it.");
  const body = { smart_banner: fields, ...(confirm === true ? { confirm: true } : {}) };
  const data = banner_id
    ? await projectRequest(token, "PATCH", project_id, `smart_banners/${banner_id}`, body, heavy)
    : await projectRequest(token, "POST", project_id, "smart_banners", body, heavy);
  return success(
    format(data, (o) => {
      const lines = [banner_id ? "# Smart banner updated" : "# Smart banner created", ""];
      const b = expectKey(o, "smart_banner", lines);
      if (b) lines.push(...bannerLine(b));
      return lines.join("\n");
    }),
  );
}

export async function handleBannerAction(
  token: string,
  a: { project_id: string; action: "duplicate" | "reorder"; banner_id?: number; order?: number[] },
): Promise<ToolResult> {
  if (a.action === "duplicate") {
    if (!a.banner_id) throw new Error("duplicate needs banner_id.");
    const data = await projectRequest(
      token,
      "POST",
      a.project_id,
      `smart_banners/${a.banner_id}/duplicate`,
      {},
      heavy,
    );
    return success(
      format(data, (o) => formatBanners(o).replace("# Smart banners", "# Smart banner copied")),
    );
  }
  if (!a.order?.length) throw new Error("reorder needs order: every banner ID, first shown first.");
  const data = await projectRequest(
    token,
    "PATCH",
    a.project_id,
    "smart_banners/reorder",
    { ids: a.order },
    heavy,
  );
  return success(
    format(data, (o) => {
      const rows = (o.smart_banners as Obj[] | undefined) ?? [];
      return [
        "# Smart banners reordered",
        "",
        ...table(
          ["Priority", "ID", "Name", "Status"],
          rows.map((b) => [b.priority, b.id, b.name, b.status]),
        ),
      ].join("\n");
    }),
  );
}

export function registerBannerTools(server: McpServer, opts: ServerOptions): void {
  const read = registerRead(server);
  const write = registerWrite(server, opts);

  read(
    "list_smart_banners",
    {
      title: "List Smart Banners",
      description:
        "List the website smart banners that invite visitors to open or install the app, with views, clicks and installs, plus whether the web SDK is set up. Pass banner_id for one.",
      inputSchema: { project_id: projectId, banner_id: z.int().positive().optional() },
    },
    (args, extra) => runWithAuth(extra, (token) => handleListBanners(token, args)),
  );

  write(
    "save_smart_banner",
    {
      title: "Save Smart Banner",
      description:
        "Create a smart banner (name and title required) or update one with banner_id (only the fields you pass change). " +
        "icon_url sets the icon from an https image. Setting status live, or editing any field (including pausing) of a banner " +
        "that is already live, changes what website visitors see: show the user the change, ask them to approve, then call with confirm: true.",
      inputSchema: z
        .object({
          project_id: projectId,
          banner_id: z
            .int()
            .positive()
            .optional()
            .describe("Banner to update; leave out to create"),
          ...bannerFields,
        })
        .superRefine((a, ctx) => {
          if (a.status === "live" && a.confirm !== true)
            ctx.addIssue({
              code: "custom",
              path: ["confirm"],
              message: "status live needs confirm: true after the user approves it",
            });
        }),
    },
    (args, extra) => runWithAuth(extra, (token) => handleSaveBanner(token, args)),
  );

  write(
    "smart_banner_action",
    {
      title: "Smart Banner Action",
      description:
        "duplicate: copy a banner as a draft (needs banner_id). reorder: set display priority (order lists every banner ID, first wins). Delete with delete_item.",
      inputSchema: {
        project_id: projectId,
        action: z.enum(["duplicate", "reorder"]),
        banner_id: z.int().positive().optional(),
        order: z.array(z.int().positive()).optional(),
      },
    },
    (args, extra) => runWithAuth(extra, (token) => handleBannerAction(token, args)),
  );
}
