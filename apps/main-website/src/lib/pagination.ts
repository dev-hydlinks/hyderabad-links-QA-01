/**
 * The largest `?page=` this website will pass to the API.
 *
 * <b>Why there is a bound at all.</b> The API takes `page` as a 32-bit signed integer, so anything
 * above this is a number it cannot represent: ASP.NET Core's model binder refuses to bind it and
 * answers 400 before any handler runs. On the public search that 400 is thrown by `searchListings`
 * and the visitor gets the "something went wrong" panel, which is the wrong answer to a page number
 * that is merely far too big. Floats behave the same way: `?page=1e30` survives `Number()` and
 * `Math.floor` unchanged, and `String(1e30)` is `"1e+30"`, which no integer binder accepts.
 *
 * <b>What the bound does, exactly.</b> A page number above it is lowered to it, so the request is
 * one the API can answer: the offset is valid, the page is past the end of the directory, and the
 * page renders its ordinary "this page is past the end" panel with the real total beside it. It is
 * not a limit on how far anyone may page -- 2,147,483,647 pages of twenty is far past any number of
 * rows this database will hold -- so no reachable page is withheld and no page is quietly served
 * somebody else's rows.
 *
 * The API itself refuses no page number and imposes no cap of its own; see `Pagination.Offset` in
 * `backend/BusinessDirectory.Api/Listings/Pagination.cs`, which is where the offset for a large
 * page used to overflow to a negative number and turn the request into a 500.
 */
export const MAX_PAGE = 2147483647;

/** `?page=` as a positive integer the API can accept. Anything else, junk and negatives included, means page 1. */
export function pageNumber(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), MAX_PAGE) : 1;
}
