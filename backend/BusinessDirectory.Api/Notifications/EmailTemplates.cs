using System.Globalization;
using System.Net;
using System.Text;

namespace BusinessDirectory.Api.Notifications;

/// <summary>
/// What each notification actually says. Kept out of the endpoints so the wording can be unit-tested
/// without a database or a provider.
///
/// Three rules shape every template here:
///   * It only states what we know. No open rate, no "12 people viewed your listing", no link to a
///     screen that does not exist. An email that invents a number is worse than no email.
///   * The HTML part says exactly what the text part says. One is not a richer version of the other,
///     so a mail client that shows either one shows the whole message.
///   * A link appears only when there is an absolute URL to print. <see cref="Link"/> returns null
///     when the base address is unset, and every template leaves the link out rather than printing
///     "/account/enquiries", which is dead text in a mail client.
///
/// The markup comes from <see cref="EmailLayout"/>: inline styles, nested tables and one media
/// query, because mail clients are not browsers and there is no build step for email here.
/// </summary>
public static class EmailTemplates
{
    /// <summary>A new enquiry, as the owner needs to read it: who, how to reach them, what they asked.</summary>
    /// <param name="ListingPath">
    /// The public path of the listing, e.g. "/hyderabad/madhapur/plumbers/ravi-plumbing". Null when
    /// the listing has no primary category yet and therefore no public URL. Unused by this template
    /// today, but carried with the rest of the enquiry so the caller has one shape to fill in.
    /// </param>
    public sealed record NewEnquiry(
        string BusinessName,
        string CustomerName,
        string CustomerPhone,
        string? CustomerEmail,
        string Message,
        DateTimeOffset ReceivedAt,
        string? ListingPath);

    /// <summary>A moderator's decision. <c>Reason</c> is set only for a rejection.</summary>
    public sealed record ListingDecision(string BusinessName, string? ListingPath, string? Reason);

    /// <summary>
    /// Renders the enquiry notification. <paramref name="siteBaseUrl"/> may be null, in which case
    /// the email carries no links at all rather than relative ones a mail client cannot follow.
    /// </summary>
    public static EmailMessage NewEnquiryEmail(string to, NewEnquiry enquiry, string? siteBaseUrl)
    {
        var inbox = Link(siteBaseUrl, "/account/enquiries");

        var text = new StringBuilder();
        text.AppendLine($"You have a new enquiry for {enquiry.BusinessName}.");
        text.AppendLine();
        text.AppendLine($"From:    {enquiry.CustomerName}");
        text.AppendLine($"Phone:   {enquiry.CustomerPhone}");
        if (enquiry.CustomerEmail is { Length: > 0 })
        {
            text.AppendLine($"Email:   {enquiry.CustomerEmail}");
        }
        text.AppendLine($"Sent:    {FormatIst(enquiry.ReceivedAt)}");
        text.AppendLine();
        text.AppendLine("Message:");
        text.AppendLine(enquiry.Message);
        if (inbox is not null)
        {
            text.AppendLine();
            text.AppendLine($"All your enquiries: {inbox}");
        }
        text.AppendLine();
        text.AppendLine(EmailLayout.BrandName);

        var title = $"New enquiry for {enquiry.BusinessName}";
        var html = new StringBuilder();
        EmailLayout.Open(html, title);
        html.Append(EmailLayout.Paragraph("Someone has just asked about your business. Their details are below."));
        html.Append(EmailLayout.OpenDetails());
        html.Append(EmailLayout.Detail("From", enquiry.CustomerName));
        // A phone number is the one thing the owner acts on, so it is a link a phone can dial.
        html.Append(EmailLayout.DetailRaw(
            "Phone",
            $"<a href=\"tel:{Escape(enquiry.CustomerPhone)}\" style=\"color:#05677d\">{Escape(enquiry.CustomerPhone)}</a>"));
        if (enquiry.CustomerEmail is { Length: > 0 })
        {
            html.Append(EmailLayout.DetailRaw(
                "Email",
                $"<a href=\"mailto:{Escape(enquiry.CustomerEmail)}\" style=\"color:#05677d\">{Escape(enquiry.CustomerEmail)}</a>"));
        }
        html.Append(EmailLayout.Detail("Sent", FormatIst(enquiry.ReceivedAt)));
        html.Append(EmailLayout.CloseDetails());
        html.Append(EmailLayout.Quote(enquiry.Message));
        html.Append(EmailLayout.Button(inbox, "See all your enquiries"));
        EmailLayout.Close(html);

        return new EmailMessage(to, title, text.ToString(), html.ToString());
    }

