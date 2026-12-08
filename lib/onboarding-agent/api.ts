export class AgentError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

export async function agent<T = Record<string, unknown>>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch('/api/onboarding-agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload }),
    })
  } catch {
    throw new AgentError('Network problem. Check your connection and try again.', 0)
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new AgentError(data?.error || 'Something went wrong. Please try again.', res.status)
  return data as T
}

export type Widget =
  | { type: 'credential'; key: string; label: string; service: string; ask_username: boolean }
  | { type: 'link'; key: string; label: string; url: string; instructions?: string }
  | { type: 'complete' }
  | { type: 'form'; id: string; title: string; confirm: boolean; fields: FormField[] }
  | { type: 'upload'; key: string; label: string; help: string; file_types: 'spreadsheet' | 'document' | 'image' | 'any'; multiple: boolean }

export type FormField = {
  key: string
  label: string
  input: 'text' | 'textarea' | 'email' | 'tel' | 'url' | 'select' | 'yesno'
  options: string[]
  value: string
  required: boolean
  help: string
}

export type ChatMessage = { id: number; role: 'user' | 'assistant' | 'event'; content: string; widgets: Widget[] }
export type ChatState = { status: string; first_name: string | null; business_name: string | null; messages: ChatMessage[] }

/** Only allow same-site paths as post-login destinations. */
export function safeNext(raw: string | null | undefined, fallback = '/dashboard') {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback
  return raw
}
