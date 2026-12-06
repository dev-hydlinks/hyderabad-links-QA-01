import { LoadingScreen } from "@/components/minia/LoadingScreen";

/**
 * Shown while any /super-admin screen is being rendered on the server.
 *
 * As with /admin, one file covers the whole surface. A few of these screens are the slowest in the
 * app — the audit log and the subscription list both page over large tables — so this is the
 * surface where the difference is most visible.
 */
export default function SuperAdminLoading() {
  return <LoadingScreen title="this page" />;
}
