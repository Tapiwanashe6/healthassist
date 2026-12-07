import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { mfaGate, type MfaStatus } from "./mfa";
import { homePathFor, rolesSchema, workspacesFor, type Roles, type Workspace } from "./roles";

export type PendingPolicy = {
  id: string;
  kind: "terms" | "privacy";
  title: string;
  summary: string;
  body: string;
  version: number;
};

export type Viewer = {
  userId: string;
  email: string | null;
  fullName: string;
  locale: string;
  jurisdictionCode: string;
  roles: Roles;
  workspaces: Workspace[];
  /** Current terms/privacy versions the user has not accepted. */
  pendingPolicies: PendingPolicy[];
  /** D51: two-step sign-in state, from the verified token and the database. */
  mfa: MfaStatus;
};

/**
 * Data Access Layer entry point. Reads and verifies the session once per
 * request (React cache), then loads roles from the membership tables via
 * get_my_roles(). Returns null when signed out. Never cached across requests
 * (D16).
 */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  const supabase = await createClient();

  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  if (!claims?.sub) return null;
  const userId = claims.sub;

  const [
    { data: profile, error: profileError },
    { data: rolesData, error: rolesError },
    { data: mfaRows, error: mfaError },
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name, preferred_locale, jurisdiction_code")
      .eq("id", userId)
      .single(),
    supabase.rpc("get_my_roles"),
    supabase.rpc("get_my_mfa_status"),
  ]);

  if (profileError || !profile) throw new Error("Could not load profile");
  if (rolesError) throw new Error("Could not load roles");
  if (mfaError || !mfaRows?.[0]) throw new Error("Could not load sign-in status");
  const m = mfaRows[0];
  const roles = rolesSchema.parse(rolesData);

  return {
    userId,
    email: typeof claims.email === "string" ? claims.email : null,
    fullName: profile.full_name,
    locale: profile.preferred_locale,
    jurisdictionCode: profile.jurisdiction_code,
    roles,
    workspaces: workspacesFor(roles),
    mfa: {
      required: m.required,
      enrolled: m.enrolled,
      // The database read the same verified token (auth.jwt()), so this agrees with RLS.
      strong: m.strong,
      recoveryCodesLeft: m.recovery_codes_left,
    },
    pendingPolicies: await loadPendingPolicies(
      supabase,
      userId,
      profile.jurisdiction_code,
      profile.preferred_locale,
    ),
  };
});

/**
 * Latest effective terms/privacy texts for the user's jurisdiction (in their
 * locale, falling back to English) that they have not accepted, or have
 * withdrawn.
 */
async function loadPendingPolicies(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  jurisdictionCode: string,
  locale: string,
): Promise<PendingPolicy[]> {
  const { data: policies, error } = await supabase
    .from("consent_policies")
    .select("id, kind, title, summary, body, version, locale")
    .eq("jurisdiction_code", jurisdictionCode)
    .in("kind", ["terms", "privacy"])
    .in("locale", [locale, "en"])
    .lte("effective_from", new Date().toISOString())
    .order("version", { ascending: false });
  if (error) throw new Error("Could not load policies");

  const current = new Map<string, (typeof policies)[number]>();
  for (const kind of ["terms", "privacy"] as const) {
    const match =
      policies.find((p) => p.kind === kind && p.locale === locale) ??
      policies.find((p) => p.kind === kind && p.locale === "en");
    if (match) current.set(kind, match);
  }
  if (current.size === 0) return [];

  const { data: acceptances, error: accError } = await supabase
    .from("policy_acceptances")
    .select("policy_id, action, created_at")
    .eq("user_id", userId)
    .in(
      "policy_id",
      [...current.values()].map((p) => p.id),
    )
    .order("created_at", { ascending: false });
  if (accError) throw new Error("Could not load policy acceptances");

  const pending: PendingPolicy[] = [];
  for (const policy of current.values()) {
    const latest = acceptances.find((a) => a.policy_id === policy.id);
    if (latest?.action !== "accepted") {
      pending.push({
        id: policy.id,
        kind: policy.kind as PendingPolicy["kind"],
        title: policy.title,
        summary: policy.summary,
        body: policy.body,
        version: policy.version,
      });
    }
  }
  return pending;
}

/** Signed in and has accepted current policies; otherwise redirects. */
export async function requireViewer(): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  if (viewer.pendingPolicies.length > 0) redirect("/onboarding");
  if (mfaGate(viewer.mfa)) redirect("/mfa");
  return viewer;
}

/**
 * Authorization gate for a workspace layout or Server Action. Users without
 * the role are sent to their own home, never shown another role's pages.
 */
export async function requireWorkspace(workspace: Workspace): Promise<Viewer> {
  const viewer = await requireViewer();
  if (!viewer.workspaces.includes(workspace)) redirect(homePathFor(viewer.roles));
  return viewer;
}

export { mfaGate, type MfaStatus };
