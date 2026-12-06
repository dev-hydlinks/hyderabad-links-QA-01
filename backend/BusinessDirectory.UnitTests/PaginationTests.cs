using BusinessDirectory.Api.Listings;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// The offset every paged query skips by, and the overflow it used to produce.
///
/// <para><b>The bug these pin.</b> Every paged endpoint computed <c>(page - 1) * pageSize</c> in
/// <c>int</c> arithmetic. C# wraps that silently, so a page number a visitor can type in the query
/// string came out negative, and SQL Server refused the batch with "The offset specified in a
/// OFFSET clause may not be negative" -- a 500. Observed against QA on
/// <c>/api/v1/public/listings/search</c>: pages 1, 2 and 1,000 answered 200; pages 200,000,000 and
/// 2,147,483,647 answered 500.</para>
///
/// <para>These tests need no database: the offset is arithmetic, and arithmetic is where the fault
/// was. What they cannot prove is that SQL Server accepts the widened parameter; that is asserted
/// by reading the SQL and the parameter types in <c>PagedQueryOffsetTests</c>, and would be proved
/// in earnest only by a request against a real database.</para>
/// </summary>
public class PaginationTests
{
    [Theory]
    [InlineData(1, 20, 0L)]
    [InlineData(2, 20, 20L)]
    [InlineData(3, 20, 40L)]
    [InlineData(1000, 20, 19_980L)]
    [InlineData(7, 50, 300L)]
    [InlineData(2, 1, 1L)]
    public void An_ordinary_page_skips_the_pages_before_it(int page, int pageSize, long expected) =>
        Assert.Equal(expected, Pagination.Offset(page, pageSize));

    [Fact]
    public void The_page_numbers_that_used_to_answer_500_now_have_a_real_offset()
    {
        // 199,999,999 * 20 = 3,999,999,980, which does not fit in an int.
        Assert.Equal(3_999_999_980L, Pagination.Offset(200_000_000, 20));

        // 2,147,483,646 * 20 = 42,949,672,920 -- more than ten times an int's range.
        Assert.Equal(42_949_672_920L, Pagination.Offset(int.MaxValue, 20));

        // The largest offset this API can be asked for: the biggest page at the biggest page size.
        Assert.Equal(107_374_182_300L, Pagination.Offset(int.MaxValue, ListingSearchQuery.MaxPageSize));
    }

    [Fact]
    public void The_arithmetic_this_replaced_really_did_go_negative()
    {
        // Not a test of production code: it is the evidence that the fix is the cast and not
        // something incidental. If this ever stops being negative, the premise has changed and the
        // tests above are measuring nothing.
        var asInt = unchecked((200_000_000 - 1) * 20);

        Assert.True(asInt < 0, "the int multiplication must still demonstrate the overflow");
        Assert.NotEqual(asInt, Pagination.Offset(200_000_000, 20));
    }

    [Theory]
    [InlineData(int.MinValue, 20)]
    [InlineData(-1, 20)]
    [InlineData(0, 20)]
    [InlineData(1, 20)]
    [InlineData(1, 0)]
    [InlineData(1, -5)]
    [InlineData(200_000_000, 0)]
    [InlineData(int.MaxValue, int.MinValue)]
    public void Nothing_produces_a_negative_or_nonsense_offset(int page, int pageSize)
    {
        var offset = Pagination.Offset(page, pageSize);

        Assert.True(offset >= 0, $"offset for page {page} at size {pageSize} was {offset}");
    }

    [Fact]
    public void The_offset_rises_with_the_page_across_the_whole_int_range()
    {
        // Monotonic, so no page can be served the rows of a page before it -- the failure that a
        // clamp on the page number would have introduced in place of the overflow.
        long previous = -1;
        foreach (var page in new[] { 1, 2, 1_000, 1_000_000, 100_000_000, 200_000_000, int.MaxValue - 1, int.MaxValue })
        {
            var offset = Pagination.Offset(page, 20);
            Assert.True(offset > previous, $"page {page} gave {offset}, which is not past {previous}");
            previous = offset;
        }
    }
}
