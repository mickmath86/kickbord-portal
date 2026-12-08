import { Suspense } from "react"
import { redirect } from "next/navigation"
import { connection } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { OnboardingChat } from "@/components/onboarding-agent/chat"

export const instant = false

async function Chat({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  await connection()
  const { invite } = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/login?next=${encodeURIComponent(`/onboarding/chat${invite ? `?invite=${invite}` : ""}`)}`)
  return <OnboardingChat invite={invite && /^[A-Za-z0-9_-]{20,64}$/.test(invite) ? invite : null} />
}

export default function OnboardingChatPage({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  return (
    <Suspense>
      <Chat searchParams={searchParams} />
    </Suspense>
  )
}
