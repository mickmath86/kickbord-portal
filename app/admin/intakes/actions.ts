"use server"

import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { getStaff, staffCall } from "@/lib/staff"

async function staffOrLogin() {
  const staff = await getStaff()
  if (!staff) redirect("/login?next=/admin/intakes")
  return staff
}

export type CreateState = { error?: string } | undefined

export async function createIntake(_prev: CreateState, fd: FormData): Promise<CreateState> {
  const staff = await staffOrLogin()
  const get = (k: string) => String(fd.get(k) ?? "").trim()
  const plan = get("plan") // grow | expand
  const services: string[] = []
  if (plan === "grow" || plan === "expand") services.push(plan)
  if (plan === "expand" && fd.get("ai_receptionist")) services.push("ai_receptionist")
  if (fd.get("lsa")) services.push("lsa")
  if (!services.length) return { error: "Pick Kickbord Grow, Kickbord Expand or Local Services Ads." }
  const gbp_mode = plan ? get("gbp_mode") : ""
  if (plan && !gbp_mode) return { error: "Choose whether the client already has a Google Business Profile." }
  let id = ""
  try {
    const r = await staffCall<{ id: string }>(staff, "admin_create", {
      first_name: get("first_name"),
      last_name: get("last_name"),
      email: get("email"),
      phone: get("phone"),
      company_name: get("company_name"),
      services,
      gbp_mode: gbp_mode || undefined,
      demo_url: plan === "expand" ? get("demo_url") : "",
      notes: get("notes"),
      send: true,
    })
    id = r.id
  } catch (e) {
    return { error: (e as Error).message }
  }
  revalidatePath("/admin/intakes")
  redirect(`/admin/intakes/${id}?sent=1`)
}

export async function resendIntake(id: string) {
  const staff = await staffOrLogin()
  try {
    await staffCall(staff, "admin_resend_invite", { id })
  } catch (e) {
    redirect(`/admin/intakes/${id}?error=${encodeURIComponent((e as Error).message)}`)
  }
  redirect(`/admin/intakes/${id}?resent=1`)
}

export async function archiveIntake(id: string, archived: boolean) {
  const staff = await staffOrLogin()
  await staffCall(staff, "admin_archive", { id, archived })
  revalidatePath("/admin/intakes")
  redirect(archived ? "/admin/intakes" : `/admin/intakes/${id}`)
}

export async function revealSecret(id: string, what: "domain" | "ein") {
  const staff = await staffOrLogin()
  try {
    const r = await staffCall<{ username?: string; password?: string; ein?: string }>(staff, "admin_reveal", { id, what })
    return { ok: true as const, ...r }
  } catch (e) {
    return { ok: false as const, error: (e as Error).message }
  }
}
