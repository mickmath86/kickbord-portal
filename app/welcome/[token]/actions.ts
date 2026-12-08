"use server"

import { redirect } from "next/navigation"
import { headers } from "next/headers"
import { createClient } from "@/lib/supabase/server"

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
  const origin = (await headers()).get("origin") ?? ""
  const supabase = await createClient()
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: `${origin}/auth/confirm?next=${encodeURIComponent(next)}` },
  })
  if (error) back(error.message)
  if (data.user && data.user.identities?.length === 0) {
    redirect(`/login?next=${encodeURIComponent(next)}&error=${encodeURIComponent("You already have an account. Log in to continue.")}`)
  }

  const { error: loginError } = await supabase.auth.signInWithPassword({ email, password })
  if (loginError) {
    redirect(`/welcome/${token}?sent=1`)
  }
  redirect(next)
}
