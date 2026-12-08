import Link from "next/link"
import { redirect } from "next/navigation"
import { connection } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { createAccount } from "./actions"
import { GoogleSignInButton } from "@/components/google-sign-in-button"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

export const instant = false

const FUNCTION_URL = "https://rtlhldhumcmzgbvkqmnm.supabase.co/functions/v1/onboarding-agent"

type Peek = { first_name: string | null; business_name: string | null; email_hint: string; claimed: boolean; status: string }

async function peek(token: string): Promise<{ ok: true; data: Peek } | { ok: false; error: string }> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return { ok: false, error: "This invite link isn't valid. Check the link in your email." }
  try {
    const res = await fetch(FUNCTION_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "invite.peek", token }),
      cache: "no-store",
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false, error: data?.error || "This invite link isn't working right now." }
    return { ok: true, data }
  } catch {
    return { ok: false, error: "We couldn't load your invite. Please try again in a minute." }
  }
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted p-6 md:p-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="self-center text-lg font-semibold tracking-tight">Kickbord</div>
        {children}
      </div>
    </div>
  )
}

export default async function WelcomePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams: Promise<{ error?: string; sent?: string }>
}) {
  await connection()
  const { token } = await params
  const { error, sent } = await searchParams
  const next = `/onboarding/chat?invite=${token}`

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (user) redirect(next)

  const invite = await peek(token)
  if (!invite.ok) {
    return (
      <Shell>
        <Card>
          <CardHeader className="text-center">
            <CardTitle className="text-xl">Invite not found</CardTitle>
            <CardDescription>{invite.error}</CardDescription>
          </CardHeader>
        </Card>
      </Shell>
    )
  }
  const { first_name, business_name, email_hint, claimed } = invite.data

  if (sent) {
    return (
      <Shell>
        <Card>
          <CardHeader className="text-center">
            <CardTitle className="text-xl">Check your email</CardTitle>
            <CardDescription>
              We sent you a link to confirm your email. Open it on this device and you&apos;ll come right back here to get started.
            </CardDescription>
          </CardHeader>
        </Card>
      </Shell>
    )
  }

  return (
    <Shell>
      <Card>
        <CardHeader className="text-center">
          <CardTitle className="text-xl">{first_name ? `Welcome, ${first_name}` : "Welcome to Kickbord"}</CardTitle>
          <CardDescription>
            {claimed
              ? "Log in with the account you created to pick up where you left off."
              : `Step 1: create your Kickbord account${business_name ? ` for ${business_name}` : ""}. Then our assistant will walk you through a few quick setup questions.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {error && <p className="text-destructive mb-4 text-center text-sm">{error}</p>}
          <FieldGroup>
            <Field>
              <GoogleSignInButton next={next} label={claimed ? "Log in with Google" : "Sign up with Google"} />
            </Field>
            {!claimed && (
              <>
                <FieldSeparator className="*:data-[slot=field-separator-content]:bg-card">Or use your email</FieldSeparator>
                <form className="flex flex-col gap-4">
                  <input type="hidden" name="token" value={token} />
                  <Field>
                    <FieldLabel htmlFor="email">Email</FieldLabel>
                    <Input id="email" name="email" type="email" autoComplete="email" required />
                    <FieldDescription>Use the email your invite was sent to ({email_hint}).</FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="password">Create a password</FieldLabel>
                    <Input id="password" name="password" type="password" minLength={8} autoComplete="new-password" required />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="confirm_password">Type it again</FieldLabel>
                    <Input id="confirm_password" name="confirm_password" type="password" minLength={8} autoComplete="new-password" required />
                  </Field>
                  <Button type="submit" formAction={createAccount}>Create account</Button>
                </form>
              </>
            )}
            <FieldDescription className="text-center">
              Already have an account? <Link href={`/login?next=${encodeURIComponent(next)}`}>Log in</Link>
            </FieldDescription>
          </FieldGroup>
        </CardContent>
      </Card>
    </Shell>
  )
}
