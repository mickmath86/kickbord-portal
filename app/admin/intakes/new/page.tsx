import Link from "next/link"
import { redirect } from "next/navigation"
import { connection } from "next/server"
import { AppShell } from "@/components/app-shell"
import { getStaff } from "@/lib/staff"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { NewIntakeForm } from "@/components/intakes/new-intake-form"

export const instant = false

export default async function NewIntakePage() {
  await connection()
  if (!(await getStaff())) redirect("/dashboard")
  return (
    <AppShell>
      <div className="px-4 lg:px-6">
        <Link href="/admin/intakes" className="text-muted-foreground text-sm hover:underline">
          ← All intakes
        </Link>
        <Card className="mt-3">
          <CardHeader>
            <CardTitle>New onboarding intake</CardTitle>
            <CardDescription>
              Fill in the client and what they bought. The form they get only asks the questions that apply.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <NewIntakeForm />
          </CardContent>
        </Card>
      </div>
    </AppShell>
  )
}
