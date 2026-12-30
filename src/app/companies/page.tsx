import { createServerClient } from "@/lib/supabase";
import { Header } from "@/components/Header";
import { CompanyDrawerPortal } from "@/components/CompanyDrawer";
import type { FeedItem } from "@/lib/database.types";
import { CompaniesView } from "./CompaniesView";

export const dynamic = "force-dynamic";

const RECENT_LIMIT = 1000;

export const metadata = { title: "Markets · Always Scheming Terminal" };

/**
 * Stories from active sources in the last 7 days: they feed the mention counts
 * and the company drawer's coverage list. Rows without a publish date count by
 * their ingest date, as in the feed. The embedding column is left out (large).
 */
async function getRecentItems(): Promise<FeedItem[]> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return [];
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("content")
    .select(
      "id, source_id, external_id, title, body, url, author, published_at, ingested_at, tags, content_type, signals_extracted_at, sources!inner(name, url, source_type, active)"
    )
    .eq("sources.active", true)
    .or(`published_at.gte.${since},and(published_at.is.null,ingested_at.gte.${since})`)
    .order("published_at", { ascending: false, nullsFirst: false })
    .limit(RECENT_LIMIT);
  if (error) {
    console.error("Failed to fetch recent items for companies:", error.message);
    return [];
  }
  const items = (data as unknown as FeedItem[]) ?? [];
  if (items.length === RECENT_LIMIT) {
    console.warn(`Companies page: recent stories hit the ${RECENT_LIMIT}-row cap; older mentions are not counted.`);
  }
  return items;
}

export default async function CompaniesPage() {
  const items = await getRecentItems();
  return (
    <main className="min-h-[100dvh] flex flex-col bg-ast-bg">
      <Header page="Markets" />
      <div className="flex-1 w-full max-w-[1400px] mx-auto px-0 lg:px-6 py-0 lg:py-5">
        <h1 className="sr-only">Markets</h1>
        <CompaniesView items={items} />
      </div>
      <CompanyDrawerPortal />
    </main>
  );
}
