using System.Globalization;
using System.Text;

namespace BusinessDirectory.Api.Listings;

/// <summary>
/// Turns a business name written in Telugu, Devanagari or accented Latin into the Latin letters a
/// URL slug is made of.
///
/// <para>
/// <b>The defect this exists for.</b> <see cref="SlugGenerator.FromName"/> keeps only
/// <c>a-z</c> and <c>0-9</c> and drops everything else. A business named in Telugu therefore
/// produced an <i>empty</i> slug and fell through to the literal word <c>business</c> — so the
/// first such listing was <c>/hyderabad/alwal/restaurants/business</c>, the second
/// <c>business-2</c>, the third <c>business-3</c>. In a Hyderabad directory that is not an edge
/// case, and a URL that says nothing is a URL nobody clicks in a search result.
/// </para>
///
/// <para>
/// <b>What it does not claim to be.</b> Not a scholarly romanisation. There is no one correct
/// transliteration of Telugu into Latin — <c>ఈ</c> is written <c>ee</c>, <c>ii</c> or <c>ī</c>
/// depending on who is asking — so this picks the spelling an Indian reader would type into a
/// search box, consistently, and the only property that actually matters is that it is
/// <i>deterministic</i>: the same name always gives the same slug, because a slug that moved
/// would move a URL.
/// </para>
///
/// <para>
/// <b>Scripts not handled.</b> Arabic script (Urdu) is deliberately absent. It is written without
/// short vowels, so <c>مکان</c> can be romanised several ways and none of them is derivable from
/// the characters alone; guessing would produce a slug that looks authoritative and is wrong.
/// Those names fall through to <see cref="SlugGenerator"/>'s own fallback, and a staff rename is
/// the honest fix. <c>npm run db:reslug</c> lists them.
/// </para>
/// </summary>
public static class Transliteration
{
    /// <summary>
    /// The inherent vowel every Indic consonant carries unless a vowel sign or a virama says
    /// otherwise. Written out once because the whole state machine below exists to decide when to
    /// emit it.
    /// </summary>
    private const string InherentVowel = "a";

    /// <summary>
    /// Consonants, as their bare sound without the inherent vowel: <c>క</c> is <c>k</c>, not
    /// <c>ka</c>. The vowel is added by the caller, which is what lets <c>క్ర</c> (virama between
    /// two consonants) come out as <c>kr</c> rather than <c>kara</c>.
    ///
    /// <para>Telugu first, then Devanagari, in Unicode order within each.</para>
    /// </summary>
    private static readonly Dictionary<char, string> Consonants = new()
    {
        // ---- Telugu (U+0C15 onwards) ----
        ['క'] = "k", ['ఖ'] = "kh", ['గ'] = "g", ['ఘ'] = "gh", ['ఙ'] = "ng",
        ['చ'] = "ch", ['ఛ'] = "chh", ['జ'] = "j", ['ఝ'] = "jh", ['ఞ'] = "ny",
        ['ట'] = "t", ['ఠ'] = "th", ['డ'] = "d", ['ఢ'] = "dh", ['ణ'] = "n",
        ['త'] = "t", ['థ'] = "th", ['ద'] = "d", ['ధ'] = "dh", ['న'] = "n",
        ['ప'] = "p", ['ఫ'] = "ph", ['బ'] = "b", ['భ'] = "bh", ['మ'] = "m",
        ['య'] = "y", ['ర'] = "r", ['ఱ'] = "r", ['ల'] = "l", ['ళ'] = "l",
        ['వ'] = "v", ['శ'] = "sh", ['ష'] = "sh", ['స'] = "s", ['హ'] = "h",

        // ---- Devanagari (U+0915 onwards) ----
        ['क'] = "k", ['ख'] = "kh", ['ग'] = "g", ['घ'] = "gh", ['ङ'] = "ng",
        ['च'] = "ch", ['छ'] = "chh", ['ज'] = "j", ['झ'] = "jh", ['ञ'] = "ny",
        ['ट'] = "t", ['ठ'] = "th", ['ड'] = "d", ['ढ'] = "dh", ['ण'] = "n",
        ['त'] = "t", ['थ'] = "th", ['द'] = "d", ['ध'] = "dh", ['न'] = "n",
        ['प'] = "p", ['फ'] = "ph", ['ब'] = "b", ['भ'] = "bh", ['म'] = "m",
        ['य'] = "y", ['र'] = "r", ['ल'] = "l", ['ळ'] = "l",
        ['व'] = "v", ['श'] = "sh", ['ष'] = "sh", ['स'] = "s", ['ह'] = "h",
        // The nukta forms, which Hindi shop names use freely.
        ['क़'] = "k", ['ख़'] = "kh", ['ग़'] = "g", ['ज़'] = "z", ['ड़'] = "r",
        ['ढ़'] = "rh", ['फ़'] = "f", ['य़'] = "y",
    };

