"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useState } from "react"
import { ArrowLeftIcon, CopyIcon, EyeIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { agent, AgentError } from "@/lib/onboarding-agent/api"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

const textarea =
  "border-input bg-transparent dark:bg-input/30 w-full rounded-md border px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 min-h-24"

const errText = (e: unknown) => (e instanceof AgentError ? e.message : "Something went wrong.")
const when = (d?: string | null) => (d ? new Date(d).toLocaleString() : "—")

function statusBadge(s: string) {
  const v: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
    completed: "default",
    in_progress: "secondary",
    invited: "outline",
    cancelled: "destructive",
  }
  return <Badge variant={v[s] ?? "outline"}>{s.replace("_", " ")}</Badge>
}

// ---------------- list ----------------

type ListRow = {
  id: string
  status: string
  services: string[]
  created_at: string
  invited_at: string | null
  completed_at: string | null
  client: { email: string; first_name: string | null; last_name: string | null; business_name: string | null } | null
}

export function OnboardingList() {
  const [rows, setRows] = useState<ListRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    agent<{ sessions: ListRow[] }>("admin.list").then((d) => setRows(d.sessions), (e) => setError(errText(e)))
  }, [])
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-4">
          <div>
            <CardTitle>Client onboarding</CardTitle>
            <CardDescription>Start a new onboarding after the sales call. The client gets an email with their link.</CardDescription>
          </div>
          <Link href="/admin/onboarding/new">
            <Button><PlusIcon className="size-4" /> New onboarding</Button>
          </Link>
        </div>
      </CardHeader>
      <CardContent>
        {error && <p className="text-destructive text-sm">{error}</p>}
        {!rows && !error && <p className="text-muted-foreground text-sm">Loading…</p>}
        {rows && !rows.length && <p className="text-muted-foreground text-sm">No onboardings yet.</p>}
        {rows && rows.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Business</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Services</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">{r.client?.business_name || "—"}</TableCell>
                  <TableCell>
                    {[r.client?.first_name, r.client?.last_name].filter(Boolean).join(" ") || "—"}
                    <div className="text-muted-foreground text-xs">{r.client?.email}</div>
                  </TableCell>
                  <TableCell className="text-xs">{r.services.join(", ") || "—"}</TableCell>
                  <TableCell>{statusBadge(r.status)}</TableCell>
                  <TableCell className="text-xs">{when(r.created_at)}</TableCell>
                  <TableCell className="text-right">
                    <Link href={`/admin/onboarding/${r.id}`}><Button size="sm" variant="outline">Open</Button></Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

// ---------------- new ----------------

type LinkRow = { label: string; url: string; instructions: string }

function LinksEditor({ links, setLinks }: { links: LinkRow[]; setLinks: (l: LinkRow[]) => void }) {
  return (
    <div className="flex flex-col gap-3">
      {links.map((l, i) => (
        <div key={i} className="grid gap-2 rounded-lg border p-3 md:grid-cols-[1fr_1.4fr_auto]">
          <Input placeholder="What it is (e.g. Merchynt access link)" value={l.label} onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
          <Input placeholder="https://…" value={l.url} onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
          <Button type="button" variant="ghost" size="icon" aria-label="Remove link" onClick={() => setLinks(links.filter((_, j) => j !== i))}>
            <Trash2Icon className="size-4" />
          </Button>
          <Input
            className="md:col-span-3"
            placeholder="Instructions for the client (optional), e.g. Sign in with the Google account that owns your profile"
            value={l.instructions}
            onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, instructions: e.target.value } : x)))}
          />
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setLinks([...links, { label: "", url: "", instructions: "" }])}>
        <PlusIcon className="size-4" /> Add link
      </Button>
    </div>
  )
}

