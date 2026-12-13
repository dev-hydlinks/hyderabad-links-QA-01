import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/AccessDenied";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ListingStaffNav } from "@/components/ListingStaffNav";
import { PageTitle } from "@/components/minia/PageTitle";
import {
  PERMISSION_LISTINGS_EDIT,
  getListing,
  getListingMedia,
  getProfile,
  type MediaAllowance,
  type MediaItem,
} from "@/lib/super-admin-api";
import {
  deleteMediaAction,
  moveMediaAction,
  relabelMediaAction,
  setMediaHiddenAction,
  uploadMediaAction,
} from "../media-actions";
import {
  IMAGE_ACCEPT,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  VIDEO_ACCEPT,
  describeBytes,
} from "@/lib/media-limits";

export const metadata: Metadata = { title: "Photos" };
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string; error?: string }>;
};

/**
 * Staff managing a listing's logo, banners, video and awards.
 *
 * The section media was missing. Most listings on a directory like this are entered by staff for a
 * business that walked in or phoned, and that business has no account — so the one person holding
 * the shop's logo had nowhere to put it, while every other section of the same listing had a staff
 * screen.
 *
 * <b>Hiding comes before deleting, and the layout says so.</b> `listing_media.is_hidden` has existed
 * since S0005 with nothing in the API ever writing to it, so a moderator who needed a photo off a
 * public page had only deletion — which destroys the file and cannot be undone when the complaint
 * turns out to be mistaken. "Take off page" is a plain button; Delete is behind a confirmation.
 *
 * <b>The plan's allowance is shown, and enforced by the API.</b> Banners, video and awards are part
 * of the Verified plan (S0041). The temptation is to let staff past it — they are trusted — but
 * `dbo.listing_visible_media` applies the allowance when the public page is read (S0012, D10), so a
 * bypass would not publish anything; it would produce a staff member who believes they added a
 * photo nobody can see. The screen says what the plan allows instead.
 *
 * <b>When storage is not configured the form is not offered.</b> `uploadsAvailable` comes from the
 * API, which knows whether any `Media:*` configuration is present. QA has none, so uploads there
 * answer 503 — and a button that cannot work is worse than a sentence explaining why. Everything
 * that is a database operation, which is hiding, reordering, relabelling and deleting, keeps
 * working either way.
 */
export default async function StaffMediaPage({ params, searchParams }: Props) {
  const { id: rawId } = await params;
  const { done, error } = await searchParams;
  if (!/^\d{1,15}$/.test(rawId)) notFound();
  const id = Number(rawId);

  const [listing, media, me] = await Promise.all([getListing(id), getListingMedia(id), getProfile()]);
  const mayEdit = me.ok && me.data.permissions.includes(PERMISSION_LISTINGS_EDIT);

  if (me.ok && !mayEdit) {
    return <AccessDenied surface="super" permission={PERMISSION_LISTINGS_EDIT} what="this listing" />;
  }
  if (!listing.ok && listing.status === 404) notFound();

  const name = listing.ok ? listing.data.name : `Listing ${id}`;

  return (
    <>
      <PageTitle
        title={name}
        breadcrumb={[{ label: "Listings", href: "/super-admin/listings" }, { label: "Photos" }]}
        action={
          <Link href={`/super-admin/listings/${id}`} className="btn btn-outline-secondary">
            <i className="mdi mdi-arrow-left me-1" /> Listing
          </Link>
        }
      />

      <ListingStaffNav listingId={id} current="media" />

      {done ? (
        <div role="status" className="alert alert-success">
          {done}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="alert alert-danger">
          {error}
        </div>
      ) : null}

      {!media.ok ? (
        <div role="alert" className="alert alert-danger">
          {media.message}
        </div>
      ) : (
        <div className="row g-3">
          <div className="col-xl-4">
            <AddPanel listingId={id} allowance={media.data.allowance} />
          </div>
          <div className="col-xl-8">
            <FilesPanel listingId={id} items={media.data.items} allowance={media.data.allowance} />
          </div>
        </div>
      )}
    </>
  );
}

/** What the plan allows for one kind, and how much of it is in use. */
function allowanceFor(allowance: MediaAllowance, kind: string): { limit: number; used: number } {
  switch (kind) {
    case "logo":
      return { limit: allowance.logoLimit, used: allowance.logosUsed };
    case "photo":
      return { limit: allowance.photoLimit, used: allowance.photosUsed };
    case "video":
      return { limit: allowance.videoLimit, used: allowance.videosUsed };
    default:
      return { limit: allowance.awardLimit, used: allowance.awardsUsed };
  }
}

