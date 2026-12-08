// Kickbord onboarding agent.
// The portal (portal.kickbord.com) calls this through /api/onboarding-agent, passing the signed-in
// user's access token in `x-portal-auth`. This function checks that token itself (deploy with
// verify_jwt = false) and uses the service role for the ob_* tables, which browsers can't touch.
//
// Secrets (never in code): PERPLEXITY_API_KEY and NOTION_TOKEN as Edge Function secrets, or the
// Vault entries `perplexity_api_key` / `notion_api_key` (read with the onboarding_secret RPC).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const PORTAL_ORIGIN = 'https://portal.kickbord.com'
const INVITE_WEBHOOK =
  'https://services.leadconnectorhq.com/hooks/FJeizTc6Xn4BiUesMgHQ/webhook-trigger/4d88b126-1f53-4648-88dd-d07b81f33e05'
const PPLX_URL = 'https://api.perplexity.ai/v1/agent'
const DEFAULT_MODELS = ['anthropic/claude-sonnet-5-5', 'openai/gpt-5.6-terra']
const MAX_TOOL_ROUNDS = 6
const MAX_MESSAGE_CHARS = 4000
const MAX_CONTEXT_CHARS = 60_000
const MAX_SESSION_MESSAGES = 400
const UPLOAD_BUCKET = 'onboarding-uploads'
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024 // matches the bucket's file size limit
const FILE_TYPES: Record<string, string[]> = {
  spreadsheet: ['csv', 'xlsx', 'xls'],
  document: ['pdf', 'docx', 'doc', 'csv', 'xlsx', 'xls', 'txt'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'heic', 'svg', 'pdf'],
  any: ['csv', 'xlsx', 'xls', 'pdf', 'docx', 'doc', 'txt', 'png', 'jpg', 'jpeg', 'webp', 'heic', 'svg'],
}
const FIELD_INPUTS = ['text', 'textarea', 'email', 'tel', 'url', 'select', 'yesno'] as const

type Json = Record<string, unknown>
type Playbook = {
  id: string
  key: string
  name: string
  kind: 'base' | 'service'
  description: string
  instructions: string
  checklist: ChecklistItem[]
  sort: number
  active: boolean
  updated_at: string
}
type ChecklistItem = { key: string; label: string; how_to?: string; required?: boolean; sensitive?: boolean; upload?: boolean }
type LinkItem = { key: string; label: string; url: string; instructions?: string }
type Session = {
  id: string
  client_id: string
  invite_token: string
  status: string
  services: string[]
  known_info: string
  extra_questions: string
  links: LinkItem[]
  notion_url: string | null
  context_text: string | null
  context_status: string | null
  summary: string | null
  claimed_by: string | null
  started_at: string | null
  completed_at: string | null
}
type ClientRow = {
  id: string
  user_id: string | null
  email: string
  first_name: string | null
  last_name: string | null
  business_name: string | null
  phone: string | null
  location_id: string | null
  role: string
}
type Widget =
  | { type: 'credential'; key: string; label: string; service: string; ask_username: boolean }
  | { type: 'link'; key: string; label: string; url: string; instructions?: string }
  | { type: 'complete' }
  | { type: 'form'; id: string; title: string; confirm: boolean; fields: FormField[] }
  | { type: 'upload'; key: string; label: string; help: string; file_types: string; multiple: boolean }
type FormField = {
  key: string
  label: string
  input: (typeof FIELD_INPUTS)[number]
  options: string[]
  value: string
  required: boolean
  help: string
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

const db: SupabaseClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})

