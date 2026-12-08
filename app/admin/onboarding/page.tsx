import { redirect } from "next/navigation"
import { connection } from "next/server"
import { getCurrentAccount } from "@/lib/account"
import { AppShell } from "@/components/app-shell"
import { OnboardingList } from "@/components/onboarding-agent/admin"

export const instant = false

export default async function Page() {
  await connection()
  const account = await getCurrentAccount()
  if (account?.role !== "admin") redirect("/dashboard")
  return (
    <AppShell>
      <div className="px-4 lg:px-6">
        <OnboardingList />
      </div>
    </AppShell>
  )
}
