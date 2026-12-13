namespace BusinessDirectory.Api.Data;

/// <summary>
/// What this build of the API needs from the database.
///
/// <para>
/// <b>Read <see cref="MinimumSchemaVersion"/> as "the oldest schema this code can run against",
/// not "the newest migration in the repository".</b> The two are different numbers and confusing
/// them is the whole point of this file. A build written to tolerate the schema both before and
/// after a migration declares the <i>lower</i> number, and that is what lets the API be deployed
/// first and the migration applied afterwards -- the order `docs/deployment.md` sets out for
/// `S0029`. A build that reads a column which does not exist yet declares the higher number, and
/// `db-verify` refuses to call the database ready for it.
/// </para>
///
/// <para>
/// Nothing here proves the claim is true. It records a decision, in the same commit as the code
/// that creates the requirement, where a reviewer can see it. What <c>SchemaContractTests</c>
/// guarantees is narrower and still worth having: a migration cannot be added to this repository
/// without someone saying whether the API needs it.
/// </para>
/// </summary>
public static class SchemaContract
{
    /// <summary>
    /// The lowest migration version this build can run against. Every migration numbered at or
    /// below it must be recorded in <c>dbo.SchemaVersions</c> before this build is deployed.
    ///
    /// <para>
    /// <b>Why 41.</b> It happens to be the highest migration present, which is usually the sign of
    /// a meaningless number -- here it is not. <c>S0041</c> adds <c>plans.award_limit</c>,
    /// <c>plans.language_limit</c>, <c>listing_media.label</c>, <c>listings.managed_by</c> and
    /// <c>dbo.listing_visible_attributes</c>, and this build selects all five in ordinary queries
    /// with no probe and no fallback: the owner's media and attributes screens, the public listing
    /// page, the plan screen and the staged-copy writer. Against an <c>S0040</c> database they
    /// answer 500. So this migration cannot be deployed after its API, which is the difference
    /// between it and <c>S0039</c>.
    /// </para>
    ///
    /// <para>
    /// <b>Why it was 34, kept because the reasoning is the same shape.</b> Not because <c>S0034</c> was the highest migration
    /// present -- that would make this number meaningless. It is 34 because the code in this build
    /// reads objects from <c>S0034</c> in ordinary queries, with no feature flag, no
    /// <c>COL_LENGTH</c> or <c>OBJECT_ID</c> probe and no fallback, so against an <c>S0029</c>
    /// database those queries fail at runtime rather than degrading:
    /// </para>
    ///
    /// <list type="bullet">
    /// <item><c>S0030</c> -- the taxonomy's third tier is a <c>categories</c> row at level 0, which
    /// the pre-S0030 <c>categories_three_levels</c> CHECK forbids. <c>AdminTaxonomyEndpoints.cs</c>
    /// maps <c>/segments</c> (GET and POST) and says so at line 34: "A segment (level 0, S0030)".
    /// Creating one against the old constraint is a constraint violation.</item>
    /// <item><c>S0031</c> -- its <c>listing_pending_changes</c> table is referenced by no code in
    /// this build (0 occurrences), and <c>S0034</c> drops it. Required only because it sits below
    /// the minimum; see the note on gaps below.</item>
    /// <item><c>S0032</c> -- <c>dbo.taxonomy_suggestions</c> is read and written directly, e.g.
    /// <c>AdminSuggestionEndpoints.cs:340, 375, 403</c>.</item>
    /// <item><c>S0033</c> -- <c>subscriptions.source</c>, <c>grant_reason</c> and
    /// <c>granted_by_admin_id</c> are selected and joined in
    /// <c>SuperAdminSubscriptionEndpoints.cs:245, 256, 264</c>.</item>
    /// <item><c>S0034</c> -- <c>listings.staged_for_listing_id</c> appears in 13 files and
    /// <c>is_placeholder</c> in 11, including <c>WHERE</c> and <c>JOIN</c> clauses such as
    /// <c>AdminListingEndpoints.cs:185</c> and <c>AdminPendingChangeEndpoints.cs:128, 192, 194</c>.
    /// It also rewrites the <c>listing_entitlements</c> view, which 19 files read. <b>This is the
    /// migration that sets the number.</b></item>
    /// </list>
    ///
    /// <para>
    /// <b>Why every migration below the minimum is required, not just this one.</b> The check is a
    /// set difference, not a comparison of highest numbers. A journal holding S0030-S0033 but not
    /// S0034 is a partial application, and so is one with a gap in the middle -- which DbUp can
    /// produce if a lower-numbered script is added after a higher one has already run. Only "every
    /// required script is present" distinguishes those from a database that is genuinely ready.
    /// </para>
    /// </summary>
    /* Raised from 34 to 36 by the multiple-SEO-configuration work. S0036 adds page_meta.name and
       page_meta.is_active, and AdminSeoEndpoints selects both on every read -- so this build cannot
       run against a database without it, and saying so here is how that is found at deploy time
       rather than by the first staff member to open the SEO panel.

       S0035 is swept in by the same move. It was tolerated above the minimum because nothing read
       the default it changes; it is below the minimum now, so it is simply required. Nothing about
       S0035 changed, only the floor. */
    /* Raised to 37 by account deletion. The code reads dbo.users.deletion_scheduled_for and
       writes the 'deletion_pending' status, so a database without S0037 would fail at the moment an
       owner pressed Delete rather than at startup -- which is exactly the kind of late failure this
       declaration exists to turn into an early one. */
    /* Raised to 38 by the city-first URL work. `UrlSlugs` INSERTs into, UPDATEs and DELETEs from
       dbo.url_slugs on every category, segment and area that is created, renamed or deleted, with
       no OBJECT_ID probe and no fallback -- so against an S0037 database the first rename in the
       admin panel would fail on a table that does not exist. Declared here so db-verify refuses the
       database before the deployment rather than after it.

       dbo.slug_history is *not* what sets this number. That table has existed since S0001; what
       changed is that something finally reads and writes it. */
    /* Raised to 42 by the category icon picker. `categories.icon_key` is selected unconditionally
       by two endpoints a visitor and a staff member hit immediately -- `/public/homepage`, which is
       the homepage's own data, and `/admin/popular-categories` -- and written by
       `/admin/popular-categories/{id}`. There is no COL_LENGTH probe and no fallback, so against an
       S0041 database the public homepage answers 500 rather than showing fewer icons. S0042 must
       therefore be applied before this build is deployed, the same order S0041 needed. */
    /* Raised to 43 by custom roles. `SuperAdminEndpoints.ListRoles` selects from
       `dbo.role_permission_revocations` on every read of the Roles screen, and
       `SuperAdminRoleEndpoints.SetPermissions` writes to it, with no OBJECT_ID probe and no
       fallback -- and `R003_roles_permissions.sql`, which runs on every migrate, now joins against
       it too. Against an S0042 database the Roles screen fails and the seed errors, so S0043 is
       applied before this build. */
    /* Raised to 44 by the Services section. `OwnerServiceEndpoints` and `AdminServiceEndpoints`
       read and write `dbo.service_requests` in ordinary queries, and both notify through
       `dbo.notifications` with the two kinds and the `service_request` subject that S0044 adds to
       its two CHECKs -- so against an S0043 database the owner's Services screen fails, and a
       request would not even be written, because the refused notification row shares its
       transaction. Applied before this build, not after. */
    /* Raised to 45 by the media storage budget. `MediaBudget` UPDATEs `dbo.media_storage_account`
       and INSERTs into `dbo.media_storage_reservations` on the reservation path of *every* upload,
       with no OBJECT_ID probe and no fallback, and it throws deliberately when the ledger row is
       missing rather than letting an upload through unmetered. So against an S0044 database every
       upload fails -- which is the safe direction to fail in, and still a failure. S0045 is applied
       before this build is deployed.

       Worth being explicit about the alternative that was rejected: the budget could have treated a
       missing table as "no cap configured" and allowed the upload. That would make the deployment
       order not matter, at the price of a window in which uploads are silently unmetered, which is
       the one thing this whole feature exists to prevent. */
    /* Raised to 46 by the retained-subscription table. `RetainedSubscriptions` INSERTs into
       `dbo.retained_subscriptions` and UPDATEs `dbo.subscription_payments.retained_subscription_id`
       on the path a super admin takes to delete a listing that has been paid for -- no OBJECT_ID
       probe and no fallback, deliberately. Against an S0045 database that one action fails with a
       500 instead of deleting anything, which is the safe direction: the alternative was to let the
       delete proceed without retaining the record, and erasing a payment history silently is the
       single thing S0046 exists to prevent. Everything else in the build is unaffected, so this is
       a narrower requirement than S0045's was -- and still a requirement. **S0046 is applied before
       this build is deployed.** */
    /* Raised to 47 by the uploaded category icon. `categories.icon_storage_key` is selected
       unconditionally by the same two endpoints `icon_key` is -- `/public/homepage`, which is the
       homepage's own data, and `/admin/popular-categories` -- with no COL_LENGTH probe and no
       fallback, and `media-reconcile` reads it when it decides which objects in the bucket are
       orphans. Against an S0046 database the public homepage answers 500, which is the same failure
       mode S0042 had and is why that one is declared too. **S0047 is applied before this build is
       deployed.**

       The alternative -- probing for the column and omitting the icon when it is absent -- was
       rejected for the reason it is always rejected here: it turns a deployment-order mistake into
       a site that looks fine and is quietly missing a feature, found weeks later. */
    public const int MinimumSchemaVersion = 47;