// ---------- helpers ----------

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const keyOf = (v: unknown) => {
  const k = str(v, 60).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
  return k.length >= 2 ? k : ''
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function secret(envName: string, vaultName: string): Promise<string | null> {
  const fromEnv = Deno.env.get(envName)
  if (fromEnv) return fromEnv
  const { data } = await db.rpc('onboarding_secret', { p_name: vaultName })
  return typeof data === 'string' && data ? data : null
}

function portalOrigin(raw: string | null) {
  if (!raw) return PORTAL_ORIGIN
  if (/^https:\/\/(portal\.kickbord\.com|kickbord-portal[a-z0-9-]*\.vercel\.app)$/.test(raw)) return raw
  if (/^http:\/\/localhost:\d{2,5}$/.test(raw)) return raw
  return PORTAL_ORIGIN
}

async function getUser(req: Request) {
  const header = req.headers.get('x-portal-auth') || ''
  const token = header.replace(/^Bearer\s+/i, '')
  if (!token) return null
  const { data, error } = await db.auth.getUser(token)
  if (error || !data.user) return null
  return data.user
}

async function accountFor(userId: string): Promise<ClientRow | null> {
  const { data } = await db.from('clients').select('*').eq('user_id', userId).maybeSingle()
  return (data as ClientRow) ?? null
}

async function requireAdmin(req: Request) {
  const user = await getUser(req)
  if (!user) throw new HttpError(401, 'Please sign in again.')
  const account = await accountFor(user.id)
  if (account?.role !== 'admin') throw new HttpError(403, 'Admins only.')
  return user
}

async function loadPlaybooks(): Promise<Playbook[]> {
  const { data, error } = await db.from('ob_playbooks').select('*').order('sort').order('name')
  if (error) throw new HttpError(500, error.message)
  return (data ?? []) as Playbook[]
}

function sessionPlaybooks(all: Playbook[], services: string[]) {
  const active = all.filter((p) => p.active)
  return [...active.filter((p) => p.kind === 'base'), ...active.filter((p) => p.kind === 'service' && services.includes(p.key))]
}

function checklistFor(books: Playbook[]) {
  const seen = new Set<string>()
  const items: ChecklistItem[] = []
  for (const b of books) for (const it of b.checklist ?? []) {
    if (!it?.key || seen.has(it.key)) continue
    seen.add(it.key)
    items.push(it)
  }
  return items
}

function cleanLinks(v: unknown): LinkItem[] {
  if (!Array.isArray(v)) return []
  const out: LinkItem[] = []
  for (const raw of v.slice(0, 20)) {
    const r = raw as Json
    const url = str(r?.url, 2000)
    const label = str(r?.label, 200)
    if (!label || !/^https:\/\/[^\s]+$/i.test(url)) continue
    let key = keyOf(r?.key) || keyOf(label)
    if (out.some((l) => l.key === key)) key = `${key}_${out.length + 1}`
    out.push({ key, label, url, instructions: str(r?.instructions, 1000) || undefined })
  }
  return out
}

function notionPageId(url: string) {
  const m = url.replace(/-/g, '').match(/([0-9a-f]{32})(?:[?#].*)?$/i) || url.replace(/-/g, '').match(/([0-9a-f]{32})/i)
  return m ? m[1] : null
}

async function fetchNotionContext(url: string): Promise<{ text: string | null; status: string }> {
  const id = notionPageId(url)
  if (!id) return { text: null, status: "That doesn't look like a Notion page link." }
  const token = await secret('NOTION_TOKEN', 'notion_api_key')
  if (!token) return { text: null, status: 'Notion is not connected yet (missing Notion key).' }
  try {
    const res = await fetch(`https://api.notion.com/v1/pages/${id}/markdown?markdown_version=v2&include_transcript=true`, {
      headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2026-12-01' },
      signal: AbortSignal.timeout(20_000),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      if (res.status === 404) return { text: null, status: "Notion couldn't find that page. Share it (or the Meetings database) with the Kickbord integration." }
      return { text: null, status: `Notion error ${res.status}: ${str(body?.message, 200)}` }
    }
    const md = typeof body?.markdown === 'string' ? body.markdown : typeof body?.content === 'string' ? body.content : ''
    if (!md.trim()) return { text: null, status: 'The Notion page was empty.' }
    const clipped = md.length > MAX_CONTEXT_CHARS
    return {
      text: md.slice(0, MAX_CONTEXT_CHARS),
      status: `Loaded ${md.length.toLocaleString()} characters from Notion${clipped ? ' (trimmed to fit)' : ''}${body?.truncated ? '; Notion said part of the page was not included' : ''}.`,
    }
  } catch (err) {
    return { text: null, status: `Couldn't reach Notion: ${String(err).slice(0, 160)}` }
  }
}

async function sendInvite(client: ClientRow, url: string) {
  const res = await fetch(INVITE_WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: client.email,
      first_name: client.first_name,
      last_name: client.last_name,
      phone: client.phone,
      business_name: client.business_name,
      location_id: client.location_id,
      role: 'client',
      invite_type: 'onboarding_agent',
      signup_url: url,
      onboarding_url: url,
    }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null)
  return !!res?.ok
}

// ---------- the agent ----------

const TOOLS = [
  {
    type: 'function',
    name: 'save_answers',
    description:
      'Save information the client gave (or that is clearly stated in the context). Use checklist keys when they match; otherwise a short snake_case key. Call this as soon as you learn something.',
    parameters: {
      type: 'object',
      properties: {
        answers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string' },
              label: { type: 'string' },
              value: { type: 'string' },
              source: { type: 'string', enum: ['chat', 'context'] },
            },
            required: ['key', 'label', 'value', 'source'],
            additionalProperties: false,
          },
        },
      },
      required: ['answers'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: 'function',
    name: 'request_credential',
    description:
      'Show the client a locked box to enter a login (username and password) securely. The password goes straight to encrypted storage; you never see it. Use this instead of asking for passwords in chat.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'snake_case id, e.g. godaddy_login' },
        label: { type: 'string', description: 'What it is, e.g. "GoDaddy login"' },
        service: { type: 'string', description: 'Website or app name, e.g. GoDaddy' },
        ask_username: { type: 'boolean' },
      },
      required: ['key', 'label', 'service', 'ask_username'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: 'function',
    name: 'share_link',
    description: 'Show the client a button for one of the approved links (from "Links to send"), with a "done" button they press after finishing it.',
    parameters: {
      type: 'object',
      properties: { link_key: { type: 'string' } },
      required: ['link_key'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: 'function',
    name: 'show_form',
    description:
      'Show a small form inside the chat with 1 to 6 input fields, so the client can answer several related questions at once (for example business name, phone, address, hours). Use confirm=true when you already have the info on file: pre-fill every field with what we have and ask them to check it and press "Looks right" (they can edit any field). Answers are saved automatically when they submit.',
    parameters: {
      type: 'object',
      properties: {
        form_id: { type: 'string', description: 'snake_case id for this form, e.g. business_basics' },
        title: { type: 'string', description: 'Short heading, e.g. "Your business info"' },
        confirm: { type: 'boolean', description: 'true = fields are pre-filled from what we have and the client confirms or edits them' },
        fields: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', description: 'Checklist key when one matches, else short snake_case' },
              label: { type: 'string', description: 'Plain question or field name' },
              input: { type: 'string', enum: [...FIELD_INPUTS] },
              options: { type: 'array', items: { type: 'string' }, description: 'Choices for select; empty array otherwise' },
              value: { type: 'string', description: 'Pre-filled value we already have, or empty string' },
              required: { type: 'boolean' },
              help: { type: 'string', description: 'Optional one-line hint on where to find it, or empty string' },
            },
            required: ['key', 'label', 'input', 'options', 'value', 'required', 'help'],
            additionalProperties: false,
          },
        },
      },
      required: ['form_id', 'title', 'confirm', 'fields'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: 'function',
    name: 'request_upload',
    description:
      'Show an upload box so the client can attach files from their phone or computer: a customer/contact list (CSV or Excel), a price book or price sheet, logo, photos of their work, license or insurance documents, etc. You cannot read the file contents; you only learn the file names.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Checklist key when one matches, else snake_case, e.g. past_customers_list' },
        label: { type: 'string', description: 'What to upload, e.g. "Past customer list"' },
        help: { type: 'string', description: 'Plain, step-by-step tip on where to find or how to export the file, or empty string' },
        file_types: { type: 'string', enum: ['spreadsheet', 'document', 'image', 'any'] },
        multiple: { type: 'boolean' },
      },
      required: ['key', 'label', 'help', 'file_types', 'multiple'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: 'function',
    name: 'complete_onboarding',
    description:
      'Finish the onboarding once every required checklist item is saved (an answer like "Not available" or "Does not apply" counts). Include a short summary for the Kickbord team.',
    parameters: {
      type: 'object',
      properties: { summary: { type: 'string' } },
      required: ['summary'],
      additionalProperties: false,
    },
    strict: true,
  },
]

type Ctx = {
  session: Session
  client: ClientRow
  books: Playbook[]
  checklist: ChecklistItem[]
  answers: Map<string, { label: string; value: string; source: string }>
  widgets: Widget[]
  completed: boolean
}

function buildInstructions(c: Ctx) {
  const base = c.books.filter((b) => b.kind === 'base')
  const services = c.books.filter((b) => b.kind === 'service')
  const name = [c.client.first_name, c.client.last_name].filter(Boolean).join(' ')
  const lines: string[] = []
  lines.push(...base.map((b) => b.instructions))
  lines.push('', '## This client')
  lines.push(`Business: ${c.client.business_name || 'unknown'}`)
  lines.push(`Contact: ${name || 'unknown'} | Email: ${c.client.email}${c.client.phone ? ` | Phone: ${c.client.phone}` : ''}`)
  lines.push(`Services purchased: ${services.map((s) => s.name).join(', ') || 'none listed'}`)
  if (c.session.known_info.trim()) lines.push('', '## What we already know (from the Kickbord manager; do not ask again)', c.session.known_info.trim())
  if (c.session.extra_questions.trim()) lines.push('', '## Extra things the manager wants collected', c.session.extra_questions.trim())
  if (c.session.context_text) {
    lines.push(
      '',
      '## Notes and transcript from the sales/onboarding call (Notion)',
      'Use this for context. Anything clearly stated here does not need to be asked again; you may confirm briefly. Never repeat passwords from it.',
      c.session.context_text,
    )
  }
  for (const s of services) lines.push('', `## ${s.name}`, s.instructions)
  lines.push('', '## Checklist')
  for (const it of c.checklist) {
    const a = c.answers.get(it.key)
    const how = it.how_to ? ` (how to find it: ${it.how_to})` : ''
    const up = it.upload ? ' (file upload: use request_upload)' : ''
    if (a && a.source === 'context') lines.push(`- [on file, not yet confirmed] ${it.key}: ${it.label} = ${a.value}`)
    else lines.push(a ? `- [x] ${it.key}: ${it.label} = ${a.value}` : `- [ ] ${it.key}: ${it.label}${it.required ? ' (required)' : ''}${up}${how}`)
  }
  const extra = [...c.answers.entries()].filter(([k]) => !c.checklist.some((i) => i.key === k))
  if (extra.length) {
    lines.push('', 'Other saved info:')
    for (const [k, a] of extra) lines.push(`- ${k}: ${a.label} = ${a.value}`)
  }
  lines.push('', '## Links to send')
  if (c.session.links.length) for (const l of c.session.links) lines.push(`- link_key "${l.key}": ${l.label}${l.instructions ? ` — ${l.instructions}` : ''}`)
  else lines.push('None for this client.')
  lines.push(
    '',
    '## How to use your functions',
    '- Prefer show_form for simple facts: group 3 to 6 related questions into one form (for example business name, business phone, address, service area, hours) instead of asking them one by one. Keep open-ended or judgement questions (how calls should be answered, common customer questions) as normal chat questions, one at a time.',
    '- Items marked [on file, not yet confirmed] came from the manager or the call notes. Do not ask them fresh, but do have the client confirm them: when you reach that topic, show_form with confirm=true, every on-file field pre-filled with exactly the saved value, and any still-missing fields on the same topic added empty. Never pre-fill a value you are guessing. Confirm every on-file item before complete_onboarding.',
    '- Form submissions and uploads are saved automatically; do not call save_answers for them. Use save_answers for things they tell you in normal chat, right away.',
    '- request_upload for files (customer/contact lists, price books, logo, photos, documents). Give simple steps for exporting or finding the file, e.g. how to export customers to CSV from their job software if they mention it.',
    '- Show at most one form, upload box, locked box or link button per message, then wait for them to finish it.',
    '- request_credential for any password. Answers that say "Saved in the locked box" are done.',
    '- share_link only with a link_key from the list above. Never write out or invent URLs.',
    '- complete_onboarding when every required item is saved. Then thank them and tell them the Kickbord team will take it from here.',
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
  )
  return lines.join('\n')
}

async function execTool(c: Ctx, name: string, args: Json): Promise<Json> {
  if (name === 'save_answers') {
    const rows: Json[] = []
    for (const raw of (Array.isArray(args.answers) ? args.answers : []).slice(0, 30)) {
      const a = raw as Json
      const key = keyOf(a.key)
      const value = str(a.value, 4000)
      if (!key || !value) continue
      const existing = c.answers.get(key)
      if (existing?.value.startsWith('Saved in the locked box')) continue
      const label = str(a.label, 200) || c.checklist.find((i) => i.key === key)?.label || key
      const source = a.source === 'context' ? 'context' : 'chat'
      rows.push({ session_id: c.session.id, key, label, value, source, updated_at: new Date().toISOString() })
      c.answers.set(key, { label, value, source })
    }
    if (rows.length) {
      const { error } = await db.from('ob_answers').upsert(rows)
      if (error) return { ok: false, error: 'Could not save. Try again.' }
    }
    return { ok: true, saved: rows.length }
  }
  if (name === 'request_credential') {
    const key = keyOf(args.key)
    if (!key) return { ok: false, error: 'Invalid key.' }
    c.widgets.push({
      type: 'credential',
      key,
      label: str(args.label, 120) || key,
      service: str(args.service, 120),
      ask_username: args.ask_username !== false,
    })
    return { ok: true, note: 'The locked box is showing below your message. Tell them to fill it in and press Save, then wait.' }
  }
  if (name === 'share_link') {
    const link = c.session.links.find((l) => l.key === str(args.link_key, 80))
    if (!link) return { ok: false, error: `Unknown link_key. Allowed: ${c.session.links.map((l) => l.key).join(', ') || 'none'}` }
    c.widgets.push({ type: 'link', key: link.key, label: link.label, url: link.url, instructions: link.instructions })
    return { ok: true, note: 'The link button is showing below your message. Explain what to do, then wait for them to press Done.' }
  }
  if (name === 'show_form') {
    if (c.widgets.some((w) => w.type === 'form' || w.type === 'upload')) return { ok: false, error: 'Only one form or upload box per message.' }
    const fields: FormField[] = []
    const seen = new Set<string>()
    for (const raw of (Array.isArray(args.fields) ? args.fields : []).slice(0, 6)) {
      const f = raw as Json
      const key = keyOf(f.key)
      if (!key || seen.has(key)) continue
      seen.add(key)
      const input = (FIELD_INPUTS as readonly string[]).includes(String(f.input)) ? (f.input as FormField['input']) : 'text'
      const options = (Array.isArray(f.options) ? f.options : []).map((o) => str(o, 120)).filter(Boolean).slice(0, 12)
      const prior = c.answers.get(key)?.value ?? ''
      const value = prior.startsWith('Saved in the locked box') || prior.startsWith('Uploaded:') ? '' : str(f.value, 2000)
      fields.push({
        key,
        label: str(f.label, 200) || c.checklist.find((i) => i.key === key)?.label || key,
        input: input === 'select' && !options.length ? 'text' : input,
        options,
        value,
        required: f.required === true,
        help: str(f.help, 300),
      })
    }
    if (!fields.length) return { ok: false, error: 'A form needs at least one field.' }
    c.widgets.push({ type: 'form', id: keyOf(args.form_id) || 'form', title: str(args.title, 120), confirm: args.confirm === true, fields })
    return { ok: true, note: 'The form is showing below your message. In one short sentence tell them what to fill in (or to check the pre-filled info), then wait.' }
  }
  if (name === 'request_upload') {
    if (c.widgets.some((w) => w.type === 'form' || w.type === 'upload')) return { ok: false, error: 'Only one form or upload box per message.' }
    const key = keyOf(args.key)
    if (!key) return { ok: false, error: 'Invalid key.' }
    const ft = String(args.file_types)
    c.widgets.push({
      type: 'upload',
      key,
      label: str(args.label, 120) || key,
      help: str(args.help, 600),
      file_types: FILE_TYPES[ft] ? ft : 'any',
      multiple: args.multiple === true,
    })
    return { ok: true, note: 'The upload box is showing below your message. Tell them what to attach in plain words, then wait.' }
  }
  if (name === 'complete_onboarding') {
    const missing = c.checklist.filter((i) => i.required && !c.answers.get(i.key)?.value).map((i) => `${i.key} (${i.label})`)
    if (missing.length) return { ok: false, error: 'Not done yet. Still missing required items.', missing }
    const now = new Date().toISOString()
    await db.from('ob_sessions').update({ status: 'completed', completed_at: now, summary: str(args.summary, 6000), updated_at: now }).eq('id', c.session.id)
    c.widgets.push({ type: 'complete' })
    c.completed = true
    return { ok: true }
  }
  return { ok: false, error: 'Unknown function.' }
}

type MsgRow = { id: number; role: 'user' | 'assistant' | 'event'; content: string; widget: Widget[] | null; created_at: string }

async function history(sessionId: string): Promise<MsgRow[]> {
  const { data } = await db.from('ob_messages').select('id, role, content, widget, created_at').eq('session_id', sessionId).order('id')
  return (data ?? []) as MsgRow[]
}

async function callModel(apiKey: string, instructions: string, input: Json[]) {
  const res = await fetch(PPLX_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ models: DEFAULT_MODELS, instructions, input, tools: TOOLS, max_output_tokens: 2000, store: false }),
    signal: AbortSignal.timeout(60_000),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body?.status === 'failed') {
    console.error('perplexity error', res.status, JSON.stringify(body).slice(0, 500))
    throw new HttpError(502, 'The assistant is having trouble right now. Please try again in a minute.')
  }
  return body as { output: Json[] }
}

async function loadCtx(session: Session): Promise<Ctx> {
  const [{ data: client }, books, { data: answers }] = await Promise.all([
    db.from('clients').select('*').eq('id', session.client_id).single(),
    loadPlaybooks(),
    db.from('ob_answers').select('key, label, value, source').eq('session_id', session.id),
  ])
  const sb = sessionPlaybooks(books, session.services)
  return {
    session,
    client: client as ClientRow,
    books: sb,
    checklist: checklistFor(sb),
    answers: new Map((answers ?? []).map((a) => [a.key as string, { label: a.label as string, value: a.value as string, source: a.source as string }])),
    widgets: [],
    completed: false,
  }
}

async function runTurn(session: Session, incoming: { role: 'user' | 'event'; content: string }[]) {
  const apiKey = await secret('PERPLEXITY_API_KEY', 'perplexity_api_key')
  if (!apiKey) throw new HttpError(503, 'The assistant is not set up yet. Please check back shortly.')
  if (incoming.length) await db.from('ob_messages').insert(incoming.map((m) => ({ session_id: session.id, ...m })))
  if (session.status === 'invited') {
    const now = new Date().toISOString()
    await db.from('ob_sessions').update({ status: 'in_progress', started_at: now, updated_at: now }).eq('id', session.id)
    session.status = 'in_progress'
  }

  const c = await loadCtx(session)
  const past = await history(session.id)
  const input: Json[] = past.slice(-80).map((m) =>
    m.role === 'event'
      ? { type: 'message', role: 'user', content: `[System note, not typed by the client] ${m.content}` }
      : { type: 'message', role: m.role, content: m.content || '(no text)' },
  )
  if (!past.length) {
    input.push({
      type: 'message',
      role: 'user',
      content:
        '[System note, not typed by the client] The client just created their account and opened the onboarding. First, use save_answers (source "context") for checklist items that are already clearly answered in "What we already know" or the call notes. Then greet them by first name, say this takes a few minutes and they can stop and come back any time. Then start with their business basics: one show_form with confirm=true that pre-fills what we have on file and adds the missing basics as empty fields.',
    })
  }

  let text = ''
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const instructions = buildInstructions(c)
    const res = await callModel(apiKey, instructions, input)
    const calls = (res.output ?? []).filter((o) => o.type === 'function_call')
    const said = (res.output ?? [])
      .filter((o) => o.type === 'message')
      .flatMap((o) => ((o.content as Json[]) ?? []).map((p) => (typeof p.text === 'string' ? p.text : '')))
      .join('\n')
      .trim()
    if (said) text = text ? `${text}\n\n${said}` : said
    if (!calls.length) break
    if (said) input.push({ type: 'message', role: 'assistant', content: said })
    for (const call of calls) {
      input.push({
        type: 'function_call',
        call_id: call.call_id,
        name: call.name,
        arguments: call.arguments,
        ...(call.thought_signature ? { thought_signature: call.thought_signature } : {}),
      })
      let args: Json = {}
      try {
        args = JSON.parse(String(call.arguments || '{}'))
      } catch { /* bad args */ }
      const result = await execTool(c, String(call.name), args).catch((e) => ({ ok: false, error: String(e).slice(0, 200) }))
      input.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result) })
    }
  }
  if (!text) text = c.completed ? 'All done. Thank you.' : 'Sorry, I lost my train of thought. Could you say that again?'
  await db.from('ob_messages').insert({ session_id: session.id, role: 'assistant', content: text, widget: c.widgets.length ? c.widgets : null })
}

