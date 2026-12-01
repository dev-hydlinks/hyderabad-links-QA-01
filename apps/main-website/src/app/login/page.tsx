import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/ui/AuthLayout";
import { type LoginTab, LoginTabs, readLoginTab } from "@/components/ui/LoginTabs";
import { getCustomerIfSignedIn } from "@/lib/customer-api";
import { safeCustomerNextPath } from "@/lib/customer-session";
import { getMeIfSignedIn } from "@/lib/owner-api";
import { safeNextPath } from "@/lib/session";
import { LoginForm } from "./LoginForm";
import { defaultDestination } from "./state";

export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ next?: string; tab?: string }> };

/** The words change with the tab; the form underneath does not, because the sign-in is the same. */
const COPY = {
  user: {
    title: "Sign in",
    subtitle: "Save the places you like and review the ones you have used. First time? The same steps create your account.",
    aside: {
      heading: "Welcome to Hyderabad Links",
      lead: "Hyderabad's local business directory.",
      points: [
        "Save any business to your favourites",
        "Review the places you have actually used",
        "No password to remember — just your mobile number",
      ],
    },
  },
  business: {
    title: "Welcome back",
    subtitle: "Sign in to manage your business. New here? The same steps create your account.",
    aside: {
      heading: "Welcome to Hyderabad Links",
      lead: "Hyderabad's local business directory.",
      points: [
        "Be found by customers searching your area",
        "Keep your details and digital profiles in one place",
        "Free to list, and reviewed before it goes live",
      ],
    },
  },
};

/**
 * This screen is for signing in to a realm you are not signed in to yet.
 *
 * The two tabs are two separate accounts on two separate cookies (D56), so "am I signed in?" has
 * two answers and the screen has to ask both. Whichever realms the browser already holds a session
 * in have nothing to offer here:
 *
 *   - that realm's tab is not rendered, so nobody is asked to sign in to an account they are
 *     already in — the defect this replaces showed a signed-in customer "User login" beside
 *     "Business login" after they clicked Register Your Business;
 *   - asking for that realm directly lands somewhere useful instead of on a pointless form;
 *   - holding both leaves nothing to do here at all.
 *
 * Both probes answer rather than redirect and treat an unreachable API as signed out, so a visitor
 * who really is logged out still reaches the form when the API is down.
 */
export default async function LoginPage({ searchParams }: Props) {
  const { next, tab } = await searchParams;
  const requested = readLoginTab(tab, next);

  const [customer, owner] = await Promise.all([getCustomerIfSignedIn(), getMeIfSignedIn()]);
  const held: Record<LoginTab, boolean> = { user: customer !== null, business: owner !== null };

  /* Where each realm's signed-in holder belongs instead of this page. The two hold `next` to
     different rules, so each is resolved with its own checker rather than a shared one. */
  const alreadyIn: Record<LoginTab, string> = {
    user: safeCustomerNextPath(next, defaultDestination("user")),
    business: safeNextPath(next, defaultDestination("business")),
  };

  if (held[requested]) redirect(alreadyIn[requested]);

  const offered = (["user", "business"] as const).filter((realm) => !held[realm]);
  if (offered.length === 0) redirect(alreadyIn.user);

  /* `requested` is offered -- the redirect above returned otherwise -- so it stays the active tab
     and the person lands on the sign-in they actually asked for. */
  const active = requested;
  const copy = COPY[active];
  /* The same resolved paths the redirects above use: where this sign-in lands when it succeeds.
     Checked rather than passed through, so an unsafe `next` never reaches the markup -- and checked
     per realm, because an owner may only be sent back inside /account while a customer may be sent
     back to the business page they were reading when they signed in to save it. */
  const destination = alreadyIn[active];

  /* Says whose session is already open, so the screen accounts for why only one sign-in is on
     offer. Without it, a customer sent here by Register Your Business sees a business-only form and
     no indication that the site knows who they are. */
  const signedInAs = customer?.name ?? customer?.phone ?? null;

  return (
    <AuthLayout
      title={copy.title}
      subtitle={
        <>
          {copy.subtitle}
          {signedInAs && active === "business" ? (
            <span className="mt-2 block text-sm">
              You are signed in as <strong className="font-bold text-ink">{signedInAs}</strong>. A
              business account is separate, so this step signs you in to yours.
            </span>
          ) : null}
        </>
      }
      aside={copy.aside}
    >
      <LoginTabs active={active} next={next} options={offered} />
      <div className="mt-5">
        <LoginForm next={destination} tab={active} />
      </div>
    </AuthLayout>
  );
}
