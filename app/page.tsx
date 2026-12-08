import { redirect } from "next/navigation"

// The portal has no public home page. Signed-in users land on their dashboard;
// signed-out visitors are sent to /login by the auth middleware.
export default function Home() {
  redirect("/dashboard")
}
