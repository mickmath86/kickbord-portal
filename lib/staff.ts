import { createClient } from "@/lib/supabase/server"

const FN_URL = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/onboarding`

export type Staff = { email: string; token: string; isAdmin: boolean }

// Staff = anyone signed in with a confirmed @kickbord.com email, or an
// account marked admin. The onboarding edge function re-checks this.
export async function getStaff(): Promise<Staff | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null
  const email = (user.email ?? "").toLowerCase()
  const kickbord = email.endsWith("@kickbord.com") && !!user.email_confirmed_at
  let isAdmin = false
  if (!kickbord) {
    const { data } = await supabase
      .from("clients")
      .select("role")
      .eq("user_id", user.id)
      .maybeSingle()
    isAdmin = data?.role === "admin"
    if (!isAdmin) return null
  }
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session) return null
  return { email, token: session.access_token, isAdmin: isAdmin || kickbord }
}

export async function staffCall<T = Record<string, unknown>>(
  staff: Staff,
  action: string,
  body: Record<string, unknown> = {}
): Promise<T> {
  const res = await fetch(FN_URL, {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      "x-staff-auth": `Bearer ${staff.token}`,
    },
    body: JSON.stringify({ action, ...body }),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json?.error || `Request failed (${res.status})`)
  return json as T
}
