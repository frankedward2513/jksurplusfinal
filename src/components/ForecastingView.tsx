import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useStore } from '../context/StoreContext';
import {
  Calendar,
  Filter,
  Lightbulb,
  Loader2,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { readAiApiResponse } from '../utils/readAiApiResponse';

type DateFilterPreset = 'all' | 'today' | 'last7' | 'this_month' | 'custom';

const formatDateInputValue = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function isValidDateKey(dateKey: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false;
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(`${dateKey}T00:00:00`);
  return !Number.isNaN(date.getTime()) &&
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day;
}

function getForecastPeriodEndDate(dateKey: string, period: 'daily' | 'weekly' | 'monthly'): string | null {
  if (!isValidDateKey(dateKey)) return null;
  const [year, month, day] = dateKey.split('-').map(Number);
  const start = new Date(year, month - 1, day);
  if (period === 'daily') return dateKey;
  if (period === 'weekly') start.setDate(start.getDate() + 6);
  if (period === 'monthly') return formatDateInputValue(new Date(year, month, 0));
  return formatDateInputValue(start);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function splitForecastInsight(text: string): { insight: string; recommendation: string | null } {
  const heading = /\*{0,2}recommendations?\*{0,2}\s*:\s*\*{0,2}\s*/i.exec(text);
  if (!heading) return { insight: text.trim(), recommendation: null };

  const insight = text.slice(0, heading.index).trim();
  const recommendation = text.slice(heading.index + heading[0].length).trim();
  return { insight, recommendation: recommendation || null };
}

function getDataBasedRecommendation(context: {
  category: string;
  interval: 'daily' | 'weekly' | 'monthly';
  forecastHorizon: number;
  forecastChangePercent: number | null;
  recentActuals: { date: string; sales: number }[];
}): string {
  const interval = context.interval === 'weekly'
    ? 'week'
    : context.interval === 'monthly'
      ? 'month'
      : 'day';
  const category = context.category === 'All store categories combined'
    ? 'all categories'
    : `the ${context.category} category`;
  const hasSalesHistory = context.recentActuals.some((point) => point.sales > 0);

  if (!hasSalesHistory) {
    return `Treat this projection as uncertain: verify recent sales records and on-hand stock for ${category}, then compare the next ${context.forecastHorizon} ${interval}${context.forecastHorizon === 1 ? '' : 's'} of actual sales with the forecast before making a major purchase or pricing change.`;
  }
  if (context.forecastChangePercent === null) {
    return `Validate the category and dates on recent sales records, check current stock in ${category}, and compare actual sales with this projection before making a major purchase or pricing change.`;
  }
  if (context.forecastChangePercent !== null && context.forecastChangePercent > 5) {
    return `Use the higher projection to prepare, not to assume a shortage: check current stock in ${category}, keep relevant in-stock items visible, and track actual sales against the forecast before reordering.`;
  }
  if (context.forecastChangePercent !== null && context.forecastChangePercent < -5) {
    return `Since the forecast is below the recent average, avoid increasing purchases until actual sales confirm the drop; check stock and visibility in ${category}, test one small margin-safe offer, and compare sales over the next ${context.forecastHorizon} ${interval}${context.forecastHorizon === 1 ? '' : 's'} with the recent average.`;
  }
  return `Since the forecast is close to the recent average, maintain the current pricing and replenishment plan, then compare actual sales with the forecast at the next interval before making a major change.`;
}

function getProviderErrorMessage(status: number | null): string {
  if (status === 401) return 'OpenRouter rejected the server API key (HTTP 401). Check OPENROUTER_API_KEY in Vercel.';
  if (status === 402) return 'OpenRouter reported a quota or credit issue (HTTP 402). Check your OpenRouter account.';
  if (status === 403) return 'OpenRouter denied this request (HTTP 403). Check model access and key permissions.';
  if (status === 429) return 'OpenRouter is rate-limiting this request (HTTP 429). Try again later.';
  if (status === 503) return 'The OpenRouter provider is temporarily unavailable (HTTP 503). Try again later.';
  return `The OpenRouter request failed${status === null ? '' : ` (HTTP ${status})`}. Check the Vercel function logs.`;
}

export const ForecastingView: React.FC = () => {
  const { orders, transactions, categories, products } = useStore();

  // ===================== EWMA SALES FORECASTING STATE =====================
  const alpha = 0.3;
  const [forecastPeriod, setForecastPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [forecastHorizon, setForecastHorizon] = useState(3);
  const [visibleForecastSeries, setVisibleForecastSeries] = useState<'both' | 'actual' | 'predicted'>('both');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [chartDateFilter, setChartDateFilter] = useState<DateFilterPreset>('all');
  const [chartStartDate, setChartStartDate] = useState('');
  const [chartEndDate, setChartEndDate] = useState('');
  const [showChartDateFilters, setShowChartDateFilters] = useState(false);
  const [aiForecastInsight, setAiForecastInsight] = useState<string | null>(null);
  const [aiForecastRecommendation, setAiForecastRecommendation] = useState<string | null>(null);
  const [isAiInsightFallback, setIsAiInsightFallback] = useState(false);
  const [aiInsightFallbackReason, setAiInsightFallbackReason] = useState<
    'missing-api-key' | 'provider-error' | null
  >(null);
  const [aiInsightProviderStatus, setAiInsightProviderStatus] = useState<number | null>(null);
  const [isLoadingAiInsight, setIsLoadingAiInsight] = useState(false);
  const [aiInsightError, setAiInsightError] = useState<string | null>(null);
  const horizonOptions =
    forecastPeriod === 'daily' ? [1, 3, 7] : forecastPeriod === 'weekly' ? [1, 2, 4, 8] : [1, 3, 6, 12];
  const setChartDatePreset = (filter: DateFilterPreset) => {
    setChartDateFilter(filter);
    if (filter === 'custom') return;
    if (filter === 'all') {
      setChartStartDate('');
      setChartEndDate('');
      return;
    }

    const now = new Date();
    const today = formatDateInputValue(now);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (filter === 'last7') start.setDate(start.getDate() - 6);
    if (filter === 'this_month') start.setDate(1);
    setChartStartDate(formatDateInputValue(start));
    setChartEndDate(today);
  };

  // Scrolling & Responsive width refs
  const chartWrapperRef = useRef<HTMLDivElement>(null);
  const chartScrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState<number>(850);
  const [hoveredPoint, setHoveredPoint] = useState<{
    dateStr: string;
    label: string;
    dayOfWeek: string;
    actual: number;
    predicted: number;
    isForecast?: boolean;
    forecastPeriodNumber?: number;
    idx: number;
    series: 'actual' | 'predicted';
  } | null>(null);

  // Measure container width for responsive point spacing
  useEffect(() => {
    if (!chartWrapperRef.current) return;
    const updateWidth = () => {
      if (chartWrapperRef.current) {
        const w = chartWrapperRef.current.clientWidth;
        if (w > 0) setContainerWidth(w);
      }
    };
    updateWidth();
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // Aggregate history by the selected interval so the forecast uses matching units.
  const ewmaData = useMemo(() => {
    const totalHistoryPeriods = forecastPeriod === 'daily' ? 30 : 12;
    const history: { dateStr: string; label: string; dayOfWeek: string; actual: number }[] = [];
    const productCategories = new Map(products.map((product) => [product.id, product.category]));
    const normalizeCategory = (category?: string) => category?.trim().toLocaleLowerCase() ?? '';
    const now = new Date();
    const formatDate = (date: Date) => {
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };

    for (let i = totalHistoryPeriods - 1; i >= 0; i--) {
      let periodStart: Date;
      let periodEnd: Date;
      if (forecastPeriod === 'daily') {
        periodStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        periodEnd = periodStart;
      } else if (forecastPeriod === 'weekly') {
        const currentWeekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
        periodStart = new Date(currentWeekStart.getFullYear(), currentWeekStart.getMonth(), currentWeekStart.getDate() - i * 7);
        periodEnd = new Date(periodStart.getFullYear(), periodStart.getMonth(), periodStart.getDate() + 6);
      } else {
        periodStart = new Date(now.getFullYear(), now.getMonth() - i, 1);
        periodEnd = new Date(periodStart.getFullYear(), periodStart.getMonth() + 1, 0);
      }

      const startDate = formatDate(periodStart);
      const endDate = formatDate(periodEnd);
      const dateStr = startDate;
      const label = forecastPeriod === 'daily'
        ? periodStart.toLocaleDateString('default', { month: 'short', day: 'numeric' })
        : forecastPeriod === 'weekly'
          ? `Week of ${periodStart.toLocaleDateString('default', { month: 'short', day: 'numeric' })}`
          : periodStart.toLocaleDateString('default', { month: 'short', year: 'numeric' });
      const dayOfWeek = forecastPeriod === 'daily'
        ? periodStart.toLocaleDateString('default', { weekday: 'short' })
        : forecastPeriod === 'weekly' ? 'Weekly total' : 'Monthly total';

      let periodSales = 0;

      orders.forEach((o) => {
        const orderDate = o.createdAt.slice(0, 10);
        if (o.status !== 'cancelled' && orderDate >= startDate && orderDate <= endDate) {
          if (selectedCategory === 'all') {
            periodSales += o.totalAmount;
          } else {
            o.items.forEach((it) => {
              const itemCategory = it.category || productCategories.get(it.productId);
              if (normalizeCategory(itemCategory) === normalizeCategory(selectedCategory)) {
                periodSales += it.price * it.quantity;
              }
            });
          }
        }
      });

      if (periodSales === 0 && selectedCategory === 'all') {
        const txInflows = transactions
          .filter((t) => {
            const transactionDate = (t.date || t.createdAt).slice(0, 10);
            return t.flowType === 'inflow' && transactionDate >= startDate && transactionDate <= endDate;
          })
          .reduce((sum, t) => sum + t.inflow, 0);
        periodSales = txInflows;
      }

      history.push({ dateStr, label, dayOfWeek, actual: periodSales });
    }

    // Compute EWMA: S_t = alpha * Y_t + (1 - alpha) * S_{t-1}
    const computedPoints: {
      dateStr: string;
      label: string;
      dayOfWeek: string;
      actual: number;
      predicted: number;
      isForecast?: boolean;
      forecastPeriodNumber?: number;
    }[] = [];

    let currentS = history[0].actual;

    history.forEach((pt, idx) => {
      if (idx === 0) {
        currentS = pt.actual;
      } else {
        currentS = alpha * pt.actual + (1 - alpha) * currentS;
      }
      computedPoints.push({
        dateStr: pt.dateStr,
        label: pt.label,
        dayOfWeek: pt.dayOfWeek,
        actual: pt.actual,
        predicted: Math.round(currentS),
      });
    });

    // Apply the last smoothed level to each future interval.
    const futureForecasts: typeof computedPoints = [];
    for (let h = 1; h <= forecastHorizon; h++) {
      let futureDate: Date;
      if (forecastPeriod === 'daily') {
        futureDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + h);
      } else if (forecastPeriod === 'weekly') {
        const currentWeekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
        futureDate = new Date(currentWeekStart.getFullYear(), currentWeekStart.getMonth(), currentWeekStart.getDate() + h * 7);
      } else {
        futureDate = new Date(now.getFullYear(), now.getMonth() + h, 1);
      }
      const dateStr = formatDate(futureDate);
      const dateLabel = forecastPeriod === 'daily'
        ? futureDate.toLocaleDateString('default', { month: 'short', day: 'numeric' })
        : forecastPeriod === 'weekly'
          ? `Week of ${futureDate.toLocaleDateString('default', { month: 'short', day: 'numeric' })}`
          : futureDate.toLocaleDateString('default', { month: 'short', year: 'numeric' });
      const label = `+${h}${forecastPeriod === 'daily' ? 'd' : forecastPeriod === 'weekly' ? 'w' : 'mo'} (${dateLabel})`;
      const dayOfWeek = forecastPeriod === 'daily'
        ? futureDate.toLocaleDateString('default', { weekday: 'short' })
        : forecastPeriod === 'weekly' ? 'Weekly forecast' : 'Monthly forecast';
      futureForecasts.push({
        dateStr,
        label,
        dayOfWeek,
        actual: 0,
        predicted: Math.round(currentS),
        isForecast: true,
        forecastPeriodNumber: h,
      });
    }

    return {
      historyPoints: computedPoints,
      forecastPoints: futureForecasts,
      allPoints: [...computedPoints, ...futureForecasts],
      currentSmoothedLevel: Math.round(currentS),
      totalHistoryPeriods,
    };
  }, [orders, transactions, products, selectedCategory, forecastPeriod, alpha, forecastHorizon]);

  const hasInvalidChartDateRange = Boolean(
    (chartStartDate && !isValidDateKey(chartStartDate)) ||
    (chartEndDate && !isValidDateKey(chartEndDate)) ||
    (chartStartDate && chartEndDate && chartStartDate > chartEndDate),
  );
  const chartPoints = useMemo(() => {
    if (hasInvalidChartDateRange) return [];
    if (chartDateFilter === 'all') return ewmaData.allPoints;

    return ewmaData.allPoints.filter((point) => {
      const periodEndDate = getForecastPeriodEndDate(point.dateStr, forecastPeriod);
      if (!periodEndDate) return false;
      return (!chartStartDate || periodEndDate >= chartStartDate) &&
        (!chartEndDate || point.dateStr <= chartEndDate);
    });
  }, [
    ewmaData.allPoints,
    forecastPeriod,
    chartDateFilter,
    chartStartDate,
    chartEndDate,
    hasInvalidChartDateRange,
  ]);
  const chartHistoryPoints = chartPoints.filter((point) => !point.isForecast);
  const chartForecastPoints = chartPoints.filter((point) => point.isForecast);

  // Auto-scroll to the latest forecast interval.
  useEffect(() => {
    setHoveredPoint(null);
    const timer = setTimeout(() => {
      if (chartScrollRef.current) {
        chartScrollRef.current.scrollLeft = chartScrollRef.current.scrollWidth;
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [chartPoints, forecastPeriod, forecastHorizon, selectedCategory, containerWidth]);

  const visibleHistoryCount = Math.min(7, chartHistoryPoints.length);
  const visibleDatesCount = visibleHistoryCount + chartForecastPoints.length;
  const periodLabel = forecastPeriod === 'daily' ? 'day' : forecastPeriod === 'weekly' ? 'week' : 'month';
  const periodLabelPlural = `${periodLabel}s`;
  const periodUnit = forecastPeriod === 'daily' ? 'd' : forecastPeriod === 'weekly' ? 'w' : 'mo';
  const forecastInsightContext = useMemo(() => {
    const historyWindow = ewmaData.historyPoints.slice(-Math.min(3, ewmaData.historyPoints.length));
    const recentAverage = historyWindow.length
      ? historyWindow.reduce((sum, point) => sum + point.actual, 0) / historyWindow.length
      : 0;
    const nextAverage = ewmaData.forecastPoints.length
      ? ewmaData.forecastPoints.reduce((sum, point) => sum + point.predicted, 0) / ewmaData.forecastPoints.length
      : 0;
    const recentAverageRounded = Math.round(recentAverage);
    const nextAverageRounded = Math.round(nextAverage);
    return {
      category: selectedCategory === 'all' ? 'All store categories combined' : selectedCategory,
      interval: forecastPeriod,
      forecastHorizon,
      recentActualAverage: recentAverageRounded,
      averageForecast: nextAverageRounded,
      forecastChangePercent: recentAverageRounded > 0
        ? Number((((nextAverageRounded - recentAverageRounded) / recentAverageRounded) * 100).toFixed(1))
        : null,
      recentActuals: ewmaData.historyPoints.slice(-7).map(({ dateStr, actual }) => ({
        date: dateStr,
        sales: actual,
      })),
      projectedSales: ewmaData.forecastPoints.map(({ dateStr, predicted }) => ({
        date: dateStr,
        sales: predicted,
      })),
    };
  }, [ewmaData, selectedCategory, forecastPeriod, forecastHorizon]);

  useEffect(() => {
    const controller = new AbortController();
    let isCurrentRequest = true;

    const loadAiInsight = async () => {
      setIsLoadingAiInsight(true);
      setAiForecastInsight(null);
      setAiForecastRecommendation(null);
      setIsAiInsightFallback(false);
      setAiInsightFallbackReason(null);
      setAiInsightProviderStatus(null);
      setAiInsightError(null);

      try {
        const response = await fetch('/api/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            mode: 'forecast-insight',
            prompt: 'Analyze the supplied forecast result for the selected category and interval. Return exactly two short paragraphs: one labeled "Insight:" with the projected average and its percentage change versus recent sales, and one labeled "Recommendation:" with exactly one practical action tied to that result. For a forecast more than 5% above recent sales, explain how to prepare for possible demand using current stock and monitoring; do not assume there is a shortage. For a forecast more than 5% below recent sales, explain how to limit purchase risk and test whether a small, margin-safe offer helps. If within 5%, advise maintaining the current plan and checking actuals before a major change. If the history is insufficient, say the forecast is uncertain and recommend validating the sales records. Use only supplied facts, do not invent causes, and do not promise a result.',
            contextData: forecastInsightContext,
          }),
        });
        const data = await readAiApiResponse(response);

        if (!response.ok) {
          const message = isRecord(data) && typeof data.error === 'string'
            ? data.error
            : 'Could not generate the AI forecast insight.';
          throw new Error(message);
        }
        if (!isRecord(data) || typeof data.text !== 'string' || !data.text.trim()) {
          throw new Error('OpenRouter returned an empty forecast insight.');
        }
        if (isCurrentRequest) {
          const parsedInsight = splitForecastInsight(data.text.trim());
          setAiForecastInsight(parsedInsight.insight || data.text.trim());
          setAiForecastRecommendation(
            parsedInsight.recommendation || getDataBasedRecommendation(forecastInsightContext)
          );
          setIsAiInsightFallback(data.fallback === true);
          setAiInsightFallbackReason(
            data.fallbackReason === 'missing-api-key' || data.fallbackReason === 'provider-error'
              ? data.fallbackReason
              : null
          );
          setAiInsightProviderStatus(
            typeof data.providerStatus === 'number' && Number.isInteger(data.providerStatus)
              ? data.providerStatus
              : null
          );
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error('AI forecast insight request failed:', error);
        if (isCurrentRequest) {
          setAiInsightError(error instanceof Error ? error.message : 'Could not generate the AI forecast insight.');
        }
      } finally {
        if (isCurrentRequest) setIsLoadingAiInsight(false);
      }
    };

    void loadAiInsight();
    return () => {
      isCurrentRequest = false;
      controller.abort();
    };
  }, [forecastInsightContext]);

  // SVG dimensions for EWMA line graph
  const maxSales = Math.max(
    ...chartPoints.map((p) =>
      Math.max(
        visibleForecastSeries !== 'predicted' && !p.isForecast ? p.actual : 0,
        visibleForecastSeries !== 'actual' ? p.predicted : 0,
      ),
    ),
    1000,
  );
  const chartH = 260;
  const pad = { top: 55, right: 45, bottom: 45, left: 30 };
  const gH = chartH - pad.top - pad.bottom;

  // Available plot width excluding the pinned 68px Y-axis on the left
  const availablePlotWidth = Math.max(340, containerWidth - 76);

  // Column gap so the recent history and selected forecast horizon fit the visible window.
  const pointGap = Math.max(
    76,
    Math.floor((availablePlotWidth - pad.left - pad.right) / Math.max(1, visibleDatesCount - 1))
  );

  const totalChartW = Math.max(
    availablePlotWidth,
    pad.left + pad.right + Math.max(0, chartPoints.length - 1) * pointGap,
  );

  const getEwmaX = (idx: number) => pad.left + idx * pointGap;
  const getEwmaY = (val: number) => pad.top + gH - (val / maxSales) * gH;

  const actualPointsString = visibleForecastSeries !== 'predicted'
    ? chartPoints
      .map((p, i) => !p.isForecast ? `${getEwmaX(i)},${getEwmaY(p.actual)}` : null)
      .filter((point): point is string => point !== null)
      .join(' ')
    : '';

  const predictedPointsString = visibleForecastSeries !== 'actual'
    ? chartPoints
      .map((p, i) => `${getEwmaX(i)},${getEwmaY(p.predicted)}`)
      .join(' ')
    : '';

  const lastHistoryIdx = chartPoints.reduce(
    (lastIndex, point, index) => point.isForecast ? lastIndex : index,
    -1,
  );
  const dividerX = lastHistoryIdx >= 0 ? getEwmaX(lastHistoryIdx) + pointGap / 2 : pad.left;

  return (
    <div className="space-y-6 animate-fade-in pb-16">
      {/* Controls Bar: Fixed Alpha, Forecast Period, Forecast Horizon, Category Filter */}
      <div className="p-6 rounded-3xl glass-panel space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-orange-500/20">
          <div>
            <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-orange-400" />
              <span>Sales Forecast</span>
            </h2>
          </div>

          {/* Smoothed Forecast Summary Badge */}
          <div className="inline-flex max-w-full items-center gap-2 px-4 py-2 rounded-xl bg-orange-500/10 border border-orange-500/30 whitespace-nowrap">
            <p className="text-[10px] text-stone-400 uppercase font-mono">Current Predicted Level:</p>
            <p className="text-lg font-black text-orange-400 font-mono">
              ₱{ewmaData.currentSmoothedLevel.toLocaleString()} / {periodLabel}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs pt-1">
              {/* Forecast Period */}
              <div className="space-y-1.5 bg-stone-950/70 p-3 rounded-2xl border border-orange-500/20">
                <label className="block text-stone-300 font-medium">Forecast Interval:</label>
                <div className="grid grid-cols-3 gap-1.5 pt-1">
                  {(['daily', 'weekly', 'monthly'] as const).map((period) => (
                    <button
                      key={period}
                      type="button"
                      onClick={() => {
                        setForecastPeriod(period);
                        setForecastHorizon(period === 'weekly' ? 2 : 3);
                      }}
                      className={`py-1.5 px-2 rounded-xl font-bold text-xs capitalize transition cursor-pointer ${
                        forecastPeriod === period
                          ? 'bg-orange-600 text-white shadow-sm'
                          : 'bg-stone-900 text-stone-400 hover:text-white border border-stone-800'
                      }`}
                    >
                      {period}
                    </button>
                  ))}
                </div>
              </div>

              {/* Forecast Horizon */}
              <div className="space-y-1.5 bg-stone-950/70 p-3 rounded-2xl border border-orange-500/20">
                <label className="block text-stone-300 font-medium">
                  Forecast Horizon ({periodLabelPlural} Ahead):
                </label>
                <div className={`grid ${horizonOptions.length === 3 ? 'grid-cols-3' : 'grid-cols-4'} gap-1.5 pt-1`}>
                  {horizonOptions.map((horizon) => (
                    <button
                      key={horizon}
                      type="button"
                      onClick={() => setForecastHorizon(horizon)}
                      className={`py-1.5 px-2 rounded-xl font-bold text-xs transition cursor-pointer ${
                        forecastHorizon === horizon
                          ? 'bg-orange-600 text-white shadow-sm'
                          : 'bg-stone-900 text-stone-400 hover:text-white border border-stone-800'
                      }`}
                    >
                      {horizon}
                    </button>
                  ))}
                </div>
              </div>

              {/* Category Filter */}
              <div className="space-y-1.5 bg-stone-950/70 p-3 rounded-2xl border border-orange-500/20">
                <label className="block text-stone-300 font-medium">Per Category Forecast:</label>
                <select
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-stone-900 border border-orange-500/20 text-stone-100 text-xs focus:border-orange-500 focus:outline-none"
                >
                  <option value="all">All Store Categories Combined</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Interactive Line Graph of Actual vs Predicted EWMA Sales */}
          <div ref={chartWrapperRef} className="p-5 sm:p-6 rounded-3xl glass-panel space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-orange-500/20">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <TrendingUp className="w-5 h-5 text-orange-400" />
                  <span>Sales Forecast Graph</span>
                </h3>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 text-xs font-semibold">
                <div className="relative">
                  <button
                    type="button"
                    aria-label="Toggle forecast graph date range"
                    aria-controls="forecast-chart-date-filters"
                    aria-expanded={showChartDateFilters}
                    onClick={() => setShowChartDateFilters((isOpen) => !isOpen)}
                    className={`rounded-lg border p-2 transition ${
                      showChartDateFilters || chartStartDate || chartEndDate
                        ? 'border-orange-500/50 bg-orange-500/10 text-orange-300'
                        : 'border-stone-700 text-stone-400 hover:border-orange-500/40 hover:text-orange-300'
                    }`}
                    title="Select forecast graph date range"
                  >
                    <Calendar className="h-4 w-4" />
                  </button>
                  {showChartDateFilters && (
                    <div
                      id="forecast-chart-date-filters"
                      className="dashboard-chart-date-popover absolute right-full top-0 z-30 mr-0 w-40 max-w-[calc(100vw-2rem)] rounded-xl border border-orange-500/20 bg-stone-950 p-3 shadow-xl sm:mr-2 sm:w-[27rem]"
                    >
                      <div className="flex items-center gap-1 p-1 rounded-xl bg-stone-950/70 border border-orange-500/20 text-xs overflow-x-auto max-w-full">
                        <Filter className="w-3.5 h-3.5 text-orange-400 ml-1.5 shrink-0" />
                        <button
                          type="button"
                          onClick={() => setChartDatePreset('all')}
                          className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                            chartDateFilter === 'all' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
                          }`}
                        >
                          All time
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartDatePreset('today')}
                          className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                            chartDateFilter === 'today' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
                          }`}
                        >
                          Today
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartDatePreset('last7')}
                          className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                            chartDateFilter === 'last7' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
                          }`}
                        >
                          Last 7d
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartDatePreset('this_month')}
                          className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                            chartDateFilter === 'this_month' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
                          }`}
                        >
                          This month
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartDatePreset('custom')}
                          className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                            chartDateFilter === 'custom' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
                          }`}
                        >
                          Custom
                        </button>
                      </div>

                      {chartDateFilter === 'custom' && (
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs bg-stone-950/80 p-1.5 rounded-xl border border-orange-500/30">
                          <input
                            id="forecast-chart-start-date"
                            type="date"
                            aria-label="Forecast graph start date"
                            value={chartStartDate}
                            onChange={(event) => setChartStartDate(event.target.value)}
                            className="dashboard-custom-date dashboard-chart-date-input bg-transparent text-stone-200 text-xs focus:outline-none"
                          />
                          <span className="shrink-0 text-stone-500">to</span>
                          <input
                            id="forecast-chart-end-date"
                            type="date"
                            aria-label="Forecast graph end date"
                            value={chartEndDate}
                            onChange={(event) => setChartEndDate(event.target.value)}
                            className="dashboard-custom-date dashboard-chart-date-input bg-transparent text-stone-200 text-xs focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setChartDatePreset('all')}
                            disabled={!chartStartDate && !chartEndDate}
                            className="dashboard-chart-date-clear shrink-0 rounded-lg border border-orange-500/30 px-2 py-1 text-xs font-semibold text-orange-300 transition hover:bg-orange-500/10 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            Clear
                          </button>
                        </div>
                      )}
                      {chartDateFilter === 'custom' && hasInvalidChartDateRange && (
                        <p className="mt-2 text-xs text-rose-400" role="alert">
                          Start date must be on or before end date.
                        </p>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  aria-pressed={visibleForecastSeries !== 'predicted'}
                  onClick={() => setVisibleForecastSeries('actual')}
                  className={`series-toggle series-toggle-orange flex items-center gap-2 rounded-lg border px-3 py-2 transition ${
                    visibleForecastSeries !== 'predicted'
                      ? 'border-orange-600 bg-orange-600 text-white shadow-sm shadow-orange-500/30'
                      : 'border-orange-500 bg-transparent text-orange-400'
                  }`}
                >
                  <span className={`series-toggle-dot w-2.5 h-2.5 rounded-full ${visibleForecastSeries !== 'predicted' ? 'bg-white' : 'bg-orange-500'}`} />
                  Actual Historical Sales
                </button>
                <button
                  type="button"
                  aria-pressed={visibleForecastSeries !== 'actual'}
                  onClick={() => setVisibleForecastSeries('predicted')}
                  className={`series-toggle series-toggle-cyan flex items-center gap-2 rounded-lg border px-3 py-2 transition ${
                    visibleForecastSeries !== 'actual'
                      ? 'border-cyan-600 bg-cyan-600 text-white shadow-sm shadow-cyan-500/30'
                      : 'border-cyan-500 bg-transparent text-cyan-400'
                  }`}
                >
                  <span className={`series-toggle-dot w-2.5 h-2.5 rounded-full ${visibleForecastSeries !== 'actual' ? 'bg-white' : 'bg-cyan-400'}`} />
                  Predicted Sales
                </button>
                <button
                  type="button"
                  aria-pressed={visibleForecastSeries === 'both'}
                  onClick={() => setVisibleForecastSeries('both')}
                  className={`series-toggle series-toggle-emerald rounded-lg border px-3 py-2 transition ${
                    visibleForecastSeries === 'both'
                      ? 'border-emerald-400 bg-emerald-600 text-white shadow-sm shadow-emerald-500/30'
                      : 'border-emerald-500 bg-transparent text-emerald-400'
                  }`}
                >
                  Both
                </button>
              </div>
            </div>

            {/* Pinned Y-Axis + Horizontally Scrollable Plot Area */}
            <div className="relative rounded-2xl bg-stone-950/80 border border-stone-800/80 overflow-hidden">
              <div className="flex items-stretch relative">
                {/* Fixed Y-Axis Scale on Left */}
                <div className="w-16 shrink-0 flex flex-col justify-between py-6 text-right pr-2 select-none border-r border-stone-800/80 z-10 bg-stone-950/90 backdrop-blur-sm">
                  {[1, 0.75, 0.5, 0.25, 0].map((pct, idx) => {
                    const val = Math.round(maxSales * pct);
                    return (
                      <div key={idx} className="text-[10px] font-mono text-stone-400">
                        ₱{val >= 1000 ? `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : val}
                      </div>
                    );
                  })}
                </div>

                {/* Horizontally Scrollable SVG Chart */}
                <div
                  ref={chartScrollRef}
                  className="flex-1 overflow-x-auto scrollbar-thin scrollbar-thumb-orange-500/40 hover:scrollbar-thumb-orange-500 scrollbar-track-stone-900 pb-3 pt-2"
                >
                  <div style={{ width: `${totalChartW}px` }}>
                    <svg
                      viewBox={`0 0 ${totalChartW} ${chartH}`}
                      className="w-full h-auto overflow-visible select-none"
                    >
                      {/* Grid Lines */}
                      {[0, 0.25, 0.5, 0.75, 1].map((pct, idx) => {
                        const y = pad.top + gH * (1 - pct);
                        return (
                          <line
                            key={idx}
                            x1={0}
                            y1={y}
                            x2={totalChartW}
                            y2={y}
                            stroke="rgba(249, 115, 22, 0.12)"
                            strokeDasharray="4 4"
                          />
                        );
                      })}

                      {/* Forecast Region Background Shade */}
                      {chartPoints.length === 0 && (
                        <text
                          x={totalChartW / 2}
                          y={chartH / 2}
                          textAnchor="middle"
                          className="text-xs fill-stone-400"
                        >
                          No forecast data in this date range
                        </text>
                      )}
                      {chartForecastPoints.length > 0 && (
                        <>
                          <rect
                            x={dividerX}
                            y={pad.top}
                            width={totalChartW - dividerX}
                            height={gH}
                            fill="rgba(6, 182, 212, 0.08)"
                          />
                          <line
                            x1={dividerX}
                            y1={pad.top}
                            x2={dividerX}
                            y2={pad.top + gH}
                            stroke="#06b6d4"
                            strokeWidth="1.5"
                            strokeDasharray="4 4"
                          />
                          <text
                            x={dividerX + 8}
                            y={pad.top + 14}
                            className="text-[10px] fill-cyan-400 font-mono font-bold"
                          >
                            Forecast Zone ({forecastHorizon}{periodUnit}) →
                          </text>
                        </>
                      )}

                      {visibleForecastSeries !== 'predicted' && (
                        <polyline
                          fill="none"
                          stroke="#f97316"
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={actualPointsString}
                        />
                      )}

                      {visibleForecastSeries !== 'actual' && (
                        <polyline
                          fill="none"
                          stroke="#06b6d4"
                          strokeWidth="2.5"
                          strokeDasharray="6 3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={predictedPointsString}
                        />
                      )}

                      {/* Points */}
                      {chartPoints.map((pt, idx) => {
                        const x = getEwmaX(idx);
                        const yActual = getEwmaY(pt.actual);
                        const yPred = getEwmaY(pt.predicted);
                        const isHoveredPoint = hoveredPoint?.idx === idx;
                        const isActualHovered = isHoveredPoint && hoveredPoint?.series === 'actual';
                        const isPredictedHovered = isHoveredPoint && hoveredPoint?.series === 'predicted';
                        const tooltipWidth = 156;
                        const tooltipX = Math.max(
                          tooltipWidth / 2 + 4,
                          Math.min(totalChartW - tooltipWidth / 2 - 4, x),
                        );
                        const tooltipY = Math.max(
                          4,
                          (isActualHovered ? yActual : yPred) - 48,
                        );

                        return (
                          <g
                            key={idx}
                          >
                            {/* Hover Guide Line */}
                            {isHoveredPoint && (
                              <line
                                x1={x}
                                y1={pad.top}
                                x2={x}
                                y2={pad.top + gH}
                                stroke="rgba(255, 255, 255, 0.25)"
                                strokeDasharray="2 2"
                              />
                            )}

                            {/* Actual dot (history only) */}
                            {visibleForecastSeries !== 'predicted' && !pt.isForecast && (
                              <circle
                                cx={x}
                                cy={yActual}
                                r={isActualHovered ? '6' : '4.5'}
                                fill="#f97316"
                                stroke="#431407"
                                strokeWidth="2"
                                className="transition-all"
                                onMouseEnter={() => setHoveredPoint({ ...pt, idx, series: 'actual' })}
                                onMouseLeave={() => setHoveredPoint(null)}
                              />
                            )}

                            {/* Predicted dot */}
                            {visibleForecastSeries !== 'actual' && (
                              <circle
                                cx={x}
                                cy={yPred}
                                r={pt.isForecast
                                  ? (isPredictedHovered ? '7' : '5.5')
                                  : isPredictedHovered ? '5' : '3.5'}
                                fill={pt.isForecast ? '#22d3ee' : '#06b6d4'}
                                stroke="#083344"
                                strokeWidth="2"
                                className="cursor-pointer transition-all"
                                onMouseEnter={() => setHoveredPoint({ ...pt, idx, series: 'predicted' })}
                                onMouseLeave={() => setHoveredPoint(null)}
                              />
                            )}

                            {(isActualHovered || isPredictedHovered) && hoveredPoint && (
                              <g pointerEvents="none">
                                <rect
                                  x={tooltipX - tooltipWidth / 2}
                                  y={tooltipY}
                                  width={tooltipWidth}
                                  height="40"
                                  rx="8"
                                  fill="#ffffff"
                                  stroke={isActualHovered ? '#f97316' : '#22d3ee'}
                                />
                                <text
                                  x={tooltipX}
                                  y={tooltipY + 15}
                                  textAnchor="middle"
                                  className={`text-[10px] font-semibold ${
                                    isActualHovered ? 'fill-orange-700' : 'fill-cyan-700'
                                  }`}
                                >
                                  {isActualHovered
                                    ? 'Actual Sales'
                                    : pt.isForecast ? 'Projected Sales' : 'EWMA Smoothed'}
                                </text>
                                <text
                                  x={tooltipX}
                                  y={tooltipY + 31}
                                  textAnchor="middle"
                                  className={`text-[11px] font-mono font-bold ${
                                    isActualHovered ? 'fill-orange-700' : 'fill-cyan-700'
                                  }`}
                                >
                                  ₱{(isActualHovered ? hoveredPoint.actual : hoveredPoint.predicted).toLocaleString()}
                                </text>
                              </g>
                            )}

                            {/* X-axis date label */}
                            <text
                              x={x}
                              y={chartH - 22}
                              textAnchor="middle"
                              className={`text-[10px] font-mono font-bold ${
                                pt.isForecast ? 'fill-cyan-400' : 'fill-stone-300'
                              }`}
                            >
                              {pt.label}
                            </text>
                            <text
                              x={x}
                              y={chartH - 9}
                              textAnchor="middle"
                              className={`text-[9px] font-mono ${
                                pt.isForecast ? 'fill-cyan-500 font-semibold' : 'fill-stone-500'
                              }`}
                            >
                              {pt.dayOfWeek}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-orange-500/30 bg-orange-500/5 p-3 text-left">
              <div className="flex items-start gap-2">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-orange-300" />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-orange-300">
                    {isAiInsightFallback ? 'Forecast Insight (data-based fallback)' : 'OpenRouter AI Forecast Insight'}
                  </p>
                  {isLoadingAiInsight ? (
                    <p className="mt-2 flex items-center gap-2 text-sm text-stone-300" aria-live="polite">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Analyzing the selected forecast...
                    </p>
                  ) : aiInsightError ? (
                    <p className="mt-2 text-sm text-red-300" role="alert">{aiInsightError}</p>
                  ) : aiForecastInsight ? (
                    <div className="mt-2 space-y-2">
                      <p className="whitespace-pre-line text-sm font-medium text-stone-100">{aiForecastInsight}</p>
                      <div className="rounded-lg border border-orange-400/20 bg-orange-400/5 p-2.5">
                        <p className="text-xs font-bold text-orange-200">
                          {forecastInsightContext.forecastChangePercent !== null &&
                          forecastInsightContext.forecastChangePercent > 5
                            ? 'Recommendation to capture the projected rise'
                            : forecastInsightContext.forecastChangePercent !== null &&
                              forecastInsightContext.forecastChangePercent < -5
                              ? 'Recommendation to try to lift sales'
                              : 'Recommendation'}
                        </p>
                        <p className="mt-1 whitespace-pre-line text-sm text-stone-100">
                          {aiForecastRecommendation || getDataBasedRecommendation(forecastInsightContext)}
                        </p>
                      </div>
                      {isAiInsightFallback && (
                        <p className="text-xs text-stone-400">
                          {aiInsightFallbackReason === 'missing-api-key'
                            ? 'The server is missing OPENROUTER_API_KEY. Add it to the server environment and redeploy. This insight was calculated from the forecast data.'
                            : aiInsightFallbackReason === 'provider-error'
                              ? `${getProviderErrorMessage(aiInsightProviderStatus)} This insight was calculated from the forecast data.`
                              : 'OpenRouter is unavailable. This insight was calculated from the forecast data.'}
                        </p>
                      )}
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-orange-200">
                        <Lightbulb className="h-3.5 w-3.5 shrink-0" />
                        Includes one data-based recommendation
                      </p>
                    </div>
                  ) : (
                    <p className="mt-2 text-sm text-stone-300">No AI forecast insight is available.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
  );
};
