import type { Metadata } from "next";
import Link from "next/link";
import { AuthLayout } from "@/components/ui/AuthLayout";

export const metadata: Metadata = { title: "Deletion scheduled", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ until?: string }> };

/**
 * Confirmation that the request was recorded, shown once, right after it is.
 *
 * The owner has just been signed out of every session, so this lives under the sign-in routes
 * rather than inside the account they can no longer open. The date comes from the API's response
 * to the request they just made; without it there is nothing to confirm and they are sent to sign
 * in, where the pending screen will tell them properly.
 */
export default async function DeletionRequestedPage({ searchParams }: Props) {
  const { until } = await searchParams;
  const deadline = until ? new Date(until) : null;
  const valid = deadline !== null && !Number.isNaN(deadline.getTime());

  return (
    <AuthLayout
      title="Your account is scheduled for deletion"
      subtitle={
        valid ? (
          <p>
            It will be deleted on{" "}
            <strong className="font-bold text-ink">
              {new Intl.DateTimeFormat("en-IN", {
                dateStyle: "full",
                timeStyle: "short",
                timeZone: "Asia/Kolkata",
              }).format(deadline)}
            </strong>
            . You have been signed out everywhere.
          </p>
        ) : (
          <p>Your request has been recorded and you have been signed out everywhere.</p>
        )
      }
      aside={{
        heading: "Changed your mind?",
        lead: "Nothing has been removed yet.",
        points: [
          "Sign in with the same number to cancel",
          "You have seven days from the request",
          "Your listings are exactly as you left them",
        ],
      }}
    >
      <div className="rounded-2xl border border-line bg-white p-6 text-[15px] shadow-[0_10px_30px_#002a3412]">
        <p className="text-muted">
          To cancel, sign in with the same mobile number. We will show you the deletion date and a
          button to keep the account.
        </p>
        <Link
          href="/login?tab=business"
          className="mt-5 block rounded-full bg-brand-700 px-5 py-3 text-center text-base font-extrabold text-white hover:bg-brand-800"
        >
          Sign in to cancel
        </Link>
      </div>
    </AuthLayout>
  );
}
