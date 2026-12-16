import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin-auth";
import { sendAccessEmail } from "@/lib/invite-email";

export const runtime = "nodejs";

function getServiceRoleClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

/** Allowlist and request rows are stored and compared trimmed + lowercase. */
function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function validateEmail(email: string): boolean {
  const re = /^[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}$/;
  return re.test(email);
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const serviceClient = getServiceRoleClient();

  try {
    const { data: emails, error } = await serviceClient
      .from("allowed_emails")
      .select("id, email, created_at")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Failed to fetch allowed emails:", error);
      throw error;
    }

    // Fetch all auth users to derive status
    const { data: { users }, error: usersError } = await serviceClient.auth.admin.listUsers({ perPage: 1000 });
    if (usersError) {
      console.error("Failed to fetch auth users:", usersError);
      // fallback to empty map
    }
    const userMap = new Map((users || []).map(u => [(u.email || "").toLowerCase(), u]));

    const enriched: {
      id: string;
      email: string;
      created_at: string | null;
      status: "activated" | "invited" | "pending" | "requested";
    }[] = (emails || []).map(row => {
      const user = userMap.get(row.email.toLowerCase());
      let status: "activated" | "invited" | "pending" = "pending";
      if (user) {
        status = user.confirmed_at ? "activated" : "invited";
      }
      return { ...row, status };
    });

    // Access requests from the public form that are not on the allowlist yet.
    // Tolerates the table not existing (code deployed before migration 028).
    const { data: requests, error: requestsError } = await serviceClient
      .from("access_requests")
      .select("id, email, created_at")
      .order("created_at", { ascending: false });
    if (requestsError) {
      console.warn("Could not fetch access requests:", requestsError.message);
    }
    const allowlisted = new Set(enriched.map(row => row.email.toLowerCase()));
    for (const row of requests || []) {
      if (!allowlisted.has(String(row.email).toLowerCase())) {
        enriched.push({ ...row, status: "requested" });
      }
    }

    return NextResponse.json({ invites: enriched });
  } catch (error) {
    const msg = error instanceof Error ? error.message : JSON.stringify(error);
    console.error("GET /api/admin/invites error:", msg, error);
    return NextResponse.json(
      { error: "Failed to fetch allowed emails" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await req.json();
    const { email } = body;

    if (!email || typeof email !== "string") {
      return NextResponse.json(
        { error: "Missing or invalid email field" },
        { status: 400 }
      );
    }

    if (!validateEmail(email.trim())) {
      return NextResponse.json(
        { error: "Invalid email format" },
        { status: 400 }
      );
    }

    const normalized = normalizeEmail(email);
    const serviceClient = getServiceRoleClient();

    const { data: existing, error: checkError } = await serviceClient
      .from("allowed_emails")
      .select("id")
      .eq("email", normalized)
      .maybeSingle();

    if (checkError) {
      console.error("Duplicate check error:", checkError);
      throw checkError;
    }

    if (existing) {
      return NextResponse.json(
        { error: "Email already exists in allowlist" },
        { status: 409 }
      );
    }

    const { data: newRow, error: insertError } = await serviceClient
      .from("allowed_emails")
      .insert({ email: normalized })
      .select("id, email, created_at")
      .single();

    if (insertError) {
      console.error("Insert error:", insertError);
      throw insertError;
    }

    // The address is now on the allowlist, so clear any pending access request.
    const { error: clearError } = await serviceClient
      .from("access_requests")
      .delete()
      .eq("email", normalized);
    if (clearError) {
      console.warn("Could not clear access request:", clearError.message);
    }

    // Email the address a way in: an invite, or a set-password link when it
    // already has an account. Do not fail the request either way; the
    // allowlist addition succeeded.
    let inviteSent = false;
    let sent: "invite" | "password_link" | null = null;
    try {
      const result = await sendAccessEmail(serviceClient, normalized);
      sent = result.sent;
      inviteSent = result.sent !== null;
      if (result.sent === null) console.error("Failed to send invite email:", result.error);
    } catch (error) {
      console.error('Failed to send invite email:', error);
    }

    return NextResponse.json({ ...newRow, invite_sent: inviteSent, sent }, { status: 201 });
  } catch (error) {
    const msg = error instanceof Error ? error.message : JSON.stringify(error);
    console.error("POST /api/admin/invites error:", msg, error);
    return NextResponse.json(
      { error: "Failed to add email to allowlist" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const url = new URL(req.url);
  const email = url.searchParams.get("email");

  if (!email || typeof email !== "string") {
    return NextResponse.json(
      { error: "Missing email query parameter" },
      { status: 400 }
    );
  }

  const serviceClient = getServiceRoleClient();

  try {
    const { data: deleted, error } = await serviceClient
      .from("allowed_emails")
      .delete()
      .eq("email", normalizeEmail(email))
      .select("id, email, created_at")
      .maybeSingle();

    if (error) {
      console.error("Delete error:", error);
      throw error;
    }

    // Also drop any pending access request for this address (declining a
    // request, or cleaning up alongside an allowlist removal).
    const { data: droppedRequest, error: requestError } = await serviceClient
      .from("access_requests")
      .delete()
      .eq("email", normalizeEmail(email))
      .select("id, email, created_at")
      .maybeSingle();
    if (requestError) {
      console.warn("Could not delete access request:", requestError.message);
    }

    if (!deleted && droppedRequest) {
      return NextResponse.json(droppedRequest);
    }

    if (!deleted) {
      return NextResponse.json(
        { error: "Email not found in allowlist" },
        { status: 404 }
      );
    }

    return NextResponse.json(deleted);
  } catch (error) {
    const msg = error instanceof Error ? error.message : JSON.stringify(error);
    console.error("DELETE /api/admin/invites error:", msg, error);
    return NextResponse.json(
      { error: "Failed to delete email from allowlist" },
      { status: 500 }
    );
  }
}