    /// <summary>Renders the approval notification, with the live page's address when we have one.</summary>
    public static EmailMessage ListingApprovedEmail(string to, ListingDecision decision, string? siteBaseUrl)
    {
        var listingUrl = Link(siteBaseUrl, decision.ListingPath);

        var text = new StringBuilder();
        text.AppendLine($"{decision.BusinessName} is now live on {EmailLayout.BrandName}.");
        text.AppendLine();
        text.AppendLine("A moderator has approved your listing, so customers searching for a business");
        text.AppendLine("like yours in your area can now find it.");
        if (listingUrl is not null)
        {
            text.AppendLine();
            text.AppendLine($"Your listing: {listingUrl}");
        }
        text.AppendLine();
        text.AppendLine(EmailLayout.BrandName);

        var html = new StringBuilder();
        EmailLayout.Open(html, $"{decision.BusinessName} is now live");
        html.Append(EmailLayout.RawParagraph(
            $"<strong>{Escape(decision.BusinessName)}</strong> is now live on {EmailLayout.BrandName}."));
        html.Append(EmailLayout.Paragraph(
            "A moderator has approved your listing, so customers searching for a business like yours in your area can now find it."));
        html.Append(EmailLayout.Button(listingUrl, "View your listing"));
        EmailLayout.Close(html);

        return new EmailMessage(
            to, $"{decision.BusinessName} is now live on {EmailLayout.BrandName}", text.ToString(), html.ToString());
    }

    /// <summary>
    /// Renders the rejection notification. The moderator's reason is the whole point of this email,
    /// so it is quoted as written rather than summarised into something vaguer.
    /// </summary>
    public static EmailMessage ListingRejectedEmail(string to, ListingDecision decision, string? siteBaseUrl)
    {
        var listings = Link(siteBaseUrl, "/account/listings");
        var reason = decision.Reason?.Trim();

        var text = new StringBuilder();
        text.AppendLine($"Your listing for {decision.BusinessName} has not been approved.");
        text.AppendLine();
        if (reason is { Length: > 0 })
        {
            text.AppendLine("The moderator gave this reason:");
            text.AppendLine();
            text.AppendLine(reason);
            text.AppendLine();
        }
        text.AppendLine("You can correct the listing and submit it again.");
        if (listings is not null)
        {
            text.AppendLine();
            text.AppendLine($"Your listings: {listings}");
        }
        text.AppendLine();
        text.AppendLine(EmailLayout.BrandName);

        var html = new StringBuilder();
        EmailLayout.Open(html, $"{decision.BusinessName} has not been approved");
        html.Append(EmailLayout.RawParagraph(
            $"Your listing for <strong>{Escape(decision.BusinessName)}</strong> has not been approved."));
        if (reason is { Length: > 0 })
        {
            html.Append(EmailLayout.Paragraph("The moderator gave this reason:"));
            html.Append(EmailLayout.Quote(reason));
        }
        html.Append(EmailLayout.Paragraph("You can correct the listing and submit it again."));
        html.Append(EmailLayout.Button(listings, "Open your listings"));
        EmailLayout.Close(html);

        return new EmailMessage(
            to, $"{decision.BusinessName} has not been approved", text.ToString(), html.ToString());
    }

    /// <summary>A staff request for the owner to correct something on their listing.</summary>
    /// <param name="ReasonLabel">The category, in the words the owner is shown rather than the stored code.</param>
    /// <param name="Message">What the admin wrote. Quoted as written; this is the whole point of the email.</param>
    /// <param name="SentByName">Who wrote it, so the owner is not answering an anonymous demand.</param>
    public sealed record ListingAlertDetails(
        string BusinessName,
        string? ListingPath,
        string ReasonLabel,
        string Message,
        string SentByName);

