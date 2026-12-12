# Media uploads: the strict limits and the R2 storage budget

What an upload must be, how the total size of the bucket is held under a cap, and — stated plainly —
what that cap does and does not promise about a Cloudflare bill.

## The per-file limits

| | Images (photo, logo, award) | Video |
|---|---|---|
| Maximum size | **500 KiB — 512,000 bytes** | **5 MiB — 5,242,880 bytes** |
| Formats | **PNG, JPEG** | **MP4** |
| MIME types | `image/png`, `image/jpeg` | `video/mp4` |
| Extensions | `.png`, `.jpg`, `.jpeg` | `.mp4` |

These are **ceilings, not targets**. 500 KiB is small on purpose: an unedited phone photo is two to
five megabytes and will be refused, and the owner has to resize or re-export first. That is the
intended behaviour — a directory listing needs a photo that loads on a phone, not one at camera
resolution, and the bucket has to stay inside a free allowance.

Everything else is refused, including SVG, GIF, WebP, MOV, AVI, MKV, and any video format that is
not MP4. **WebP was accepted until this work** and is not any more; rows uploaded while it was
allowed keep their content type and keep rendering. `MediaFile` decides what may be *added*, never
what may be served.

`MediaKind` has four members — `Logo`, `Photo`, `Video`, `Award`. **There is no `banner` kind.** The
staff screen labels photos "Banner", which is where that word comes from; the limit is the photo
limit. Per-listing counts come from the plan (`listing_entitlements`) and are **unchanged** by this
work.

## The three validation layers

| Layer | Where | What it is for |
|---|---|---|
| Browser | `MediaUploader.tsx`, `media-limits.ts` | Tells the owner in a second, not a minute. Skippable. |
| Next.js server action | `photos/actions.ts`, `media-actions.ts` | Stops the file travelling twice. Also not the control. |
| **API** | `MediaFile.Validate` | **The control.** Re-reads the bytes, walks the container. |

Nothing above the API is trusted, and the API trusts none of these:

- **the filename extension** — a `.jpg` that begins `MZ` is a Windows executable;
- **the browser's MIME type** — Chrome and Safari derive it from the extension;
- **the client-reported size** — the real length is read from the stream, and a declared length that
  disagrees with it is itself a refusal.

### Why a magic number is not enough

Sniffing the first bytes stops a renamed executable. It does not stop twelve valid bytes glued to
the front of a zip, and it does not stop a genuine QuickTime `.mov`, which carries the same `ftyp`
box an MP4 does — the old sniffer accepted those as `video/mp4`, and most browsers will not play
them. So each format is walked through its own container:

- **PNG** — signature, then the IHDR chunk (length 13, sane dimensions, valid bit depth and colour
  type), then the final IEND chunk including its fixed CRC `0xAE426082`. A truncated or padded file
  fails.
- **JPEG** — the marker segments are walked from SOI to SOS; a frame header (SOF) must be seen on
  the way, and the file must end with EOI. The entropy-coded data is not decoded, which would mean
  shipping a JPEG decoder.
- **MP4** — the top-level boxes are walked. The first must be `ftyp` with a major brand on the
  allow-list (`isom`, `iso2`, `iso4`, `iso5`, `iso6`, `mp41`, `mp42`, `avc1`, `mmp4`, `dash`,
  `M4V `; **not** `qt  ` or `3gp4`), a `moov` and an `mdat`/`moof` must be present, and the box
  lengths must tile the file exactly — which is what catches trailing data.

Only box headers are read, so the MP4 walk is a handful of seeks whatever the file size.

## The storage budget

```
Cloudflare R2 Standard free allowance   10 GB-month
Application hard cap                     8 GiB  = 8,589,934,592 bytes
Margin                                  ~1.4 GB
```

An R2 bucket has **no size limit and no spend limit of its own**, so nothing on the Cloudflare side
stops it growing past the free allowance. The limit has to sit in front of every upload, which is
`MediaBudget`.

### Why a reservation and not a count

"Sum the sizes, compare, then upload" is wrong the moment two uploads run at once: both read the
same total, both are allowed, and the bucket ends up over the cap. The budget is taken in two
phases instead:

1. **Reserve** — `UPDATE dbo.media_storage_account` takes an exclusive lock on the single ledger
   row, which serialises every reservation. Committed bytes plus live pending reservations plus this
   file are compared against the cap; a `pending` row is written, or the upload is refused with
   **507 Insufficient Storage**. No network call happens inside the lock.
2. **Upload** the bytes.
3. **Commit** — the reservation becomes committed bytes in the *same transaction* as the
   `listing_media` row, so the ledger and the gallery cannot disagree.

Any failure after step 1 releases the reservation and deletes the object. A reservation that is
never settled stops counting at `expires_at` (10 minutes), so a process that died does not hold
space — the only way the cap is briefly over-committed, and it errs towards refusing uploads.

### Why a ledger row and not `SUM(byte_size)`

Two reasons, and the first is a correctness bug waiting to happen. A staged copy of a published
listing **shares its photo's `storage_key`** with the published row (S0034), so two rows can name
one object; summing rows double-counts those bytes. Anything that sums the table must sum over
`DISTINCT storage_key` — `media-reconcile` groups by key, and the database check asserts the two
sums differ in exactly that case. The second reason is that a `SUM` cannot be reserved against.

### Deleting is not a refund

R2 bills storage by the GB-hour. Bytes that sat in the bucket for a fortnight have already been
charged for, and deleting them does not undo that. What a deletion restores is **headroom** — how
much more can be uploaded before the bucket passes the cap. `MediaBudget.RecordDeletionAsync`
clamps at zero so a drifted ledger cannot hand out space that does not exist.

