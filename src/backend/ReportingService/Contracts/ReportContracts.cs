namespace ReportingService.Contracts;

/// <summary>Shape returned when the caller's role lacks a permission (US-K4).</summary>
public record ProblemResponse(string Code, string Message);

/// <summary>
/// Envelope for the list endpoints. <c>items</c> is <c>null</c> for a
/// cost-blind role only where the *items themselves* carry costs — the waste
/// endpoint still returns item counts, it just omits the money.
/// </summary>
public record PagedResponse<T>(
    IReadOnlyList<T> Items,
    int Page,
    int PageSize,
    int TotalCount)
{
    public int TotalPages => PageSize <= 0 ? 0 : (int)Math.Ceiling(TotalCount / (double)PageSize);

    public bool HasNext => Page < TotalPages;
}