import { notFound, redirect } from "next/navigation";

type Props = { params: Promise<{ id: string }> };

/**
 * Promote used to be a screen of its own in every listing's navigation, which put a service we sell
 * where somebody was editing their phone number and made each listing look as though it had its
 * own advertising account.
 *
 * It is one panel in the Services section now (S0044), alongside the three nobody could ask for at
 * all -- a website, a video shoot, video editing -- and the words describing it come from the API,
 * so there is one description of what promotion is rather than two that could drift apart. This route
 * sends you there, so a bookmark or a link in an old email still works.
 *
 * The listing id is dropped deliberately: Services asks which business a request is about, and
 * asks it once for every service rather than per screen.
 */
export default async function Page({ params }: Props) {
  const { id } = await params;
  if (!/^\d{1,15}$/.test(id)) notFound();
  redirect("/account/services");
}
