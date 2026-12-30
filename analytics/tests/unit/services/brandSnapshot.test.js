jest.mock("../../../shared/db/models/BrandSnapshot.mongo", () => ({
  BrandSnapshot: {},
  BrandSnapshotData: {},
}));

const {
  buildService,
  computePeriod,
  buildKpis,
  buildFunnel,
  buildUtm,
  averageScore,
} = require("../../../modules/brand-snapshot/service");
const { requireSnapshotServiceKey } = require("../../../modules/brand-snapshot");
const { fetchPerformanceScore } = require("../../../modules/brand-snapshot/psiClient");

const TOTALS = {
  total_orders: 100,
  total_sales: 50000,
  total_sessions: 4000,
  total_atc_sessions: 800,
  total_ci_events: 300,
  cancelled_orders: 5,
};

function makeFakeRepo() {
  const docs = new Map();
  const data = new Map();
  let seq = 0;
  return {
    docs,
    data,
    upsertQueued: jest.fn(async ({ brandId, snapshotType, onboardingJobId }) => {
      const key = `${brandId}|${snapshotType}|${onboardingJobId}`;
      if (!docs.has(key)) docs.set(key, { _id: `id${++seq}`, status: "QUEUED", attempt: 0, brand_id: brandId, snapshot_type: snapshotType });
      return { ...docs.get(key) };
    }),
    claim: jest.fn(async (id, leaseMs, now) => {
      const doc = [...docs.values()].find((d) => d._id === id);
      const free = doc.status === "QUEUED" || doc.status === "FAILED" || (doc.status === "GENERATING" && doc.lease < now);
      if (!free) return null;
      doc.status = "GENERATING";
      doc.lease = new Date(now.getTime() + leaseMs);
      doc.attempt += 1;
      return { ...doc };
    }),
    renewLease: jest.fn(async () => {}),
    complete: jest.fn(async (id, brandId, meta, payload) => {
      const doc = [...docs.values()].find((d) => d._id === id);
      doc.status = "READY";
      Object.assign(doc, meta);
      data.set(id, payload);
    }),
    fail: jest.fn(async (id) => {
      [...docs.values()].find((d) => d._id === id).status = "FAILED";
    }),
    findLatest: jest.fn(async () => [...docs.values()][0] || null),
    findData: jest.fn(async (id) => data.get(id) || null),
  };
}

const SEQUELIZE = { query: jest.fn() };
const TENANT = { key: "BBB", dbName: "bbb", sequelize: SEQUELIZE, models: {} };

function makeService(overrides = {}) {
  const repository = overrides.repository || makeFakeRepo();
  const queries = {
    queryUtmBySource: jest.fn(async () => [
      { source: "google", revenue: 20000, orders: 40, sessions: 1000 },
      { source: "meta", revenue: 15000, orders: 30, sessions: 2000 },
      { source: "tiny", revenue: 10, orders: 0, sessions: 5 },
    ]),
    queryProductRevenue: jest.fn(async () => [
      { product_id: "1", title: "A", orders: 10, units: 12, revenue: 10000 },
    ]),
    queryTopPages: jest.fn(async (conn, s, e) =>
      s === e
        ? []
        : ["/", "/a", "/b", "/c", "/d"].map((path) => ({ path, sessions: 900, orders: 10, revenue: 1000, conversion_rate: 0.011 })),
    ),
    queryDataCutoffs: jest.fn(async () => ({ overall_summary: "2026-12-28" })),
    ...(overrides.queries || {}),
  };
  const psi = overrides.psi || { fetchPerformanceScore: jest.fn(async () => ({ status: "ok", score: 80 })) };
  const service = buildService({
    repository,
    queries,
    psi,
    metricsService: overrides.metricsService || { getSnapshot: jest.fn(async () => TOTALS) },
    resolveRoute: overrides.resolveRoute || (async () => ({ timezone: "Asia/Kolkata", shopName: "demo" })),
    // Same shape as shared/db/tenantConnection.getTenantConnection(): the query handle is `.sequelize`.
    getConnection: () => TENANT,
    storeBaseUrl: () => "https://demo.myshopify.com",
    now: () => new Date("2026-12-29T10:00:00Z"),
  });
  return { service, repository, queries, psi };
}

