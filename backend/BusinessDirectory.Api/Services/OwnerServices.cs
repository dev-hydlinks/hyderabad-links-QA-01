namespace BusinessDirectory.Api.Services;

/// <summary>
/// The things an owner can ask us to do for them (S0044).
///
/// <para>
/// <b>None of these is a finished product, and this file does not pretend otherwise.</b> There is
/// no ad inventory, no video team rota and no website builder behind a button. What exists is the
/// ability to ask and somebody answering, so each entry carries <see cref="ServiceDefinition.Status"/>
/// and the screens read it out: a service that is <c>enquire</c> says "ask us and we will come back
/// to you", and one that is <c>planned</c> says it is not open yet and offers no form at all. The
/// one thing that must never happen here is a booking flow that ends nowhere.
/// </para>
///
/// <para>
/// Why a registry in code rather than a table: these five change when the business changes, not
/// when somebody edits a row, and every one of them needs words written by a person. The keys are
/// what the database stores, and `service_requests_service_check` holds the same five -- so a key
/// added here without the migration is refused by the database rather than written and unreadable.
/// </para>
/// </summary>
public static class OwnerServices
{
    /// <summary>Where a service has got to. Only <c>Enquire</c> accepts a request.</summary>
    public const string Enquire = "enquire";

    /// <summary>Described so an owner knows it is coming, but not open to ask about yet.</summary>
    public const string Planned = "planned";

    /// <summary>Longest note an owner may attach, matching `service_requests.note`.</summary>
    public const int MaxNoteLength = 1000;

    public sealed record ServiceDefinition(
        string Key,
        string Name,
        /// <summary>One line, for the card.</summary>
        string Summary,
        /// <summary>What it actually is, in plain words, for the panel.</summary>
        string Detail,
        /// <summary>What we would need from the owner. Empty where nothing is needed yet.</summary>
        string Needs,
        /// <summary><see cref="Enquire"/> or <see cref="Planned"/>.</summary>
        string Status,
        /// <summary>
        /// True where the plan matters. Only a Verified listing may ask about advertising and
        /// promotion, because both are placements on pages a free listing does not appear on. The
        /// other three are open to anybody: a website or a video is work we would do for a business
        /// whatever it pays us today.
        /// </summary>
        bool VerifiedOnly);

    /// <summary>The five, in the order the Services screen shows them.</summary>
    public static readonly IReadOnlyList<ServiceDefinition> Catalogue =
    [
        new("advertisements",
            "Advertisements",
            "Paid placements on search results and category pages.",
            "An advertisement puts your business in front of people looking for what you do, on "
            + "pages where you would not otherwise appear. Nothing is bookable yet: there is no ad "
            + "inventory and no pricing, so what you can do today is tell us you are interested and "
            + "we will come back to you with what is possible and what it would cost.",
            "Which areas and categories you want to appear in, and roughly what you want to spend.",
            Enquire,
            VerifiedOnly: true),

        new("promote",
            "Promote this listing",
            "Ask to be considered for the homepage and featured shelves.",
            "Promotion is a place on the homepage or on one of the shelves staff curate. Those "
            + "shelves are editorial -- somebody decides what the platform puts its own name behind "
            + "-- so this is a request to be considered, not a purchase, and asking does not put you "
            + "there.",
            "Why your business belongs on a shelf, and which one you have in mind.",
            Enquire,
            VerifiedOnly: true),

        new("website_builder",
            "Website for your business",
            "A simple website, built for you and pointed at your own domain.",
            "Many businesses on the directory have no website of their own. We can build a small "
            + "one from what is already on your listing -- your photos, hours, services and contact "
            + "details -- and put it on a domain you own. This is work done by people, so it starts "
            + "with a conversation about what you need.",
            "Whether you already own a domain name, and anything the site must have.",
            Enquire,
            VerifiedOnly: false),

        new("video_shoot",
            "Video shoot",
            "Somebody comes to your premises and films it.",
            "A short video of the place itself, shot where you are. It is scheduling and travel "
            + "rather than software, so availability depends on where you are and when -- which is "
            + "why this is a request and not a booking calendar.",
            "Your address, and the days and times that would suit you.",
            Enquire,
            VerifiedOnly: false),

        new("video_editing",
            "Video editing",
            "Footage you already have, cut into something you can post.",
            "If you have filmed your business yourself, we can cut it into something short enough "
            + "for a listing or a social post, with titles and your details on the end.",
            "Where the footage is and roughly how much of it there is.",
            Enquire,
            VerifiedOnly: false),
    ];

    /// <summary>Every status a request may hold, in the order a request moves through them.</summary>
    public static readonly IReadOnlySet<string> Statuses = new HashSet<string>(StringComparer.Ordinal)
    {
        "new", "in_review", "accepted", "declined", "withdrawn",
    };

    /// <summary>Statuses only staff may set. An owner can withdraw their own request and nothing else.</summary>
    public static readonly IReadOnlySet<string> StaffStatuses = new HashSet<string>(StringComparer.Ordinal)
    {
        "new", "in_review", "accepted", "declined",
    };

    /// <summary>The definition for a key, or null when nothing matches.</summary>
    public static ServiceDefinition? Find(string? key) =>
        key is null ? null : Catalogue.FirstOrDefault(s => string.Equals(s.Key, key, StringComparison.Ordinal));

    /// <summary>
    /// Whether a request for this service may be made at all. A <c>planned</c> service is described
    /// and not open, so accepting a request for one would be recording something nobody will answer.
    /// </summary>
    public static bool AcceptsRequests(ServiceDefinition service) =>
        string.Equals(service.Status, Enquire, StringComparison.Ordinal);
}
