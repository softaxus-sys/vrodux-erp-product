namespace Softaxis.CRM.Application.Dashboard.Dtos;

/// <summary>The window the dashboard describes and the equally long window just before it, which every
/// "vs previous period" figure compares against. Dates are calendar days in the viewer's own time zone.</summary>
public sealed record OverviewPeriodDto(string From, string To, int Days, string PrevFrom, string PrevTo, string BucketUnit);

/// <summary>
/// Period figures carry a "Prev" twin. Snapshot figures (open pipeline, open leads, tasks…) describe
/// right now and have none — a snapshot has no meaningful "last month's value" to compare with.
/// </summary>
public sealed record OverviewKpisDto(
    int NewLeads, int PrevNewLeads,
    int Converted, int PrevConverted,
    double ConversionRate, double PrevConversionRate,
    int WonDeals, int PrevWonDeals,
    decimal WonValue, decimal PrevWonValue,
    int LostDeals,
    double WinRate, double PrevWinRate,
    decimal OpenPipelineValue, decimal WeightedForecast, decimal CommitValue, int OpenDeals,
    int OpenLeads, int HotLeads, int NeedFirstContact,
    int OpenTasks, int OverdueTasks, int DueToday);

public sealed record TrendPointDto(string Date, int NewLeads, int Converted, int WonDeals);

public sealed record SourcePerformanceDto(string Source, int Leads, int Converted);

public sealed record ForecastBucketDto(string Category, int Count, decimal Value, decimal Weighted);

public sealed record RepPerformanceDto(
    Guid? UserId, string Name, int NewLeads, int Converted, int WonDeals, decimal WonValue,
    decimal OpenPipeline, int OverdueTasks);

public sealed record AttentionLeadDto(
    Guid Id, string Name, string Company, int Score, string Status, string Source, string AssignedTo,
    DateTime CreatedAt, string? PurchaseTimeframe, string? Phone);

public sealed record AttentionTaskDto(
    Guid Id, string Type, string Subject, string? DueDate, string? DueTime,
    string RelatedToType, Guid RelatedToId, string? RelatedToName, string AssignedTo, bool Overdue);

public sealed record CrmOverviewDto(
    OverviewPeriodDto Period,
    OverviewKpisDto Kpis,
    IReadOnlyList<TrendPointDto> Trend,
    IReadOnlyList<LeadFunnelStageDto> Funnel,
    IReadOnlyList<SourcePerformanceDto> Sources,
    IReadOnlyList<PipelineStageDto> OpenPipeline,
    IReadOnlyList<ForecastBucketDto> Forecast,
    IReadOnlyList<RepPerformanceDto> Reps,
    IReadOnlyList<AttentionLeadDto> HotLeads,
    IReadOnlyList<AttentionLeadDto> NeedFirstContact,
    IReadOnlyList<AttentionTaskDto> Tasks);
