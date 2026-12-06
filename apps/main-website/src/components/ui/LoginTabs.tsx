import Link from "next/link";

/**
 * Which of the two public sign-in tabs is showing.
 *
 * The tabs are two *separate* authentications, not two labels on one. Each sends its own OTP, with
 * its own purpose, and opens an account in its own table:
 *
 *     user      -> `customers`, customer_login, the `customer` token audience, hl_cust_* cookies
 *     business  -> `users`,     owner_login,    the `owner` token audience,    hl_* cookies
 *
 * Nothing links them. The same mobile number may hold both, and holding one gives no access to the
 * other — which is the point: signing in to save a shop must never quietly create a business
 * account, as it did while there was one identity behind both tabs.
 *
 * A first-time number on the business tab goes to /onboarding to register a business. On the user
 * tab there is nothing to register, so it goes back to wherever they were.
 */
export type LoginTab = "user" | "business";

export const LOGIN_TABS: { id: LoginTab; label: string }[] = [
  { id: "user", label: "User login" },
  { id: "business", label: "Business login" },
];

/** Reads ?tab=, falling back to whatever the `next` path implies, then to the user tab. */
export function readLoginTab(tab: string | undefined, next: string | undefined): LoginTab {
  if (tab === "business" || tab === "user") return tab;
  // Links that mean business already say so in `next` (the owner CTAs point at /account/listings).
  return next?.startsWith("/account/listings") ? "business" : "user";
}

/**
 * The two tabs, or only the ones still worth offering.
 *
 * `options` exists because a tab is an invitation to sign in, and there is nothing to invite
 * somebody to in a realm whose session they already hold. A signed-in customer who clicks
 * "Register Your Business" needs the business tab and only that one; offering "User login" next to
 * it asks them to sign in to the account they are already signed in to.
 *
 * Below two options there is no choice left to present, so nothing is rendered: a `tablist` holding
 * one tab that links to the page it is already on is noise, and it tells a screen reader there is a
 * decision here when there is not. The page's own heading says which sign-in this is.
 */
export function LoginTabs({
  active,
  next,
  options = LOGIN_TABS.map((tab) => tab.id),
}: {
  active: LoginTab;
  next?: string;
  options?: LoginTab[];
}) {
  const shown = LOGIN_TABS.filter((tab) => options.includes(tab.id));
  if (shown.length === 0) return null;

  /* One option left: say which one, rather than drawing nothing.
   *
   * This used to `return null` on the reasoning that a single tab is not a choice and a `tablist`
   * holding one item lies to a screen reader. Both of those are still true, and the conclusion was
   * still wrong -- it was right about interaction and wrong about communication. A signed-in
   * customer who pressed Register Your Business arrived at an unlabelled mobile-number form with
   * the two familiar options simply gone, which reads as the page having lost them rather than as
   * the site knowing who you are.
   *
   * So the choice is removed and the label is not. It is a heading, not a tab: nothing to press,
   * nothing announced as selectable, and no second item implied.
   */
  const only = shown.length === 1 ? shown[0] : undefined;
  if (only) {
    return (
      <p className="rounded-xl border border-line bg-brand-50 px-4 py-3 text-center text-base font-extrabold text-brand-800">
        {only.label}
      </p>
    );
  }

  return (
    <div role="tablist" aria-label="Choose how to sign in" className="grid grid-cols-2 gap-3">
      {shown.map((tab) => {
        const selected = tab.id === active;
        const query = new URLSearchParams({ tab: tab.id });
        if (next) query.set("next", next);

        return (
          <Link
            key={tab.id}
            href={`/login?${query.toString()}`}
            role="tab"
            aria-selected={selected}
            className={`rounded-xl px-4 py-3 text-center text-base font-extrabold transition ${
              selected
                ? "bg-brand-700 text-white shadow-[0_6px_18px_#002a3426]"
                : "border border-line bg-brand-50 text-brand-800 hover:bg-brand-100"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}