// ---------- client-facing state ----------

async function clientSession(userId: string): Promise<Session | null> {
  const { data } = await db
    .from('ob_sessions')
    .select('*')
    .eq('claimed_by', userId)
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return (data as Session) ?? null
}

async function clientState(session: Session) {
  const [{ data: client }, msgs, { data: creds }] = await Promise.all([
    db.from('clients').select('first_name, business_name').eq('id', session.client_id).single(),
    history(session.id),
    db.from('ob_credentials').select('key').eq('session_id', session.id),
  ])
  const saved = new Set((creds ?? []).map((c) => c.key as string))
  const lastAssistant = [...msgs].reverse().find((m) => m.role === 'assistant')
  const lastIdx = lastAssistant ? msgs.indexOf(lastAssistant) : -1
  const handled = new Set(
    msgs.slice(lastIdx + 1).filter((m) => m.role === 'event').map((m) => (m.content.match(/\[key:([a-z0-9_]+)\]/) || [])[1]),
  )
  return {
    status: session.status,
    first_name: client?.first_name ?? null,
    business_name: client?.business_name ?? null,
    messages: msgs
      .filter((m) => m.role !== 'event' || /locked box|finished|skipped/i.test(m.content))
      .map((m) => ({
        id: m.id,
        role: m.role,
        content: m.role === 'event' ? m.content.replace(/\s*\[key:[a-z0-9_]+\]/, '') : m.content,
        widgets:
          m.id === lastAssistant?.id
            ? (m.widget ?? []).filter((w) => !(w.type === 'credential' && (saved.has(w.key) || handled.has(w.key))) && !(w.type === 'link' && handled.has(w.key)))
            : (m.widget ?? []).filter((w) => w.type === 'complete'),
      })),
  }
}

