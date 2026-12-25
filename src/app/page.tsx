import { createServerClient } from "@/lib/supabase";
import { getActiveTaxonomy, hiddenBuiltins } from "@/lib/custom-tags";
import { LiveFeed } from "@/components/LiveFeed";
import { CompanyDrawerPortal } from "@/components/CompanyDrawer";
import { Header } from "@/components/Header";
import { FEED_ITEM_SELECT } from "@/lib/feed-columns";
import type { FeedItem } from "@/lib/database.types";

export const dynamic = "force-dynamic"; // Always fetch fresh from Supabase

const PAGE_SIZE = 50;

async function getItems(): Promise<{ items: FeedItem[]; hasMore: boolean }> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { items: [], hasMore: false };
  }

  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("content")
    .select(FEED_ITEM_SELECT)
    .eq("sources.active", true)
    .order("published_at", { ascending: false, nullsFirst: false })
    .limit(PAGE_SIZE + 1); // fetch one extra to detect hasMore

  if (error) {
    console.error("Failed to fetch items:", error.message);
    return { items: [], hasMore: false };
  }

  const items = (data as unknown as FeedItem[]) ?? [];
  const hasMore = items.length > PAGE_SIZE;
  return { items: hasMore ? items.slice(0, PAGE_SIZE) : items, hasMore };
}

async function getSources(): Promise<{ name: string }[]> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return [];
  }

  const supabase = createServerClient();
  const { data } = await supabase
    .from("sources")
    .select("name")
    .eq("active", true)
    .order("name");

  return data ?? [];
}

export default async function Home() {
  const [{ items, hasMore }, sources, taxonomy] = await Promise.all([
    getItems(),
    getSources(),
    getActiveTaxonomy(createServerClient()),
  ]);
  // Built-in tags an admin renamed or turned off leave the filter's fixed lists (decision 043).
  const hiddenTags = hiddenBuiltins(taxonomy);

  return (
    <main className="flex h-[100dvh] flex-col">
      <Header />
      {items.length === 0 ? (
        <div className="text-center py-20">
          <p className="text-ast-muted text-lg">No items yet.</p>
          <p className="text-ast-muted text-sm mt-2">
            Run <code className="text-ast-accent">npm run ingest</code> or hit{" "}
            <code className="text-ast-accent">POST /api/ingest</code> to pull feeds.
          </p>
        </div>
      ) : (
        <LiveFeed initialItems={items} initialHasMore={hasMore} sources={sources} hiddenTags={hiddenTags} />
      )}
      {/* Mounted outside LiveFeed too, so a weekly-digest deep link
          (`/?company=<name>`) still opens the drawer when the feed is empty
          (the empty-state branch above renders no LiveFeed). */}
      {items.length === 0 && <CompanyDrawerPortal />}
    </main>
  );
}