describe("period and calculations", () => {
  it("ends yesterday in the brand timezone and spans exactly 30 days", () => {
    const p = computePeriod(new Date("2026-12-29T20:00:00Z"), "Asia/Kolkata", 30);
    expect(p.today).toBe("2026-12-30");
    expect(p.period_end).toBe("2026-12-29");
    expect(p.period_start).toBe("2026-11-30");
  });

  it("computes KPIs and returns 0 for zero denominators", () => {
    const k = buildKpis(TOTALS);
    expect(k.conversion_rate).toBeCloseTo(0.025);
    expect(k.average_order_value).toBe(500);
    expect(k.cancellation_rate).toBeCloseTo(0.05);
    const zero = buildKpis({});
    expect(zero.conversion_rate).toBe(0);
    expect(zero.average_order_value).toBe(0);
    expect(zero.cancellation_rate).toBe(0);
  });

  it("builds the sessions -> atc -> checkout -> orders funnel", () => {
    const f = buildFunnel(TOTALS);
    expect(f.steps.map((s) => s.key)).toEqual(["sessions", "add_to_cart", "checkout", "orders"]);
    expect(f.steps[1].rate_from_previous).toBeCloseTo(0.2);
    expect(buildFunnel({}).steps[3].rate_from_previous).toBe(0);
  });

  it("ranks UTM top by revenue and weakest by CVR above the session threshold", () => {
    const utm = buildUtm(
      [
        { source: "a", revenue: 100, orders: 10, sessions: 100 },
        { source: "b", revenue: 300, orders: 3, sessions: 1000 },
        { source: "c", revenue: 50, orders: 0, sessions: 10 },
      ],
      { limit: 5, weakLimit: 5, minSessions: 50 },
    );
    expect(utm.top.map((r) => r.source)).toEqual(["b", "a", "c"]);
    expect(utm.weakest.map((r) => r.source)).toEqual(["b", "a"]);
  });

  it("averages PSI scores and returns null below the minimum successes", () => {
    const ok = (score) => ({ status: "ok", score });
    const bad = { status: "failed" };
    expect(averageScore([ok(80), ok(60), ok(70), bad, bad], 3)).toBe(70);
    expect(averageScore([ok(80), ok(60), bad, bad, bad], 3)).toBeNull();
  });
});

