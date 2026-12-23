export type IntakeRow = {
  id: string
  status: string
  first_name: string | null
  last_name: string | null
  email: string | null
  phone: string | null
  company_name: string | null
  services: string[]
  services_labels: string[]
  gbp_mode: string | null
  created_at: string
  updated_at: string
  invited_at: string | null
  invited_by: string | null
  completed_at: string | null
  setup_completed_at: string | null
  progress_step_number: number | null
  progress_step_count: number | null
  percent: number
  invite_webhook: string
  archived_at: string | null
}

export type Stage = "sent" | "started" | "completed"

export function stageOf(r: Pick<IntakeRow, "status">): Stage {
  if (r.status === "completed") return "completed"
  if (r.status === "invited") return "sent"
  return "started"
}

export function stageLabel(r: IntakeRow | (Pick<IntakeRow, "status" | "percent" | "setup_completed_at">)) {
  const s = stageOf(r)
  if (s === "completed") return r.setup_completed_at ? "Completed, CRM set up" : "Completed"
  if (s === "sent") return "Sent, not opened"
  return `Started, ${r.percent ?? 0}%`
}

export function ago(iso?: string | null) {
  if (!iso) return ""
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return "just now"
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
}

export function fullName(r: { first_name: string | null; last_name: string | null }) {
  return [r.first_name, r.last_name].filter(Boolean).join(" ")
}
