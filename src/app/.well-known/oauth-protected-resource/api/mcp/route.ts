import { metadataResponse, protectedResourceMetadata } from "@/lib/mcp-oauth";

export const dynamic = "force-dynamic";

export function GET() {
  return metadataResponse(protectedResourceMetadata());
}