## Reconciliation

```
dotnet run --project backend/BusinessDirectory.Api -- media-reconcile                     # report only
dotnet run --project backend/BusinessDirectory.Api -- media-reconcile --apply             # correct the ledger
dotnet run --project backend/BusinessDirectory.Api -- media-reconcile --apply --delete-orphans
```

A running total drifts, and every one of these is a real way for it to happen rather than a bug that
can be fixed:

- an upload stored its bytes, failed to record the row, and the compensating delete also failed;
- a delete removed the row and the object delete failed;
- something else put an object in the bucket — by hand, with rclone, or another environment pointed
  at the same bucket by mistake;
- the ledger was adopted on a bucket that already had objects in it.

The bucket is treated as authoritative, because R2 charges for what is in it. The report names
**orphans** (in the bucket, referenced by nothing — charged for, serving nothing), **missing** (rows
pointing at nothing — broken images), **size mismatches**, and the ledger **drift**. Orphans younger
than two hours are left alone: an upload in flight stores its object before its row exists.

`media-reconcile` never deletes a `listing_media` row. Which listing lost a photo is a decision for
a person.

## Operation and rate safeguards

R2's free allowance covers **operations as well as bytes**: Class A (writes, listings) and Class B
(reads) have separate monthly allowances.

- **Per-owner rate limit** — 12 upload attempts a minute, 120 an hour, counted from the reservations
  table, which doubles as the attempt log. *Attempts*, not successes, so a script failing validation
  over and over is still throttled.
- **Per-IP limit** — the existing global limiter in `Program.cs`.
- **Order of gates** — size and format are checked before a reservation is taken and before anything
  reaches the bucket, so a bad file costs zero Class A operations.
- **Kill switch** — `Media:UploadsDisabled=true` makes every upload answer 503 while reads, deletes
  and the rest of the site carry on. This is what makes a usage check actionable without a
  deployment.
- **Browser and server-action checks** stop a too-large file being sent at all, which is the
  cheapest saving of the lot.

Staff uploads are **not** per-user rate limited: staff are not a `users` row, so `user_id` is null
on their reservations. They are a handful of named accounts behind an MFA gate and the per-IP
limiter still applies. The **budget** applies to everybody.

### Reading the account's usage

There is no API in this project that reads Cloudflare's own usage figures, and deliberately so —
that would need an account-scoped API token stored server-side for a number that is only advisory.
Check it by hand in the Cloudflare dashboard (**R2 → Metrics**), or with the `cf` CLI, and if the
account allowance is at risk set `Media:UploadsDisabled=true`.

Cloudflare's usage metrics are also **delayed**, which is the second reason the cap does not rely on
them: by the time a metric showed the bucket over the allowance, the bytes would already be there.
The ledger is what enforces; the dashboard is what audits.

## Configuration

| Setting | Default | What it does |
|---|---|---|
| `Media:StorageCapBytes` | `8589934592` | The hard cap. Zero or negative falls back to the default rather than meaning "unlimited". |
| `Media:ReservationMinutes` | `10` | How long an in-flight upload may hold budget. |
| `Media:UploadsPerMinute` | `12` | Per-owner attempts a minute. |
| `Media:UploadsPerHour` | `120` | Per-owner attempts an hour. |
| `Media:UploadsDisabled` | `false` | The kill switch. |

Storage credentials (`Media:R2AccessKeyId`, `Media:R2SecretAccessKey`) stay in Azure App Service
settings or user-secrets. **Never in a file, ignored or not.** With nothing configured,
`IMediaStorage` is `UnconfiguredMediaStorage` and uploads answer 503 — which is the correct state
for QA until the bucket is verified.

**Standard storage only.** Infrequent Access is not enabled and must not be: it has a separate,
smaller free allowance and per-retrieval charges.

## What this does not promise

**This is not a guarantee of a zero bill, and must not be described as one.** The 8 GiB cap bounds
the bytes *this application* puts in *this bucket*. It does not bound a Cloudflare bill, because:

- the free allowance is **account-level**, shared with everything else in the account;
- it includes **Class A and Class B operation** allowances, which are not capped here, only
  rate-limited;
- R2 bills storage **by the GB-hour**, so deleted bytes have already accrued whatever they accrued;
- objects put in the bucket by anything other than this application are invisible until
  `media-reconcile` runs;
- Cloudflare's own pricing and allowances can change.

A truthful statement is: *uploads through this application cannot take this bucket past 8 GiB, and
the margin to the 10 GB-month storage allowance is about 1.4 GB.* Anything stronger would need the
account's billing state verified, which needs the `billing:read` scope this project does not hold.

## Tests

| What | Where |
|---|---|
| Limits, formats, container structure, spoofing, malformed files | `backend/BusinessDirectory.UnitTests/MediaFileTests.cs` (49 tests) |
| Valid fixtures at an exact byte length | `backend/BusinessDirectory.UnitTests/MediaFixtures.cs` |
| Cap defaults, kill switch, rate-limit fallbacks | `backend/BusinessDirectory.UnitTests/MediaStorageSettingsTests.cs` |
| Ledger arithmetic, reservations, expiry, deletion clamp, DISTINCT key rule | `database/sqlserver/checks/media_storage_budget.sql` |
| Authorization boundary, owner and staff | `backend/BusinessDirectory.IntegrationTests/OwnerMediaAccessTests.cs` |
| The limits agreeing across C# and both front ends | `scripts/media-limits.test.mjs` |
