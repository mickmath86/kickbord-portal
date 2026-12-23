import Link from "next/link"
import { redirect } from "next/navigation"
import { connection } from "next/server"
import { AppShell } from "@/components/app-shell"
import { getStaff, staffCall } from "@/lib/staff"
import { ago, fullName, stageLabel, stageOf } from "@/lib/intakes"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { CopyLink, Reveal } from "@/components/intakes/detail-actions"
import { archiveIntake, resendIntake } from "../actions"

export const instant = false

type Detail = {
  id: string
  status: string
  percent: number
  first_name: string | null
  last_name: string | null
  email: string | null
  phone: string | null
  company_name: string | null
  services_labels: string[]
  gbp_mode: string | null
  demo_url: string | null
  created_at: string
  updated_at: string
  invited_at: string | null
  invited_by: string | null
  completed_at: string | null
  setup_completed_at: string | null
  progress_step_number: number | null
  progress_step_count: number | null
  webhook_status: string | null
  intake: { notes?: string; invite_webhook?: string; invite_error?: string; invite_sent_at?: string }
  archived_at: string | null
  has_domain_login: boolean
  has_ein: boolean
  resume_url: string
  summary: { title: string; items: { label: string; value: string; files?: { name: string; url?: string }[] }[] }[]
  files: { id: string; field_id: string; name: string; url?: string }[]
}

function when(iso?: string | null) {
  if (!iso) return "—"
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })
}

export default async function IntakeDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ sent?: string; resent?: string; error?: string }>
}) {
  await connection()
  const staff = await getStaff()
  if (!staff) redirect("/dashboard")
  const { id } = await params
  const { sent, resent, error } = await searchParams

  let d: Detail
  try {
    d = await staffCall<Detail>(staff, "admin_get", { id })
  } catch (e) {
    return (
      <AppShell>
        <div className="px-4 lg:px-6">
          <p className="text-destructive">{(e as Error).message}</p>
        </div>
      </AppShell>
    )
  }
  const stage = stageOf(d)
  const inviteOk = d.intake?.invite_webhook === "sent"

  return (
    <AppShell>
      <div className="grid gap-4 px-4 lg:px-6">
        <Link href="/admin/intakes" className="text-muted-foreground text-sm hover:underline">
          ← All intakes
        </Link>

        {sent && (
          <p className={`rounded-md border p-3 text-sm ${inviteOk ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100" : "border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100"}`}>
            {inviteOk
              ? `Intake created. Your CRM is emailing ${d.email} their link.`
              : `Intake created, but the email did not send (${d.intake?.invite_error || d.intake?.invite_webhook || "unknown"}). Copy the client link below and send it yourself, or try Resend.`}
          </p>
        )}
        {resent && <p className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">Invite sent again.</p>}
        {error && <p className="text-destructive text-sm">{error}</p>}

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="text-xl">{d.company_name || fullName(d) || d.email}</CardTitle>
                <CardDescription>
                  {[fullName(d), d.email, d.phone].filter(Boolean).join(" · ")}
                </CardDescription>
                <div className="mt-2 flex flex-wrap gap-1">
                  {d.services_labels.map((s) => (
                    <Badge key={s} variant="outline">{s}</Badge>
                  ))}
                  {d.gbp_mode && <Badge variant="secondary">{d.gbp_mode === "new" ? "New Google profile" : "Existing Google profile"}</Badge>}
                  {d.archived_at && <Badge variant="destructive">Archived</Badge>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <CopyLink url={d.resume_url} />
                {stage !== "completed" && (
                  <form action={resendIntake.bind(null, d.id)}>
                    <Button type="submit" variant="outline" size="sm">Resend invite email</Button>
                  </form>
                )}
                <form action={archiveIntake.bind(null, d.id, !d.archived_at)}>
                  <Button type="submit" variant="ghost" size="sm">{d.archived_at ? "Unarchive" : "Archive"}</Button>
                </form>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-muted-foreground">Status</dt>
                <dd className="font-medium">{stageLabel(d)}</dd>
                {stage === "started" && d.progress_step_number && (
                  <dd className="text-muted-foreground">Step {d.progress_step_number} of {d.progress_step_count}</dd>
                )}
              </div>
              <div>
                <dt className="text-muted-foreground">Sent</dt>
                <dd>{when(d.invited_at || d.created_at)}</dd>
                <dd className="text-muted-foreground">{d.invited_by || "From website"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Last activity</dt>
                <dd>{ago(d.updated_at)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Completed</dt>
                <dd>{when(d.completed_at)}</dd>
                {d.completed_at && <dd className="text-muted-foreground">Sent to CRM: {d.webhook_status || "—"}</dd>}
              </div>
            </dl>
            {d.intake?.notes && (
              <p className="bg-muted mt-4 rounded-md p-3 text-sm whitespace-pre-wrap">
                <span className="font-medium">Notes: </span>
                {d.intake.notes}
              </p>
            )}
            {d.demo_url && (
              <p className="mt-3 text-sm">
                Demo:{" "}
                <a href={d.demo_url} target="_blank" rel="noreferrer" className="underline">{d.demo_url}</a>
              </p>
            )}
          </CardContent>
        </Card>

        {(d.has_domain_login || d.has_ein) && (
          <Card>
            <CardHeader>
              <CardTitle>Private details</CardTitle>
              <CardDescription>Stored encrypted. Never sent to the CRM.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-4">
              {d.has_domain_login && <Reveal id={d.id} what="domain" label="Reveal domain login" />}
              {d.has_ein && <Reveal id={d.id} what="ein" label="Reveal EIN" />}
            </CardContent>
          </Card>
        )}

        {d.summary.length === 0 && (
          <Card>
            <CardContent className="text-muted-foreground py-8 text-center text-sm">
              The client has not answered anything yet.
            </CardContent>
          </Card>
        )}
        {d.summary.map((sec) => (
          <Card key={sec.title}>
            <CardHeader>
              <CardTitle>{sec.title}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="divide-y text-sm">
                {sec.items.map((it, i) => (
                  <div key={i} className="grid gap-1 py-2 sm:grid-cols-3">
                    <dt className="text-muted-foreground">{it.label}</dt>
                    <dd className="whitespace-pre-wrap sm:col-span-2">
                      {it.files?.length
                        ? it.files.map((f, j) => (
                            <a key={j} href={f.url} target="_blank" rel="noreferrer" className="mr-3 underline">{f.name}</a>
                          ))
                        : it.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
        ))}
      </div>
    </AppShell>
  )
}
