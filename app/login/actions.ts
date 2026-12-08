"use server"

import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { safeNext } from "@/lib/onboarding-agent/api"

export async function login(formData: FormData) {
  const supabase = await createClient()

  const { error } = await supabase.auth.signInWithPassword({
    email: formData.get("email") as string,
    password: formData.get("password") as string,
  })

  const next = safeNext(formData.get("next") as string | null)
  if (error) {
    const back = next !== "/dashboard" ? `&next=${encodeURIComponent(next)}` : ""
    redirect(`/login?error=${encodeURIComponent(error.message)}${back}`)
  }

  redirect(next)
}

export async function signup(formData: FormData) {
  const supabase = await createClient()

  const email = formData.get("email") as string
  const { error } = await supabase.auth.signUp({
    email,
    password: formData.get("password") as string,
  })

  if (error) {
    redirect(`/login?error=${encodeURIComponent(error.message)}`)
  }

  redirect("/dashboard")
}