    /// <summary>
    /// Renders an alert. Unlike a rejection, the listing is still live — so this email has to ask for
    /// a change without reading as a threat to remove the business, which is the difference the
    /// wording carries.
    ///
    /// The owner is pointed at their own listings page rather than at a reply address, because
    /// nothing in this project receives replies. Asking someone to "reply to this email" when nobody
    /// reads the mailbox is worse than not asking.
    /// </summary>
    public static EmailMessage ListingAlertEmail(string to, ListingAlertDetails alert, string? siteBaseUrl)
    {
        var listings = Link(siteBaseUrl, "/account/listings");
        var message = alert.Message.Trim();

        var text = new StringBuilder();
        text.AppendLine($"We need a change to your listing for {alert.BusinessName}.");
        text.AppendLine();
        text.AppendLine($"What this is about: {alert.ReasonLabel}");
        text.AppendLine();
        text.AppendLine($"{alert.SentByName} wrote:");
        text.AppendLine();
        text.AppendLine(message);
        text.AppendLine();
        text.AppendLine("Your listing is still live. Please sign in and update it when you can.");
        if (listings is not null)
        {
            text.AppendLine();
            text.AppendLine($"Your listings: {listings}");
        }
        text.AppendLine();
        text.AppendLine(EmailLayout.BrandName);

        var html = new StringBuilder();
        EmailLayout.Open(html, $"A change is needed to {alert.BusinessName}");
        html.Append(EmailLayout.RawParagraph(
            $"We need a change to your listing for <strong>{Escape(alert.BusinessName)}</strong>."));
        html.Append(EmailLayout.OpenDetails());
        html.Append(EmailLayout.Detail("What this is about", alert.ReasonLabel));
        html.Append(EmailLayout.Detail("Asked by", alert.SentByName));
        html.Append(EmailLayout.CloseDetails());
        html.Append(EmailLayout.Quote(message));
        html.Append(EmailLayout.Paragraph("Your listing is still live. Please sign in and update it when you can."));
        html.Append(EmailLayout.Button(listings, "Open your listings"));
        EmailLayout.Close(html);

        return new EmailMessage(
            to, $"A change is needed to your {alert.BusinessName} listing", text.ToString(), html.ToString());
    }

    /// <summary>A paid period, as the owner needs it confirmed.</summary>
    /// <param name="AmountPaise">What was actually charged, taken from the payment record rather than from the plan.</param>
    /// <param name="PaidUntil">The end of the period this payment bought.</param>
    /// <param name="Renewal">True when this extended a period that was already running.</param>
    public sealed record SubscriptionActivated(
        string BusinessName,
        string PlanName,
        long AmountPaise,
        DateTimeOffset PaidUntil,
        string? ListingPath,
        bool Renewal);

    /// <summary>
    /// Confirms that money was taken and what it bought. This is the receipt an owner goes looking
    /// for, so it states the amount, the plan and the end date, and nothing it cannot know — no
    /// invoice number, because nothing issues one, and no payment id, because that belongs in the
    /// provider's dashboard rather than in an owner's inbox.
    /// </summary>
    public static EmailMessage SubscriptionActivatedEmail(
        string to, SubscriptionActivated activated, string? siteBaseUrl)
    {
        var listingUrl = Link(siteBaseUrl, activated.ListingPath);
        var plans = Link(siteBaseUrl, "/account/subscription");
        var amount = FormatRupees(activated.AmountPaise);
        var until = activated.PaidUntil.ToOffset(TimeSpan.FromMinutes(330))
            .ToString("d MMMM yyyy", CultureInfo.InvariantCulture);
        var headline = activated.Renewal
            ? $"{activated.BusinessName} is Verified until {until}"
            : $"{activated.BusinessName} is now Verified";

        var text = new StringBuilder();
        text.AppendLine(headline + ".");
        text.AppendLine();
        text.AppendLine(activated.Renewal
            ? $"Your {activated.PlanName} plan has been renewed. We received {amount}."
            : $"We received {amount} for the {activated.PlanName} plan. Thank you.");
        text.AppendLine();
        text.AppendLine($"Plan:         {activated.PlanName}");
        text.AppendLine($"Amount paid:  {amount}");
        text.AppendLine($"Verified until: {until}");
        text.AppendLine();
        text.AppendLine("Your listing now carries the Verified badge, and you can add photos, video");
        text.AppendLine("and up to five website and social links.");
        if (listingUrl is not null)
        {
            text.AppendLine();
            text.AppendLine($"Your listing: {listingUrl}");
        }
        if (plans is not null)
        {
            text.AppendLine($"Your plan:    {plans}");
        }
        text.AppendLine();
        text.AppendLine(EmailLayout.BrandName);

        var html = new StringBuilder();
        EmailLayout.Open(html, headline);
        html.Append(EmailLayout.RawParagraph(activated.Renewal
            ? $"Your {Escape(activated.PlanName)} plan has been renewed. We received {Escape(amount)}."
            : $"We received {Escape(amount)} for the {Escape(activated.PlanName)} plan. Thank you."));
        html.Append(EmailLayout.OpenDetails());
        html.Append(EmailLayout.Detail("Plan", activated.PlanName));
        html.Append(EmailLayout.Detail("Amount paid", amount));
        html.Append(EmailLayout.Detail("Verified until", until));
        html.Append(EmailLayout.CloseDetails());
        html.Append(EmailLayout.Paragraph(
            "Your listing now carries the Verified badge, and you can add photos, video and up to five website and social links."));
        html.Append(EmailLayout.Button(listingUrl, "View your listing"));
        html.Append(EmailLayout.TextLink(plans, "Manage your plan"));
        EmailLayout.Close(html);

        return new EmailMessage(to, headline, text.ToString(), html.ToString());
    }

