import test from "node:test";
import assert from "node:assert/strict";
import {
  DASH,
  EXPORT_FOOTER,
  EXPORT_HEIGHT,
  EXPORT_WIDTH,
  MAX_POLLS,
  buildViewModel,
  canDownload,
  fmtCurrency,
  fmtDate,
  fmtInt,
  fmtPct,
  normalizeSnapshotResponse,
  pollDelayMs,
  shouldPoll,
  snapshotFilename,
} from "./brandSnapshotModel.js";

const READY = {
  snapshot_id: "s1",
  status: "READY",
  generated_at: "2026-12-29T10:00:00.000Z",
  period: { start: "2026-11-29", end: "2026-12-28", days: 30, timezone: "Asia/Kolkata" },
  kpis: {
    gross_revenue: 1240000,
    orders: 1284,
    sessions: 84521,
    conversion_rate: 0.0152,
    average_order_value: 2184,
    cancellation_rate: 0.032,
  },
  funnel: {
    steps: [
      { key: "sessions", count: 84521, rate_from_previous: null },
      { key: "add_to_cart", count: 9000, rate_from_previous: 0.1065 },
      { key: "checkout", count: 3000, rate_from_previous: 0.3333 },
      { key: "orders", count: 1284, rate_from_previous: 0.428 },
    ],
    overall_conversion_rate: 0.0152,
  },
  utm: {
    top: [{ source: "google", revenue: 5000, orders: 10, sessions: 400, conversion_rate: 0.025 }],
    weakest: [],
    min_sessions: 50,
  },
  products: [{ product_id: "1", title: "A very long product name", orders: 3, units: 4, revenue: 900, revenue_share: 0.0731 }],
  pages: [{ path: "/", sessions: 900, orders: 0, revenue: 0, conversion_rate: 0 }],
  store_performance: {
    source: "period_end",
    source_date: "2026-12-28",
    score: 78,
    min_success: 3,
    pages: [
      { path: "/", status: "ok", score: 78, sessions: 900 },
      { path: "/a", status: "failed", score: null, sessions: 10 },
    ],
  },
};

const ok = (data) => ({ error: false, data });

test("READY renders a ready state with the snapshot", () => {
  const r = normalizeSnapshotResponse(ok(READY));
  assert.equal(r.state, "ready");
  assert.equal(r.snapshot.snapshot_id, "s1");
});

test("QUEUED and GENERATING map to polling states", () => {
  assert.equal(normalizeSnapshotResponse(ok({ status: "QUEUED" })).state, "queued");
  assert.equal(normalizeSnapshotResponse(ok({ status: "GENERATING" })).state, "generating");
  assert.ok(shouldPoll("queued") && shouldPoll("generating"));
});

test("polling stops on READY / FAILED / errors and is capped", () => {
  for (const s of ["ready", "failed", "error", "empty", "unauthorized", "loading"]) assert.equal(shouldPoll(s), false);
  assert.equal(pollDelayMs(1), 8000);
  assert.equal(pollDelayMs(MAX_POLLS), null);
});

test("FAILED uses a safe message and never leaks backend text", () => {
  const r = normalizeSnapshotResponse(ok({ status: "FAILED", error: "mongodb://secret@host", message: "stack trace" }));
  assert.equal(r.state, "failed");
  assert.equal(r.message, "Brand Snapshot couldn't be generated.");
  assert.ok(!JSON.stringify(r).includes("secret"));
});

test("API failures map to safe states", () => {
  assert.equal(normalizeSnapshotResponse({ error: true }).state, "error");
  assert.equal(normalizeSnapshotResponse({ error: true, status: 500, data: { error: "boom" } }).state, "error");
  assert.equal(normalizeSnapshotResponse({ error: true, status: 401 }).state, "unauthorized");
  assert.equal(normalizeSnapshotResponse({ error: true, status: 403 }).state, "unauthorized");
  assert.equal(normalizeSnapshotResponse({ error: true, status: 404 }).state, "empty");
  assert.equal(normalizeSnapshotResponse(ok({ status: "NOT_FOUND" })).state, "empty");
  assert.equal(normalizeSnapshotResponse(ok({ status: "READY" })).state, "error"); // malformed
  assert.equal(normalizeSnapshotResponse(ok(null)).state, "error");
  assert.equal(normalizeSnapshotResponse(ok({ status: "WHAT" })).state, "error");
});

test("download is available only when READY, and no retry is exposed", () => {
  assert.equal(canDownload("ready"), true);
  for (const s of ["loading", "queued", "generating", "failed", "error", "empty"]) assert.equal(canDownload(s), false);
});

