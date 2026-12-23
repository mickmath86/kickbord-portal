"use client"

import { useState, useTransition } from "react"
import { CopyIcon, EyeIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { revealSecret } from "@/app/admin/intakes/actions"

export function CopyLink({ url }: { url: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        await navigator.clipboard.writeText(url)
        setDone(true)
        setTimeout(() => setDone(false), 1500)
      }}
    >
      <CopyIcon /> {done ? "Copied" : "Copy client link"}
    </Button>
  )
}

export function Reveal({ id, what, label }: { id: string; what: "domain" | "ein"; label: string }) {
  const [pending, start] = useTransition()
  const [val, setVal] = useState<{ username?: string; password?: string; ein?: string; error?: string } | null>(null)
  if (val && !val.error)
    return (
      <div className="bg-muted rounded-md p-3 font-mono text-sm">
        {what === "domain" ? (
          <>
            <div>Username: {val.username || "(not given)"}</div>
            <div>Password: {val.password}</div>
          </>
        ) : (
          <div>EIN: {val.ein}</div>
        )}
        <button type="button" className="text-muted-foreground mt-2 font-sans text-xs underline" onClick={() => setVal(null)}>
          Hide
        </button>
      </div>
    )
  return (
    <div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => start(async () => setVal(await revealSecret(id, what)))}
      >
        <EyeIcon /> {pending ? "Loading..." : label}
      </Button>
      {val?.error && <p className="text-destructive mt-1 text-sm">{val.error}</p>}
    </div>
  )
}
