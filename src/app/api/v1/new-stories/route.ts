import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { requireApiKey } from "@/lib/api-auth";
import { isDemoKeyOwner } from "@/lib/api-keys-shared";
import { RECENT_ONLY_NOTICE } from "@/lib/api-limits";
import { parseLimit, unknownParam } from "@/lib/api-params";
import { resolveCompany, unknownCompanyParam } from "@/lib/company-lookup";
import { parseTheme } from "@/lib/items-api";
import { getActiveTaxonomy, themeNames } from "@/lib/custom-tags";
import { DEFAULT_STORIES, MAX_STORIES, findNewStories, parseStart } from "@/lib/new-stories";

export const runtime = "nodejs";

const PARAMS = ["cursor", "since", "company", "theme", "limit"];

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function GET(request: Request) {
  const auth = await requireApiKey(request);
  if (auth instanceof NextResponse) return auth;

  const { searchParams } = new URL(request.url);
  const unknown = unknownParam(searchParams.keys(), PARAMS, { date_from: "Use since.", entity: "Use company." });
  if (unknown) return badRequest(unknown);
  const limit = parseLimit(searchParams.get("limit"), DEFAULT_STORIES, MAX_STORIES);
  if (!limit.ok) return badRequest(limit.error);
  const rawTheme = searchParams.get("theme");
  // Admin > Tags changes (decisions 040, 043) are read only when a theme was asked for.
  const names = rawTheme
    ? themeNames(
        await getActiveTaxonomy(createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } }))
      )
    : { extra: [], hidden: [] };
  const theme = parseTheme(rawTheme, names.extra, names.hidden);
  if (!theme.ok) return badRequest(theme.error);
  const start = parseStart({ cursor: searchParams.get("cursor"), since: searchParams.get("since") });
  if (!start.ok) return badRequest(start.error);

  const supabase = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const company = searchParams.get("company");
  const found = company ? await resolveCompany(supabase, company) : null;
  if (company && !found) return badRequest(unknownCompanyParam(company));

  try {
    const { result, shortened } = await findNewStories(supabase, {
      start: start.value,
      limit: limit.value,
      entityId: found?.id,
      theme: theme.value,
      recentOnly: isDemoKeyOwner(auth.owner),
    });
    return NextResponse.json({ ...result, ...(shortened ? { notice: RECENT_ONLY_NOTICE } : {}) });
  } catch (e) {
    console.error("[new-stories]", e);
    return NextResponse.json({ error: "Could not read new stories. Try again with the same cursor." }, { status: 500 });
  }
}
