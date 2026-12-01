import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/ui/AuthLayout";
import { RevokeForm } from "./RevokeForm";

export const metadata: Metadata = { title: "Account deletion pending", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ phone?: string; until?: string }> };

/**
 * What an owner sees when they sign in to an account that is waiting to be deleted.
 *
 * They are here because they verified a code: the sign-in consumed it and answered 409 instead of
 * issuing a session. So this page is only ever reached by somebody who has just proved they own
 * the number — which is why it may show the deadline at all. It is not linked from anywhere, and a
 * visitor who types the address without those values is sent to sign in.
 *
 * <b>The deadline is the server's.</b> It arrives as the UTC instant the API recorded and is
 * formatted here for reading. Nothing counts down in the browser: a countdown the browser computed
 * would be a countdown the browser could change, and the only clock that decides anything is the
 * one the finaliser reads.
 */
export default async function DeletionPendingPage({ searchParams }: Props) {
  const { phone, until } = await searchParams;

  const deadline = until ? new Date(until) : null;
  if (!phone || deadline === null || Number.isNaN(deadline.getTime())) {
    /* No proof of anything, so nothing is confirmed or denied -- not even that the number exists. */
    redirect("/login?tab=business");
  }

  const formatted = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(deadline);

  const daysLeft = Math.max(
    0,
    Math.ceil((deadline.getTime() - Date.now()) / (24 * 60 * 60 * 1000)),
  );

  return (
    <AuthLayout
      title="Your account is scheduled for deletion"
      subtitle={
        <>
          <p>
            You asked us to delete this account, so it is closed and cannot be used to manage your
            listings.
          </p>
          <p className="mt-2 font-bold text-brand-700">
            It will be deleted on {formatted}
            {daysLeft > 0 ? ` — about ${daysLeft} day${daysLeft === 1 ? "" : "s"} from now.` : "."}
          </p>
        </>
      }
      aside={{
        heading: "You can still change your mind",
        lead: "Nothing has been removed yet.",
        points: [
          "Cancel any time before the date above",
          "Your listings and details are exactly as you left them",
          "After that date the account cannot be restored",
        ],
      }}
    >
      <div className="rounded-2xl border border-line bg-white p-6 shadow-[0_10px_30px_#002a3412]">
        <h2 className="text-lg font-black text-ink">Changed your mind?</h2>
        <p className="mt-2 text-sm text-muted">
          We will text a code to the number you just verified. Once you enter it, the deletion is
          cancelled and you are signed straight back in.
        </p>

        <RevokeForm phone={phone} />

        <p className="mt-5 border-t border-line pt-4 text-xs text-muted">
          Some records are kept after deletion where we have to — payments and the entries that
          record them, for example. Everything else belonging to this account is removed.
        </p>
      </div>
    </AuthLayout>
  );
}
