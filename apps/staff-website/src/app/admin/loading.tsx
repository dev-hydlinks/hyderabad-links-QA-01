import { LoadingScreen } from "@/components/minia/LoadingScreen";

/**
 * Shown while any /admin screen is being rendered on the server.
 *
 * One file for the whole moderation surface: `loading.tsx` applies to every nested route that does
 * not have its own, which is all eighteen of them. See `LoadingScreen` for why this is a skeleton
 * rather than a spinner.
 */
export default function AdminLoading() {
  return <LoadingScreen title="the moderation queue" />;
}