const KIND_LABELS: { value: string; label: string }[] = [
  { value: "logo", label: "Logo" },
  { value: "photo", label: "Banner" },
  { value: "video", label: "Video" },
  { value: "award", label: "Award or certification" },
];

function AddPanel({ listingId, allowance }: { listingId: number; allowance: MediaAllowance }) {
  return (
    <div className="card">
      <div className="card-body">
        <h4 className="card-title mb-1">Add a file</h4>
        <p className="card-title-desc mb-3">
          Images must be <strong>PNG or JPEG</strong>, up to {describeBytes(MAX_IMAGE_BYTES)} each. A
          video must be <strong>MP4</strong>, up to {describeBytes(MAX_VIDEO_BYTES)}. What the file
          actually is is decided from its contents, not from its name, and the bucket has a total
          size cap as well — an upload can be refused because storage is full rather than because
          anything is wrong with the file.
        </p>

        {!allowance.uploadsAvailable ? (
          /* Honest rather than hopeful. The API answers 503 for an upload in this state, so an
             upload form here would collect a file and throw it away. */
          <div role="status" className="alert alert-warning mb-0">
            <strong>Uploads are not available on this deployment.</strong>
            <p className="mb-0 mt-1 font-size-12">
              No media storage is configured, so there is nowhere to put a file. Everything below
              still works: a file already on the listing can be hidden, reordered, relabelled or
              deleted.
            </p>
          </div>
        ) : (
          <form action={uploadMediaAction.bind(null, listingId)} encType="multipart/form-data">
            <div className="mb-3">
              <label className="form-label" htmlFor="kind">
                What kind of file
              </label>
              <select id="kind" name="kind" className="form-select" required>
                {KIND_LABELS.map((kind) => {
                  const { limit, used } = allowanceFor(allowance, kind.value);
                  return (
                    <option key={kind.value} value={kind.value}>
                      {kind.label}
                      {limit === 0
                        ? ` — not on the ${allowance.planName} plan`
                        : ` — ${used} of ${limit} used`}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="mb-3">
              <label className="form-label" htmlFor="file">
                The file
              </label>
              <input
                id="file"
                name="file"
                type="file"
                required
                /* Both lists, because this one picker takes whichever kind the select above is
                   set to. The API checks the file against that kind, so a PNG chosen while "Video"
                   is selected is refused there. */
                accept={`${IMAGE_ACCEPT},${VIDEO_ACCEPT}`}
                className="form-control"
              />
            </div>

            <div className="mb-3">
              <label className="form-label" htmlFor="label">
                Heading <span className="text-muted">(awards only)</span>
              </label>
              <input id="label" name="label" maxLength={120} className="form-control" />
              <p className="form-text mb-0">
                Required for an award, ignored for everything else. A certificate with no caption is
                a picture of a piece of paper.
              </p>
            </div>

            <button type="submit" className="btn btn-primary">
              Upload
            </button>
          </form>
        )}

        <hr className="my-3" />
        <p className="text-muted font-size-12 mb-0">
          On the <strong>{allowance.planName}</strong> plan: {allowance.logoLimit} logo,{" "}
          {allowance.photoLimit} banners, {allowance.videoLimit} video, {allowance.awardLimit}{" "}
          awards.
          {allowance.limitsConfirmed ? "" : " These allowances are still provisional."} Anything over
          the allowance is hidden from the public page, never deleted — if the business renews, it
          comes back exactly as it was.
        </p>
      </div>
    </div>
  );
}

function FilesPanel({
  listingId,
  items,
  allowance,
}: {
  listingId: number;
  items: MediaItem[];
  allowance: MediaAllowance;
}) {
  return (
    <div className="card">
      <div className="card-body">
        <h4 className="card-title mb-1">On this listing</h4>
        <p className="card-title-desc mb-3">
          {items.length === 0
            ? "Nothing yet."
            : `${items.length} file${items.length === 1 ? "" : "s"}, grouped by kind and in the order the public page shows them.`}
        </p>

        {items.length === 0 ? null : (
          <div className="table-responsive">
            <table className="table align-middle mb-0 hl-stacked">
              <caption className="visually-hidden">
                Every file on this listing, with its kind, whether it is on the public page, and the
                controls to reorder, hide or delete it
              </caption>
              <thead>
                <tr>
                  <th scope="col">Preview</th>
                  <th scope="col">Kind</th>
                  <th scope="col">On the page</th>
                  <th scope="col">Order</th>
                  <th scope="col">Details</th>
                  <th scope="col" className="text-end">
                    Controls
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <MediaRow key={item.id} listingId={listingId} item={item} allowance={allowance} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function MediaRow({
  listingId,
  item,
  allowance,
}: {
  listingId: number;
  item: MediaItem;
  allowance: MediaAllowance;
}) {
  const { limit } = allowanceFor(allowance, item.kind);
  /* Over the allowance, so the public page does not show it whatever `is_hidden` says. Worth
     distinguishing from a deliberate hide: the fix is a plan, not a button. */
  const overAllowance = limit === 0;
  const kindLabel = KIND_LABELS.find((k) => k.value === item.kind)?.label ?? item.kind;

  return (
    <tr>
      <td data-label="Preview" style={{ width: 92 }}>
        {item.kind === "video" ? (
          <a href={item.url} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline-secondary">
            Open
          </a>
        ) : (
          /* A plain <img>, not next/image: these are staff-side previews of arbitrary external
             URLs, and routing them through the optimiser would mean configuring every storage host
             as a remote pattern to show a thumbnail nobody but staff sees. */
          /* eslint-disable-next-line @next/next/no-img-element */
          <a href={item.url} target="_blank" rel="noopener noreferrer" title="Open full size">
            <img
              src={item.url}
              alt={item.label ?? `${kindLabel} on this listing`}
              width={80}
              height={60}
              style={{ objectFit: "cover", borderRadius: 4, background: "#f1f1f1" }}
            />
          </a>
        )}
      </td>

      <td data-label="Kind">
        {kindLabel}
        {item.label ? <div className="text-muted font-size-12">{item.label}</div> : null}
      </td>

      <td data-label="On the page">
        {overAllowance ? (
          <span className="badge bg-warning">Over the plan</span>
        ) : item.isHidden ? (
          <span className="badge bg-secondary">Hidden</span>
        ) : (
          <span className="badge bg-success">Showing</span>
        )}
      </td>

      <td data-label="Order">
        <div className="btn-group btn-group-sm" role="group" aria-label={`Reorder this ${kindLabel}`}>
          <form action={moveMediaAction.bind(null, listingId, item.id, "up")}>
            <button type="submit" className="btn btn-outline-secondary" aria-label="Move earlier">
              <i className="mdi mdi-arrow-up" aria-hidden="true" />
            </button>
          </form>
          <form action={moveMediaAction.bind(null, listingId, item.id, "down")}>
            <button type="submit" className="btn btn-outline-secondary" aria-label="Move later">
              <i className="mdi mdi-arrow-down" aria-hidden="true" />
            </button>
          </form>
        </div>
      </td>

      <td data-label="Details" className="font-size-12 text-muted">
        {item.contentType.replace(/^(image|video)\//, "").toUpperCase()}
        {item.width && item.height ? ` · ${item.width}×${item.height}` : ""}
        <div>{Math.max(1, Math.round(item.byteSize / 1024))} KB</div>
      </td>

      <td data-label="Controls" className="text-end">
        <div className="d-inline-flex flex-wrap gap-1 justify-content-end">
          <form action={setMediaHiddenAction.bind(null, listingId, item.id, !item.isHidden)}>
            <button type="submit" className="btn btn-sm btn-outline-secondary">
              {item.isHidden ? "Put back on page" : "Take off page"}
            </button>
          </form>

          {item.kind === "award" ? (
            <form action={relabelMediaAction.bind(null, listingId, item.id)} className="d-inline-flex gap-1">
              <input
                name="label"
                defaultValue={item.label ?? ""}
                maxLength={120}
                aria-label="Award heading"
                className="form-control form-control-sm"
                style={{ width: 160 }}
              />
              <button type="submit" className="btn btn-sm btn-outline-primary">
                Save
              </button>
            </form>
          ) : null}

          <form action={deleteMediaAction.bind(null, listingId, item.id)}>
            <ConfirmButton
              label="Delete"
              title="Delete this file?"
              subject={item.label ?? kindLabel}
              confirmLabel="Delete file"
            >
              The file is removed and the bytes go with it. This cannot be undone. To take it off the
              public page and keep it, use <strong>Take off page</strong> instead.
            </ConfirmButton>
          </form>
        </div>
      </td>
    </tr>
  );
}