function lastWidget(msgs: MsgRow[], type: 'credential' | 'link' | 'upload', key: string) {
  const last = [...msgs].reverse().find((m) => m.role === 'assistant')
  return (last?.widget ?? []).find((w) => w.type === type && 'key' in w && w.key === key) as Widget | undefined
}

function lastForm(msgs: MsgRow[], id: string) {
  const last = [...msgs].reverse().find((m) => m.role === 'assistant')
  return (last?.widget ?? []).find((w) => w.type === 'form' && w.id === id) as Extract<Widget, { type: 'form' }> | undefined
}

const extOf = (name: string) => (name.toLowerCase().match(/\.([a-z0-9]{1,5})$/) || [])[1] || ''
const safeFileName = (name: string) =>
  name.normalize('NFKD').replace(/[^A-Za-z0-9._ -]+/g, '').replace(/\s+/g, '-').replace(/^[.-]+/, '').slice(-100) || 'file'
const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

async function listUploads(sessionId: string) {
  const root = `agent/${sessionId}`
  const { data: folders } = await db.storage.from(UPLOAD_BUCKET).list(root, { limit: 100 })
  const files: { key: string; path: string; name: string; size: number; created_at: string }[] = []
  for (const f of folders ?? []) {
    if (f.id) continue // a file directly under root (not expected)
    const { data: items } = await db.storage.from(UPLOAD_BUCKET).list(`${root}/${f.name}`, { limit: 100, sortBy: { column: 'created_at', order: 'asc' } })
    for (const it of items ?? []) {
      if (!it.id) continue
      files.push({
        key: f.name,
        path: `${root}/${f.name}/${it.name}`,
        name: it.name.replace(/^\d{10,}-/, ''),
        size: Number((it.metadata as Json | null)?.size ?? 0),
        created_at: String(it.created_at ?? ''),
      })
    }
  }
  return files
}