    /// <summary>
    /// Migrations numbered above <see cref="MinimumSchemaVersion"/> that this build deliberately
    /// does not need, each with the reason, keyed by version number.
    ///
    /// <para>
    /// This is the deploy-first case written down. A migration listed here may be absent from the
    /// database when this build ships, because the code was written to work without it.
    /// </para>
    ///
    /// <para>
    /// It exists to stop the declaration going quietly stale. <c>SchemaContractTests</c> fails when
    /// a migration is present that is neither at-or-below the minimum nor listed here, so adding
    /// <c>S0035</c> turns the build red until someone either raises the minimum or states here why
    /// the API does not need it. "Forgot to think about it" is not one of the options.
    /// </para>
    /// </summary>
    public static readonly IReadOnlyDictionary<int, string> ToleratedAbove = new Dictionary<int, string>
    {
        /* S0048 is the one entry, and it is here rather than as a raised minimum because it is
           honest: it adds a CHECK constraint and the API reads no column that S0047 did not already
           give it. The application never depends on that constraint to behave correctly -- the icon
           endpoints write `icon_storage_key` and `icon_byte_size` in one statement or clear both in
           one statement, so they cannot produce the row it refuses.

           What the constraint is for is everything that is not those endpoints: a repair script, a
           later endpoint, a row fixed by hand. So this build runs against a database without it,
           and a database without it is one bad UPDATE away from a storage ledger that cannot be
           balanced. Apply it; this entry says the deployment need not wait for it. */
        [48] = "Adds a CHECK constraint only. The API reads no new column and cannot write the row "
             + "it refuses, so this build runs with or without it. S0047 is the one that must be "
             + "applied first.",

        /* Otherwise empty, because the minimum is otherwise the highest migration present.

           S0039 and S0040 were listed here while the minimum was 38, each with the reason this
           build could run without it: S0039's three notification kinds are written after the
           request has committed and the failure is caught and logged, and S0040's category
           placement is data while its `url_tombstones` reads and writes are wrapped in
           `IF OBJECT_ID(...) IS NOT NULL`. Both entries are gone rather than kept, because
           `SchemaContractTests` refuses a version at or below the minimum: it is a statement about
           what may be absent, and neither may be absent now.

           S0044 is deliberately not listed either, for the reason recorded above the constant.

           S0043 is deliberately not listed either: a reference seed that re-runs on every migrate
           reads its table, so there is no deployment in which it may be absent.

           S0042 is deliberately not listed either, for the same reason as S0041 and recorded above
           the constant: its column is read on the homepage's own query path.

           S0041 is deliberately not listed either. The minimum was raised to it instead, because
           this build reads `plans.award_limit`, `plans.language_limit`, `listing_media.label`,
           `listings.managed_by` and `dbo.listing_visible_attributes` in ordinary queries with no
           COL_LENGTH probe and no fallback. Against an S0040 database the owner's media screen,
           the attributes screen, the public listing page and the plan screen all fail rather than
           degrade, so the migration has to be applied before this API is deployed -- not after,
           which is the order S0029 and S0039 could use and this one cannot. */
    };
}