export function NewOnboarding() {
  const router = useRouter()
  const [services, setServices] = useState<{ key: string; name: string; description: string }[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [links, setLinks] = useState<LinkRow[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    agent<{ services: typeof services }>("admin.services").then((d) => setServices(d.services), (e) => setError(errText(e)))
  }, [])

  async function submit(e: React.FormEvent<HTMLFormElement>, sendInvite: boolean) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const g = (k: string) => String(f.get(k) ?? "")
    setBusy(true)
    setError(null)
    try {
      const res = await agent<{ id: string; emailed: boolean; context_status: string | null }>("admin.create", {
        client: {
          email: g("email"),
          first_name: g("first_name"),
          last_name: g("last_name"),
          business_name: g("business_name"),
          phone: g("phone"),
          location_id: g("location_id"),
        },
        services: picked,
        known_info: g("known_info"),
        extra_questions: g("extra_questions"),
        notion_url: g("notion_url"),
        context_text: g("context_text"),
        links: links.filter((l) => l.label && l.url),
        send_invite: sendInvite,
      })
      const q = new URLSearchParams()
      q.set("emailed", res.emailed ? "1" : sendInvite ? "fail" : "0")
      router.push(`/admin/onboarding/${res.id}?${q}`)
    } catch (err) {
      setError(errText(err))
      setBusy(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
        submit(e, submitter?.value !== "draft")
      }}
    >
      <Link href="/admin/onboarding" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
        <ArrowLeftIcon className="size-4" /> All onboardings
      </Link>
      <Card>
        <CardHeader>
          <CardTitle>New client onboarding</CardTitle>
          <CardDescription>Fill this in after the sales call. The assistant uses all of it so it doesn&apos;t ask for things we already have.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="grid gap-1.5"><Label htmlFor="first_name">First name</Label><Input id="first_name" name="first_name" required /></div>
          <div className="grid gap-1.5"><Label htmlFor="last_name">Last name</Label><Input id="last_name" name="last_name" /></div>
          <div className="grid gap-1.5"><Label htmlFor="email">Email (invite goes here)</Label><Input id="email" name="email" type="email" required /></div>
          <div className="grid gap-1.5"><Label htmlFor="phone">Phone</Label><Input id="phone" name="phone" type="tel" /></div>
          <div className="grid gap-1.5"><Label htmlFor="business_name">Business name</Label><Input id="business_name" name="business_name" required /></div>
          <div className="grid gap-1.5"><Label htmlFor="location_id">CRM location ID (optional)</Label><Input id="location_id" name="location_id" /></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>What they purchased</CardTitle>
          <CardDescription>Each service adds its own questions from Playbooks.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-2">
          {services.map((s) => (
            <label key={s.key} className="hover:bg-muted/50 flex cursor-pointer items-start gap-3 rounded-lg border p-3">
              <input
                type="checkbox"
                className="mt-1 size-4"
                checked={picked.includes(s.key)}
                onChange={(e) => setPicked(e.target.checked ? [...picked, s.key] : picked.filter((k) => k !== s.key))}
              />
              <span>
                <span className="font-medium">{s.name}</span>
                {s.description && <span className="text-muted-foreground block text-xs">{s.description}</span>}
              </span>
            </label>
          ))}
          {!services.length && <p className="text-muted-foreground text-sm">Loading services…</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>What we already know</CardTitle>
          <CardDescription>Anything they told us on the call. The assistant won&apos;t ask for these again.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="notion_url">Notion meeting link (call notes and transcript)</Label>
            <Input id="notion_url" name="notion_url" placeholder="https://www.notion.so/…" />
            <p className="text-muted-foreground text-xs">We pull the notes and full transcript from this page before the chat starts.</p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="known_info">Details we already have</Label>
            <textarea id="known_info" name="known_info" className={textarea} placeholder={"Serves Ventura and Oxnard\nDomain is on GoDaddy\nWants calls answered as \"Thanks for calling Bear GC\""} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="extra_questions">Anything else to ask this client</Label>
            <textarea id="extra_questions" name="extra_questions" className={textarea} placeholder="Ask for their EIN for text message verification" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="context_text">Or paste notes (optional)</Label>
            <textarea id="context_text" name="context_text" className={textarea} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Links to send</CardTitle>
          <CardDescription>The assistant can only send these links, such as your Merchynt access link or a CRM login link.</CardDescription>
        </CardHeader>
        <CardContent>
          <LinksEditor links={links} setLinks={setLinks} />
        </CardContent>
      </Card>

      {error && <p className="text-destructive text-sm">{error}</p>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" value="send" disabled={busy}>{busy ? "Working…" : "Create and email the client"}</Button>
        <Button type="submit" value="draft" variant="outline" disabled={busy}>Create without emailing</Button>
      </div>
    </form>
  )
}

// ---------------- detail ----------------

type Detail = {
  session: {
    id: string
    status: string
    url: string
    known_info: string
    extra_questions: string
    links: { key: string; label: string; url: string; instructions?: string }[]
    notion_url: string | null
    context_status: string | null
    context_text: string | null
    summary: string | null
    created_at: string
    invited_at: string | null
    started_at: string | null
    completed_at: string | null
  }
  client: { email: string; first_name: string | null; last_name: string | null; business_name: string | null; phone: string | null }
  services: { key: string; name: string }[]
  checklist: { key: string; label: string; required?: boolean; answer: { value: string; source: string } | null }[]
  extra_answers: { key: string; label: string; value: string; source: string }[]
  credentials: { id: string; key: string; label: string; username: string | null; created_at: string }[]
  uploads: { key: string; path: string; name: string; size: number; created_at: string }[]
  messages: { id: number; role: string; content: string; created_at: string }[]
}

function Reveal({ sessionId, credId }: { sessionId: string; credId: string }) {
  const [value, setValue] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (value !== null) return <code className="bg-muted rounded px-2 py-1 text-xs">{value || "(empty)"}</code>
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          const r = await agent<{ secret: string }>("admin.session.reveal", { id: sessionId, credential_id: credId })
          setValue(r.secret)
        } finally {
          setBusy(false)
        }
      }}
    >
      <EyeIcon className="size-4" /> Reveal
    </Button>
  )
}

