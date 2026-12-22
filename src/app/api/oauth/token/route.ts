import { MCP_SIGN_IN_STAGE } from "@/lib/mcp-oauth";
import { handleTokenRequest } from "@/lib/mcp-token-endpoint";

export const runtime = "nodejs";

/** Claude and ChatGPT trade a code or refresh token for new tokens here (decision 023). */
export async function POST(request: Request) {
  return handleTokenRequest(request, MCP_SIGN_IN_STAGE);
}