    // ------------------------------------------------------------------ registration
    /// <summary>
    /// An owner who has just finished registration. <c>BusinessName</c> is the business the same
    /// request created, so the email can name it instead of welcoming somebody to nothing in
    /// particular.
    /// </summary>
    /// <param name="OwnerName">What they typed as their own name, used to address them.</param>
    /// <param name="NeedsAddressAndDescription">
    /// True when the draft listing registration created still lacks the two fields a reviewer needs.
    /// It is always true today — onboarding asks for a name, an area and a category and nothing else
    /// — but the template takes it as a fact rather than assuming it, so the wording stays correct if
    /// the form ever asks for more.
    /// </param>
    public sealed record OwnerWelcome(
        string OwnerName,
        string BusinessName,
        bool NeedsAddressAndDescription);

    /// <summary>
    /// Confirms the account exists and says what the next step is.
    ///
    /// <para>
    /// This is the one email that is <i>not</i> about something that happened to a listing, so it is
    /// also the one most at risk of becoming marketing. It says three things and stops: the account
    /// is there, the business is saved as a draft, and here is what a reviewer needs before it can go
    /// live. No plan pitch, no feature tour, no promise about traffic.
    /// </para>
    /// </summary>
    public static EmailMessage OwnerWelcomeEmail(string to, OwnerWelcome welcome, string? siteBaseUrl)
    {
        var listings = Link(siteBaseUrl, "/account/listings");

        var text = new StringBuilder();
        text.AppendLine($"Welcome to {EmailLayout.BrandName}, {welcome.OwnerName}.");
        text.AppendLine();
        text.AppendLine($"Your account is ready, and {welcome.BusinessName} has been saved as a draft.");
        text.AppendLine("Nobody can see a draft but you.");
        if (welcome.NeedsAddressAndDescription)
        {
            text.AppendLine();
            text.AppendLine("Before it can be reviewed it needs two more things:");
            text.AppendLine();
            text.AppendLine("  * the address, so customers can find you");
            text.AppendLine("  * a description of what you do");
            text.AppendLine();
            text.AppendLine("Add those and it goes into the review queue by itself. We will email you");
            text.AppendLine("when a moderator has decided.");
        }
        else
        {
            text.AppendLine();
            text.AppendLine("Submit it when you are ready, and we will email you when a moderator has decided.");
        }
        if (listings is not null)
        {
            text.AppendLine();
            text.AppendLine($"Your listings: {listings}");
        }
        text.AppendLine();
        text.AppendLine("You are signed in with your mobile number, so there is no password to remember.");
        text.AppendLine();
        text.AppendLine(EmailLayout.BrandName);

        var html = new StringBuilder();
        EmailLayout.Open(html, $"Welcome to {EmailLayout.BrandName}, {welcome.OwnerName}");
        html.Append(EmailLayout.RawParagraph(
            $"Your account is ready, and <strong>{Escape(welcome.BusinessName)}</strong> has been saved as a draft. "
            + "Nobody can see a draft but you."));
        if (welcome.NeedsAddressAndDescription)
        {
            html.Append(EmailLayout.Paragraph("Before it can be reviewed it needs two more things:"));
            html.Append("<ul style=\"margin:0 0 14px;padding-left:20px\">");
            html.Append("<li style=\"margin:0 0 6px\">the address, so customers can find you</li>");
            html.Append("<li style=\"margin:0 0 6px\">a description of what you do</li>");
            html.Append("</ul>");
            html.Append(EmailLayout.Paragraph(
                "Add those and it goes into the review queue by itself. We will email you when a moderator has decided."));
        }
        else
        {
            html.Append(EmailLayout.Paragraph(
                "Submit it when you are ready, and we will email you when a moderator has decided."));
        }
        html.Append(EmailLayout.Button(listings, "Finish your listing"));
        html.Append(EmailLayout.Note(
            "You are signed in with your mobile number, so there is no password to remember."));
        EmailLayout.Close(html);

        return new EmailMessage(
            to, $"Welcome to {EmailLayout.BrandName}, {welcome.OwnerName}", text.ToString(), html.ToString());
    }