    /// <summary>
    /// Independent vowels — the ones that start a word, like the <c>అ</c> of <c>అన్నపూర్ణ</c>.
    /// </summary>
    private static readonly Dictionary<char, string> IndependentVowels = new()
    {
        // ---- Telugu ----
        ['అ'] = "a", ['ఆ'] = "aa", ['ఇ'] = "i", ['ఈ'] = "ee",
        ['ఉ'] = "u", ['ఊ'] = "oo", ['ఋ'] = "ru",
        ['ఎ'] = "e", ['ఏ'] = "ee", ['ఐ'] = "ai",
        ['ఒ'] = "o", ['ఓ'] = "oo", ['ఔ'] = "au",

        // ---- Devanagari ----
        ['अ'] = "a", ['आ'] = "aa", ['इ'] = "i", ['ई'] = "ee",
        ['उ'] = "u", ['ऊ'] = "oo", ['ऋ'] = "ru",
        ['ए'] = "e", ['ऐ'] = "ai", ['ओ'] = "o", ['औ'] = "au",
    };

    /// <summary>
    /// Vowel signs (matras). These <i>replace</i> a consonant's inherent vowel rather than
    /// following it, which is the whole reason this is a state machine and not a lookup.
    /// </summary>
    private static readonly Dictionary<char, string> VowelSigns = new()
    {
        // ---- Telugu ----
        ['ా'] = "aa", ['ి'] = "i", ['ీ'] = "ee", ['ు'] = "u",
        ['ూ'] = "oo", ['ృ'] = "ru",
        ['ె'] = "e", ['ే'] = "ee", ['ై'] = "ai",
        ['ొ'] = "o", ['ో'] = "oo", ['ౌ'] = "au",

        // ---- Devanagari ----
        ['ा'] = "aa", ['ि'] = "i", ['ी'] = "ee", ['ु'] = "u",
        ['ू'] = "oo", ['ृ'] = "ru",
        ['े'] = "e", ['ै'] = "ai", ['ो'] = "o", ['ौ'] = "au",
    };

    /// <summary>Telugu and Devanagari virama: "no vowel here", as in the <c>ష్</c> of <c>లక్ష్మి</c>.</summary>
    private static bool IsVirama(char ch) => ch is '్' or '्';

    /// <summary>Anusvara (a nasal) and visarga, both of which follow the syllable they modify.</summary>
    private static string? Modifier(char ch) => ch switch
    {
        'ం' or 'ं' => "m",   // anusvara
        'ః' or 'ः' => "h",   // visarga
        _ => null,
    };

