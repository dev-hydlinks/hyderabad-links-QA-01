using System.Net;
using System.Text;

namespace BusinessDirectory.Api.Notifications;

/// <summary>
/// The chrome every email shares: the branded, responsive shell the message sits inside, and the
/// handful of markup helpers the templates build their content from.
///
/// <para>
/// <b>Why it is written like a 1998 web page.</b> Mail clients are not browsers. Outlook renders
/// HTML through Word, Gmail strips <c>&lt;style&gt;</c> from the body and rewrites classes, and
/// several clients ignore <c>div</c> widths and flexbox entirely. The reliable shape is still nested
/// tables with inline styles, a fixed pixel width, and one media query in the head for the clients
/// that honour it. There is no build step for email here, so there is nothing to compile these
/// styles from — they are written out.
/// </para>
///
/// <para>
/// <b>The chrome carries no links, and that is load-bearing.</b> A template decides whether it has
/// an absolute URL worth printing (see <c>EmailTemplates.Link</c>); the shell must not smuggle one
/// in, or an email about a listing with no public page yet would still arrive with a link in it.
/// <c>EmailTemplatesTests</c> asserts exactly that, by looking for the string <c>href</c>.
/// </para>
/// </summary>
public static class EmailLayout
{
    // The brand palette, taken from apps/main-website/src/app/globals.css so the email and the site
    // are recognisably the same product: brand-700 is the primary teal, brand-900 the dark end.
    private const string BrandTeal = "#05677d";
    private const string BrandDark = "#00343f";
    private const string BrandAccent = "#31c4d5";
    private const string PageBackground = "#eef2f4";
    private const string CardBackground = "#ffffff";
    private const string BodyText = "#111827";
    private const string MutedText = "#5b6b72";
    private const string HairLine = "#dfe6e9";

    /// <summary>The font stack. Web fonts do not load in most mail clients, so these are all local.</summary>
    private const string FontStack = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,Helvetica,sans-serif";

    /// <summary>
    /// What the brand says about itself. Plain text, never a link, and the same words in the text
    /// part — a reader who sees only the plain-text body is not reading a lesser email.
    /// </summary>
    public const string BrandName = "HYDERABAD LINKS";

    private const string Tagline = "Hyderabad's location-first business directory";

    /// <summary>
    /// Opens the document and the card, up to the point where the template's own content goes.
    ///
    /// <paramref name="title"/> is both the <c>&lt;title&gt;</c> and the preheader — the grey line a
    /// phone shows under the subject. Left out, clients fill that line with whatever the first words
    /// of the markup happen to be, which on a template like this would be the brand name twice.
    /// </summary>
    public static void Open(StringBuilder html, string title)
    {
        var safeTitle = Escape(title);

        html.Append("<!doctype html><html lang=\"en\"><head>");
        html.Append("<meta charset=\"utf-8\">");
        html.Append("<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">");
        // Tells Outlook and Apple Mail the palette is deliberate rather than something to invert.
        html.Append("<meta name=\"color-scheme\" content=\"light\"><meta name=\"supported-color-schemes\" content=\"light\">");
        html.Append($"<title>{safeTitle}</title>");

        /* One media query, in the head, for the clients that keep it. Everything it changes also has
           an inline value that is correct on its own, so a client that drops this block gets the
           600px desktop layout rather than a broken one. */
        html.Append("<style>");
        html.Append("@media only screen and (max-width:620px){");
        html.Append(".hl-card{width:100%!important}");
        html.Append(".hl-pad{padding:20px!important}");
        html.Append(".hl-stack{display:block!important;width:100%!important}");
        html.Append("}");
        html.Append("</style>");
        html.Append("</head>");

        html.Append($"<body style=\"margin:0;padding:0;background:{PageBackground};"
            + $"font-family:{FontStack};font-size:15px;line-height:1.55;color:{BodyText};"
            + "-webkit-text-size-adjust:100%\">");

        // The preheader: present for the inbox list, hidden in the opened message.
        html.Append("<div style=\"display:none;max-height:0;overflow:hidden;opacity:0;"
            + $"mso-hide:all\">{safeTitle}</div>");

        html.Append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" "
            + $"style=\"background:{PageBackground};width:100%\">");
        html.Append("<tr><td align=\"center\" style=\"padding:24px 12px\">");
        html.Append("<table role=\"presentation\" class=\"hl-card\" width=\"600\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" "
            + $"style=\"width:600px;max-width:600px;background:{CardBackground};border-radius:10px;"
            + $"border:1px solid {HairLine};overflow:hidden\">");

        // ---- the masthead
        html.Append($"<tr><td class=\"hl-pad\" style=\"padding:22px 28px;background:{BrandDark}\">");
        html.Append($"<div style=\"font-size:17px;font-weight:bold;letter-spacing:1.5px;color:#ffffff\">{BrandName}</div>");
        html.Append($"<div style=\"font-size:12px;color:{BrandAccent};padding-top:3px\">{Tagline}</div>");
        html.Append("</td></tr>");

        // ---- the headline strip, so the message states its subject inside the body as well
        html.Append($"<tr><td class=\"hl-pad\" style=\"padding:22px 28px 0\">");
        html.Append($"<h1 style=\"margin:0;font-size:19px;line-height:1.35;font-weight:bold;color:{BrandTeal}\">{safeTitle}</h1>");
        html.Append("</td></tr>");

        // ---- the content cell the template fills
        html.Append("<tr><td class=\"hl-pad\" style=\"padding:16px 28px 26px\">");
    }

