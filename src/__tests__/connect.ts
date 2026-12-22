import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

/** In-memory client for tools registered by `register`; authInfo carries token "t". */
export async function connect(register: (s: McpServer) => void): Promise<Client> {
  const server = new McpServer({ name: "t", version: "0" });
  register(server);
  const client = new Client({ name: "c", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const send = b.send.bind(b);
  b.send = (msg, opts) =>
    send(msg, { ...opts, authInfo: { token: "t", clientId: "c", scopes: [] } });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

export async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const r = (await client.callTool({ name, arguments: args })) as {
    content: Array<{ text: string }>;
    isError?: boolean;
  };
  return { text: r.content[0]?.text ?? "", isError: !!r.isError };
}