    /// <summary>
    /// Whether a character is Devanagari, which decides one rule: the inherent vowel is dropped at
    /// the end of a word.
    ///
    /// <para>
    /// <b>Why this is script-specific and not a general tidy-up.</b> Hindi does not pronounce the
    /// final short <c>a</c> — <c>कार</c> is "kaar", not "kaara", and <c>रिपेयर</c> is "ripeyar" —
    /// which is known as schwa deletion. Telugu keeps it: <c>రామ</c> really is "rama" and cutting
    /// it to "ram" would be a different word. So the rule is applied by script rather than
    /// everywhere, and the test cases for both are in <c>SlugGeneratorTests</c>.
    /// </para>
    /// </summary>
    private static bool IsDevanagari(char ch) => ch is >= 'ऀ' and <= 'ॿ';

    /// <summary>A Telugu or Devanagari digit as its Latin digit.</summary>
    private static char? Digit(char ch) => ch switch
    {
        >= '౦' and <= '౯' => (char)('0' + (ch - '౦')),
        >= '०' and <= '९' => (char)('0' + (ch - '०')),
        _ => null,
    };

    /// <summary>
    /// The name with Indic syllables spelled in Latin letters and Latin accents folded away.
    /// Anything this does not recognise is passed through untouched for
    /// <see cref="SlugGenerator.FromName"/> to deal with.
    /// </summary>
    public static string ToAscii(string name)
    {
        /* Accents first, and by decomposition rather than a table: FormD splits "é" into "e" plus a
           combining acute, so dropping the combining marks leaves the letter. That is what makes
           "Cafés" and "Cafes" the same slug -- a property RenameByStaffAsync already relies on to
           decide that nothing moved. */
        var folded = name.Normalize(NormalizationForm.FormD);

        var result = new StringBuilder(folded.Length * 2);
        var owesInherentVowel = false;

        /* Whether the consonant that owes a vowel was Devanagari. Hindi drops the inherent vowel at
           the end of a word and Telugu does not, so the debt is only ever forgiven for one of
           them. See IsDevanagari. */
        var oweIsDevanagari = false;

        foreach (var ch in folded)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark
                && !VowelSigns.ContainsKey(ch) && !IsVirama(ch) && Modifier(ch) is null)
            {
                // A Latin combining accent. Indic signs are also non-spacing, hence the exclusions.
                continue;
            }

            if (Consonants.TryGetValue(ch, out var consonant))
            {
                /* Inside a word, so the vowel is always written: the schwa-deletion rule below is
                   about the *end* of a word. "रिपेयर" needs the a in "ripeyar". */
                if (owesInherentVowel) result.Append(InherentVowel);
                result.Append(consonant);
                owesInherentVowel = true;
                oweIsDevanagari = IsDevanagari(ch);
                continue;
            }

            if (VowelSigns.TryGetValue(ch, out var sign))
            {
                // The sign is the vowel, so the inherent one is never owed.
                owesInherentVowel = false;
                result.Append(sign);
                continue;
            }

            if (IsVirama(ch))
            {
                owesInherentVowel = false;
                continue;
            }

            if (owesInherentVowel)
            {
                /* The word has ended -- this character is a space, a hyphen, punctuation or Latin
                   text. A Devanagari consonant's inherent vowel is not pronounced here, so it is
                   not written: "कार रिपेयर" is kaar-ripeyar, not kaara-ripeyara. */
                var endOfWord = !char.IsLetterOrDigit(ch);
                if (!(endOfWord && oweIsDevanagari))
                {
                    result.Append(InherentVowel);
                }
                owesInherentVowel = false;
            }

            if (IndependentVowels.TryGetValue(ch, out var vowel)) result.Append(vowel);
            else if (Modifier(ch) is { } modifier) result.Append(modifier);
            else if (Digit(ch) is { } digit) result.Append(digit);
            else result.Append(ch);
        }

        // End of the name, which is the end of a word: the same Devanagari rule applies.
        if (owesInherentVowel && !oweIsDevanagari) result.Append(InherentVowel);

        // Back to composed form so anything left unrecognised is the string the caller passed in.
        return result.ToString().Normalize(NormalizationForm.FormC);
    }
}
