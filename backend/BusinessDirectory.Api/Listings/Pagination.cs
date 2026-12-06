namespace BusinessDirectory.Api.Listings;

/// <summary>
/// How many rows a page skips. One definition, in 64-bit arithmetic, for every paged query.
///
/// <para><b>Why this exists.</b> Every paged endpoint wrote <c>(page - 1) * pageSize</c> inline.
/// That multiplication is <c>int * int</c>, and C# wraps it silently rather than throwing. A page
/// number a visitor can legitimately put in a query string overflows it: at a page size of 20,
/// page 200,000,000 wants to skip 4,000,000,000 rows, which does not fit in an <c>int</c> and comes
/// back <b>negative</b>. SQL Server then refuses the batch with
/// <c>The offset specified in a OFFSET clause may not be negative</c>, and the request became a
/// 500. Reproduced against QA on the public search: page 1 and page 1,000 answered 200; page
/// 200,000,000 and page 2,147,483,647 answered 500.</para>
///
/// <para><b>Why a long, and why that needs no SQL change.</b> SQL Server's
/// <c>OFFSET … ROWS FETCH NEXT … ROWS ONLY</c> takes a row count that must be implicitly
/// convertible to <c>bigint</c> — <c>bigint</c> is the clause's own type, not a widening of it — so
/// passing the parameter as a <c>long</c> (<c>SqlDbType.BigInt</c>) is what the clause wants
/// anyway. <c>FETCH NEXT</c> keeps taking the page size as an <c>int</c>; only the offset widened.
/// The largest value this can now produce is <c>(int.MaxValue - 1) * 50</c>, about 1.07e11, which
/// is comfortably inside both a <c>long</c> and a <c>bigint</c>.</para>
///
/// <para><b>No page is capped, and that is deliberate.</b> A page past the end is not an error and
/// is not treated as one: the OFFSET is valid, the query skips past every row, and the page comes
/// back empty with the true total beside it — exactly what page 1,000 of a 33-row directory does
/// today. Clamping the page instead would answer a request for page 200,000,000 with somebody
/// else's rows, which is worse than answering it with none. The only floor is zero, so a page
/// number below 1 reaching here cannot become a negative OFFSET even if a caller forgets to
/// normalise it.</para>
/// </summary>
public static class Pagination
{
    /// <summary>
    /// Rows to skip to reach <paramref name="page"/> at <paramref name="pageSize"/>, counted from
    /// page 1. Never negative, for any pair of arguments.
    /// </summary>
    public static long Offset(int page, int pageSize)
    {
        // Callers normalise both of these, but this has to hold without trusting them: it is the
        // one place that stands between a request and a negative OFFSET.
        if (page <= 1 || pageSize <= 0)
        {
            return 0L;
        }

        // The cast is the whole fix: (long)(page - 1) makes the multiplication 64-bit, so it
        // cannot wrap. Written the other way round -- (long)((page - 1) * pageSize) -- it would
        // overflow first and widen the wrong answer afterwards.
        return (long)(page - 1) * pageSize;
    }
}