function DownloadFile({ sessionId, path }: { sessionId: string; path: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="flex items-center gap-2">
      {error && <span className="text-destructive text-xs">{error}</span>}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setError(null)
          try {
            const { url } = await agent<{ url: string }>("admin.session.file", { id: sessionId, path })
            window.location.href = url
          } catch (e) {
            setError(errText(e))
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy ? "Getting file…" : "Download"}
      </Button>
    </div>
  )
}

export function OnboardingDetail({ id, emailed }: { id: string; emailed?: string }) {
  const [d, setD] = useState<Detail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(
    emailed === "1"
      ? "Invite email sent."
      : emailed === "fail"
        ? "The onboarding was created, but the invite email didn't send. Use Resend invite or copy the link."
        : null,
  )

  const router = useRouter()
  const load = useCallback(() => agent<Detail>("admin.session.get", { id }).then(setD, (e) => setError(errText(e))), [id])
  useEffect(() => {
    load()
  }, [load])

  if (error) return <p className="text-destructive text-sm">{error}</p>
  if (!d) return <p className="text-muted-foreground text-sm">Loading…</p>
  const s = d.session
  const answered = d.checklist.filter((c) => c.answer).length

  return (
    <div className="flex flex-col gap-6">
      <Link href="/admin/onboarding" className="text-muted-foreground inline-flex items-center gap-1 text-sm">
        <ArrowLeftIcon className="size-4" /> All onboardings
      </Link>
      {note && <p className="text-sm text-green-700">{note}</p>}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">{d.client.business_name || d.client.email} {statusBadge(s.status)}</CardTitle>
              <CardDescription>
                {[d.client.first_name, d.client.last_name].filter(Boolean).join(" ")} · {d.client.email}
                {d.client.phone ? ` · ${d.client.phone}` : ""}
              </CardDescription>
              <CardDescription>Services: {d.services.map((x) => x.name).join(", ") || "none"}</CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(s.url).then(() => setNote("Link copied."))}>
                <CopyIcon className="size-4" /> Copy client link
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    const r = await agent<{ emailed: boolean }>("admin.session.resend", { id })
                    setNote(r.emailed ? "Invite email sent." : "The email didn't send. Copy the link instead.")
                  } catch (e) {
                    setNote(errText(e))
                  }
                }}
              >
                Resend invite
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive"
                onClick={async () => {
                  if (!window.confirm("Delete this onboarding? This removes the chat, answers, uploaded files and saved logins. The client's portal account stays.")) return
                  try {
                    await agent("admin.session.delete", { id })
                    router.push("/admin/onboarding")
                  } catch (e) {
                    setNote(errText(e))
                  }
                }}
              >
                <Trash2Icon className="size-4" /> Delete
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="text-muted-foreground grid gap-1 text-xs md:grid-cols-4">
          <div>Created: {when(s.created_at)}</div>
          <div>Emailed: {when(s.invited_at)}</div>
          <div>Started: {when(s.started_at)}</div>
          <div>Completed: {when(s.completed_at)}</div>
        </CardContent>
      </Card>

      {s.summary && (
        <Card>
          <CardHeader><CardTitle>Summary from the assistant</CardTitle></CardHeader>
          <CardContent className="whitespace-pre-wrap text-sm">{s.summary}</CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Collected information</CardTitle>
          <CardDescription>{answered} of {d.checklist.length} checklist items answered.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableBody>
              {d.checklist.map((c) => (
                <TableRow key={c.key}>
                  <TableCell className="w-1/3 align-top text-sm">{c.label}{c.required ? "" : <span className="text-muted-foreground"> (optional)</span>}</TableCell>
                  <TableCell className="whitespace-pre-wrap align-top text-sm">
                    {c.answer ? c.answer.value : <span className="text-muted-foreground">Not yet</span>}
                    {c.answer?.source === "context" && <Badge variant="outline" className="ml-2">from call notes</Badge>}
                  </TableCell>
                </TableRow>
              ))}
              {d.extra_answers.map((a) => (
                <TableRow key={a.key}>
                  <TableCell className="w-1/3 align-top text-sm">{a.label}</TableCell>
                  <TableCell className="whitespace-pre-wrap align-top text-sm">{a.value}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Logins in the locked box</CardTitle>
          <CardDescription>Encrypted in Supabase Vault. Every reveal is logged.</CardDescription>
        </CardHeader>
        <CardContent>
          {!d.credentials.length && <p className="text-muted-foreground text-sm">None yet.</p>}
          {d.credentials.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 border-b py-2 last:border-0">
              <div className="text-sm">
                <div className="font-medium">{c.label}</div>
                <div className="text-muted-foreground text-xs">{c.username ? `Username: ${c.username}` : "No username given"}</div>
              </div>
              <Reveal sessionId={id} credId={c.id} />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Uploaded files</CardTitle>
          <CardDescription>Private. Download links expire after 5 minutes.</CardDescription>
        </CardHeader>
        <CardContent>
          {!d.uploads?.length && <p className="text-muted-foreground text-sm">None yet.</p>}
          {d.uploads?.map((f) => (
            <div key={f.path} className="flex flex-wrap items-center justify-between gap-3 border-b py-2 last:border-0">
              <div className="min-w-0 text-sm">
                <div className="truncate font-medium">{f.name}</div>
                <div className="text-muted-foreground text-xs">
                  {d.checklist.find((c) => c.key === f.key)?.label || d.extra_answers.find((a) => a.key === f.key)?.label || f.key}
                  {f.size ? ` · ${f.size >= 1048576 ? `${(f.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(f.size / 1024))} KB`}` : ""}
                </div>
              </div>
              <DownloadFile sessionId={id} path={f.path} />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Call notes from Notion</CardTitle>
          <CardDescription>{s.notion_url ? s.context_status || "Not loaded yet." : "No Notion link added."}</CardDescription>
        </CardHeader>
        {s.notion_url && (
          <CardContent className="flex flex-col gap-3">
            <a href={s.notion_url} target="_blank" rel="noopener noreferrer" className="text-sm underline">{s.notion_url}</a>
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              onClick={async () => {
                try {
                  const r = await agent<{ context_status: string }>("admin.session.refresh_context", { id })
                  setNote(r.context_status)
                  load()
                } catch (e) {
                  setNote(errText(e))
                }
              }}
            >
              Reload from Notion
            </Button>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader><CardTitle>Chat</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-2">
          {!d.messages.length && <p className="text-muted-foreground text-sm">The client hasn&apos;t started yet.</p>}
          {d.messages.map((m) => (
            <div key={m.id} className="text-sm">
              <span className="text-muted-foreground mr-2 text-xs uppercase">{m.role === "assistant" ? "Assistant" : m.role === "user" ? "Client" : "Event"}</span>
              <span className="whitespace-pre-wrap">{m.content}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}

// ---------------- playbooks ----------------

type Item = { key: string; label: string; how_to: string; required: boolean; sensitive?: boolean; upload?: boolean }
type Book = { key: string; name: string; kind: "base" | "service"; description: string; instructions: string; checklist: Item[]; sort: number; active: boolean; updated_at?: string }

function BookEditor({ book, onSaved }: { book: Book; onSaved: () => void }) {
  const [b, setB] = useState<Book>(book)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const isNew = !book.updated_at
  const set = (patch: Partial<Book>) => setB({ ...b, ...patch })
  const setItem = (i: number, patch: Partial<Item>) => set({ checklist: b.checklist.map((x, j) => (j === i ? { ...x, ...patch } : x)) })

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>{b.name || "New service"}</CardTitle>
            <CardDescription>{b.kind === "base" ? "Applies to every client" : `Service key: ${b.key || "—"}`}</CardDescription>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={b.active} onChange={(e) => set({ active: e.target.checked })} /> Active
          </label>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div className="grid gap-1.5"><Label>Name</Label><Input value={b.name} onChange={(e) => set({ name: e.target.value })} /></div>
          <div className="grid gap-1.5">
            <Label>Key (short, no spaces)</Label>
            <Input value={b.key} disabled={!isNew} onChange={(e) => set({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} />
          </div>
          <div className="grid gap-1.5"><Label>Description</Label><Input value={b.description} onChange={(e) => set({ description: e.target.value })} /></div>
        </div>
        <div className="grid gap-1.5">
          <Label>Instructions for the assistant</Label>
          <textarea className={`${textarea} min-h-40 font-mono text-xs`} value={b.instructions} onChange={(e) => set({ instructions: e.target.value })} />
        </div>
        <div className="flex flex-col gap-2">
          <Label>Checklist (what must be collected)</Label>
          {b.checklist.map((it, i) => (
            <div key={i} className="grid gap-2 rounded-lg border p-3 md:grid-cols-[1.6fr_1.4fr_auto_auto_auto]">
              <Input placeholder="What to collect" value={it.label} onChange={(e) => setItem(i, { label: e.target.value })} />
              <Input placeholder="How to find it / where (optional)" value={it.how_to} onChange={(e) => setItem(i, { how_to: e.target.value })} />
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" className="size-4" checked={it.required} onChange={(e) => setItem(i, { required: e.target.checked })} /> Required
              </label>
              <label className="flex items-center gap-2 text-xs" title="The assistant asks the client to upload a file for this item">
                <input type="checkbox" className="size-4" checked={!!it.upload} onChange={(e) => setItem(i, { upload: e.target.checked })} /> File upload
              </label>
              <Button type="button" variant="ghost" size="icon" aria-label="Remove item" onClick={() => set({ checklist: b.checklist.filter((_, j) => j !== i) })}>
                <Trash2Icon className="size-4" />
              </Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => set({ checklist: [...b.checklist, { key: "", label: "", how_to: "", required: true }] })}>
            <PlusIcon className="size-4" /> Add item
          </Button>
        </div>
        <div className="flex items-center gap-3">
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setMsg(null)
              try {
                await agent("admin.playbook.save", { playbook: b })
                setMsg("Saved. New chats use this right away.")
                onSaved()
              } catch (e) {
                setMsg(errText(e))
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy ? "Saving…" : "Save"}
          </Button>
          {msg && <span className="text-muted-foreground text-sm">{msg}</span>}
        </div>
      </CardContent>
    </Card>
  )
}

export function PlaybookEditor() {
  const [books, setBooks] = useState<Book[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const load = useCallback(
    () =>
      agent<{ playbooks: Book[] }>("admin.playbooks").then(
        (d) => setBooks(d.playbooks.map((p) => ({ ...p, checklist: p.checklist.map((i) => ({ ...i, how_to: i.how_to ?? "", required: i.required !== false })) }))),
        (e) => setError(errText(e)),
      ),
    [],
  )
  useEffect(() => {
    load()
  }, [load])

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Playbooks</CardTitle>
              <CardDescription>
                How you train the assistant. The base instructions apply to everyone, and each service adds its own instructions and checklist. Changes apply to the next message in every open chat. Each save keeps the previous version.
              </CardDescription>
            </div>
            <Button variant="outline" onClick={() => setAdding(true)} disabled={adding}><PlusIcon className="size-4" /> Add service</Button>
          </div>
        </CardHeader>
      </Card>
      {error && <p className="text-destructive text-sm">{error}</p>}
      {adding && (
        <BookEditor
          book={{ key: "", name: "", kind: "service", description: "", instructions: "", checklist: [], sort: 100, active: true }}
          onSaved={() => {
            setAdding(false)
            load()
          }}
        />
      )}
      {books?.map((b) => <BookEditor key={`${b.key}-${b.updated_at}`} book={b} onSaved={load} />)}
    </div>
  )
}