    /// <summary>Closes the content cell, prints the footer, and closes the document.</summary>
    public static void Close(StringBuilder html)
    {
        html.Append("</td></tr>");

        html.Append($"<tr><td class=\"hl-pad\" style=\"padding:18px 28px;background:#f6f9fa;"
            + $"border-top:1px solid {HairLine};font-size:12px;line-height:1.5;color:{MutedText}\">");
        html.Append($"<strong style=\"color:{BrandTeal}\">{BrandName}</strong><br>");
        // No unsubscribe line: every message here is transactional, about the reader's own account or
        // listing, and offering to switch off an approval decision would be a promise nothing keeps.
        html.Append("You are receiving this because of activity on your own account or listing.");
        html.Append("</td></tr>");

        html.Append("</table></td></tr></table></body></html>");
    }

    /// <summary>An ordinary paragraph. The content is escaped; callers pass text, not markup.</summary>
    public static string Paragraph(string text) =>
        $"<p style=\"margin:0 0 14px\">{Escape(text)}</p>";

    /// <summary>
    /// A paragraph whose content the caller has already assembled from escaped pieces — used where a
    /// word or two needs emphasis inside a sentence.
    /// </summary>
    public static string RawParagraph(string markup) =>
        $"<p style=\"margin:0 0 14px\">{markup}</p>";

    /// <summary>Opens the label/value table the details blocks use.</summary>
    public static string OpenDetails() =>
        "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" "
        + "style=\"width:100%;border-collapse:collapse;margin:0 0 16px\">";

    public static string CloseDetails() => "</table>";

    /// <summary>One label/value row, both escaped.</summary>
    public static string Detail(string label, string value) =>
        DetailRaw(label, Escape(value));

    /// <summary>
    /// One label/value row where the value is markup the caller built — a <c>tel:</c> or
    /// <c>mailto:</c> link, for instance. The label is still escaped here.
    /// </summary>
    public static string DetailRaw(string label, string valueMarkup) =>
        $"<tr><td style=\"padding:7px 14px 7px 0;border-bottom:1px solid {HairLine};"
        + $"color:{MutedText};font-size:13px;white-space:nowrap;vertical-align:top\">{Escape(label)}</td>"
        + $"<td style=\"padding:7px 0;border-bottom:1px solid {HairLine};"
        + $"color:{BodyText};font-size:14px;vertical-align:top\">{valueMarkup}</td></tr>";

    /// <summary>
    /// Somebody else's words, set apart so the reader can tell them from ours — a moderator's reason,
    /// a customer's message, an admin's request. Pre-wrapped, because the line breaks they typed are
    /// part of what they wrote.
    /// </summary>
    public static string Quote(string text) =>
        $"<div style=\"margin:0 0 16px;padding:12px 14px;background:#f6f9fa;"
        + $"border-left:3px solid {BrandAccent};border-radius:0 6px 6px 0;"
        + $"color:{BodyText};white-space:pre-wrap\">{Escape(text)}</div>";

    /// <summary>
    /// The one action the email wants, as a button a thumb can hit. Returns an empty string for a
    /// null URL, so a template can call it unconditionally and still print nothing when there is no
    /// absolute address to point at.
    /// </summary>
    public static string Button(string? absoluteUrl, string label)
    {
        if (string.IsNullOrWhiteSpace(absoluteUrl))
        {
            return string.Empty;
        }

        // A table, not a styled <a>: Outlook ignores padding on inline elements, which turns a
        // padded link into unreadable text on a coloured strip.
        return "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin:4px 0 16px\">"
            + $"<tr><td align=\"center\" style=\"background:{BrandTeal};border-radius:6px\">"
            + $"<a href=\"{Escape(absoluteUrl)}\" style=\"display:inline-block;padding:11px 22px;"
            + $"font-family:{FontStack};font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none\">"
            + $"{Escape(label)}</a></td></tr></table>";
    }

    /// <summary>A plain secondary link, for the second-choice action under a button.</summary>
    public static string TextLink(string? absoluteUrl, string label) =>
        string.IsNullOrWhiteSpace(absoluteUrl)
            ? string.Empty
            : $"<p style=\"margin:0 0 10px\"><a href=\"{Escape(absoluteUrl)}\" "
              + $"style=\"color:{BrandTeal};text-decoration:underline\">{Escape(label)}</a></p>";

    /// <summary>A short note in smaller, quieter type — context rather than content.</summary>
    public static string Note(string text) =>
        $"<p style=\"margin:0 0 10px;font-size:13px;color:{MutedText}\">{Escape(text)}</p>";

    public static string Escape(string value) => WebUtility.HtmlEncode(value);
}
