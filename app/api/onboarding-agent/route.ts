// Same-origin proxy to the Supabase `onboarding-agent` Edge Function.
// Adds the signed-in user's access token on the server; the function checks it and the user's role.
import { createClient } from '@/lib/supabase/server'

const FUNCTION_URL = 'https://rtlhldhumcmzgbvkqmnm.supabase.co/functions/v1/onboarding-agent'

export async function POST(request: Request) {
  const body = await request.text()
  if (body.length > 200_000) return Response.json({ error: 'Request too large.' }, { status: 413 })

  const supabase = await createClient()
  const { data: { session } } = await supabase.auth.getSession()
  const origin = new URL(request.url).origin

  try {
    const res = await fetch(FUNCTION_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-portal-origin': origin,
        ...(session?.access_token ? { 'x-portal-auth': `Bearer ${session.access_token}` } : {}),
      },
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(120_000),
    })
    return new Response(await res.text(), {
      status: res.status,
      headers: { 'Content-Type': res.headers.get('Content-Type') || 'application/json', 'Cache-Control': 'no-store' },
    })
  } catch (err) {
    console.error('onboarding-agent proxy failed', err)
    return Response.json({ error: 'The onboarding service is temporarily unavailable. Please try again.' }, { status: 502 })
  }
}
