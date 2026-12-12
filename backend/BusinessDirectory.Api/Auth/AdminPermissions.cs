namespace BusinessDirectory.Api.Auth;

/// <summary>
/// The permission codes seeded by database/sqlserver/seeds/reference/R003_roles_permissions.sql, split by which
/// surface may check them. Endpoints name a constant from here instead of a loose string, so a typo is a
/// build error rather than a permission that silently never matches.
///
/// The split matters: the ordinary admin surface (/api/v1/admin) must never gate on a super-admin
/// permission, because that would make a super-admin-only capability reachable with an admin token.
/// Super-admin work belongs on /api/v1/super-admin with its own token audience.
/// </summary>
public static class AdminPermissions
{
    // ---- ordinary admin work
    public const string ListingsView = "listings.view";
    public const string ListingsReview = "listings.review";
    public const string ReportsHandle = "reports.handle";

    /// <summary>
    /// <b>Obsolete.</b> "Mark listings verified" from before the paid plan existed.
    ///
    /// A listing is Verified because an active subscription grants the badge, which
    /// <c>dbo.listing_entitlements</c> computes against the clock -- not because somebody marked it.
    /// There is nothing left for this permission to guard, and an endpoint that started guarding
    /// something with it would be guarding a flag nothing can set.
    ///
    /// It is kept as a constant, and on neither surface list, for two reasons: the permission row
    /// still exists in production and removing it would be a database change for no functional
    /// gain, and <c>AdminPermissionBindingTests</c> names it to assert no endpoint ever gates on it.
    /// Being off <see cref="AdminSurface"/> is what stops <c>/api/v1/admin/me</c> advertising it to
    /// the admin site as a capability, which was the last place it was still visible.
    /// </summary>
    public const string ListingsVerify = "listings.verify";

    /// <summary>
    /// Categories, subcategories and localities: the lists every listing and every public URL is
    /// built from. Day-to-day admin work, but its own permission so it can be withheld from a
    /// moderator who should only triage the queue.
    /// </summary>
    public const string TaxonomyManage = "taxonomy.manage";

    /// <summary>
    /// Writing to an owner to ask them to correct something. On the admin surface because it is the
    /// natural end of reviewing a listing: the admin who finds the wrong phone number is the one who
    /// should be able to say so, and the alternative — rejecting the listing — is a blunter tool.
    /// </summary>
    public const string ListingsAlert = "listings.alert";

    /// <summary>
    /// Page titles, descriptions and indexing (S0021). Admin work: writing a page title is the same
    /// kind of editorial judgement an admin already applies to categories and localities, and making
    /// every title change wait on a super admin would mean most of them never happen.
    /// </summary>
    public const string SeoManage = "seo.manage";

    /// <summary>Writing and publishing blog posts (S0023). Editorial work, so admin.</summary>
    public const string BlogManage = "blog.manage";

    /// <summary>
    /// Which categories lead the homepage, and what the scrolling strip says (S0025). Editorial,
    /// like SEO and the blog, so admin — and one code for both, because they are the same job.
    /// Which *businesses* the homepage recommends is a different matter and stays super-admin only
    /// (ListingsFeature below): a category is a section of the directory, a business is a name the
    /// platform puts its own weight behind.
    /// </summary>
    public const string HomepageManage = "homepage.manage";

    /// <summary>
    /// Answering owners who ask us for advertising, promotion, a website or a video (S0044).
    ///
    /// Admin work, like the moderation queue: a request is somebody waiting for a reply, and making
    /// every reply wait on a super admin is how a queue stops being answered. It grants no authority
    /// over the listing itself -- accepting a promotion request does not put anybody on the
    /// homepage, which stays <see cref="ListingsFeature"/> and super-admin only.
    /// </summary>
    public const string ServicesManage = "services.manage";

