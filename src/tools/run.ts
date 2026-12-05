import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { ServerRequest, ServerNotification } from "@modelcontextprotocol/sdk/types.js";
import type { Obj } from "./utils.js";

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