describe("generate", () => {
  it("produces a READY snapshot with every section and revenue share against total revenue", async () => {
    const { service, repository } = makeService();
    const out = await service.generate({ brandKey: "bbb", onboardingJobId: "j1" });
    expect(out.status).toBe("READY");
    const payload = repository.data.get(out.snapshot_id);
    expect(payload.products[0].revenue_share).toBeCloseTo(10000 / 50000);
    expect(payload.utm.weakest.map((r) => r.source)).not.toContain("tiny");
    expect(payload.store_performance.score).toBe(80);
    expect(payload.store_performance.source).toBe("period");
    const meta = repository.complete.mock.calls[0][2];
    expect(meta.period_end).toBe("2026-12-28");
    expect(meta.period_start).toBe("2026-11-29");
  });

  it("hands the tenant's .sequelize query handle (not the wrapper) to queries and the metrics service", async () => {
    const metricsService = { getSnapshot: jest.fn(async () => TOTALS) };
    const { service, queries } = makeService({ metricsService });
    await service.generate({ brandKey: "BBB", onboardingJobId: "j1" });
    expect(metricsService.getSnapshot.mock.calls[0][0].conn).toBe(SEQUELIZE);
    for (const fn of [queries.queryUtmBySource, queries.queryProductRevenue, queries.queryTopPages, queries.queryDataCutoffs]) {
      expect(fn.mock.calls[0][0]).toBe(SEQUELIZE);
      expect(typeof fn.mock.calls[0][0].query).toBe("function");
    }
  });

  it("is idempotent: a READY snapshot is returned without regenerating", async () => {
    const { service, queries } = makeService();
    await service.generate({ brandKey: "BBB", onboardingJobId: "j1" });
    const calls = queries.queryProductRevenue.mock.calls.length;
    const again = await service.generate({ brandKey: "BBB", onboardingJobId: "j1" });
    expect(again.status).toBe("READY");
    expect(queries.queryProductRevenue.mock.calls.length).toBe(calls);
  });

  it("reports GENERATING while another worker holds a live lease", async () => {
    const repository = makeFakeRepo();
    const { service } = makeService({ repository });
    await repository.upsertQueued({ brandId: "BBB", snapshotType: "initial", onboardingJobId: "j1" });
    const doc = [...repository.docs.values()][0];
    doc.status = "GENERATING";
    doc.lease = new Date("2026-12-29T10:10:00Z");
    expect((await service.generate({ brandKey: "BBB", onboardingJobId: "j1" })).status).toBe("GENERATING");
  });

  it("takes over a GENERATING snapshot whose lease expired", async () => {
    const repository = makeFakeRepo();
    const { service } = makeService({ repository });
    await repository.upsertQueued({ brandId: "BBB", snapshotType: "initial", onboardingJobId: "j1" });
    const doc = [...repository.docs.values()][0];
    doc.status = "GENERATING";
    doc.lease = new Date("2026-12-29T09:00:00Z");
    expect((await service.generate({ brandKey: "BBB", onboardingJobId: "j1" })).status).toBe("READY");
  });

  it("marks FAILED (never stuck) when a section throws, and a retry can succeed", async () => {
    const queries = { queryProductRevenue: jest.fn().mockRejectedValueOnce(new Error("db down")) };
    const repository = makeFakeRepo();
    const { service } = makeService({ repository, queries });
    // second call falls through to the default fake once the rejection is used up
    queries.queryProductRevenue.mockResolvedValue([]);
    await expect(service.generate({ brandKey: "BBB", onboardingJobId: "j1" })).rejects.toThrow("db down");
    expect([...repository.docs.values()][0].status).toBe("FAILED");
    expect((await service.generate({ brandKey: "BBB", onboardingJobId: "j1" })).status).toBe("READY");
  });

  it("stays READY with a null store score when PSI mostly fails", async () => {
    const results = [{ status: "ok", score: 90 }, { status: "failed", reason: "psi_http_500" }];
    const psi = { fetchPerformanceScore: jest.fn(async () => results.shift() || { status: "failed", reason: "x" }) };
    const { service, repository } = makeService({
      psi,
      queries: {
        queryTopPages: jest.fn(async (c, s, e) =>
          s === e ? [] : [1, 2, 3, 4, 5].map((n) => ({ path: `/p${n}`, sessions: 10 - n, orders: 0, revenue: 0, conversion_rate: 0 })),
        ),
      },
    });
    const out = await service.generate({ brandKey: "BBB", onboardingJobId: "j1" });
    expect(out.status).toBe("READY");
    const sp = repository.data.get(out.snapshot_id).store_performance;
    expect(sp.score).toBeNull();
    expect(sp.pages).toHaveLength(5);
  });

  it("prefers today's pages for PSI when they exist", async () => {
    const queryTopPages = jest.fn(async (c, s, e) => [{ path: s === e ? "/today" : "/period", sessions: 5, orders: 0, revenue: 0, conversion_rate: 0 }]);
    const { service, repository } = makeService({ queries: { queryTopPages } });
    const out = await service.generate({ brandKey: "BBB", onboardingJobId: "j1" });
    const sp = repository.data.get(out.snapshot_id).store_performance;
    expect(sp.source).toBe("today");
    expect(sp.pages[0].url).toBe("https://demo.myshopify.com/today");
  });

  it("throws a retryable error when the tenant route is unavailable", async () => {
    const { service } = makeService({ resolveRoute: async () => ({ error: "routing_unavailable" }) });
    await expect(service.generate({ brandKey: "BBB", onboardingJobId: "j1" })).rejects.toMatchObject({ code: "route_unavailable" });
  });
});

