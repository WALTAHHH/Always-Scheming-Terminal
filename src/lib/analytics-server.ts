/**
 * Counts what agents do with the REST API and the MCP server, in the same
 * PostHog project as the site (decision 029).
 *
 * Sent: which route or tool, how it ended, how long it took, and the calling
 * program's own name. Never sent: questions, parameters, answers, error text
 * or keys. Only callers with a working key or connection are counted, so
 * stray traffic cannot use up the event allowance.
 */
import { after } from "next/server";
import { userIdFromKeyOwner } from "./api-keys";
import { isDemoKeyOwner } from "./api-keys-shared";

type Caller = { keyId: string; owner: string };

const callers = new WeakMap<Request, Caller>();

/** `requireApiKey` notes who is calling, so the wrapper below can count it. */
export function noteApiCaller(request: Request, caller: Caller) {
  callers.set(request, caller);
}

/** An account's calls join that person's site activity; other keys stand alone. */
function identity({ keyId, owner }: Caller) {
  const userId = userIdFromKeyOwner(owner);
  if (userId) return { distinct_id: userId, access: "account", anonymous: false };
  if (isDemoKeyOwner(owner)) return { distinct_id: "demo-key", access: "demo", anonymous: true };
  return { distinct_id: `key:${keyId}`, access: "admin-made key", anonymous: true };
}

const short = (value: unknown, max = 100) => (typeof value === "string" && value ? value.slice(0, max) : undefined);

function send(event: string, caller: Caller, properties: Record<string, unknown>) {
  const token = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!token) return;
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";
  const { distinct_id, access, anonymous } = identity(caller);
  const body = JSON.stringify({
    api_key: token,
    event,
    distinct_id,
    timestamp: new Date().toISOString(),
    properties: {
      ...properties,
      access,
      // Otherwise PostHog places everyone at the server's own address.
      $geoip_disable: true,
      ...(anonymous && { $process_person_profile: false }),
    },
  });
  const deliver = async () => {
    try {
      await fetch(`${host}/i/v0/e/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      /* analytics never affects the answer */
    }
  };
  try {
    // After the answer has gone out, so counting adds no wait.
    after(deliver);
  } catch {
    // Outside a request (scripts, tests): send it now.
    void deliver();
  }
}

/** Wraps a REST handler: one `api_request` event per call with a working key. */
export function withApiAnalytics<A extends unknown[]>(
  route: string,
  handler: (request: Request, ...args: A) => Promise<Response>
) {
  return async (request: Request, ...args: A): Promise<Response> => {
    const started = Date.now();
    let status = 500;
    try {
      const response = await handler(request, ...args);
      status = response.status;
      return response;
    } finally {
      const caller = callers.get(request);
      if (caller) {
        send("api_request", caller, {
          route,
          method: request.method,
          status,
          ok: status < 400,
          duration_ms: Date.now() - started,
          user_agent: short(request.headers.get("user-agent"), 200),
        });
      }
    }
  };
}

type RpcMessage = { method?: unknown; params?: { name?: unknown; clientInfo?: { name?: unknown; version?: unknown } } };

/**
 * One event per MCP connection or tool call, under the names PostHog's own MCP
 * reports read. `answer` is the JSON-RPC reply, read only for whether it failed.
 */
export function countMcpMessage(
  request: Request,
  caller: Caller,
  message: unknown,
  answer: { result?: { isError?: boolean }; error?: unknown } | null,
  durationMs: number,
  toolNames: readonly string[]
) {
  const { method, params } = (message ?? {}) as RpcMessage;
  const common = {
    $mcp_interface: "mcp",
    $mcp_server_name: "ast",
    $mcp_duration_ms: durationMs,
    $mcp_is_error: !answer || Boolean(answer.error) || answer.result?.isError === true,
    $mcp_client_user_agent: short(request.headers.get("user-agent"), 200),
  };
  if (method === "initialize") {
    send("$mcp_initialize", caller, {
      ...common,
      $mcp_client_name: short(params?.clientInfo?.name),
      $mcp_client_version: short(params?.clientInfo?.version),
    });
  } else if (method === "tools/call") {
    const name = params?.name;
    // A name the caller made up is their text, so it is not passed on.
    const tool = typeof name === "string" && toolNames.includes(name) ? name : "unknown";
    send("$mcp_tool_call", caller, { ...common, $mcp_tool_name: tool, $mcp_resource_name: tool });
  }
}
