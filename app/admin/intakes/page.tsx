import Link from "next/link"
import { redirect } from "next/navigation"
import { connection } from "next/server"
import { PlusIcon } from "lucide-react"
import { AppShell } from "@/components/app-shell"
import { getStaff, staffCall } from "@/lib/staff"
import { ago, fullName, stageLabel, stageOf, type IntakeRow, type Stage } from "@/lib/intakes"
import { buttonVariants } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

export const instant = false

const FILTERS: { key: "all" | Stage; label: string }[] = [
  { key: "all", label: "All" },
  { key: "sent", label: "Sent" },
  { key: "started", label: "Started" },
  { key: "completed", label: "Completed" },
]

function StageBadge({ r }: { r: IntakeRow }) {
  const s = stageOf(r)
  const cls =
    s === "completed"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
      : s === "started"
        ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
        : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{stageLabel(r)}</span>
}

export default async function IntakesPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; archived?: string }>
}) {
  await connection()
  const staff = await getStaff()
  if (!staff) redirect("/dashboard")
  const { filter = "all", archived } = await searchParams
  const showArchived = archived === "1"

  let items: IntakeRow[] = []
  let error = ""
  try {
    const r = await staffCall<{ items: IntakeRow[] }>(staff, "admin_list", { include_archived: showArchived })
    items = r.items
  } catch (e) {
    error = (e as Error).message
  }
  const counts = { all: items.length, sent: 0, started: 0, completed: 0 } as Record<string, number>
  for (const r of items) counts[stageOf(r)]++
  const shown = filter === "all" ? items : items.filter((r) => stageOf(r) === filter)
  const qs = (f: string, a = showArchived) => `/admin/intakes?filter=${f}${a ? "&archived=1" : ""}`

  return (
    <AppShell>
      <div className="px-4 lg:px-6">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>Onboarding intakes</CardTitle>
                <CardDescription>Send a questionnaire to a new client and track who has started and finished.</CardDescription>
              </div>
              <Link href="/admin/intakes/new" className={buttonVariants()}>
                <PlusIcon /> New intake
              </Link>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {FILTERS.map((f) => (
                <Link
                  key={f.key}
                  href={qs(f.key)}
                  className={buttonVariants({ variant: filter === f.key ? "default" : "outline", size: "sm" })}
                >
                  {f.label} <span className="opacity-70">{counts[f.key]}</span>
                </Link>
              ))}
              <Link href={qs(filter, !showArchived)} className="text-muted-foreground ml-auto text-sm underline-offset-4 hover:underline">
                {showArchived ? "Hide archived" : "Show archived"}
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {error && <p className="text-destructive mb-3 text-sm">{error}</p>}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Client</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Last activity</TableHead>
                  <TableHead>Sent by</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r) => (
                  <TableRow key={r.id} className="relative">
                    <TableCell>
                      <Link href={`/admin/intakes/${r.id}`} className="font-medium after:absolute after:inset-0">
                        {r.company_name || fullName(r) || r.email}
                      </Link>
                      <div className="text-muted-foreground text-xs">
                        {[r.company_name ? fullName(r) : "", r.email].filter(Boolean).join(" · ")}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {r.services_labels.map((s) => (
                          <Badge key={s} variant="outline">{s}</Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell>
                      <StageBadge r={r} />
                      {r.archived_at && <div className="text-muted-foreground mt-1 text-xs">Archived</div>}
                      {r.invite_webhook && r.invite_webhook !== "sent" && stageOf(r) === "sent" && (
                        <div className="text-destructive mt-1 text-xs">Invite email not sent</div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">{ago(r.updated_at)}</TableCell>
                    <TableCell className="text-muted-foreground text-sm">{r.invited_by || "Website"}</TableCell>
                  </TableRow>
                ))}
                {!shown.length && (
                  <TableRow>
                    <TableCell colSpan={5} className="text-muted-foreground py-10 text-center">
                      Nothing here yet.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  )
}
