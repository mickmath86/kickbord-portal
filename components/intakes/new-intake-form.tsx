"use client"

import { useActionState, useState } from "react"
import { createIntake, type CreateState } from "@/app/admin/intakes/actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

function Choice({
  type,
  name,
  value,
  checked,
  onChange,
  title,
  body,
  disabled,
}: {
  type: "checkbox" | "radio"
  name: string
  value?: string
  checked: boolean
  onChange: (v: boolean) => void
  title: string
  body: string
  disabled?: boolean
}) {
  return (
    <label
      className={`flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors has-[:checked]:border-primary has-[:checked]:bg-primary/5 ${disabled ? "pointer-events-none opacity-50" : ""}`}
    >
      <input
        type={type}
        name={name}
        value={value ?? "1"}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-primary mt-0.5 size-4 shrink-0"
      />
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="text-muted-foreground block text-sm">{body}</span>
      </span>
    </label>
  )
}

export function NewIntakeForm() {
  const [state, action, pending] = useActionState<CreateState, FormData>(createIntake, undefined)
  const [plan, setPlan] = useState<"" | "grow" | "expand">("")
  const [ai, setAi] = useState(false)
  const [lsa, setLsa] = useState(false)
  const [gbp, setGbp] = useState<"" | "existing" | "new">("")

  return (
    <form action={action} className="grid max-w-3xl gap-8">
      <section className="grid gap-4">
        <h2 className="font-semibold">Client</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="first_name">First name</Label>
            <Input id="first_name" name="first_name" required autoComplete="off" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="last_name">Last name</Label>
            <Input id="last_name" name="last_name" required autoComplete="off" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" required autoComplete="off" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="phone">Mobile phone</Label>
            <Input id="phone" name="phone" type="tel" required autoComplete="off" />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="company_name">Business name (optional)</Label>
            <Input id="company_name" name="company_name" autoComplete="off" />
          </div>
        </div>
      </section>

      <section className="grid gap-3">
        <h2 className="font-semibold">What they bought</h2>
        <input type="hidden" name="plan" value={plan} />
        <Choice
          type="checkbox"
          name="_grow"
          checked={plan === "grow"}
          onChange={(v) => {
            setPlan(v ? "grow" : "")
            if (v) setAi(false)
          }}
          title="Kickbord Grow"
          body="Google Business Profile management (Paige)."
        />
        <Choice
          type="checkbox"
          name="_expand"
          checked={plan === "expand"}
          onChange={(v) => {
            setPlan(v ? "expand" : "")
            if (!v) setAi(false)
          }}
          title="Kickbord Expand"
          body="Everything in Grow, plus website management and hosting."
        />
        {plan === "expand" && (
          <div className="ml-7">
            <Choice
              type="checkbox"
              name="ai_receptionist"
              checked={ai}
              onChange={setAi}
              title="AI receptionist included"
              body="Adds the receptionist questions (voice, name, area code, when it answers)."
            />
          </div>
        )}
        <Choice
          type="checkbox"
          name="lsa"
          checked={lsa}
          onChange={setLsa}
          title="Google Local Services Ads (free add-on)"
          body="Adds the license, insurance and background-check questions."
        />
      </section>

      {plan && (
        <section className="grid gap-3">
          <h2 className="font-semibold">Google Business Profile</h2>
          <input type="hidden" name="gbp_mode" value={gbp} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Choice
              type="radio"
              name="_gbp"
              value="existing"
              checked={gbp === "existing"}
              onChange={() => setGbp("existing")}
              title="They already have one"
              body="The form walks them through adding Kickbord as a manager."
            />
            <Choice
              type="radio"
              name="_gbp"
              value="new"
              checked={gbp === "new"}
              onChange={() => setGbp("new")}
              title="We create a new one"
              body="We build it under a Kickbord email, make them an owner, and they finish Google's verification."
            />
          </div>
        </section>
      )}

      {plan === "expand" && (
        <section className="grid gap-1.5">
          <Label htmlFor="demo_url">Demo website link (optional)</Label>
          <Input id="demo_url" name="demo_url" type="url" placeholder="https://..." autoComplete="off" />
          <p className="text-muted-foreground text-sm">The client sees a small preview and can tell us what to change.</p>
        </section>
      )}

      <section className="grid gap-1.5">
        <Label htmlFor="notes">Internal notes (optional)</Label>
        <textarea
          id="notes"
          name="notes"
          rows={3}
          className="border-input bg-background rounded-md border px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </section>

      {state?.error && <p className="text-destructive text-sm">{state.error}</p>}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Sending..." : "Send onboarding email"}
        </Button>
        <p className="text-muted-foreground text-sm">Your CRM emails the client a link to their form.</p>
      </div>
    </form>
  )
}