// ---------- handlers ----------

async function handle(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as Json
  const action = str(body.action, 60)
  const origin = portalOrigin(req.headers.get('x-portal-origin'))

  // Public: the welcome page shows who the invite is for (no sign-in yet).
  if (action === 'invite.peek') {
    const token = str(body.token, 100)
    if (!token) throw new HttpError(400, 'Missing invite.')
    const { data: s } = await db.from('ob_sessions').select('client_id, status, claimed_by').eq('invite_token', token).maybeSingle()
    if (!s || s.status === 'cancelled') throw new HttpError(404, 'This invite link is no longer active. Ask Kickbord for a new one.')
    const { data: c } = await db.from('clients').select('first_name, business_name, email').eq('id', s.client_id).single()
    const email = String(c?.email ?? '')
    const masked = email.replace(/^(.)(.*)(@.*)$/, (_m, a, b, d) => a + '*'.repeat(Math.min(b.length, 6)) + d)
    return json({ first_name: c?.first_name ?? null, business_name: c?.business_name ?? null, email_hint: masked, claimed: !!s.claimed_by, status: s.status })
  }

  // Public: email + password sign-up from the welcome page. The invite link was already emailed to this
  // address, so the account is created pre-confirmed (no second confirmation email). Only works for an
  // active, unclaimed invite, and only for the exact email the invite was sent to.
  if (action === 'invite.signup') {
    const token = str(body.token, 100)
    const email = str(body.email, 200).trim().toLowerCase()
    const password = typeof body.password === 'string' ? body.password : ''
    if (!token || !email) throw new HttpError(400, 'Enter your email.')
    if (password.length < 8 || password.length > 72) throw new HttpError(400, 'Your password needs at least 8 characters.')
    const { data: s } = await db.from('ob_sessions').select('client_id, status, claimed_by').eq('invite_token', token).maybeSingle()
    if (!s || s.status === 'cancelled') throw new HttpError(404, 'This invite link is no longer active. Ask Kickbord for a new one.')
    if (s.claimed_by) throw new HttpError(409, 'This invite already has an account. Log in to continue.')
    const { data: c } = await db.from('clients').select('email').eq('id', s.client_id).single()
    const inviteEmail = String(c?.email ?? '').trim().toLowerCase()
    if (!inviteEmail || inviteEmail !== email) {
      throw new HttpError(400, 'Use the same email your invite was sent to, or sign up with Google.')
    }
    const { error } = await db.auth.admin.createUser({ email, password, email_confirm: true })
    if (error) {
      if (/already|registered|exists/i.test(error.message)) throw new HttpError(409, 'You already have an account. Log in to continue.')
      console.error('invite.signup createUser failed', error.message)
      throw new HttpError(500, "We couldn't create your account. Please try again or sign up with Google.")
    }
    return json({ ok: true })
  }

  // ----- client actions -----
  if (action.startsWith('client.')) {
    const user = await getUser(req)
    if (!user) throw new HttpError(401, 'Please sign in again.')

    if (action === 'client.claim') {
      const token = str(body.token, 100)
      const { data: s } = await db.from('ob_sessions').select('*').eq('invite_token', token).maybeSingle()
      if (!s || s.status === 'cancelled') throw new HttpError(404, 'This invite link is no longer active. Ask Kickbord for a new one.')
      if (s.claimed_by && s.claimed_by !== user.id) throw new HttpError(409, 'This invite was already used with a different account. Sign in with that account, or ask Kickbord for help.')
      if (!s.claimed_by) {
        await db.from('ob_sessions').update({ claimed_by: user.id, updated_at: new Date().toISOString() }).eq('id', s.id).is('claimed_by', null)
        // Link the portal client record to this login if it isn't linked yet.
        const { data: c } = await db.from('clients').select('id, user_id').eq('id', s.client_id).single()
        const mine = await accountFor(user.id)
        if (c && !c.user_id && (!mine || mine.id === c.id)) {
          await db.from('clients').update({ user_id: user.id }).eq('id', c.id).is('user_id', null)
        } else if (c && !c.user_id && mine && mine.id !== c.id && mine.role !== 'admin') {
          // A blank row was auto-created for this login (different email). Fold it into the invited client.
          const { count } = await db.from('ob_sessions').select('id', { count: 'exact', head: true }).eq('client_id', mine.id)
          if (!count && !mine.business_name && !mine.location_id) {
            await db.from('clients').delete().eq('id', mine.id)
            await db.from('clients').update({ user_id: user.id }).eq('id', c.id).is('user_id', null)
          }
        }
      }
      return json({ ok: true })
    }

    const session = await clientSession(user.id)
    if (!session) throw new HttpError(404, 'No onboarding found for this account. Use the link in your invite email.')

    if (action === 'client.state') return json(await clientState(session))
    if (session.status === 'completed') return json(await clientState(session))

    const count = (await history(session.id)).length
    if (count > MAX_SESSION_MESSAGES) throw new HttpError(429, 'This chat is very long. Please contact Kickbord to finish up.')

    if (action === 'client.start') {
      if (count === 0) await runTurn(session, [])
      return json(await clientState(session))
    }
    if (action === 'client.send') {
      const message = str(body.message, MAX_MESSAGE_CHARS)
      if (!message) throw new HttpError(400, 'Type a message first.')
      await runTurn(session, [{ role: 'user', content: message }])
      return json(await clientState(session))
    }
    if (action === 'client.credential') {
      const key = keyOf(body.key)
      const msgs = await history(session.id)
      const w = lastWidget(msgs, 'credential', key) as Extract<Widget, { type: 'credential' }> | undefined
      if (!w) throw new HttpError(400, 'That box has expired. Ask the assistant to show it again.')
      if (body.skip === true) {
        await runTurn(session, [{ role: 'event', content: `The client skipped the locked box for ${w.label} for now. [key:${key}]` }])
        return json(await clientState(session))
      }
      const password = typeof body.secret === 'string' ? body.secret.slice(0, 500) : ''
      const username = str(body.username, 200)
      if (!password) throw new HttpError(400, 'Enter the password first.')
      const { data: existing } = await db.from('ob_credentials').select('id, vault_secret_id').eq('session_id', session.id).eq('key', key).maybeSingle()
      const { data: secretId, error } = await db.rpc('ob_store_credential', {
        p_name: `ob_${session.id}_${key}_${Date.now()}`,
        p_secret: password,
        p_existing: existing?.vault_secret_id ?? null,
      })
      if (error || !secretId) throw new HttpError(500, 'Could not save that securely. Please try again.')
      await db.from('ob_credentials').upsert(
        { session_id: session.id, key, label: w.label, username: username || null, vault_secret_id: secretId },
        { onConflict: 'session_id,key' },
      )
      await db.from('ob_answers').upsert({
        session_id: session.id,
        key,
        label: w.label,
        value: `Saved in the locked box${username ? ` (username: ${username})` : ''}`,
        source: 'chat',
        updated_at: new Date().toISOString(),
      })
      await runTurn(session, [{ role: 'event', content: `The client saved their ${w.label} in the locked box. [key:${key}]` }])
      return json(await clientState(session))
    }
    if (action === 'client.form') {
      const id = keyOf(body.form_id)
      const msgs = await history(session.id)
      const w = lastForm(msgs, id)
      if (!w) throw new HttpError(400, 'That form has expired. Ask the assistant to show it again.')
      if (body.skip === true) {
        await runTurn(session, [{ role: 'user', content: `I'll skip "${w.title || 'this form'}" for now.` }])
        return json(await clientState(session))
      }
      const values = (body.values ?? {}) as Json
      const now = new Date().toISOString()
      const rows: Json[] = []
      const lines: string[] = []
      for (const f of w.fields) {
        let v = str(values[f.key], 2000)
        if (f.input === 'select' && v && !f.options.includes(v)) v = ''
        if (f.input === 'yesno' && v && !['Yes', 'No'].includes(v)) v = ''
        if (!v && f.required) throw new HttpError(400, `Please fill in: ${f.label}`)
        if (!v) continue
        rows.push({ session_id: session.id, key: f.key, label: f.label, value: v, source: 'chat', updated_at: now })
        lines.push(`${f.label}: ${v}`)
      }
      if (rows.length) {
        const { error } = await db.from('ob_answers').upsert(rows)
        if (error) throw new HttpError(500, 'Could not save that. Please try again.')
      }
      const changed = w.confirm && w.fields.some((f) => f.value && str(values[f.key], 2000) !== f.value)
      const header = w.confirm ? (changed ? 'I checked this and made some changes:' : 'Yes, this all looks right:') : `${w.title || 'My answers'}:`
      await runTurn(session, [{ role: 'user', content: lines.length ? `${header}\n${lines.join('\n')}` : 'I left these blank for now.' }])
      return json(await clientState(session))
    }
    if (action === 'client.upload_url') {
      const key = keyOf(body.key)
      const msgs = await history(session.id)
      const w = lastWidget(msgs, 'upload', key) as Extract<Widget, { type: 'upload' }> | undefined
      if (!w) throw new HttpError(400, 'That upload box has expired. Ask the assistant to show it again.')
      const name = str(body.name, 300)
      const size = Number(body.size)
      const ext = extOf(name)
      if (!name || !ext || !(FILE_TYPES[w.file_types] ?? FILE_TYPES.any).includes(ext)) {
        throw new HttpError(400, `That file type isn't supported here. Use: ${(FILE_TYPES[w.file_types] ?? FILE_TYPES.any).join(', ')}.`)
      }
      if (!Number.isFinite(size) || size <= 0) throw new HttpError(400, 'That file looks empty.')
      if (size > MAX_UPLOAD_BYTES) throw new HttpError(400, 'That file is over 15 MB. Try a smaller file, or email it to Kickbord.')
      const path = `agent/${session.id}/${key}/${Date.now()}-${safeFileName(name)}`
      const { data, error } = await db.storage.from(UPLOAD_BUCKET).createSignedUploadUrl(path)
      if (error || !data) {
        console.error('signed upload url failed', error?.message)
        throw new HttpError(500, "We couldn't start the upload. Please try again.")
      }
      return json({ bucket: UPLOAD_BUCKET, path: data.path, token: data.token })
    }
    if (action === 'client.upload_done') {
      const key = keyOf(body.key)
      const msgs = await history(session.id)
      const w = lastWidget(msgs, 'upload', key) as Extract<Widget, { type: 'upload' }> | undefined
      if (!w) throw new HttpError(400, 'That upload box has expired. Ask the assistant to show it again.')
      if (body.skip === true) {
        const reason = str(body.reason, 200)
        await runTurn(session, [{ role: 'user', content: reason || `I'll skip uploading ${w.label} for now.` }])
        return json(await clientState(session))
      }
      const all = (await listUploads(session.id)).filter((f) => f.key === key)
      if (!all.length) throw new HttpError(400, 'No files arrived yet. Try attaching them again.')
      const label = all.map((f) => `${f.name} (${sizeText(f.size)})`).join(', ')
      await db.from('ob_answers').upsert({
        session_id: session.id,
        key,
        label: w.label,
        value: `Uploaded: ${label}`,
        source: 'chat',
        updated_at: new Date().toISOString(),
      })
      await runTurn(session, [{ role: 'user', content: `I uploaded ${w.label}: ${all.map((f) => f.name).join(', ')}` }])
      return json(await clientState(session))
    }
    if (action === 'client.link') {
      const key = keyOf(body.key)
      const msgs = await history(session.id)
      const w = lastWidget(msgs, 'link', key) as Extract<Widget, { type: 'link' }> | undefined
      if (!w) throw new HttpError(400, 'That button has expired. Ask the assistant to show it again.')
      const done = body.done !== false
      await runTurn(session, [
        { role: 'event', content: done ? `The client says they finished: ${w.label}. [key:${key}]` : `The client skipped ${w.label} for now. [key:${key}]` },
      ])
      return json(await clientState(session))
    }
    throw new HttpError(400, 'Unknown action.')
  }

  // ----- admin actions -----
  const admin = await requireAdmin(req)

  if (action === 'admin.services') {
    const books = await loadPlaybooks()
    return json({ services: books.filter((b) => b.kind === 'service' && b.active).map((b) => ({ key: b.key, name: b.name, description: b.description })) })
  }

  if (action === 'admin.create') {
    const c = (body.client ?? {}) as Json
    const email = str(c.email, 200).toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Enter a valid client email.')
    const fields = {
      first_name: str(c.first_name, 100) || null,
      last_name: str(c.last_name, 100) || null,
      business_name: str(c.business_name, 200) || null,
      phone: str(c.phone, 40) || null,
      location_id: str(c.location_id, 60) || null,
    }
    let { data: client } = await db.from('clients').select('*').eq('email', email).order('created_at').limit(1).maybeSingle()
    if (client) {
      const patch = Object.fromEntries(Object.entries(fields).filter(([k, v]) => v && !(client as Json)[k]))
      if (Object.keys(patch).length) await db.from('clients').update(patch).eq('id', client.id)
      client = { ...client, ...patch }
    } else {
      const { data, error } = await db.from('clients').insert({ email, role: 'client', ...fields }).select('*').single()
      if (error) throw new HttpError(400, error.message)
      client = data
    }
    const allowed = new Set((await loadPlaybooks()).filter((b) => b.kind === 'service').map((b) => b.key))
    const services = (Array.isArray(body.services) ? body.services : []).map((s) => str(s, 40)).filter((s) => allowed.has(s))
    const notionUrl = str(body.notion_url, 500) || null
    const ctx = notionUrl ? await fetchNotionContext(notionUrl) : { text: null, status: null }
    const pasted = str(body.context_text, MAX_CONTEXT_CHARS)
    const contextText = [ctx.text, pasted ? `Pasted notes:\n${pasted}` : ''].filter(Boolean).join('\n\n').slice(0, MAX_CONTEXT_CHARS) || null
    const now = new Date().toISOString()
    const { data: session, error } = await db
      .from('ob_sessions')
      .insert({
        client_id: client!.id,
        invite_token: randomToken(),
        services,
        known_info: str(body.known_info, 20_000),
        extra_questions: str(body.extra_questions, 10_000),
        links: cleanLinks(body.links),
        notion_url: notionUrl,
        context_text: contextText,
        context_status: ctx.status,
        context_fetched_at: ctx.text ? now : null,
        created_by: admin.id,
      })
      .select('*')
      .single()
    if (error) throw new HttpError(400, error.message)
    const url = `${origin}/welcome/${session.invite_token}`
    let emailed = false
    if (body.send_invite !== false) {
      emailed = await sendInvite(client as ClientRow, url)
      if (emailed) await db.from('ob_sessions').update({ invited_at: now }).eq('id', session.id)
    }
    return json({ id: session.id, url, emailed, context_status: ctx.status })
  }

  if (action === 'admin.list') {
    const { data } = await db
      .from('ob_sessions')
      .select('id, status, services, created_at, invited_at, started_at, completed_at, client:clients(email, first_name, last_name, business_name)')
      .order('created_at', { ascending: false })
      .limit(200)
    return json({ sessions: data ?? [] })
  }

  if (action.startsWith('admin.session')) {
    const id = str(body.id, 60)
    const { data: s } = await db.from('ob_sessions').select('*').eq('id', id).maybeSingle()
    if (!s) throw new HttpError(404, 'Not found.')
    const session = s as Session

    if (action === 'admin.session.get') {
      const ctx = await loadCtx(session)
      const [msgs, { data: creds }, uploads] = await Promise.all([
        history(session.id),
        db.from('ob_credentials').select('id, key, label, username, created_at').eq('session_id', session.id).order('created_at'),
        listUploads(session.id),
      ])
      const { invite_token, ...rest } = session
      return json({
        session: { ...rest, url: `${origin}/welcome/${invite_token}` },
        client: ctx.client,
        services: ctx.books.filter((b) => b.kind === 'service').map((b) => ({ key: b.key, name: b.name })),
        checklist: ctx.checklist.map((i) => ({ ...i, answer: ctx.answers.get(i.key) ?? null })),
        extra_answers: [...ctx.answers.entries()].filter(([k]) => !ctx.checklist.some((i) => i.key === k)).map(([key, a]) => ({ key, ...a })),
        credentials: creds ?? [],
        uploads,
        messages: msgs,
      })
    }
    if (action === 'admin.session.file') {
      const path = str(body.path, 500)
      if (!path.startsWith(`agent/${session.id}/`) || path.includes('..')) throw new HttpError(404, 'Not found.')
      const { data, error } = await db.storage.from(UPLOAD_BUCKET).createSignedUrl(path, 300, { download: true })
      if (error || !data) throw new HttpError(404, 'File not found.')
      return json({ url: data.signedUrl })
    }
    if (action === 'admin.session.delete') {
      // Removes this onboarding: uploaded files, saved logins (vault values wiped), chat and answers.
      // The client's portal account is kept.
      const files = await listUploads(session.id)
      if (files.length) {
        const { error } = await db.storage.from(UPLOAD_BUCKET).remove(files.map((f) => f.path))
        if (error) throw new HttpError(500, "Couldn't delete the uploaded files. Try again.")
      }
      const { data: creds } = await db.from('ob_credentials').select('vault_secret_id').eq('session_id', session.id)
      for (const c of creds ?? []) {
        await db.rpc('ob_store_credential', { p_name: 'deleted', p_secret: '', p_existing: c.vault_secret_id })
      }
      const { error } = await db.from('ob_sessions').delete().eq('id', session.id)
      if (error) throw new HttpError(500, "Couldn't delete this onboarding. Try again.")
      return json({ ok: true, files_removed: files.length })
    }
    if (action === 'admin.session.reveal') {
      const credId = str(body.credential_id, 60)
      const { data: cred } = await db.from('ob_credentials').select('id, vault_secret_id').eq('id', credId).eq('session_id', session.id).maybeSingle()
      if (!cred) throw new HttpError(404, 'Not found.')
      const { data: pw } = await db.rpc('ob_read_credential', { p_id: cred.vault_secret_id })
      await db.from('ob_credential_views').insert({ credential_id: cred.id, viewed_by: admin.id })
      return json({ secret: pw ?? '' })
    }
    if (action === 'admin.session.resend') {
      const { data: client } = await db.from('clients').select('*').eq('id', session.client_id).single()
      const url = `${origin}/welcome/${session.invite_token}`
      const emailed = await sendInvite(client as ClientRow, url)
      if (emailed) await db.from('ob_sessions').update({ invited_at: new Date().toISOString() }).eq('id', session.id)
      return json({ emailed, url })
    }
    if (action === 'admin.session.refresh_context') {
      if (!session.notion_url) throw new HttpError(400, 'No Notion link on this onboarding.')
      const ctx = await fetchNotionContext(session.notion_url)
      const patch: Json = { context_status: ctx.status, updated_at: new Date().toISOString() }
      if (ctx.text) Object.assign(patch, { context_text: ctx.text, context_fetched_at: new Date().toISOString() })
      await db.from('ob_sessions').update(patch).eq('id', session.id)
      return json({ context_status: ctx.status })
    }
    if (action === 'admin.session.update') {
      const patch: Json = { updated_at: new Date().toISOString() }
      if (typeof body.known_info === 'string') patch.known_info = str(body.known_info, 20_000)
      if (typeof body.extra_questions === 'string') patch.extra_questions = str(body.extra_questions, 10_000)
      if (Array.isArray(body.links)) patch.links = cleanLinks(body.links)
      if (body.status === 'cancelled' || body.status === 'in_progress') patch.status = body.status
      await db.from('ob_sessions').update(patch).eq('id', session.id)
      return json({ ok: true })
    }
  }

  if (action === 'admin.playbooks') {
    return json({ playbooks: await loadPlaybooks() })
  }

  if (action === 'admin.playbook.save') {
    const p = (body.playbook ?? {}) as Json
    const key = keyOf(p.key)
    if (!key) throw new HttpError(400, 'Give the playbook a short key, like "gbp" or "website".')
    const checklist = (Array.isArray(p.checklist) ? p.checklist : []).slice(0, 80).flatMap((raw) => {
      const it = raw as Json
      const k = keyOf(it.key) || keyOf(it.label)
      const label = str(it.label, 300)
      return k && label ? [{ key: k, label, how_to: str(it.how_to, 1000), required: it.required !== false, sensitive: it.sensitive === true, upload: it.upload === true }] : []
    })
    const row = {
      key,
      name: str(p.name, 120) || key,
      kind: p.kind === 'base' ? 'base' : 'service',
      description: str(p.description, 500),
      instructions: str(p.instructions, 30_000),
      checklist,
      sort: Number.isFinite(Number(p.sort)) ? Number(p.sort) : 100,
      active: p.active !== false,
      updated_at: new Date().toISOString(),
      updated_by: admin.id,
    }
    const { data: prev } = await db.from('ob_playbooks').select('*').eq('key', key).maybeSingle()
    if (prev) await db.from('ob_playbook_versions').insert({ playbook_id: prev.id, snapshot: prev, created_by: admin.id })
    const { data, error } = await db.from('ob_playbooks').upsert(row, { onConflict: 'key' }).select('*').single()
    if (error) throw new HttpError(400, error.message)
    return json({ playbook: data })
  }

  if (action === 'admin.playbook.versions') {
    const { data: pb } = await db.from('ob_playbooks').select('id').eq('key', keyOf(body.key)).maybeSingle()
    if (!pb) return json({ versions: [] })
    const { data } = await db.from('ob_playbook_versions').select('id, created_at, snapshot').eq('playbook_id', pb.id).order('id', { ascending: false }).limit(20)
    return json({ versions: data ?? [] })
  }

  throw new HttpError(400, 'Unknown action.')
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  try {
    return await handle(req)
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status)
    console.error('onboarding-agent error', err)
    return json({ error: 'Something went wrong. Please try again.' }, 500)
  }
})
