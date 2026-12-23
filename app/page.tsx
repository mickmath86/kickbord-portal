import { redirect } from "next/navigation"
import { connection } from "next/server"
import { getStaff } from "@/lib/staff"

export const instant = false

// The portal has no public home page. Kickbord staff land on intakes; clients
// land on their dashboard; signed-out visitors are sent to /login by the proxy.
export default async function Home() {
  await connection()
  if (await getStaff()) redirect("/admin/intakes")
  redirect("/dashboard")
}