    /// <summary>
    /// Correcting the facts of a listing that is already on the site, from the admin surface.
    ///
    /// A deliberately narrower thing than <see cref="ListingsEdit"/>, which stays super-admin only.
    /// The moderator who finds a wrong phone number or a business filed under the wrong category is
    /// the person who should be able to put it right -- the alternatives are rejecting a live
    /// listing or writing to the owner and waiting, and neither fixes a number a visitor is dialling
    /// today. What this permission does <b>not</b> reach is everything that is identity or money:
    ///
    ///   * the <b>name</b>, because a staff rename moves the public URL and leaves a permanent
    ///     redirect behind it (D62, D65). Changing what a business is called is not a correction.
    ///   * <b>managed_by</b>, which is part of what the Verified plan sells.
    ///   * creating, deleting, archiving or featuring, and the status: approve, reject, suspend and
    ///     reinstate already have their own routes and their own notifications.
    ///
    /// So an account holding this cannot reach anything on <see cref="SuperAdminOnly"/>, and
    /// <see cref="AdminAccess.Authorize"/> still refuses those codes on this surface whatever the
    /// account holds. Every edit is written to the audit log in the same transaction as the change.
    /// </summary>
    public const string ListingsEditModerated = "listings.edit.moderated";

    // ---- super-admin only (listed so the separation is visible in one place; not checked here)
    /* Writing listings lives here rather than on the admin surface. An admin reviews what owners
       submit and nothing more -- approve, reject, suspend, reinstate. Adding a business by hand,
       correcting its details and removing it are platform work, so they are reachable only with a
       super-admin token: Authorize() refuses these codes on /api/v1/admin even to an account that
       holds them. */
    /// <summary>
    /// Reading business owner accounts: who they are, how many listings they hold, and suspending
    /// one. Super-admin only, and it is the only surface that reads it — the admin site has no
    /// screen for it, because an admin moderates listings rather than the people behind them.
    ///
    /// It sat in <see cref="AdminSurface"/> until 2026-11-07 while being required by
    /// SuperAdminDirectoryEndpoints, which made <see cref="AdminAccess.AuthorizeSuper"/> refuse
    /// /accounts unconditionally — the surface check cannot pass for a code on the other list, no
    /// matter what the account holds. The `admin` role is still granted it by R003 and now cannot
    /// use it anywhere, which costs nothing: no admin endpoint has ever read it.
    /// </summary>
    public const string UsersView = "users.view";

    public const string ListingsCreate = "listings.create";
    public const string ListingsEdit = "listings.edit";
    public const string ListingsDelete = "listings.delete";

    /// <summary>
    /// Choosing which businesses the homepage recommends. Super-admin only, because it is not
    /// moderation: it decides what the platform puts its own name behind, and it is the one shelf a
    /// business would pay or ask to be on. Trending is beside it on the same page and cannot be
    /// chosen by anyone — it is counted from what visitors actually did.
    /// </summary>
    public const string ListingsFeature = "listings.feature";

    public const string AnalyticsView = "analytics.view";
    public const string DataExport = "data.export";
    public const string PlansManage = "plans.manage";
    public const string AdminsManage = "admins.manage";
    public const string AuditView = "audit.view";

    /// <summary>Permissions an /api/v1/admin endpoint is allowed to require.</summary>
    public static readonly string[] AdminSurface =
    [
        ListingsView, ListingsReview, ListingsAlert, ListingsEditModerated,
        ReportsHandle, TaxonomyManage, SeoManage, BlogManage, HomepageManage, ServicesManage,
    ];

    /// <summary>Permissions reserved for the super-admin surface.</summary>
    public static readonly string[] SuperAdminOnly =
    [
        ListingsCreate, ListingsEdit, ListingsDelete, ListingsFeature, UsersView,
        AnalyticsView, DataExport, PlansManage, AdminsManage, AuditView,
    ];

    /// <summary>Guards the rule above at the point of use, so a mistake shows up as a failing test, not a hole.</summary>
    public static bool IsAdminSurface(string permission) => AdminSurface.Contains(permission);
}
