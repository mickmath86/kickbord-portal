"use server"

import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"

const FUNCTION_URL = "https://rtlhldhumcmzgbvkqmnm.supabase.co/functions/v1/onboarding-agent"

const tokenOk = (t: string) => /^[A-Za-z0-9_-]{20,64}$/.test(t)

export async function createAccount(formData: FormData) {
  const token = String(formData.get("token") ?? "")
  if (!tokenOk(token)) redirect("/login")
  const back = (msg: string) => redirect(`/welcome/${token}?error=${encodeURIComponent(msg)}`)

  const email = String(formData.get("email") ?? "").trim().toLowerCase()
  const password = String(formData.get("password") ?? "")
  if (!email) back("Enter your email.")
  if (password.length < 8) back("Your password needs at least 8 characters.")
  if (password !== String(formData.get("confirm_password") ?? "")) back("The two passwords don't match.")

  const next = `/onboarding/chat?invite=${token}`

  // The account is created by the onboarding service, already confirmed (the invite link itself was
  // emailed to this address), so no separate confirmation email is needed.
  let res: Response
  try {
    res = await fetch(FUNCTION_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "invite.signup", token, email, password }),
      cache: "no-store",
    })
  } catch {
    return back("We couldn't reach the sign-up service. Please try again in a minute.")
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    const msg = String(data?.error || "We couldn't create your account. Please try again.")
    if (res.status === 409) {
      redirect(`/login?next=${encodeURIComponent(next)}&error=${encodeURIComponent(msg)}`)
    }
    return back(msg)
  }

  const supabase = await createClient()
  const { error: loginError } = await supabase.auth.signInWithPassword({ email, password })
  if (loginError) {
    redirect(`/login?next=${encodeURIComponent(next)}&error=${encodeURIComponent("Your account is ready. Log in to continue.")}`)
  }
  redirect(next)
}
