"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { CheckCircle2Icon, ExternalLinkIcon, FileIcon, LockIcon, PaperclipIcon, SendIcon, XIcon } from "lucide-react"
import { agent, AgentError, type ChatMessage, type ChatState, type FormField, type Widget } from "@/lib/onboarding-agent/api"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

const fieldClass =
  "border-input bg-background focus-visible:ring-ring/50 w-full rounded-md border px-3 py-2 text-[15px] outline-none focus-visible:ring-[3px]"

// Reveals new assistant text a few characters at a time so replies read like they are being typed.
function useTyped(text: string, animate: boolean, onDone: () => void) {
  const [n, setN] = useState(animate ? 0 : text.length)
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  }, [onDone])
  useEffect(() => {
    if (!animate) return
    const step = Math.max(2, Math.ceil(text.length / 90)) // finishes in about 1.5 seconds even for long replies
    const t = setInterval(() => {
      setN((k) => {
        const next = Math.min(text.length, k + step)
        if (next >= text.length) {
          clearInterval(t)
          setTimeout(() => done.current(), 0)
        }
        return next
      })
    }, 16)
    return () => clearInterval(t)
  }, [text, animate])
  return text.slice(0, n)
}

function Bubble({ m, animate = false, onTyped }: { m: ChatMessage; animate?: boolean; onTyped?: () => void }) {
  const shown = useTyped(m.content, animate && m.role === "assistant", onTyped ?? (() => {}))
  if (m.role === "event") {
    return <div className="text-muted-foreground mx-auto max-w-md text-center text-xs">{m.content}</div>
  }
  const mine = m.role === "user"
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed ${
          mine ? "bg-primary text-primary-foreground rounded-br-md" : "bg-card border rounded-bl-md"
        }`}
      >
        {m.role === "assistant" ? shown : m.content}
      </div>
    </div>
  )
}

function CredentialBox({ w, busy, onSave, onSkip }: { w: Extract<Widget, { type: "credential" }>; busy: boolean; onSave: (u: string, p: string) => void; onSkip: () => void }) {
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  return (
    <form
      className="bg-card mx-auto flex w-full max-w-md flex-col gap-3 rounded-xl border p-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (password) onSave(username, password)
      }}
    >
      <div className="flex items-center gap-2 font-medium">
        <LockIcon className="size-4" /> {w.label}
      </div>
      <p className="text-muted-foreground text-xs">
        This box is locked. Your password is encrypted and only the Kickbord team can see it. The assistant never sees it.
      </p>
      {w.ask_username && (
        <Input placeholder={`${w.service || "Account"} username or email`} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
      )}
      <Input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
      <div className="flex gap-2">
        <Button type="submit" disabled={busy || !password}>Save securely</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onSkip}>Skip for now</Button>
      </div>
    </form>
  )
}

function LinkBox({ w, busy, onDone, onSkip }: { w: Extract<Widget, { type: "link" }>; busy: boolean; onDone: () => void; onSkip: () => void }) {
  return (
    <div className="bg-card mx-auto flex w-full max-w-md flex-col gap-3 rounded-xl border p-4">
      <div className="font-medium">{w.label}</div>
      {w.instructions && <p className="text-muted-foreground text-sm">{w.instructions}</p>}
      <a href={w.url} target="_blank" rel="noopener noreferrer" className="inline-flex">
        <Button type="button" variant="outline" className="w-full">
          Open link <ExternalLinkIcon className="size-4" />
        </Button>
      </a>
      <div className="flex gap-2">
        <Button type="button" disabled={busy} onClick={onDone}>I&apos;ve done this</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onSkip}>Skip for now</Button>
      </div>
    </div>
  )
}

function FieldInput({ f, value, onChange }: { f: FormField; value: string; onChange: (v: string) => void }) {
  const id = `f-${f.key}`
  const common = { id, value, required: f.required, "aria-describedby": f.help ? `${id}-help` : undefined }
  if (f.input === "textarea") return <textarea {...common} className={`${fieldClass} min-h-20`} onChange={(e) => onChange(e.target.value)} />
  if (f.input === "select" || f.input === "yesno") {
    const options = f.input === "yesno" ? ["Yes", "No"] : f.options
    return (
      <select {...common} className={fieldClass} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose one</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    )
  }
  const type = f.input === "email" ? "email" : f.input === "tel" ? "tel" : f.input === "url" ? "text" : "text"
  return <Input {...common} type={type} inputMode={f.input === "tel" ? "tel" : f.input === "url" ? "url" : undefined} onChange={(e) => onChange(e.target.value)} />
}

function FormBox({ w, busy, onSubmit, onSkip }: { w: Extract<Widget, { type: "form" }>; busy: boolean; onSubmit: (v: Record<string, string>) => void; onSkip: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(w.fields.map((f) => [f.key, f.value || ""])))
  const changed = w.confirm && w.fields.some((f) => (values[f.key] ?? "") !== (f.value || ""))
  return (
    <form
      className="bg-card mx-auto flex w-full max-w-md flex-col gap-3 rounded-xl border p-4"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit(values)
      }}
    >
      {w.title && <div className="font-medium">{w.title}</div>}
      {w.confirm && <p className="text-muted-foreground text-xs">Here&apos;s what we have on file. Fix anything that&apos;s wrong, then confirm.</p>}
      {w.fields.map((f) => (
        <div key={f.key} className="flex flex-col gap-1.5">
          <label htmlFor={`f-${f.key}`} className="text-sm font-medium">
            {f.label}
            {!f.required && <span className="text-muted-foreground font-normal"> (optional)</span>}
          </label>
          <FieldInput f={f} value={values[f.key] ?? ""} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} />
          {f.help && <p id={`f-${f.key}-help`} className="text-muted-foreground text-xs">{f.help}</p>}
        </div>
      ))}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>{w.confirm ? (changed ? "Save changes" : "Looks right") : "Submit"}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onSkip}>Skip for now</Button>
      </div>
    </form>
  )
}

const ACCEPT: Record<string, string> = {
  spreadsheet: ".csv,.xlsx,.xls",
  document: ".pdf,.docx,.doc,.csv,.xlsx,.xls,.txt",
  image: ".png,.jpg,.jpeg,.webp,.heic,.svg,.pdf,image/*",
  any: ".csv,.xlsx,.xls,.pdf,.docx,.doc,.txt,.png,.jpg,.jpeg,.webp,.heic,.svg,image/*",
}
const MIME: Record<string, string> = {
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  txt: "text/plain",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  heic: "image/heic",
  svg: "image/svg+xml",
}
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

function UploadBox({ w, busy, onDone, onSkip }: { w: Extract<Widget, { type: "upload" }>; busy: boolean; onDone: () => void; onSkip: (reason?: string) => void }) {
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const upload = async () => {
    if (!files.length) return
    setError(null)
    const supabase = createClient()
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i]
        setProgress(`Uploading ${i + 1} of ${files.length}…`)
        const t = await agent<{ bucket: string; path: string; token: string }>("client.upload_url", { key: w.key, name: f.name, size: f.size })
        const ext = (f.name.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || ""
        const { error: upErr } = await supabase.storage.from(t.bucket).uploadToSignedUrl(t.path, t.token, f, { contentType: MIME[ext] || f.type || undefined })
        if (upErr) throw new AgentError(`${f.name} didn't upload. Please try again.`, 500)
      }
      setProgress(null)
      onDone()
    } catch (e) {
      setProgress(null)
      setError(e instanceof AgentError ? e.message : "The upload didn't go through. Please try again.")
    }
  }

  return (
    <div className="bg-card mx-auto flex w-full max-w-md flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-center gap-2 font-medium">
        <PaperclipIcon className="size-4" /> {w.label}
      </div>
      {w.help && <p className="text-muted-foreground whitespace-pre-wrap text-sm">{w.help}</p>}
      <input
        ref={input}
        type="file"
        className="sr-only"
        accept={ACCEPT[w.file_types] ?? ACCEPT.any}
        multiple={w.multiple}
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? [])
          setFiles((prev) => (w.multiple ? [...prev, ...picked].slice(0, 20) : picked.slice(0, 1)))
          e.target.value = ""
        }}
      />
      <Button type="button" variant="outline" disabled={busy || !!progress} onClick={() => input.current?.click()}>
        {files.length ? (w.multiple ? "Add more files" : "Choose a different file") : w.multiple ? "Choose files" : "Choose a file"}
      </Button>
      {files.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm">
              <FileIcon className="text-muted-foreground size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-muted-foreground text-xs">{kb(f.size)}</span>
              <button type="button" aria-label={`Remove ${f.name}`} className="text-muted-foreground hover:text-foreground" onClick={() => setFiles((s) => s.filter((_, j) => j !== i))}>
                <XIcon className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground text-xs">Up to 15 MB per file. Only the Kickbord team can see your files.</p>
      {error && <p className="text-destructive text-sm">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={busy || !!progress || !files.length} onClick={upload}>{progress ?? "Upload"}</Button>
        <Button type="button" variant="ghost" disabled={busy || !!progress} onClick={() => onSkip()}>Skip for now</Button>
        <Button type="button" variant="ghost" disabled={busy || !!progress} onClick={() => onSkip(`I don't have ${w.label.toLowerCase()}.`)}>I don&apos;t have this</Button>
      </div>
    </div>
  )
}

