import { redirect } from "next/navigation";

/**
 * The admin surface's front door: the dashboard.
 *
 * It forwarded to `/admin/listings` for as long as there was no dashboard to forward to, which is
 * also why the sidebar's Dashboard row did nothing (QA_STATUS 31o, 31s). `/admin/overview` exists
 * now, the row points at it, and this sends every saved link and the topbar logo to the same place
 * -- as `/super-admin` has always done with its own overview. The queue has not moved: it is still
 * `/admin/listings`, one press away in the sidebar.
 */
export default function HomePage() {
  redirect("/admin/overview");
}
