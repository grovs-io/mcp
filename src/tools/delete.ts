import { z } from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectRequest, instanceRequest, ApiError } from "../api-client.js";
import {
  runWithAuth,
  success,
  withWarning,
  registerWrite,
  type ServerOptions,
  type ToolResult,
} from "./run.js";
import { projectId, instanceId, pathSegment, confirm } from "./schemas.js";
import { val, num } from "./format-helpers.js";
import type { Obj } from "./utils.js";

const enc = encodeURIComponent;

export const DELETE_TYPES = [
  "funnel",
  "dashboard",
  "dashboard_widget",
  "segment",
  "smart_banner",
  "in_app_message",
  "journey",
  "custom_domain",
  "sdk_platform",
  "project",
] as const;
export type DeleteType = (typeof DELETE_TYPES)[number];

const PROJECT_PATHS: Partial<Record<DeleteType, (id: string) => string>> = {
  funnel: (id) => `funnels/${enc(id)}`,
  dashboard: (id) => `dashboards/${enc(id)}`,
  dashboard_widget: (id) => {
    const parts = id.split("/");
    const [d, w] = parts;
    if (parts.length !== 2 || !d || !w)
      throw new Error("For dashboard_widget, id is dashboardId/widgetId.");
    return `dashboards/${enc(d)}/widgets/${enc(w)}`;
  },
  segment: (id) => `segments/${enc(id)}`,
  smart_banner: (id) => `smart_banners/${enc(id)}`,
  in_app_message: (id) => `in_app_campaigns/${enc(id)}`,
  journey: (id) => `journeys/${enc(id)}`,
};

const PLATFORMS = ["ios", "android", "desktop", "web"];

export interface DeleteArgs {
  type: DeleteType;
  id: string;
  confirm?: true;
  confirm_code?: string;
  project_id?: string;
  instance_id?: string;
}

// Step 1 (no code) returns a preview + confirm_code; step 2 sends the code.
async function deleteProject(
  token: string,
  instanceId: string,
  code?: string,
): Promise<ToolResult> {
  if (code) {
    let data: unknown;
    try {
      data = await instanceRequest(token, "DELETE", instanceId, "", { confirm_code: code });
    } catch (err) {
      if (err instanceof ApiError && err.code === "invalid_confirm_code")
        throw new Error(
          `${err.message} Call delete_item again without confirm_code to get a new preview and code.`,
          { cause: err },
        );
      throw err;
    }
    return success(withWarning(data, `# Done\n\nProject ${instanceId} deleted.`));
  }
  try {
    await instanceRequest(token, "DELETE", instanceId, "", {});
  } catch (err) {
    // Backend answers 400 (409 on older servers).
    const b =
      err instanceof ApiError &&
      (err.status === 400 || err.status === 409) &&
      err.code === "confirmation_required"
        ? err.body
        : undefined;
    if (!b || typeof b.confirm_code !== "string") throw err;
    const p = (b.preview ?? {}) as Obj;
    const links = (p.links ?? {}) as Obj;
    const mins = Math.round(Number(b.expires_in ?? 600) / 60);
    return success(
      [
        "# Confirm project deletion",
        "",
        `- Project: ${val(p.name)} (instance ${val(p.instance_id ?? instanceId)})`,
        `- Members: ${num(p.members)}`,
        `- Links: ${num(links.production)} production, ${num(links.test)} test`,
        "",
        "Nothing was deleted. Show the user this preview, say the whole project and its data are deleted for good, and ask them to approve.",
        `If they approve, call delete_item again with the same type, id and instance_id plus confirm_code: "${b.confirm_code}" (valid ${mins} minutes, single use).`,
      ].join("\n"),
    );
  }
  return success(`# Done\n\nProject ${instanceId} deleted (the server asked for no confirm_code).`);
}

export async function handleDeleteItem(token: string, a: DeleteArgs): Promise<ToolResult> {
  if (a.type !== "project" && a.confirm !== true)
    throw new Error(`Deleting a ${a.type} needs confirm: true after the user approved it.`);
  const body = { confirm: true };
  let data: unknown;
  if (a.type === "project" || a.type === "sdk_platform") {
    if (!a.instance_id) throw new Error(`Deleting a ${a.type} needs instance_id from get_status.`);
    if (a.type === "project" && a.id !== a.instance_id)
      throw new Error("For project, id must equal instance_id.");
    if (a.type === "sdk_platform" && !PLATFORMS.includes(a.id))
      throw new Error(`For sdk_platform, id is one of ${PLATFORMS.join(", ")}.`);
    if (a.type === "project") return deleteProject(token, a.instance_id, a.confirm_code);
    data = await instanceRequest(token, "DELETE", a.instance_id, `configurations/${a.id}`, body);
  } else {
    if (!a.project_id) throw new Error(`Deleting a ${a.type} needs project_id from get_status.`);
    if (a.type === "custom_domain")
      data = await projectRequest(token, "DELETE", a.project_id, "custom_domains", {
        ...body,
        hostname: a.id,
      });
    else
      data = await projectRequest(
        token,
        "DELETE",
        a.project_id,
        PROJECT_PATHS[a.type]!(a.id),
        body,
      );
  }
  if (a.type === "custom_domain") {
    // Backend may suspend + retry cleanup instead of deleting outright; report its own wording.
    const msg = (data as Obj | null)?.message;
    return success(
      withWarning(
        data,
        `# Done\n\n${typeof msg === "string" ? msg : `custom domain ${a.id} deleted`}`,
      ),
    );
  }
  const what = a.type === "segment" ? "archived" : "deleted";
  return success(withWarning(data, `# Done\n\n${a.type.replace(/_/g, " ")} ${a.id} ${what}.`));
}

export function registerDeleteTool(server: McpServer, opts: ServerOptions): void {
  registerWrite(server, opts)(
    "delete_item",
    {
      title: "Delete Item",
      description:
        "Delete something the dashboard can delete: funnel, dashboard, dashboard_widget (id dashboardId/widgetId), segment (archived), smart_banner, in_app_message, journey, " +
        "custom_domain (id = hostname), sdk_platform (id = ios|android|desktop|web, with instance_id) or project (the whole instance, with instance_id and id = instance_id). " +
        "Links and link campaigns use archive_link and archive_campaign. This cannot be undone. " +
        "For every type except project: tell the user exactly what will be deleted, ask them to approve, then call with confirm: true. " +
        "For project, two steps: call without confirm_code to get a preview and a confirm_code (nothing is deleted); show the preview and ask the user; " +
        "only after they approve, call again with that confirm_code. confirm: true alone never deletes a project.",
      inputSchema: {
        type: z.enum(DELETE_TYPES),
        id: z
          .string()
          .min(1)
          .refine((s) => s.split("/").every((p) => pathSegment.safeParse(p).success), "Invalid ID")
          .describe("ID of the item (see the type list for special forms)"),
        project_id: projectId.optional(),
        instance_id: instanceId.optional(),
        confirm: confirm.optional(),
        confirm_code: z
          .string()
          .regex(/^[A-Za-z0-9_-]{1,64}$/)
          .optional()
          .describe(
            "project only: the code from the first delete_item call, after the user approved",
          ),
      },
      annotations: { destructiveHint: true },
    },
    (args, extra) => runWithAuth(extra, (token) => handleDeleteItem(token, args)),
  );
}