export function OnboardingChat({ invite }: { invite: string | null }) {
  const [state, setState] = useState<ChatState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState("")
  const bottom = useRef<HTMLDivElement>(null)
  const started = useRef(false)
  const seen = useRef<Set<number> | null>(null)
  const [typing, setTyping] = useState<number | null>(null)

  const run = useCallback(async (fn: () => Promise<ChatState>) => {
    setBusy(true)
    setError(null)
    try {
      const next = await fn()
      // Animate only assistant replies that arrived just now (not the history shown on page load).
      if (seen.current) {
        const fresh = next.messages.filter((m) => m.role === "assistant" && !seen.current!.has(m.id))
        if (fresh.length) setTyping(fresh[fresh.length - 1].id)
      }
      seen.current = new Set(next.messages.map((m) => m.id))
      setState(next)
    } catch (e) {
      setError(e instanceof AgentError ? e.message : "Something went wrong. Please try again.")
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (started.current) return
    started.current = true
    run(async () => {
      if (invite) {
        await agent("client.claim", { token: invite })
        window.history.replaceState(null, "", "/onboarding/chat")
      }
      const s = await agent<ChatState>("client.state")
      if (!s.messages.length && s.status !== "completed") {
        seen.current = new Set() // so the greeting types out
        return agent<ChatState>("client.start")
      }
      return s
    })
  }, [invite, run])

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" })
  }, [state?.messages.length, busy, typing])

  // Keep the newest text in view while it types out.
  useEffect(() => {
    if (typing === null) return
    const t = setInterval(() => bottom.current?.scrollIntoView({ block: "end" }), 250)
    return () => clearInterval(t)
  }, [typing])

  const done = state?.status === "completed"
  const last = state?.messages[state.messages.length - 1]
  const openWidgets = !done && last?.role === "assistant" && typing !== last.id ? last.widgets.filter((w) => w.type !== "complete") : []
  const sendUser = (content: string, fn: () => Promise<ChatState>) => {
    setState((s) => (s ? { ...s, messages: [...s.messages, { id: -Date.now(), role: "user", content, widgets: [] }] } : s))
    run(fn)
  }

  if (done) {
    return (
      <div className="flex min-h-svh items-center justify-center bg-muted p-6">
        <div className="bg-card flex max-w-md flex-col items-center gap-4 rounded-2xl border p-8 text-center">
          <CheckCircle2Icon className="size-12 text-green-600" />
          <h1 className="font-display text-3xl">Thanks for completing your onboarding</h1>
          <p className="text-muted-foreground">
            {state?.first_name ? `${state.first_name}, we` : "We"} have everything we need to get started. The Kickbord team will take it from here and reach out if anything else comes up.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-svh flex-col bg-muted">
      <header className="bg-background border-b px-4 py-3">
        <div className="mx-auto flex max-w-2xl items-center justify-between">
          <div>
            <div className="font-semibold">Kickbord setup</div>
            <div className="text-muted-foreground text-xs">{state?.business_name || "Getting you set up"}</div>
          </div>
          <div className="text-muted-foreground text-xs">You can leave and come back any time</div>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-6">
        <div className="mx-auto flex max-w-2xl flex-col gap-3">
          {state?.messages.map((m) => (
            <Bubble key={m.id} m={m} animate={m.id === typing} onTyped={() => setTyping((t) => (t === m.id ? null : t))} />
          ))}
          {openWidgets.map((w) =>
            w.type === "credential" ? (
              <CredentialBox
                key={`c-${w.key}`}
                w={w}
                busy={busy}
                onSave={(username, secret) => run(() => agent<ChatState>("client.credential", { key: w.key, username, secret }))}
                onSkip={() => run(() => agent<ChatState>("client.credential", { key: w.key, skip: true }))}
              />
            ) : w.type === "link" ? (
              <LinkBox
                key={`l-${w.key}`}
                w={w}
                busy={busy}
                onDone={() => run(() => agent<ChatState>("client.link", { key: w.key, done: true }))}
                onSkip={() => run(() => agent<ChatState>("client.link", { key: w.key, done: false }))}
              />
            ) : w.type === "form" ? (
              <FormBox
                key={`f-${last!.id}-${w.id}`}
                w={w}
                busy={busy}
                onSubmit={(values) => run(() => agent<ChatState>("client.form", { form_id: w.id, values }))}
                onSkip={() => run(() => agent<ChatState>("client.form", { form_id: w.id, skip: true }))}
              />
            ) : w.type === "upload" ? (
              <UploadBox
                key={`u-${last!.id}-${w.key}`}
                w={w}
                busy={busy}
                onDone={() => run(() => agent<ChatState>("client.upload_done", { key: w.key }))}
                onSkip={(reason) => run(() => agent<ChatState>("client.upload_done", { key: w.key, skip: true, reason }))}
              />
            ) : null,
          )}
          {busy && (
            <div className="flex justify-start">
              <div className="bg-card text-muted-foreground rounded-2xl rounded-bl-md border px-4 py-2.5 text-sm">Typing…</div>
            </div>
          )}
          {error && <div className="text-destructive text-center text-sm">{error}</div>}
          <div ref={bottom} />
        </div>
      </main>

      <footer className="bg-background border-t px-4 py-3">
        <form
          className="mx-auto flex max-w-2xl gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const message = text.trim()
            if (!message || busy) return
            setText("")
            sendUser(message, () => agent<ChatState>("client.send", { message }))
          }}
        >
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type your answer…"
            disabled={!state}
            maxLength={4000}
            aria-label="Your answer"
          />
          <Button type="submit" disabled={busy || !text.trim()} aria-label="Send">
            <SendIcon className="size-4" />
          </Button>
        </form>
        <p className="text-muted-foreground mx-auto mt-1.5 max-w-2xl text-center text-[11px]">
          Please don&apos;t type passwords here. The assistant will show a locked box when it needs one.
        </p>
      </footer>
    </div>
  )
}
