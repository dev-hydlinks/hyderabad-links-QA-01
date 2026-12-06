# Where everything is

A navigation guide. When you want to change one feature, this tells you the handful of files that
feature lives in.

For the rules that govern changes — stack, architecture, what needs approval — read `CLAUDE.md`.
For what is happening right now, read `docs/QA_STATUS.md`.

---

## The one rule that explains the layout

```
browser  ->  its own Next.js server  ->  the API  ->  SQL Server
```

The browser never calls the API, and no website ever touches the database. A page or a server action
runs on the website's own server, and *that* calls the API with the signed-in person's token.

This is why every feature has two halves that look similar but are not duplicates: a `page.tsx` or
`actions.ts` in a website (which talks to the API) and an `*Endpoints.cs` in the API (which talks to
the database). If you are looking for "where the data comes from", you want the second one.

---

## Top level

| Folder | What is in it |
|---|---|
| `apps/main-website/` | The public site, the customer account and the business-owner dashboard |
| `apps/staff-website/` | One app holding both staff surfaces: `/admin` and `/super-admin` |
| `backend/BusinessDirectory.Api/` | The API. All business rules and every database query |
| `backend/BusinessDirectory.UnitTests/` | Fast tests, no database |
| `backend/BusinessDirectory.IntegrationTests/` | Endpoint tests, also no database (deliberately) |
| `database/sqlserver/` | The live database: migrations, seeds, checks |
| `database/migrations/`, `seeds/`, `checks/` | **History only.** The original PostgreSQL. Never run |
| `docs/` | Requirements, architecture, decisions, status |
| `scripts/` | Guard scripts that run in CI and keep conventions from drifting |
| `packages/config/` | The shared `tsconfig.base.json` both websites extend |
| `packages/api-client/` | Empty placeholder. Nothing imports it — see its README |
| `infrastructure/azure/` | Azure notes |
| `.github/workflows/` | CI and deployment |

---

## The three applications

### `apps/main-website` — public site + two dashboards

Three audiences share one Next.js app, separated by route:

| Routes | Who |
|---|---|
| `/`, `/search`, `/[category]/...`, `/areas/...`, `/blog`, `/about` … | anyone |
| `/my/*` | a signed-in **customer** (saves favourites, writes reviews) |
| `/account/*` | a signed-in **business owner** (manages listings) |

`/my` and `/account` are **different accounts**, not two views of one. Separate tables, cookies,
tokens and sign-ins. `docs/customer-identity-split.md` explains why; decision D56 is the rule.

```
src/app/            the routes (folder path = URL path)
src/components/     shared UI; account/ and my/ hold dashboard-only pieces; ui/ holds primitives
src/lib/            everything that talks to the API, plus formatting and types
src/proxy.ts        Next 16's middleware
```

### `apps/staff-website` — one app, two surfaces

```
src/app/login/          one sign-in with two tabs
src/app/admin/          moderation, categories, blog, SEO, homepage, reports, reviews
src/app/super-admin/    staff accounts, roles, audit log, featured shelf, subscriptions
src/components/minia/   the shell every staff screen sits in (MiniaShell, SidebarMenu, nav.ts)
src/lib/admin-api.ts    calls /api/v1/admin
src/lib/super-admin-api.ts   calls /api/v1/super-admin
```

`lib/admin-api.ts` and `lib/super-admin-api.ts` are kept separate **on purpose** — they target
different token audiences, and merging them is the one change that could let a bug cross between
surfaces.

### `backend/BusinessDirectory.Api` — the API

Minimal APIs, raw parameterised SQL, no ORM.

```
Program.cs        every route group is registered here, in audience order. Start reading here
Endpoints/        one file per feature per audience (Owner*, Admin*, SuperAdmin*, Public*, Customer*)
Auth/             OTP, tokens, sessions, passwords, MFA, permissions, SMS
Listings/         the business rules: validation, slugs, search, opening hours, attributes
Data/             SQL connections, migrations, schema contract, local-only commands
Media/            photo and video storage
Notifications/    email templates, the branded layout, sending and the recipient allow-list
Payments/         Cashfree gateway, payment settings, subscriptions
```

Route groups follow the audience, and each has its own token audience:

```
/api/v1/public        /api/v1/customer     /api/v1/me (business owners)
/api/v1/admin         /api/v1/super-admin  /api/v1/webhooks
```

**Every permission is enforced here.** Hiding a button in a website is never the control.

### Naming shortcut

The prefix on an endpoint file tells you the audience, so you can find a file from a URL and a URL
from a file:

| Prefix | Route group | Example |
|---|---|---|
| `Public*` | `/api/v1/public` | `PublicSearchEndpoints.cs` |
| `Customer*` | `/api/v1/customer` | `CustomerEndpoints.cs` |
| `Owner*`, `Me*` | `/api/v1/me` | `OwnerMediaEndpoints.cs` |
| `Admin*` | `/api/v1/admin` | `AdminSeoEndpoints.cs` |
| `SuperAdmin*` | `/api/v1/super-admin` | `SuperAdminFeaturedEndpoints.cs` |

---

## The database

```
database/sqlserver/migrations/   S0001… forward-only T-SQL, applied by DbUp. Never edit an applied one
database/sqlserver/seeds/        reference data (localities, categories, roles, plans) + dev samples
database/sqlserver/checks/       *_smoke.sql — insert, assert, roll back. Safe to re-run
database/sqlserver/manual/       scripts DbUp must never run: rollbacks, and finalising migrations
```

Two things that look like mistakes and are not:

- `S0008__search.notx` — the `.notx` suffix means **no transaction**. Full-text index changes cannot
  run inside one.
- `S0027` is missing from `migrations/`. It lives in `manual/`, applied by hand after a deployment
  is verified.

Commands (all read the same connection string, all print the target first — read that line):

```powershell
npm run db:migrate -- --what-if   # what would be applied. Changes nothing
npm run db:migrate                # apply
npm run db:check                  # run every smoke check
npm run db:check -- review        # run the ones matching "review"
```

---

## Scripts and tests

Four kinds, and it is worth knowing which is which:

| Where | What it checks | How to run |
|---|---|---|
| `scripts/check-*.test.mjs` | **Conventions.** Reads source and fails when a pattern drifts | `npm run test:scripts` |
| `backend/BusinessDirectory.UnitTests/` | Pure logic — validators, hashes, tokens | `dotnet test backend/BusinessDirectory.sln` |
| `backend/BusinessDirectory.IntegrationTests/` | Endpoints, routing, auth wiring. **No database** | same |
| `database/sqlserver/checks/*.sql` | Real SQL behaviour, in a transaction that rolls back | `npm run db:check` |

The `scripts/check-*` guards are unusual and the most useful thing to understand. Each one exists
because a real bug got through, and each pins the arrangement that fixed it — unused frontend
modules, missing confirmations on destructive staff actions, revalidation paths that match no route,
SQL readers used re-entrantly, the login screen offering a sign-in you already hold. They run
without a database or a browser, which is why they run in CI.

Everything at once:

```powershell
npm run verify
```

That is: migration check → script tests → typechecks → two production builds → .NET build → .NET
tests. Anything needing real rows belongs in `database/sqlserver/checks/` instead.

---

## Where configuration lives

Names only below. **No secret belongs in any file in this repository.**

| What | Where | Notes |
|---|---|---|
| API settings | `backend/BusinessDirectory.Api/appsettings.json` | non-secret defaults |
| Local API settings | `appsettings.Development.json` | git-ignored. Copy the `.example` |
| Connection string, API keys | `dotnet user-secrets` | never in a file, ignored or not |
| Website settings | `apps/*/.env.local` | git-ignored |
| Deployed website settings | Vercel project environment variables | set in the dashboard |
| Deployed API settings | Azure App Service application settings | set in Azure |

`appsettings.Development.json.example` is the list of keys worth knowing: `Sms:Provider`,
`Email:Provider`, `Payments:Provider`, `Payments:Environment`, `Hyonweb:*`, `OpenApi:Enabled`.

In QA the providers stay on `console`, which prints the login code to the API window instead of
sending anything. Changing one sends a real message to a real person.

---

## The pattern inside a feature folder

Owner features under `src/app/account/listings/[id]/` all follow the same shape, so once you have
read one you can navigate the rest:

```
page.tsx          the screen (a server component; reads data, renders the form)
actions.ts        the server actions the form posts to; these call the API
form-state.ts     types and constants shared by the action and the client form
SomeForm.tsx      the client component, when the screen needs interactivity
```

`form-state.ts` exists for a reason worth knowing: `actions.ts` starts with `"use server"`, and a
**type or constant** exported from such a file arrives as `undefined` in the browser instead of
failing loudly. Shared values go in their own file.

---

## Feature map

Paths are real. Where a feature spans several files, the most useful entry point is first.

