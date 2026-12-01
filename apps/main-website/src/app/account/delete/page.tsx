import type { Metadata } from "next";
import Link from "next/link";
import { DeleteAccountForm } from "./DeleteAccountForm";

export const metadata: Metadata = { title: "Delete account", robots: { index: false, follow: false } };

/**
 * The page that explains what deleting the account means before anything is asked for.
 *
 * It is a page rather than a dialog because the explanation does not fit in one, and because the
 * decision deserves a moment away from whatever the owner was doing. The sections of this account
 * stay reachable from the sidebar, so leaving is one click.
 */
export default function DeleteAccountPage() {
  return (
    <div className="mx-auto max-w-2xl px-5 py-10 sm:px-8">
      <Link href="/account/settings" className="text-sm font-bold text-brand-700 hover:underline">
        <span aria-hidden="true">&larr;</span> Back to account settings
      </Link>

      <div className="mt-4 border-b border-line pb-5">
        <p className="text-[11px] font-black tracking-[0.22em] text-muted">BUSINESS OWNER</p>
        <h1 className="mt-1 text-3xl font-black tracking-tight text-brand-800">Delete your account</h1>
      </div>

      <div className="mt-6 rounded-2xl border border-red-200 bg-red-50/60 p-6">
        <h2 className="text-lg font-black text-red-900">What happens if you continue</h2>
        <ul className="mt-3 grid gap-2.5 text-[15px] text-red-900">
          <li>
            <strong className="font-black">You are signed out straight away</strong>, everywhere. The
            account cannot be used to manage your listings from that moment.
          </li>
          <li>
            <strong className="font-black">Deletion is scheduled, not immediate.</strong> You have
            seven days to change your mind.
          </li>
          <li>
            <strong className="font-black">You can cancel in those seven days</strong> by signing in
            with this number. We will show you the date and a button to keep the account.
          </li>
          <li>
            After that date your account, your businesses and their listings are removed and cannot
            be restored.
          </li>
          <li>
            <strong className="font-black">Some records are kept.</strong> Payments and the entries
            that record them stay, as do listings those payments belong to, which are taken off the
            site rather than erased. A business you share with someone else stays theirs.
          </li>
        </ul>
      </div>

      <div className="mt-6 rounded-2xl border border-line bg-white p-6 shadow-[0_8px_22px_#002a340b]">
        <h2 className="text-lg font-black text-ink">Confirm it is you</h2>
        <p className="mt-2 text-sm text-muted">
          We will text a 6-digit code to the number on this account. Nothing is scheduled until you
          enter it.
        </p>
        <DeleteAccountForm />
      </div>
    </div>
  );
}