    // ------------------------------------------------------------------ submitted for review
    /// <summary>A listing that has just entered the review queue, as its owner needs it acknowledged.</summary>
    /// <param name="SubmittedAt">When it entered the queue, from the database rather than from the clock here.</param>
    public sealed record ListingSubmitted(string BusinessName, DateTimeOffset SubmittedAt);

    /// <summary>
    /// Tells the owner their listing is in the queue.
    ///
    /// <para>
    /// It exists because the moment of submitting is the moment nothing visible happens: the listing
    /// disappears from "draft" and shows up as "in review", and an owner who did not notice that
    /// badge has no way to tell whether the save worked. It deliberately promises no turnaround time
    /// — nothing in this system measures or guarantees one, so saying "within 48 hours" would be an
    /// invention.
    /// </para>
    /// </summary>
    public static EmailMessage ListingSubmittedEmail(string to, ListingSubmitted submitted, string? siteBaseUrl)
    {
        var listings = Link(siteBaseUrl, "/account/listings");

        var text = new StringBuilder();
        text.AppendLine($"{submitted.BusinessName} is now waiting to be reviewed.");
        text.AppendLine();
        text.AppendLine("A moderator checks every listing before it goes live, so that what customers");
        text.AppendLine("find on HYDERABAD LINKS is real. We will email you as soon as yours is decided,");
        text.AppendLine("whichever way it goes.");
        text.AppendLine();
        text.AppendLine($"Submitted: {FormatIst(submitted.SubmittedAt)}");
        text.AppendLine();
        text.AppendLine("You can still edit it while it waits.");
        if (listings is not null)
        {
            text.AppendLine();
            text.AppendLine($"Your listings: {listings}");
        }
        text.AppendLine();
        text.AppendLine(EmailLayout.BrandName);

        var html = new StringBuilder();
        EmailLayout.Open(html, $"{submitted.BusinessName} is waiting to be reviewed");
        html.Append(EmailLayout.Paragraph(
            "A moderator checks every listing before it goes live, so that what customers find on "
            + "HYDERABAD LINKS is real. We will email you as soon as yours is decided, whichever way it goes."));
        html.Append(EmailLayout.OpenDetails());
        html.Append(EmailLayout.Detail("Business", submitted.BusinessName));
        html.Append(EmailLayout.Detail("Submitted", FormatIst(submitted.SubmittedAt)));
        html.Append(EmailLayout.CloseDetails());
        html.Append(EmailLayout.Paragraph("You can still edit it while it waits."));
        html.Append(EmailLayout.Button(listings, "Open your listings"));
        EmailLayout.Close(html);

        return new EmailMessage(
            to, $"{submitted.BusinessName} is waiting to be reviewed", text.ToString(), html.ToString());
    }

    // ------------------------------------------------------------------ the staff copy
    /// <summary>
    /// The staff notification for the same event. Addressed to an inbox rather than to a person, so
    /// it reads as a work item: what, where, who, and the id to open.
    /// </summary>
    /// <param name="LocalityName">The area, because moderation is mostly a question about a place.</param>
    /// <param name="OwnerName">Who submitted it, when there is a name on the account.</param>
    /// <param name="Resubmitted">
    /// True when this listing had already been rejected once. Worth saying: a resubmission should be
    /// read against the note the last moderator left, not from scratch.
    /// </param>
    public sealed record AdminListingSubmitted(
        long ListingId,
        string BusinessName,
        string LocalityName,
        string? OwnerName,
        DateTimeOffset SubmittedAt,
        bool Resubmitted);

