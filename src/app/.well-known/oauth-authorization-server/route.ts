import { authorizationServerMetadata, metadataResponse } from "@/lib/mcp-oauth";

export const dynamic = "force-dynamic";

export function GET() {
  return metadataResponse(authorizationServerMetadata());
}
