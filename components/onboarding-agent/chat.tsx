"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { CheckCircle2Icon, ExternalLinkIcon, LockIcon, SendIcon } from "lucide-react"
import { agent, AgentError, type ChatMessage, type ChatState, type Widget } from "@/lib/onboarding-agent/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

function Bubble({ m }: { m: ChatMessage }) {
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
        {m.content}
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

export function OnboardingChat({ invite }: { invite: string | null }) {
  const [state, setState] = useState<ChatState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState("")
  const bottom = useRef<HTMLDivElement>(null)
  const started = useRef(false)

  const run = useCallback(async (fn: () => Promise<ChatState>) => {
    setBusy(true)
    setError(null)
    try {
      setState(await fn())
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
      if (!s.messages.length && s.status !== "completed") return agent<ChatState>("client.start")
      return s
    })
  }, [invite, run])

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" })
  }, [state?.messages.length, busy])

  const done = state?.status === "completed"
  const last = state?.messages[state.messages.length - 1]
  const openWidgets = !done && last?.role === "assistant" ? last.widgets.filter((w) => w.type !== "complete") : []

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
          {state?.messages.map((m) => <Bubble key={m.id} m={m} />)}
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
            setState((s) => (s ? { ...s, messages: [...s.messages, { id: -Date.now(), role: "user", content: message, widgets: [] }] } : s))
            run(() => agent<ChatState>("client.send", { message }))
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
