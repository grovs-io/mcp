import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { ServerRequest, ServerNotification } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Obj } from "./utils.js";

/** What the connected token may do; write tools are registered only when write is true. */
export type ServerOptions = { write: boolean };

type Register = McpServer["registerTool"];
type Annotations = { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean };

function withAnnotations(server: McpServer, defaults: Annotations): Register {
  return ((name: string, config: { annotations?: Annotations }, cb: unknown) =>
    server.registerTool(
      name,
      { ...config, annotations: { ...defaults, ...config.annotations } } as never,
      cb as never,
    )) as unknown as Register;
}

/** registerTool for reads: marks the tool read-only. */
export function registerRead(server: McpServer): Register {
  return withAnnotations(server, { readOnlyHint: true });
}

/** registerTool for write tools; a no-op for read-only tokens. Destructive unless a tool passes destructiveHint: false (pure creates/drafts). */
export function registerWrite(server: McpServer, opts: ServerOptions): Register {
  return opts.write
    ? withAnnotations(server, { readOnlyHint: false, destructiveHint: true })
    : ((() => undefined) as unknown as Register);
}

/** Description suffix for tools that need confirm: true. */
export const CONFIRM_RULE =
  " Before calling, show the user what will happen (name, audience size from the estimate tool, content, schedule) and ask them to approve. Then call with confirm: true.";

export type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

export function extractToken(extra: ToolExtra): string {
  const token = extra.authInfo?.token;
  if (!token) {
    throw new Error("Not authenticated. Please connect with a valid Bearer token.");
  }
  return token;
}

export function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "object" && err !== null) return JSON.stringify(err);
  return String(err);
}

export type ToolResult = {
  isError?: true;
  content: Array<{ type: "text"; text: string }>;
};

/** Extracts token from extra, calls handler, catches all errors. */
export async function runWithAuth(
  extra: ToolExtra,
  handler: (token: string) => Promise<ToolResult>,
): Promise<ToolResult> {
  try {
    const token = extractToken(extra);
    return await handler(token);
  } catch (err) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: formatError(err) }],
    };
  }
}

export function success(text: string): ToolResult {
  return { content: [{ type: "text", text }] };
}

/**
 * Stringify non-object API responses; pass objects to the formatter.
 *
 * The Grovs backend may inject a `_warning` string into any response (e.g., quota exceeded,
 * upcoming deprecation). When present, it's appended after the formatted output so the user
 * always sees it regardless of which tool was called.
 */
export function format(data: unknown, formatter: (d: Obj) => string): string {
  if (data === null || data === undefined || typeof data !== "object") {
    return JSON.stringify(data) ?? String(data);
  }
  const obj = data as Obj;
  const warning = obj._warning as string | undefined;
  let text = formatter(obj);
  if (warning) {
    text += `\n\n${warning}`;
  }
  return text;
}

/** Fixed text plus any backend _warning, for writes whose response body isn't shown. */
export function withWarning(data: unknown, text: string): string {
  const w = (data as Obj | null | undefined)?._warning;
  return typeof w === "string" && w ? `${text}\n\n${w}` : text;
}