test("KPI values and period are formatted from the API values", () => {
  const vm = buildViewModel(READY, { brandName: "BBB", currency: "INR" });
  const byKey = Object.fromEntries(vm.kpis.map((k) => [k.key, k.value]));
  assert.equal(vm.kpis.length, 6);
  assert.equal(byKey.orders, "1,284");
  assert.equal(byKey.sessions, "84,521");
  assert.equal(byKey.conversion_rate, "1.52%");
  assert.equal(byKey.cancellation_rate, "3.2%");
  assert.match(byKey.gross_revenue, /12,40,000/);
  assert.match(byKey.average_order_value, /2,184/);
  assert.equal(vm.period, "29 Nov 2026 – 28 Dec 2026");
  assert.equal(vm.brandName, "BBB");
});

test("null renders as a dash and zero as 0", () => {
  assert.equal(fmtInt(null), DASH);
  assert.equal(fmtInt(undefined), DASH);
  assert.equal(fmtInt(0), "0");
  assert.equal(fmtPct(null), DASH);
  assert.equal(fmtPct(0), "0.00%");
  assert.equal(fmtCurrency(null), DASH);
  assert.match(fmtCurrency(0), /0/);
  assert.equal(fmtDate("nope"), DASH);
  const vm = buildViewModel({ ...READY, kpis: { ...READY.kpis, conversion_rate: null, orders: 0 } });
  assert.equal(vm.kpis.find((k) => k.key === "conversion_rate").value, DASH);
  assert.equal(vm.kpis.find((k) => k.key === "orders").value, "0");
});

test("funnel steps and rates come straight from the API", () => {
  const { funnel } = buildViewModel(READY);
  assert.deepEqual(funnel.steps.map((s) => s.label), ["Sessions", "ATC", "Checkout", "Orders"]);
  assert.equal(funnel.steps[0].widthPct, 100);
  assert.deepEqual(funnel.rates.map((r) => [r.label, r.value]), [
    ["ATC Rate", "10.65%"],
    ["Checkout Rate", "33.33%"],
    ["CVR", "1.52%"],
  ]);
});

test("UTM, product and page tables are ranked and not recomputed", () => {
  const vm = buildViewModel(READY);
  assert.equal(vm.utm.top[0].rank, 1);
  assert.equal(vm.utm.top[0].cvr, "2.50%");
  assert.deepEqual(vm.utm.weakest, []); // empty state is handled by the table
  assert.equal(vm.utm.minSessions, 50);
  assert.equal(vm.products[0].share, "7.3%"); // 0.0731 -> backend share, only formatted
  assert.equal(vm.products[0].product, "A very long product name");
  assert.equal(vm.pagesTitle, "Top Pages by Sessions");
  assert.equal(vm.pages[0].orders, "0");
});

test("PageSpeed block names the real source/date and never says Today unless told", () => {
  const sp = buildViewModel(READY).storePerformance;
  assert.equal(sp.score, "78");
  assert.equal(sp.sourceLabel, "Latest day in the period · 28 Dec 2026");
  assert.equal(sp.pagesEvaluated, 2);
  assert.equal(sp.pagesSucceeded, 1);
  assert.ok(!sp.sourceLabel.includes("Today"));
  const today = buildViewModel({ ...READY, store_performance: { ...READY.store_performance, source: "today", source_date: "2026-12-29" } });
  assert.equal(today.storePerformance.sourceLabel, "Today · 29 Dec 2026");
  const period = buildViewModel({ ...READY, store_performance: { ...READY.store_performance, source: "period", source_date: null } });
  assert.equal(period.storePerformance.sourceLabel, "Top pages of the 30-day period");
});

test("a null PageSpeed score shows as unavailable without failing the snapshot", () => {
  const vm = buildViewModel({ ...READY, store_performance: { ...READY.store_performance, score: null } });
  assert.equal(vm.storePerformance.hasScore, false);
  assert.equal(vm.storePerformance.unavailableNote, "Not enough successful PageSpeed results were available.");
  assert.equal(buildViewModel({ ...READY, store_performance: null }).storePerformance, null);
});

test("export constants and the export content carry no application chrome", () => {
  assert.equal(EXPORT_WIDTH, 1600);
  assert.equal(EXPORT_HEIGHT, 2200);
  assert.equal(EXPORT_FOOTER, "Generated by Datum");
  const text = JSON.stringify(buildViewModel(READY));
  for (const chrome of ["Download JPG", "Retry", "Overall Snapshot", "Settings", "Sidebar", "Check again"]) {
    assert.ok(!text.includes(chrome), chrome);
  }
});

test("snapshotFilename is stable and filesystem-safe", () => {
  assert.equal(snapshotFilename("BBB_UK", { end: "2026-12-28" }), "brand-snapshot-bbb-uk-2026-12-28.jpg");
  assert.equal(snapshotFilename("", null), "brand-snapshot-brand.jpg");
});