describe("getForBrand", () => {
  it("returns 404 when the brand has no snapshot", async () => {
    const { service } = makeService();
    expect((await service.getForBrand("BBB")).httpStatus).toBe(404);
  });

  it("returns status only while QUEUED or GENERATING", async () => {
    const repository = makeFakeRepo();
    const { service } = makeService({ repository });
    await repository.upsertQueued({ brandId: "BBB", snapshotType: "initial", onboardingJobId: "j1" });
    const out = await service.getForBrand("BBB");
    expect(out.body).toEqual(expect.objectContaining({ status: "QUEUED" }));
    expect(out.body.kpis).toBeUndefined();
  });

  it("hides the internal error text when FAILED", async () => {
    const repository = makeFakeRepo();
    const { service } = makeService({ repository });
    await repository.upsertQueued({ brandId: "BBB", snapshotType: "initial", onboardingJobId: "j1" });
    const doc = [...repository.docs.values()][0];
    doc.status = "FAILED";
    doc.error = "mysql://secret@host";
    const out = await service.getForBrand("BBB");
    expect(JSON.stringify(out.body)).not.toContain("secret");
    expect(out.body.status).toBe("FAILED");
  });

  it("looks up only the brand it is given (tenant isolation)", async () => {
    const { service, repository } = makeService();
    await service.getForBrand("other");
    expect(repository.findLatest).toHaveBeenCalledWith("OTHER", "initial");
  });

  it("returns everything in one response when READY", async () => {
    const { service } = makeService();
    await service.generate({ brandKey: "BBB", onboardingJobId: "j1" });
    const out = await service.getForBrand("BBB");
    expect(out.body).toEqual(
      expect.objectContaining({ status: "READY", kpis: expect.any(Object), funnel: expect.any(Object), utm: expect.any(Object), products: expect.any(Array), pages: expect.any(Array), store_performance: expect.any(Object) }),
    );
    expect(out.body.period.end).toBe("2026-12-28");
  });
});

describe("service key guard", () => {
  const run = (header, env) => {
    const prev = process.env.SNAPSHOT_SERVICE_KEY;
    if (env === undefined) delete process.env.SNAPSHOT_SERVICE_KEY;
    else process.env.SNAPSHOT_SERVICE_KEY = env;
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    requireSnapshotServiceKey({ headers: header ? { "x-snapshot-service-key": header } : {} }, res, next);
    if (prev === undefined) delete process.env.SNAPSHOT_SERVICE_KEY;
    else process.env.SNAPSHOT_SERVICE_KEY = prev;
    return { res, next };
  };
  it("503 when the key is not configured", () => expect(run("x", undefined).res.status).toHaveBeenCalledWith(503));
  it("401 on a wrong or missing key", () => {
    expect(run("bad", "right").res.status).toHaveBeenCalledWith(401);
    expect(run(undefined, "right").res.status).toHaveBeenCalledWith(401);
  });
  it("passes on the right key", () => expect(run("right", "right").next).toHaveBeenCalled());
});

describe("psi client", () => {
  const prev = process.env.PAGESPEED_API_KEY;
  afterEach(() => {
    if (prev === undefined) delete process.env.PAGESPEED_API_KEY;
    else process.env.PAGESPEED_API_KEY = prev;
  });

  it("fails fast without a key", async () => {
    delete process.env.PAGESPEED_API_KEY;
    expect(await fetchPerformanceScore("https://x.test/")).toEqual({ status: "failed", reason: "psi_key_missing" });
  });

  it("returns a 0-100 score and retries after an error", async () => {
    process.env.PAGESPEED_API_KEY = "k";
    const http = {
      get: jest
        .fn()
        .mockRejectedValueOnce({ response: { status: 500 } })
        .mockResolvedValueOnce({ data: { lighthouseResult: { categories: { performance: { score: 0.87 } } } } }),
    };
    expect(await fetchPerformanceScore("https://x.test/", { http, attempts: 2 })).toEqual({ status: "ok", score: 87 });
    expect(http.get.mock.calls[0][1].params.strategy).toBe("mobile");
  });

  it("reports failure after the attempts are used", async () => {
    process.env.PAGESPEED_API_KEY = "k";
    const http = { get: jest.fn().mockRejectedValue({ response: { status: 429 } }) };
    expect(await fetchPerformanceScore("https://x.test/", { http, attempts: 2 })).toEqual({ status: "failed", reason: "psi_http_429" });
  });
});
