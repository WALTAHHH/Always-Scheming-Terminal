import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NextResponse } from "next/server";
import { CompanyDrawerPortal } from "@/components/CompanyDrawer";
import { Header } from "@/components/Header";
import { requireAdmin } from "@/lib/admin-auth";
import { loadWatchReport, type WatchReport } from "@/lib/company-watch";
import { createServerClient } from "@/lib/supabase";
import { WatchView } from "./WatchView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Company watch · Always Scheming Terminal", robots: { index: false, follow: false } };

/** Admins only while its verdicts are on trial (decision 034). */
export default async function WatchPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const admin = await requireAdmin();
  if (admin instanceof NextResponse) notFound();
  const days = (await searchParams).days === "30" ? 30 : 7;

  let report: WatchReport | null = null;
  try {
    report = await loadWatchReport(createServerClient(), admin.userId, days);
  } catch (e) {
    console.error("[watch]", e);
  }
  return (
    <main className="min-h-[100dvh] bg-ast-bg">
      <Header />
      <WatchView report={report} days={days} />
      <CompanyDrawerPortal />
    </main>
  );
}
