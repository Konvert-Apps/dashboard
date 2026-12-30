const logger = require("../../shared/utils/logger");
const { getConfig } = require("./config");

const DAY_MS = 24 * 60 * 60 * 1000;

function dateInTz(date, timezone) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function shiftDate(isoDate, days) {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

// The one period every section uses: ends yesterday in the brand's timezone, `days` days long.
function computePeriod(now, timezone, days) {
  const today = dateInTz(now, timezone);
  const end = shiftDate(today, -1);
  return { today, period_end: end, period_start: shiftDate(end, -(days - 1)) };
}

const ratio = (num, den) => (den > 0 ? num / den : 0);

function buildKpis(totals) {
  const orders = Number(totals.total_orders || 0);
  const sessions = Number(totals.total_sessions || 0);
  const revenue = Number(totals.total_sales || 0);
  return {
    gross_revenue: revenue,
    orders,
    sessions,
    conversion_rate: ratio(orders, sessions),
    average_order_value: ratio(revenue, orders),
    cancelled_orders: Number(totals.cancelled_orders || 0),
    cancellation_rate: ratio(Number(totals.cancelled_orders || 0), orders),
  };
}

function buildFunnel(totals) {
  const sessions = Number(totals.total_sessions || 0);
  const atc = Number(totals.total_atc_sessions || 0);
  const checkout = Number(totals.total_ci_events || 0);
  const orders = Number(totals.total_orders || 0);
  return {
    steps: [
      { key: "sessions", count: sessions, rate_from_previous: null },
      { key: "add_to_cart", count: atc, rate_from_previous: ratio(atc, sessions) },
      { key: "checkout", count: checkout, rate_from_previous: ratio(checkout, atc) },
      { key: "orders", count: orders, rate_from_previous: ratio(orders, checkout) },
    ],
    overall_conversion_rate: ratio(orders, sessions),
  };
}

function buildUtm(rows, { limit, weakLimit, minSessions }) {
  const withCvr = rows.map((r) => ({ ...r, conversion_rate: ratio(r.orders, r.sessions) }));
  const top = [...withCvr].sort((a, b) => b.revenue - a.revenue).slice(0, limit);
  const weakest = withCvr
    .filter((r) => r.sessions >= minSessions)
    .sort((a, b) => a.conversion_rate - b.conversion_rate || a.revenue - b.revenue)
    .slice(0, weakLimit);
  return { top, weakest, min_sessions: minSessions };
}

function averageScore(results, minSuccess) {
  const ok = results.filter((r) => r.status === "ok");
  if (ok.length < minSuccess) return null;
  return Math.round((ok.reduce((sum, r) => sum + r.score, 0) / ok.length) * 10) / 10;
}

function buildService(deps) {
  const {
    repository,
    queries,
    metricsService,
    psi,
    resolveRoute,
    getConnection,
    storeBaseUrl,
    now = () => new Date(),
  } = deps;

  async function buildStorePerformance({ conn, route, brandKey, period, fallbackPages, config }) {
    const todays = await queries.queryTopPages(conn, period.today, period.today, config.psiPageCount);
    let source = "today";
    let pages = todays;
    let sourceDate = period.today;
    if (!pages.length) {
      source = "period_end";
      sourceDate = period.period_end;
      pages = await queries.queryTopPages(conn, period.period_end, period.period_end, config.psiPageCount);
    }
    if (!pages.length) {
      source = "period";
      sourceDate = null;
      pages = fallbackPages.slice(0, config.psiPageCount);
    }
    const base = storeBaseUrl(brandKey, route.shopName);
    const results = await Promise.all(
      pages.map(async (page) => {
        const url = base ? `${base}${page.path === "/" ? "/" : page.path}` : null;
        const base_row = { path: page.path, url, sessions: page.sessions };
        if (!url) return { ...base_row, status: "failed", score: null, reason: "store_url_unknown" };
        const res = await psi.fetchPerformanceScore(url, {
          timeoutMs: config.psiTimeoutMs,
          attempts: config.psiAttempts,
        });
        return res.status === "ok"
          ? { ...base_row, status: "ok", score: res.score }
          : { ...base_row, status: "failed", score: null, reason: res.reason };
      }),
    );
    return {
      source,
      source_date: sourceDate,
      score: averageScore(results, config.psiMinSuccess),
      min_success: config.psiMinSuccess,
      pages: results,
    };
  }

  // Idempotent: READY returns as is, a live lease returns GENERATING, FAILED / expired are retaken.
  // `brandKey` is the dashboard routing key (the tenant's brand_id string, i.e. the upper-cased
  // brand name) — NOT the numeric onboarding id. It must match what GET /brand-snapshot reads
  // from the session, or the stored snapshot would never be found.
  async function generate({ brandKey: rawBrandKey, snapshotType = "initial", onboardingJobId, periodDays }) {
    const brandKey = String(rawBrandKey || "").trim().toUpperCase();
    const config = getConfig();
    const days = Number(periodDays) > 0 ? Number(periodDays) : config.periodDays;
    const log = { brand: brandKey, onboarding_job_id: onboardingJobId };
    const leaseMs = config.staleMinutes * 60 * 1000;

    const route = await resolveRoute(brandKey);
    if (!route || route.error) {
      const err = new Error(`tenant route unavailable: ${route?.error || "unknown"}`);
      err.code = "route_unavailable";
      throw err;
    }

    const doc = await repository.upsertQueued({
      brandId: brandKey,
      brandKey,
      snapshotType,
      onboardingJobId,
      periodDays: days,
    });
    if (doc.status === "READY") return { status: "READY", snapshot_id: String(doc._id) };

    const claimed = await repository.claim(doc._id, leaseMs, now());
    if (!claimed) return { status: "GENERATING", snapshot_id: String(doc._id) };

    const id = claimed._id;
    const started = Date.now();
    logger.info("[brand-snapshot] generating", { ...log, snapshot_id: String(id), attempt: claimed.attempt });
    try {
      // getTenantConnection() returns a wrapper; the object with .query() is its .sequelize
      // (that is what the other controllers hand to the metrics service).
      const conn = getConnection(route).sequelize;
      const period = computePeriod(now(), route.timezone, days);
      const range = { start: period.period_start, end: period.period_end };

      const totals = await metricsService.getSnapshot({ conn, range, filters: {}, brandKey });
      await repository.renewLease(id, leaseMs);
      const [utmRows, products, pages, cutoffs] = await Promise.all([
        queries.queryUtmBySource(conn, range.start, range.end),
        queries.queryProductRevenue(conn, range.start, range.end, config.productLimit),
        queries.queryTopPages(conn, range.start, range.end, config.pageLimit),
        queries.queryDataCutoffs(conn),
      ]);
      await repository.renewLease(id, leaseMs);

      const kpis = buildKpis(totals);
      const data = {
        kpis,
        funnel: buildFunnel(totals),
        utm: buildUtm(utmRows, {
          limit: config.utmTopLimit,
          weakLimit: config.utmWeakestLimit,
          minSessions: config.utmMinSessions,
        }),
        products: products.map((p) => ({ ...p, revenue_share: ratio(p.revenue, kpis.gross_revenue) })),
        pages,
      };

      // External calls last, after the database work, so no connection is held during them.
      data.store_performance = await buildStorePerformance({
        conn,
        route,
        brandKey,
        period,
        fallbackPages: pages,
        config,
      });

      await repository.complete(
        id,
        brandKey,
        {
          period_start: period.period_start,
          period_end: period.period_end,
          timezone: route.timezone || null,
          data_cutoff: cutoffs,
        },
        data,
        now(),
      );
      logger.info("[brand-snapshot] ready", { ...log, snapshot_id: String(id), ms: Date.now() - started });
      return { status: "READY", snapshot_id: String(id) };
    } catch (err) {
      logger.error("[brand-snapshot] failed", { ...log, snapshot_id: String(id), err: err.message });
      await repository.fail(id, err.message).catch(() => {});
      throw err;
    }
  }

  // What the logged-in brand may see. Never returns internal error text.
  async function getForBrand(brandKey, snapshotType = "initial") {
    const key = String(brandKey || "").trim().toUpperCase();
    const snap = await repository.findLatest(key, snapshotType);
    if (!snap) return { httpStatus: 404, body: { status: "NOT_FOUND" } };
    const meta = {
      snapshot_id: String(snap._id),
      snapshot_type: snap.snapshot_type,
      status: snap.status,
    };
    if (snap.status === "QUEUED" || snap.status === "GENERATING") {
      return { httpStatus: 200, body: meta };
    }
    if (snap.status === "FAILED") {
      return {
        httpStatus: 200,
        body: { ...meta, message: "The snapshot could not be generated. Please try again later." },
      };
    }
    const data = await repository.findData(snap._id);
    return {
      httpStatus: 200,
      body: {
        ...meta,
        generated_at: snap.generated_at,
        version: snap.version,
        period: {
          start: snap.period_start,
          end: snap.period_end,
          days: snap.period_days,
          timezone: snap.timezone,
        },
        data_cutoff: snap.data_cutoff,
        kpis: data?.kpis ?? null,
        funnel: data?.funnel ?? null,
        utm: data?.utm ?? null,
        products: data?.products ?? [],
        pages: data?.pages ?? [],
        store_performance: data?.store_performance ?? null,
      },
    };
  }

  return { generate, getForBrand };
}

module.exports = {
  buildService,
  computePeriod,
  buildKpis,
  buildFunnel,
  buildUtm,
  averageScore,
};