    /// <summary>
    /// Renders the staff notification. <paramref name="staffBaseUrl"/> is the staff site, which is a
    /// different host from the public one — unset, the email still carries the listing id, which is
    /// enough to find it in the queue.
    /// </summary>
    public static EmailMessage AdminListingSubmittedEmail(
        string to, AdminListingSubmitted submitted, string? staffBaseUrl)
    {
        var queue = Link(staffBaseUrl, "/admin/listings");
        var what = submitted.Resubmitted ? "resubmitted" : "submitted";

        var text = new StringBuilder();
        text.AppendLine($"{submitted.BusinessName} has been {what} for review.");
        text.AppendLine();
        text.AppendLine($"Listing:   #{submitted.ListingId} {submitted.BusinessName}");
        text.AppendLine($"Area:      {submitted.LocalityName}");
        if (submitted.OwnerName is { Length: > 0 })
        {
            text.AppendLine($"Owner:     {submitted.OwnerName}");
        }
        text.AppendLine($"Submitted: {FormatIst(submitted.SubmittedAt)}");
        if (submitted.Resubmitted)
        {
            text.AppendLine();
            text.AppendLine("This listing was rejected before. Read it against the previous note.");
        }
        if (queue is not null)
        {
            text.AppendLine();
            text.AppendLine($"Review queue: {queue}");
        }
        text.AppendLine();
        text.AppendLine(EmailLayout.BrandName);

        var title = $"Review queue: {submitted.BusinessName} was {what}";
        var html = new StringBuilder();
        EmailLayout.Open(html, title);
        html.Append(EmailLayout.OpenDetails());
        html.Append(EmailLayout.Detail("Listing", $"#{submitted.ListingId} {submitted.BusinessName}"));
        html.Append(EmailLayout.Detail("Area", submitted.LocalityName));
        if (submitted.OwnerName is { Length: > 0 })
        {
            html.Append(EmailLayout.Detail("Owner", submitted.OwnerName));
        }
        html.Append(EmailLayout.Detail("Submitted", FormatIst(submitted.SubmittedAt)));
        html.Append(EmailLayout.CloseDetails());
        if (submitted.Resubmitted)
        {
            html.Append(EmailLayout.Paragraph(
                "This listing was rejected before. Read it against the previous note."));
        }
        html.Append(EmailLayout.Button(queue, "Open the review queue"));
        EmailLayout.Close(html);

        return new EmailMessage(to, title, text.ToString(), html.ToString());
    }

    // ------------------------------------------------------------------ service requests (S0044)
    public sealed record ServiceRequest(
        long RequestId,
        string ServiceName,
        string? BusinessName,
        string? Note,
        DateTimeOffset AskedAt);

    /// <summary>
    /// Staff's copy: somebody has asked us for one of the Services and is waiting for an answer.
    /// </summary>
    public static EmailMessage ServiceRequestedEmail(
        string to, ServiceRequest request, string? staffBaseUrl)
    {
        var queue = Link(staffBaseUrl, "/admin/services");
        var title = $"Service request: {request.ServiceName}";

        var text = new StringBuilder();
        text.AppendLine($"A business owner has asked about {request.ServiceName}.");
        text.AppendLine();
        text.AppendLine($"Request:  #{request.RequestId}");
        text.AppendLine($"Service:  {request.ServiceName}");
        text.AppendLine($"Business: {request.BusinessName ?? "(not about one listing)"}");
        text.AppendLine($"Asked:    {FormatIst(request.AskedAt)}");
        if (request.Note is { Length: > 0 })
        {
            text.AppendLine();
            text.AppendLine("What they said:");
            text.AppendLine(request.Note);
        }
        if (queue is not null)
        {
            text.AppendLine();
            text.AppendLine($"Service requests: {queue}");
        }
        text.AppendLine();
        text.AppendLine(EmailLayout.BrandName);

        var html = new StringBuilder();
        EmailLayout.Open(html, title);
        html.Append(EmailLayout.OpenDetails());
        html.Append(EmailLayout.Detail("Request", $"#{request.RequestId}"));
        html.Append(EmailLayout.Detail("Service", request.ServiceName));
        html.Append(EmailLayout.Detail("Business", request.BusinessName ?? "(not about one listing)"));
        html.Append(EmailLayout.Detail("Asked", FormatIst(request.AskedAt)));
        html.Append(EmailLayout.CloseDetails());
        if (request.Note is { Length: > 0 })
        {
            html.Append(EmailLayout.Quote(request.Note));
        }
        html.Append(EmailLayout.Button(queue, "Open service requests"));
        EmailLayout.Close(html);

        return new EmailMessage(to, title, text.ToString(), html.ToString());
    }

