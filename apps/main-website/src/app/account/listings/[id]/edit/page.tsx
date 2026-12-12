import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ListingEditor, type SectionOutstanding } from "@/components/account/ListingEditor";
import { ListingNav } from "@/components/account/ListingNav";
import { ListingSection } from "@/components/account/ListingSection";
import { MediaUploader } from "@/components/account/MediaUploader";
import { MoveMediaButton } from "@/components/account/MoveMediaButton";
import { RemoveAboutItemButton } from "@/components/account/RemoveAboutItemButton";
import { RemoveMediaButton } from "@/components/account/RemoveMediaButton";
import { AddLinkForm } from "@/components/account/AddLinkForm";
import { RemoveLinkButton } from "@/components/account/RemoveLinkButton";
import { RenameLinkForm } from "@/components/account/RenameLinkForm";
import { LockIcon } from "@/components/account/VerifiedFeatures";
import { ListingForm } from "@/components/ListingForm";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState } from "@/components/ui/EmptyState";
import { getCategories, getLocalities } from "@/lib/api";
import {
  describePendingChanges,
  describeStatus,
  getListingAttributes,
  getListingContent,
  getListingFaqs,
  getListingLinks,
  getListingMedia,
  getMyListing,
  getOpeningHours,
} from "@/lib/owner-api";
import { completionOf, filled, filledTo, overallCompletion } from "@/lib/listing-completion";
import { discardChangesAction, saveListingAction, startChangesAction } from "../../../actions";
import { HoursForm } from "../hours/HoursForm";
import { AddContentForm, AddFaqForm } from "../about/AddForms";
import { AttributeForm } from "../about/AttributeForm";

export const metadata: Metadata = { title: "Edit listing" };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    /** `created=1` after the listing was saved for the first time, from the add-a-business form. */
    created?: string;
    /** `discarded=1` after a staged edit was thrown away, so the page can say so. */
    discarded?: string;
    /** `editing=1` after a copy was taken, so the first thing the owner reads is what that means. */
    editing?: string;
    /** `started=1` after a new listing was begun, so the page says what to do with it. */
    started?: string;
    /** A message from an action that failed, so it is not swallowed by a redirect. */
    error?: string;
  }>;
};

/** The `<details>` ids, so the action area can open the section a missing field is in. */
const SECTION = {
  details: "section-details",
  photos: "section-photos",
  hours: "section-hours",
  about: "section-about",
  links: "section-links",
} as const;

/* Every field on the business-details form lives in that one section, so a refused submission
   always has somewhere to send the owner. Written out rather than defaulted, so adding a field to
   another section cannot quietly point at the wrong heading. */
const FIELD_SECTIONS: Record<string, string> = {
  name: SECTION.details,
  categorySlug: SECTION.details,
  localitySlug: SECTION.details,
  addressLine: SECTION.details,
  pincode: SECTION.details,
  phonePrimary: SECTION.details,
  phoneWhatsapp: SECTION.details,
  websiteUrl: SECTION.details,
  description: SECTION.details,
};

/**
 * The four kinds of media, exactly as the photos screen described them.
 *
 * `addLabel` and the two heading fields are per kind because awards are the only kind that carries
 * a heading of its own (S0041), and the only one whose allowance is separate from the banners'.
 */
const MEDIA_KINDS = [
  {
    kind: "logo" as const,
    title: "Logo",
    blurb: "Your shop or brand mark. Shown beside the business name.",
    accept: "image/jpeg,image/png,image/webp",
    maxLabel: "JPEG, PNG or WebP, up to 8 MB.",
    addLabel: "Add your logo",
  },
  {
    kind: "photo" as const,
    title: "Banner images",
    blurb: "Pictures of the place, the work or the products. The first one is what visitors see on the search results.",
    accept: "image/jpeg,image/png,image/webp",
    maxLabel: "JPEG, PNG or WebP, up to 8 MB each.",
    addLabel: "Add a banner image",
  },
  {
    kind: "video" as const,
    title: "Video",
    blurb: "A short clip. MP4 only.",
    accept: "video/mp4",
    maxLabel: "MP4, up to 64 MB.",
    addLabel: "Add a video",
  },
  {
    kind: "award" as const,
    title: "Awards and certifications",
    blurb: "A certificate, licence or award, each with its own heading. Shown in a section of its own.",
    accept: "image/jpeg,image/png,image/webp",
    maxLabel: "JPEG, PNG or WebP, up to 8 MB each.",
    addLabel: "Add an award or certification",
    headingLabel: "What is it called?",
    headingPlaceholder: "FSSAI licence",
  },
];