| Feature | Frontend / UI | API | Business logic | Database | Tests |
|---|---|---|---|---|---|
| **Login & OTP** | `apps/main-website/src/app/login/` · `components/ui/LoginTabs.tsx` | `Endpoints/OwnerAuthEndpoints.cs` · `CustomerAuthEndpoints.cs` | `Auth/OtpFlow.cs` · `OtpCodes.cs` · `TokenService.cs` · `PhoneNumber.cs` | `S0002`, `S0003`, `S0026` | `OtpCodesTests.cs` · `TokenServiceTests.cs` · `PhoneNumberTests.cs` · `scripts/check-login-auth-state.test.mjs` |
| **SMS delivery** | — | — | `Auth/HyonwebSmsSender.cs` · `ISmsSender.cs` · `SmsSettings.cs` · `SmsTest.cs` | — | `HyonwebSmsSenderTests.cs` · `SmsSettingsTests.cs` |
| **Sessions & cookies** | `lib/session.ts` · `lib/customer-session.ts` · `lib/session-cookies.ts` | — | `Auth/SessionStore.cs` · `ActiveAccount.cs` | `S0003`, `S0026` | `SessionLifetimeTests.cs` · `scripts/check-session-lifetimes.test.mjs` |
| **Customer accounts** | `app/my/` · `lib/customer-api.ts` | `Endpoints/CustomerEndpoints.cs` · `FavouriteEndpoints.cs` | `Auth/CustomerAccess.cs` | `S0026`, `S0006` | `CustomerTokenTests.cs` · `checks/customer_identity_smoke.sql` |
| **Business registration** | `app/onboarding/` | `Endpoints/OwnerOnboardingEndpoints.cs` | `Listings/ListingWriter.cs` · `SlugGenerator.cs` | `S0002`, `S0015` | `SlugGeneratorTests.cs` · `checks/onboarding_smoke.sql` |
| **Listings (owner)** | `app/account/listings/` · `[id]/edit/` | `Endpoints/OwnerListingEndpoints.cs` · `OwnerOverviewEndpoints.cs` | `Listings/ListingValidator.cs` · `ListingReadiness.cs` · `StagedListings.cs` | `S0002`, `S0031`, `S0034` | `ListingValidatorTests.cs` · `ListingReadinessTests.cs` · `checks/staged_listings_smoke.sql` |
| **Listings (public)** | `app/[category]/[subcategory]/[slug]/` | `Endpoints/PublicDirectoryEndpoints.cs` | `Listings/PublicUrl.cs` · `CategoryTree.cs` | `S0001`, `S0030` | `PublicUrlTests.cs` · `CategoryTreeTests.cs` |
| **Business hours** | `app/account/listings/[id]/hours/` | `Endpoints/OwnerOpeningHoursEndpoints.cs` | `Listings/OpeningHours.cs` | `S0019` | `OpeningHoursTests.cs` |
| **Photos & media** | `app/account/listings/[id]/photos/` · `components/account/RemoveMediaButton.tsx` | `Endpoints/OwnerMediaEndpoints.cs` | `Media/MediaFile.cs` · `MediaStorage.cs` · `R2MediaStorage.cs` | `S0005`, `S0012`, `S0016` | `MediaFileTests.cs` · `MediaSettingsTests.cs` · `checks/media_smoke.sql` |
| **Links** | `app/account/listings/[id]/links/` · `components/account/RemoveLinkButton.tsx` | `Endpoints/OwnerLinkEndpoints.cs` | — | `S0009`, `S0029` | `LinkNormalisationTests.cs` · `checks/listing_links_smoke.sql` |
| **FAQs & About** | `app/account/listings/[id]/about/` · `components/account/RemoveAboutItemButton.tsx` | `Endpoints/OwnerListingContentEndpoints.cs` · `OwnerAttributeEndpoints.cs` | `Listings/ListingAttributes.cs` | `S0020`, `S0024` | `ListingAttributesTests.cs` · `ListingContentValidationTests.cs` |
| **Enquiries** | `components/EnquiryForm.tsx` · `app/account/enquiries/` | `Endpoints/EnquiryEndpoints.cs` | `Listings/EnquiryValidator.cs` | `S0004` | `EnquiryValidatorTests.cs` · `checks/enquiry_smoke.sql` |
| **Reviews** | `components/ReviewForm.tsx` · `Reviews.tsx` · `app/my/` | `Endpoints/ReviewEndpoints.cs` | `Listings/ReviewValidator.cs` | `S0004` | `ReviewValidatorTests.cs` · `checks/review_smoke.sql` |
| **Search** | `app/search/` · `components/SearchBox.tsx` · `SearchFilters.tsx` | `Endpoints/PublicSearchEndpoints.cs` · `SearchTuningEndpoints.cs` | `Listings/ListingSearchQuery.cs` · `LocalityLookupQuery.cs` | `S0008__search.notx`, `S0022` | `ListingSearchQueryTests.cs` · `checks/search_smoke.sql` |
| **Notifications & alerts** | `app/account/listings/[id]/alerts/` | `Endpoints/ListingAlertEndpoints.cs` · `OwnerAlertEndpoints.cs` | `Listings/ListingAlerts.cs` · `Notifications/` | `S0007`, `S0017`, `S0039` | `ListingAlertsTests.cs` · `EmailTemplatesTests.cs` · `EmailLayoutTests.cs` · `WelcomeEmailTests.cs` · `SubmissionEmailTests.cs` · `AllowListedEmailSenderTests.cs` · `RecipientAllowListTests.cs` · `checks/notification_smoke.sql` · `checks/notification_kinds_s0039.sql` |
| **Subscriptions** | `app/account/listings/[id]/subscription/` · `app/pricing/` | `Endpoints/OwnerSubscriptionEndpoints.cs` · `SuperAdminSubscriptionWriteEndpoints.cs` | `Payments/Subscriptions.cs` | `S0009`, `S0033` | `SubscriptionEmailTests.cs` · `checks/subscription_smoke.sql` |
| **Payments (Cashfree)** | `app/account/listings/[id]/subscription/` · `components/account/UpgradeButton.tsx` | `Endpoints/CashfreePaymentEndpoints.cs` | `Payments/PaymentGateway.cs` · `PaymentSettings.cs` | `S0009`, `S0035` | `PaymentSettingsTests.cs` · `SubscriptionAccessTests.cs` · `checks/subscription_smoke.sql` |
| **Advertising & promotion** | `app/account/listings/[id]/ads/` · `[id]/promote/` | `Endpoints/SuperAdminFeaturedEndpoints.cs` | — | `S0017` | `checks/homepage_curation_smoke.sql` |
| **SEO & metadata** | `apps/staff-website/src/app/admin/seo/` · `main-website/src/lib/api.ts` (`PAGE_META_TAG`) | `Endpoints/AdminSeoEndpoints.cs` · `PublicPageMetaEndpoints.cs` | — | `S0021`, `S0036` | `PageMetaAddressingTests.cs` · `scripts/check-seo-active-rule.test.mjs` |
| **Staff: moderation** | `apps/staff-website/src/app/admin/` | `Endpoints/AdminEndpoints.cs` · `AdminListingEndpoints.cs` · `AdminPendingChangeEndpoints.cs` | `Listings/ModerationQueueQuery.cs` | `S0003`, `S0031` | `ModerationQueueQueryTests.cs` · `checks/admin_moderation_smoke.sql` |
| **Staff: accounts & roles** | `apps/staff-website/src/app/super-admin/` | `Endpoints/SuperAdminAccountEndpoints.cs` · `AdminMfaEndpoints.cs` | `Auth/AdminAccess.cs` · `AdminPermissions.cs` · `Totp.cs` · `AuditLog.cs` | `S0003`, `S0014`, `S0028` | `AdminAccessTests.cs` · `TotpTests.cs` · `checks/admin_mfa_smoke.sql` |
| **Categories & areas** | `apps/staff-website/src/app/admin/categories/` · `locations/` | `Endpoints/AdminTaxonomyEndpoints.cs` · `AdminSuggestionEndpoints.cs` | `Listings/TaxonomyWriter.cs` · `TaxonomySuggestion.cs` | `S0001`, `S0030`, `S0032` | `TaxonomySuggestionTests.cs` · `scripts/check-taxonomy-tiers.test.mjs` |
| **Blog** | `app/blog/` · `staff-website/src/app/admin/blog/` | `Endpoints/BlogEndpoints.cs` | — | `S0023` | — |

---

## Tracing a change, end to end

Say a business owner reports that opening hours will not save.

1. **The screen** — `apps/main-website/src/app/account/listings/[id]/hours/page.tsx`
2. **What the form posts to** — `actions.ts` in the same folder
3. **The API client it calls** — a function in `apps/main-website/src/lib/owner-api.ts`
4. **The endpoint** — `backend/BusinessDirectory.Api/Endpoints/OwnerOpeningHoursEndpoints.cs`
5. **The rules and the SQL** — `backend/BusinessDirectory.Api/Listings/OpeningHours.cs`
6. **The table** — `database/sqlserver/migrations/S0019__opening_hours.sql`
7. **The tests** — `backend/BusinessDirectory.UnitTests/OpeningHoursTests.cs`

The same seven steps work for any row in the table above. If a step seems to be missing, it usually
means the feature has no logic of its own at that layer — not that you are looking in the wrong
place.