    public sealed record ServiceDecision(
        string ServiceName,
        string? BusinessName,
        /// <summary>new, in_review, accepted or declined.</summary>
        string Status,
        string? AdminNote);

    /// <summary>
    /// The owner's copy: we have answered, or moved their request along.
    ///
    /// The wording is deliberately plain about what each status means, because "accepted" on its own
    /// invites the reading that the work has started. What happens next is whatever staff wrote in
    /// the note, so the note is the body of the message rather than a footnote to it.
    /// </summary>
    public static EmailMessage ServiceRequestUpdatedEmail(
        string to, ServiceDecision decision, string? siteBaseUrl)
    {
        var services = Link(siteBaseUrl, "/account/services");
        var headline = decision.Status switch
        {
            "in_review" => $"We are looking at your {decision.ServiceName} request",
            "accepted" => $"We can help with {decision.ServiceName}",
            "declined" => $"About your {decision.ServiceName} request",
            _ => $"Your {decision.ServiceName} request",
        };
        var opening = decision.Status switch
        {
            "in_review" => "Somebody is dealing with this now. We will come back to you.",
            "accepted" => "We can do this. What happens next is below.",
            "declined" => "We are not able to do this. The reason is below.",
            _ => "Your request has been updated.",
        };

        var text = new StringBuilder();
        text.AppendLine(headline + ".");
        text.AppendLine();
        text.AppendLine(opening);
        if (decision.BusinessName is { Length: > 0 })
        {
            text.AppendLine();
            text.AppendLine($"Business: {decision.BusinessName}");
        }
        if (decision.AdminNote is { Length: > 0 })
        {
            text.AppendLine();
            text.AppendLine(decision.AdminNote);
        }
        if (services is not null)
        {
            text.AppendLine();
            text.AppendLine($"Your requests: {services}");
        }
        text.AppendLine();
        text.AppendLine(EmailLayout.BrandName);

        var html = new StringBuilder();
        EmailLayout.Open(html, headline);
        html.Append(EmailLayout.Paragraph(opening));
        if (decision.BusinessName is { Length: > 0 })
        {
            html.Append(EmailLayout.OpenDetails());
            html.Append(EmailLayout.Detail("Business", decision.BusinessName));
            html.Append(EmailLayout.Detail("Service", decision.ServiceName));
            html.Append(EmailLayout.CloseDetails());
        }
        if (decision.AdminNote is { Length: > 0 })
        {
            html.Append(EmailLayout.Quote(decision.AdminNote));
        }
        html.Append(EmailLayout.Button(services, "See your requests"));
        EmailLayout.Close(html);

        return new EmailMessage(to, headline, text.ToString(), html.ToString());
    }

    // ------------------------------------------------------------------ helpers
    /// <summary>
    /// Paise as rupees, the way a price is written here: 39900 becomes "₹399". Paise are shown only
    /// when there are any, so a round amount does not read as "₹399.00" in a receipt.
    /// </summary>
    private static string FormatRupees(long paise)
    {
        var rupees = paise / 100m;
        return "₹" + rupees.ToString(paise % 100 == 0 ? "N0" : "N2", CultureInfo.GetCultureInfo("en-IN"));
    }

    /// <summary>
    /// An absolute URL, or null when either half is missing. Returning null is what makes the
    /// templates leave a link out instead of printing "/account/enquiries", which does nothing in a
    /// mail client.
    /// </summary>
    private static string? Link(string? baseUrl, string? path)
    {
        if (string.IsNullOrWhiteSpace(baseUrl) || string.IsNullOrWhiteSpace(path))
        {
            return null;
        }

        return $"{baseUrl.TrimEnd('/')}/{path.TrimStart('/')}";
    }

    /// <summary>
    /// Everything stored is UTC; everyone reading these emails is in Hyderabad. The offset is fixed
    /// and India has no daylight saving, so adding 5:30 beats depending on a named time zone being
    /// installed on the host — it is not, in some Linux containers.
    /// </summary>
    private static string FormatIst(DateTimeOffset moment) =>
        moment.ToOffset(TimeSpan.FromMinutes(330)).ToString("d MMM yyyy, h:mm tt", CultureInfo.InvariantCulture) + " IST";

    private static string Escape(string value) => WebUtility.HtmlEncode(value);
}
