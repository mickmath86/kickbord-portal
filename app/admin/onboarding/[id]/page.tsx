import { redirect } from "next/navigation"
import { connection } from "next/server"
import { getCurrentAccount } from "@/lib/account"
import { AppShell } from "@/components/app-shell"
import { OnboardingDetail } from "@/components/onboarding-agent/admin"

export const instant = false

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ emailed?: string }>
}) {
  await connection()
  const account = await getCurrentAccount()
  if (account?.role !== "admin") redirect("/dashboard")
  const { id } = await params
  const { emailed } = await searchParams
  return (
    <AppShell>
      <div className="px-4 lg:px-6">
        <OnboardingDetail id={id} emailed={emailed} />
      </div>
    </AppShell>
  )
}
