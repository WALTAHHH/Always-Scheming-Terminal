import { createServerClient } from "@/lib/supabase";
import { Header } from "@/components/Header";
import { CompanyDrawerPortal } from "@/components/CompanyDrawer";
import type { FeedItem } from "@/lib/database.types";
import { CompaniesView } from "./CompaniesView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Companies · Always Scheming Terminal" };

/** Stories from the last 7 days, only the fields the mention counts read. */
async function getRecentItems(): Promise<FeedItem[]> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return [];
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("content")
    .select("id, published_at, ingested_at, tags")
    .gte("published_at", since)
    .order("published_at", { ascending: false })
    .limit(2000);
  if (error) {
    console.error("Failed to fetch recent items for companies:", error.message);
    return [];
  }
  return (data as unknown as FeedItem[]) ?? [];
}

export default async function CompaniesPage() {
  const items = await getRecentItems();
  return (
    <main className="min-h-[100dvh] flex flex-col bg-ast-bg">
      <Header />
      <div className="flex-1 w-full max-w-[1400px] mx-auto px-0 lg:px-6 py-0 lg:py-5">
        <h1 className="sr-only">Companies</h1>
        <CompaniesView items={items} />
      </div>
      <CompanyDrawerPortal />
    </main>
  );
}