/** The three kinds of amenity the about screen asks for, in the order it asked for them. */
const ATTRIBUTE_KINDS = [
  { kind: "offering", placeholder: "Filter coffee" },
  { kind: "language", placeholder: "Telugu" },
  { kind: "amenity", placeholder: "Wi-Fi" },
] as const;

/**
 * Everything about one listing, on one screen.
 *
 * This replaces nine separate screens -- edit, preview, photos, hours, about, links, promote, ads
 * and plan -- reached through a row of links that an owner had to work their way along to find out
 * what was still empty. The business information is now a set of collapsible sections, each saying
 * how much of itself is filled in, and the two subscription screens stay where they were: a plan is
 * not a field on a form.
 *
 * <b>The forms are the same forms.</b> `ListingForm`, `HoursForm`, `AddFaqForm`, `AddContentForm`,
 * `AttributeForm`, `MediaUploader`, `AddLinkForm` and the per-item buttons are imported from where
 * they already lived, with the server actions they already posted to. Nothing about saving changed
 * except that the business-details form now has two buttons instead of one.
 *
 * The old section screens redirect here, so a bookmark still works and there is one place to edit
 * each thing rather than two that could drift apart.
 */
export default async function EditListingPage({ params, searchParams }: Props) {
  const [{ id: rawId }, { created, discarded, editing, started, error: actionError }] =
    await Promise.all([params, searchParams]);
  if (!/^\d{1,15}$/.test(rawId)) notFound();
  const id = Number(rawId);

  /* One round of requests for the whole screen. Each section used to fetch its own on a page of
     its own; gathering them here is what lets a heading say "40%" before it is opened. */
  const [result, categories, localities, hours, faqs, content, attributes, links, media] = await Promise.all([
    getMyListing(id),
    getCategories(),
    /* The areas, for a listing that has never been public. A new one is started in the area of the
       owner's first listing -- a row needs one before anybody has said which -- so the field below
       is where they put it right. Loaded unconditionally because it is cached for 300s and shared
       with the public pages. */
    getLocalities("hyderabad"),
    getOpeningHours(id),
    getListingFaqs(id),
    getListingContent(id),
    getListingAttributes(id),
    getListingLinks(id),
    getListingMedia(id),
  ]);

  if (!result.ok) {
    if (result.status === 404) notFound(); // also what another owner's listing looks like
    return (
      <div className="mx-auto max-w-3xl px-5 py-10 sm:px-8">
        <EmptyState tone="error" mark="&#9888;" title="We could not load this listing">
          <p>{result.message}</p>
        </EmptyState>
      </div>
    );
  }

  const listing = result.data;
  const verified = listing.verified;

  /* Which of three things this page is looking at (S0034).

     `published`  a listing on the site. It is not edited here: its sections are edited on a
                  complete copy, so that nothing reaches the public page until a moderator approves
                  all of it together. This page then offers to take that copy, or to continue the
                  one that exists.
     `isCopy`     that copy. Everything is editable, nothing is public, and Submit sends the whole
                  listing -- every section -- for review.
     otherwise    a draft, a rejection, or a new listing nobody has saved yet: edited in place, as
                  it always has been, because there is no public version to protect. */
  const staged = listing.pendingChanges ?? null;
  const published = listing.status === "active";
  /* A listing that has been started and not yet filled in carries an internal name, because
     `listings_name_not_blank` will not accept an empty one. The owner never typed it, so it must
     not appear anywhere they can read it or, worse, save it back unchanged.

     `isPlaceholder` comes from the API, not from a query string: the server knows whether this row
     has been saved, and a `?started=1` on the URL would be a guess that survives a refresh and a
     shared link. The heading says what the screen is, and `shown.name` below starts empty so the
     field is genuinely blank. */
  const displayName = listing.isPlaceholder ? "Your new listing" : listing.name;
  const isCopy = (listing.stagedForListingId ?? null) !== null;
  /* The area is still a choice while no moderator has seen the listing. The API applies the same
     rule, and refuses the change otherwise; this only decides which control is drawn. */
  const mayChooseArea = !isCopy && (listing.status === "draft" || listing.status === "rejected");
  const shown = {
    name: listing.isPlaceholder ? "" : listing.name,
    categorySlug: listing.categorySlug,
    /* Blank for a listing nobody has filled in yet, exactly as the name is, and for the same
       reason. `locality_id` is NOT NULL, so the row has to carry an area from the moment it is
       created -- but that seed is a placeholder for the column, not a choice the owner made. Shown
       as theirs, it is a wrong area submitted by somebody who never saw a question.

       Blank here, the select falls to its own "Choose the area" option and its `required`; the
       server refuses the save too, because ListingValidator already fails a blank localitySlug
       with "Choose the area where the business is located." So there is no path that saves the
       seed: the owner must answer before anything is kept. */
    localitySlug: listing.isPlaceholder ? "" : listing.localitySlug,
    addressLine: listing.addressLine,
    pincode: listing.pincode,
    phonePrimary: listing.phonePrimary,
    phoneWhatsapp: listing.phoneWhatsapp,
    websiteUrl: listing.websiteUrl,
    managedBy: listing.managedBy,
    description: listing.description,
  };

  // ---------------------------------------------------------------- what is filled in
  /* Counted from the values the API returned, never from a constant. The two fields a reviewer
     needs -- an address and a description of at least 20 characters -- are the same two
     `ListingReadiness` gates Submit on, so this section reading 100% and Submit being accepted are
     the same statement. */
  const detailsCompletion = completionOf([
    { label: "business name", done: filled(shown.name) },
    { label: "category", done: filled(shown.categorySlug) },
    /* `shown`, not `listing`: the seeded area has a name, so reading it from the listing
       marked this done before the owner had chosen anything. */
    { label: "area", done: filled(shown.localitySlug) },
    { label: "address", done: filled(shown.addressLine) },
    { label: "phone number", done: filled(shown.phonePrimary) },
    { label: "a description of at least 20 characters", done: filledTo(shown.description, 20) },
    { label: "pincode", done: filled(shown.pincode), optional: true },
    { label: "WhatsApp number", done: filled(shown.phoneWhatsapp), optional: true },
    { label: "website", done: filled(shown.websiteUrl), optional: true },
  ]);

  const photos = media.ok ? media.data.items.filter((item) => item.kind === "photo") : [];
  const videos = media.ok ? media.data.items.filter((item) => item.kind === "video") : [];
  const logos = media.ok ? media.data.items.filter((item) => item.kind === "logo") : [];
  const awards = media.ok ? media.data.items.filter((item) => item.kind === "award") : [];
  /* Nothing is required of a plan that does not include media, so the section reads 100% rather
     than holding the listing at an incompleteness the owner cannot act on without paying. */
  const photosCompletion = completionOf(
    verified
      ? [
          { label: "at least one banner image", done: photos.length > 0 },
          { label: "a logo", done: logos.length > 0, optional: true },
          { label: "a video", done: videos.length > 0, optional: true },
          { label: "an award or certification", done: awards.length > 0, optional: true },
        ]
      : [],
  );

  const intervals = hours.ok ? hours.data.intervals : [];
  const hoursCompletion = completionOf([
    { label: "opening hours for at least one day", done: intervals.length > 0 },
  ]);

  const aboutCompletion = completionOf([
    { label: "at least one question and answer", done: faqs.ok && faqs.data.items.length > 0 },
    { label: "a paragraph about the business", done: content.ok && content.data.items.length > 0 },
    {
      label: "what you offer, speak or provide",
      done: attributes.ok && attributes.data.items.length > 0,
    },
  ]);

  const linkItems = links.ok ? links.data.items : [];
  const linksCompletion = completionOf([
    { label: "a website or social link", done: linkItems.length > 0 },
  ]);

  const overall = overallCompletion([
    detailsCompletion,
    photosCompletion,
    hoursCompletion,
    aboutCompletion,
    linksCompletion,
  ]);

  /* The first section with something outstanding opens itself, so a half-built listing shows the
     gap rather than a column of closed headings. A finished one opens nothing. */
  const firstIncomplete = [
    detailsCompletion.percent < 100 ? "details" : null,
    photosCompletion.percent < 100 ? "photos" : null,
    hoursCompletion.percent < 100 ? "hours" : null,
    aboutCompletion.percent < 100 ? "about" : null,
    linksCompletion.percent < 100 ? "links" : null,
  ].find(Boolean);

  /* What the action area lists above the two buttons, from the same counts the headings show. Only
     business details blocks a submission: the API asks for an address and a description and nothing
     else, so the other four are named as worth adding rather than as errors. Claiming otherwise
     here would be a rule enforced in the browser and nowhere else. */
  const outstanding: SectionOutstanding[] = [
    { id: SECTION.details, title: "Business details", missing: detailsCompletion.missing, blocksReview: true },
    { id: SECTION.photos, title: "Photos and video", missing: photosCompletion.missing },
    { id: SECTION.hours, title: "Opening hours", missing: hoursCompletion.missing },
    { id: SECTION.about, title: "About, questions and amenities", missing: aboutCompletion.missing },
    { id: SECTION.links, title: "Website and social links", missing: linksCompletion.missing },
  ];

  const canNameLinks = links.ok ? (links.data.allowance.canNameLinks ?? links.data.allowance.verified) : false;
  const linksUsed = links.ok ? links.data.allowance.used : 0;

  /* A listing on the site, with no editor on the page. The alternative -- showing the forms and
     refusing each save -- would let an owner type for ten minutes before finding out. The API
     refuses those writes as well (StagedWrites), so this is the honest screen rather than the
     control. */
  if (published) {
    const counts = [
      media.ok ? `${media.data.items.length} photo${media.data.items.length === 1 ? "" : "s"} and videos` : null,
      hours.ok ? `${intervals.length} opening time${intervals.length === 1 ? "" : "s"}` : null,
      faqs.ok ? `${faqs.data.items.length} question${faqs.data.items.length === 1 ? "" : "s"}` : null,
      content.ok ? `${content.data.items.length} paragraph${content.data.items.length === 1 ? "" : "s"}` : null,
      attributes.ok ? `${attributes.data.items.length} amenit${attributes.data.items.length === 1 ? "y" : "ies"}` : null,
      links.ok ? `${linkItems.length} link${linkItems.length === 1 ? "" : "s"}` : null,
    ].filter(Boolean);

    return (
      <div className="mx-auto max-w-3xl px-5 py-10 sm:px-8">
        <Link href="/account/listings" className="text-sm font-bold text-brand-700 hover:underline">
          <span aria-hidden="true">&larr;</span> Back to my listings
        </Link>

        <div className="mt-4 border-b border-line pb-5">
          <p className="text-[11px] font-black tracking-[0.22em] text-muted">
            {listing.categoryName ? `${listing.categoryName.toUpperCase()} \u00b7 ` : null}
              {listing.localityName.toUpperCase()}
          </p>
          <h1 className="mt-1 text-3xl leading-tight font-black tracking-tight text-brand-800">
            {displayName}
          </h1>
          <p className="mt-2 text-muted">{describeStatus(listing.status).help}</p>
          <ListingNav listingId={listing.id} current="edit" verified={verified} />
          <p className="mt-2">
            {/* No category yet means no public path, so there is nothing to link to. */}
            {listing.url ? (
              <Link href={listing.url} className="text-sm font-black text-brand-700 hover:underline">
                View public page <span aria-hidden="true">&rarr;</span>
              </Link>
            ) : null}
          </p>
        </div>

        {actionError ? (
          <p role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {actionError}
          </p>
        ) : null}

        {discarded ? (
          <p role="status" className="mt-5 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800">
            Those changes are gone. Your listing on the site is unchanged.
          </p>
        ) : null}

        <div className="mt-6 rounded-2xl border border-line bg-white p-6 shadow-[0_8px_28px_#002a3410]">
          <h2 className="text-lg font-black text-brand-800">This listing is on the site</h2>
          <p className="mt-2 text-sm text-muted">
            It holds {counts.length > 0 ? counts.join(", ") : "nothing yet"}. To change any of that,
            we take a copy for you to work on. Your page keeps working exactly as it is, and when you
            send the copy for review we publish every change together.
          </p>

          {staged ? (
            <div
              className={`mt-5 rounded-lg border px-4 py-3 text-sm ${
                staged.status === "rejected"
                  ? "border-red-200 bg-red-50 text-red-900"
                  : staged.status === "pending_review"
                    ? "border-amber-300 bg-amber-50 text-amber-900"
                    : "border-brand-200 bg-brand-50 text-brand-800"
              }`}
            >
              <p className="font-black">{describePendingChanges(staged).label}</p>
              <p className="mt-1">{describePendingChanges(staged).help}</p>
              {staged.reviewNote ? (
                <p className="mt-2">
                  <span className="font-black">What to change:</span> {staged.reviewNote}
                </p>
              ) : null}

              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Link
                  href={`/account/listings/${staged.listingId}/edit`}
                  className="rounded-full bg-brand-700 px-5 py-2 text-sm font-black text-white hover:bg-brand-800"
                >
                  {staged.status === "pending_review" ? "See what you sent" : "Carry on editing"}
                </Link>
                <form action={discardChangesAction.bind(null, listing.id)}>
                  <button
                    type="submit"
                    className="cursor-pointer rounded-full border border-current px-4 py-1.5 text-xs font-black hover:underline"
                  >
                    Discard these changes
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <form action={startChangesAction.bind(null, listing.id)} className="mt-5">
              <button
                type="submit"
                className="cursor-pointer rounded-full bg-brand-700 px-7 py-3 text-base font-extrabold text-white hover:bg-brand-800"
              >
                Edit this listing
              </button>
              <p className="mt-2 text-sm text-muted">
                Nothing changes on the site until you send the copy to us and we approve it.
              </p>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-5 py-10 sm:px-8">
      <Link href="/account/listings" className="text-sm font-bold text-brand-700 hover:underline">
        <span aria-hidden="true">&larr;</span> Back to my listings
      </Link>

      <div className="mt-4 border-b border-line pb-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-black tracking-[0.22em] text-muted">
              {listing.categoryName ? `${listing.categoryName.toUpperCase()} \u00b7 ` : null}
              {listing.localityName.toUpperCase()}
            </p>
            <h1 className="mt-1 text-3xl leading-tight font-black tracking-tight text-brand-800">
              {displayName}
            </h1>
          </div>
          <StatusBadge status={listing.status} />
        </div>
        <p className="mt-2 text-muted">{describeStatus(listing.status).help}</p>

        {/* The whole listing, from the same section figures shown below, so the two can never
            disagree. */}
        <p className="mt-3 text-sm font-black text-brand-700">
          {overall.percent}% complete
          {overall.missing.length > 0 ? (
            <span className="font-bold text-muted"> &middot; {overall.missing.length} still to add</span>
          ) : null}
        </p>

        {/* Promote, Ads and Plan belong to the listing, not to a copy of it: a staged copy is
            deleted when the edit is approved, and the API refuses a payment for one. So the nav
            points at the published listing whenever this page is showing its copy. */}
        <ListingNav
          listingId={listing.stagedForListingId ?? listing.id}
          current="edit"
          verified={verified}
        />

        {listing.status === "active" ? (
          <p className="mt-2">
            {/* No category yet means no public path, so there is nothing to link to. */}
            {listing.url ? (
              <Link href={listing.url} className="text-sm font-black text-brand-700 hover:underline">
                View public page <span aria-hidden="true">&rarr;</span>
              </Link>
            ) : null}
          </p>
        ) : null}
      </div>

      {listing.status === "rejected" && listing.reviewNote ? (
        <p className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <span className="font-black">What to change:</span> {listing.reviewNote}
        </p>
      ) : null}

      {discarded ? (
        <p role="status" className="mt-5 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800">
          Those changes are gone. You are editing what is on the site now.
        </p>
      ) : null}

      {actionError ? (
        <p role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {actionError}
        </p>
      ) : null}

      {/* This page *is* the copy. The one thing it has to make unmistakable is that the live page
          has not changed -- that is the whole point of editing a copy, and an owner who does not
          realise it will keep pressing Save. Every section below is editable and none of it is
          public. */}
      {isCopy ? (
        <div
          className={`mt-5 rounded-lg border px-4 py-3 text-sm ${
            listing.status === "rejected"
              ? "border-red-200 bg-red-50 text-red-900"
              : listing.status === "pending_review"
                ? "border-amber-300 bg-amber-50 text-amber-900"
                : "border-brand-200 bg-brand-50 text-brand-800"
          }`}
        >
          <p className="font-black">
            {listing.status === "pending_review"
              ? "These changes are with us"
              : listing.status === "rejected"
                ? "These changes need work"
                : "You are editing a copy"}
          </p>
          <p className="mt-1">
            {listing.status === "pending_review"
              ? "We are checking every section you changed. Your listing stays on the site exactly as it is until they are approved."
              : listing.status === "rejected"
                ? "We could not publish these changes. Your listing is still on the site as it was; change what you need to and send it again."
                : "Change anything here \u2014 photos, hours, questions, links. None of it is on the site until you press Submit and we approve it, and then all of it goes together."}
          </p>
          {listing.reviewNote ? (
            <p className="mt-2">
              <span className="font-black">What to change:</span> {listing.reviewNote}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Link
              href={`/account/listings/${listing.stagedForListingId}/edit`}
              className="text-xs font-black underline"
            >
              See the listing that is on the site
            </Link>
            <form action={discardChangesAction.bind(null, listing.stagedForListingId ?? 0)}>
              <button
                type="submit"
                className="cursor-pointer rounded-full border border-current px-4 py-1.5 text-xs font-black hover:underline"
              >
                Discard these changes
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {/* A new listing nobody has saved yet. It exists so that a photo, an opening time and a
          question have something to belong to; saying so is better than an owner wondering why
          their unsaved listing is already in the list. */}
      {listing.isPlaceholder ? (
        <p role="status" className="mt-5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="font-black">Not saved yet.</span> Fill in as much as you like across all
          five sections \u2014 photos, hours, questions and links are all ready to use \u2014 then press
          Save changes or Submit for review at the bottom.
        </p>
      ) : null}

      {editing ? (
        <p role="status" className="mt-5 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800">
          This is your copy of the listing, with everything that is on the site now. Change whatever
          you need to; the live page stays as it is until we approve it.
        </p>
      ) : null}

      {started ? (
        <p role="status" className="mt-5 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800">
          Started. Every section is ready to use, including photos \u2014 nothing is saved until you
          press Save changes.
        </p>
      ) : null}

      {created ? (
        <p role="status" className="mt-5 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800">
          <span className="font-black">Saved as a draft.</span> Nobody else can see it yet. The other
          sections are open now &mdash; add what you like, then press Submit for review at the
          bottom.
        </p>
      ) : null}

      <ListingEditor
        action={saveListingAction.bind(null, listing.id)}
        initialValues={{
          name: shown.name,
          categorySlug: shown.categorySlug ?? "",
          localitySlug: shown.localitySlug,
          addressLine: shown.addressLine ?? "",
          pincode: shown.pincode ?? "",
          phonePrimary: shown.phonePrimary,
          phoneWhatsapp: shown.phoneWhatsapp ?? "",
          websiteUrl: shown.websiteUrl ?? "",
          managedBy: shown.managedBy ?? "",
          description: shown.description ?? "",
        }}
        fieldSections={FIELD_SECTIONS}
        outstanding={outstanding}
      >
        <div className="mt-6 space-y-4">
        {/* ---------------------------------------------------------------- business details */}
        <ListingSection
          id={SECTION.details}
          title="Business details"
          blurb="The name, where you are, how to reach you, and what you do. An address and a description are what we need before we can review it."
          completion={detailsCompletion}
          defaultOpen={firstIncomplete === "details" || firstIncomplete === undefined}
        >
          {/* The area is a choice until a moderator has seen the listing, and fixed afterwards.
              A staged copy keeps the area of the listing it stands in for, so it is fixed too. */}
          {mayChooseArea && localities ? (
            <ListingForm
              categories={categories}
              localities={localities}
              canSetManagedBy={verified}
              listingId={id}
            />
          ) : (
            <ListingForm
              categories={categories}
              lockedLocalityName={listing.localityName}
              canSetManagedBy={verified}
              listingId={id}
            />
          )}
        </ListingSection>

        {/* ---------------------------------------------------------------- photos and video */}
        <ListingSection
          id={SECTION.photos}
          title="Photos, video and awards"
          blurb={
            verified
              ? "Your logo, up to four banner images, a video, and up to two awards or certifications."
              : undefined
          }
          completion={photosCompletion}
          defaultOpen={firstIncomplete === "photos"}
          locked={!verified}
          badge={verified ? undefined : "Verified plan"}
        >
          {!verified ? (
            <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
              <LockIcon className="size-3.5 shrink-0" />
              <span>
                Your logo, banner images, video and awards are part of the Verified plan.{" "}
                <Link
                  href={`/account/listings/${id}/subscription`}
                  className="font-black text-brand-700 hover:underline"
                >
                  See the plan
                </Link>
                .
              </span>
            </p>
          ) : !media.ok ? (
            <EmptyState tone="error" mark="&#9888;" title="We could not load your photos">
              <p>{media.message}</p>
            </EmptyState>
          ) : (
            <div className="space-y-8">
              <p className="text-sm text-muted">
                How much you can add depends on your plan. This listing is on{" "}
                <span className="font-bold text-ink">{media.data.allowance.planName}</span>.
              </p>

              {MEDIA_KINDS.map((section) => {
                const own = media.data.items.filter((item) => item.kind === section.kind);
                const limit =
                  section.kind === "logo"
                    ? media.data.allowance.logoLimit
                    : section.kind === "photo"
                      ? media.data.allowance.photoLimit
                      : section.kind === "award"
                        ? media.data.allowance.awardLimit
                        : media.data.allowance.videoLimit;
                const used = own.length;

                return (
                  <section key={section.kind}>
                    <h3 className="font-black text-brand-800">
                      {section.title}{" "}
                      <span className="text-sm font-bold text-muted">
                        {used} of {limit}
                      </span>
                    </h3>
                    <p className="mt-1 text-sm text-muted">{section.blurb}</p>

                    {own.length > 0 ? (
                      <ul className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3">
                        {own.map((item, index) => (
                          <li key={item.id} className="rounded-lg border border-line p-2">
                            {section.kind === "video" ? (
                              <video src={item.url} controls className="w-full rounded" />
                            ) : (
                              /* eslint-disable-next-line @next/next/no-img-element -- an owner upload of unknown size */
                              <img src={item.url} alt="" className="aspect-square w-full rounded object-cover" />
                            )}
                            {item.label ? (
                              <p className="mt-2 text-xs font-bold break-words text-ink">{item.label}</p>
                            ) : null}
                            {item.isHidden ? (
                              <p className="mt-2 text-xs text-muted">
                                Kept, but over your plan&apos;s allowance, so it is not shown publicly.
                              </p>
                            ) : null}
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <RemoveMediaButton listingId={id} mediaId={item.id} what={section.kind} />
                              {/* Order is only worth changing when there is more than one of a kind. */}
                              {own.length > 1 ? (
                                <span className="flex gap-1">
                                  <MoveMediaButton
                                    listingId={id}
                                    mediaId={item.id}
                                    direction="up"
                                    disabled={index === 0}
                                  />
                                  <MoveMediaButton
                                    listingId={id}
                                    mediaId={item.id}
                                    direction="down"
                                    disabled={index === own.length - 1}
                                  />
                                </span>
                              ) : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    {used < limit ? (
                      <div className="mt-3">
                        <MediaUploader
                          listingId={id}
                          kind={section.kind}
                          label={section.addLabel}
                          accept={section.accept}
                          maxLabel={section.maxLabel}
                          headingLabel={section.headingLabel}
                          headingPlaceholder={section.headingPlaceholder}
                        />
                      </div>
                    ) : (
                      <p className="mt-3 text-sm text-muted">
                        All {limit} used. Remove one to add another.
                      </p>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </ListingSection>

        {/* ---------------------------------------------------------------- opening hours */}
        <ListingSection
          id={SECTION.hours}
          title="Opening hours"
          blurb="Your listing shows Open now or Closed from these, in Hyderabad time. Available on every plan."
          completion={hoursCompletion}
          defaultOpen={firstIncomplete === "hours"}
        >
          {hours.ok ? (
            <HoursForm listingId={id} initial={hours.data.intervals} />
          ) : (
            <EmptyState tone="error" mark="&#9888;" title="We could not load your hours">
              <p>{hours.message}</p>
            </EmptyState>
          )}
        </ListingSection>

        {/* ---------------------------------------------------------------- about, FAQs, amenities */}
        <ListingSection
          id={SECTION.about}
          title="About, questions and amenities"
          blurb="What you offer, the questions people ask, and a paragraph or two in your own words."
          completion={aboutCompletion}
          defaultOpen={firstIncomplete === "about"}
        >
          {attributes.ok ? (
            <div className="space-y-6">
              {ATTRIBUTE_KINDS.map((section) => (
                <AttributeForm
                  key={section.kind}
                  listingId={id}
                  kind={section.kind}
                  heading={attributes.data.kinds[section.kind] ?? section.kind}
                  placeholder={section.placeholder}
                  suggestions={attributes.data.suggestions[section.kind] ?? []}
                  items={attributes.data.items
                    .filter((a) => a.kind === section.kind)
                    .map((a) => ({ id: a.id, label: a.label }))}
                  used={attributes.data.items.filter((a) => a.kind === section.kind).length}
                  /* Languages are part of the Verified plan (S0041) and carry their own allowance;
                     offerings and amenities keep the flat cap. 0 renders the row locked. */
                  max={
                    section.kind === "language"
                      ? attributes.data.languageLimit
                      : attributes.data.maxPerKind
                  }
                />
              ))}
            </div>
          ) : null}

          {faqs.ok ? (
            <div className="mt-8 border-t border-line pt-6">
              {faqs.data.items.length > 0 ? (
                <ul className="mb-4 space-y-3">
                  {faqs.data.items.map((faq) => (
                    <li key={faq.id} className="rounded-lg border border-line px-4 py-3">
                      <div className="flex items-start justify-between gap-3">
                        <p className="min-w-0 font-black text-ink">{faq.question}</p>
                        <RemoveAboutItemButton
                          listingId={id}
                          itemId={faq.id}
                          kind="faq"
                          label={faq.question}
                        />
                      </div>
                      <p className="mt-1 text-sm whitespace-pre-line text-muted">{faq.answer}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
              <AddFaqForm
                listingId={id}
                limit={faqs.data.limit}
                used={faqs.data.used}
                planName={faqs.data.planName}
              />
            </div>
          ) : null}

          {content.ok ? (
            <div className="mt-8 border-t border-line pt-6">
              {content.data.items.length > 0 ? (
                <ul className="mb-4 space-y-3">
                  {content.data.items.map((section, index) => (
                    <li key={section.id} className="rounded-lg border border-line px-4 py-3">
                      <div className="flex items-start justify-between gap-3">
                        <p className="min-w-0 font-black text-ink">{section.heading}</p>
                        <RemoveAboutItemButton
                          listingId={id}
                          itemId={section.id}
                          kind="content"
                          label={section.heading}
                        />
                      </div>
                      <p className="mt-1 text-sm whitespace-pre-line text-muted">{section.body}</p>
                      {index >= content.data.limit ? (
                        <p className="mt-2 text-xs text-muted">
                          Over your plan&apos;s allowance, so this one is not shown publicly. It is kept.
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              <AddContentForm
                listingId={id}
                limit={content.data.limit}
                used={content.data.used}
                planName={content.data.planName}
              />
            </div>
          ) : null}
        </ListingSection>

        {/* ---------------------------------------------------------------- links */}
        <ListingSection
          id={SECTION.links}
          title="Website and social links"
          blurb="Add as many as you like, on any plan. Naming them is part of the Verified plan; otherwise they are Link 1, Link 2 and so on."
          completion={linksCompletion}
          defaultOpen={firstIncomplete === "links"}
        >
          {!links.ok ? (
            <EmptyState tone="error" mark="&#9888;" title="We could not load your links">
              <p>{links.message}</p>
            </EmptyState>
          ) : (
            <>
              {linkItems.length > 0 ? (
                <ul className="mb-5 divide-y divide-line rounded-lg border border-line">
                  {linkItems.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <p className="font-black text-ink">{item.displayLabel ?? item.label}</p>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className="text-sm break-all text-brand-700 hover:underline"
                        >
                          {item.url}
                        </a>
                      </div>
                      <div className="flex w-full flex-wrap items-center gap-4 sm:w-auto sm:flex-nowrap">
                        {canNameLinks ? (
                          <RenameLinkForm listingId={id} linkId={item.id} label={item.label} />
                        ) : null}
                        <RemoveLinkButton
                          listingId={id}
                          linkId={item.id}
                          label={item.displayLabel ?? item.label}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mb-5 text-sm text-muted">No links yet.</p>
              )}

              <AddLinkForm listingId={id} canNameLinks={canNameLinks} nextNumber={linksUsed + 1} />
            </>
          )}
        </ListingSection>
        </div>
      </ListingEditor>
    </div>
  );
}
