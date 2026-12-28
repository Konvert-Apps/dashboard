// Run with: node --test src/pages/MarketplaceHistory/marketplaceFormat.node.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
  agoText, band, checkedText, cheapestOn, gapBoth, gapText, historyRows, kpiChange, kpis, lowestByMarketplace,
  marketplaceMedians, matchesQuery, ourPriceStats, outOfStockSpans, priceChanges, productOptions, rangeParams,
  signedPct, sortRows, stats, tier, trendInsight,
} from "./marketplaceFormat.js";

const ok = (price, pct, extra = {}) => ({ state: "ok", price, gap: { pct, abs: price - 1000 }, ...extra });
const row = (variantId, cells, extra = {}) => ({
  variantId, product: `P${variantId}`, size: "100ML", ourPrice: 1000, mrp: 1500, rank: variantId, cells, ...extra,
});

test("range presets, custom dates and all", () => {
  const today = new Date(2026, 10, 28);
  assert.deepEqual(rangeParams("1M", null, today), { start: "2026-10-30", end: "2026-11-28" });
  assert.deepEqual(rangeParams("all", null, today), { range: "all" });
  assert.deepEqual(rangeParams("3M", { start: "2026-01-01", end: "2026-01-31" }, today), { start: "2026-01-01", end: "2026-01-31" });
});

test("bands, tiers and gap text", () => {
  assert.deepEqual([null, 0.9, -1, -6, -15, 3].map(band), ["none", "par", "par", "below", "deep", "above"]);
  assert.deepEqual([null, 0.5, -1, -3, -5, -14.9, -15, -40, 4].map(tier),
    ["none", "par", "par", "slight", "below", "below", "deep", "deep", "above"]);
  assert.deepEqual([-10.4, 4, 0, -0.4, null].map(signedPct), ["−10%", "+4%", "0%", "0%", "–"]);
  assert.equal(gapText({ pct: -12.4, abs: -189 }, "pct"), "▼ 12%");
  assert.equal(gapText({ pct: 2, abs: 20 }, "abs"), "▲ ₹20");
  assert.equal(gapBoth({ pct: -12.4, abs: -189 }), "▼ 12% (₹189)");
  assert.equal(gapBoth({ pct: null, abs: null }), "–");
});

// Four products on two marketplaces. `then` is where each listing stood 30 days earlier.
const sample = () => [
  row(1, { AMAZON: ok(1020, 2, { then: { state: "ok", pct: 0 } }), MYNTRA: ok(800, -20, { then: { state: "ok", pct: -10 } }) }),
  row(2, { AMAZON: { state: "unlisted" }, MYNTRA: ok(900, -10, { then: { state: "ok", pct: -2 } }) }),
  row(3, { AMAZON: { state: "oos", then: { state: "ok", pct: -5 } }, MYNTRA: { state: "unlisted" } }, { rank: 9 }),
  row(4, { AMAZON: ok(1000, 0.5, { then: null }), MYNTRA: { state: "unread" } }),
];

test("kpis count priced listings below us, at par and critical", () => {
  const both = kpis(sample(), ["AMAZON", "MYNTRA"]);
  assert.deepEqual(
    [both.products, both.found, both.possible, both.oos, both.priced, both.undercut, both.undercutRate, both.depth,
      both.parity, both.parityRate, both.critical, both.criticalProducts, both.topTotal, both.topUndercut],
    [4, 6, 8, 1, 4, 2, 50, -15, 1, 25, 1, 1, 3, 2],
  );
  const amazon = kpis(sample(), ["AMAZON"]);
  assert.deepEqual([amazon.found, amazon.priced, amazon.undercut, amazon.undercutRate, amazon.depth], [3, 2, 0, 0, null]);
});

test("kpis compare with 30 days earlier", () => {
  const codes = ["AMAZON", "MYNTRA"];
  const now = kpis(sample(), codes);
  const then = kpis(sample(), codes, "then");
  assert.deepEqual([then.priced, then.undercut, then.critical, then.depth], [4, 3, 0, -5.7]);
  assert.deepEqual(kpiChange(now, then), { undercutRate: -25, depth: -9.3, parity: 0, critical: 1, topUndercut: 1 });
  assert.equal(kpiChange(now, kpis([], codes, "then")), null);
});

test("per-marketplace medians and the cheapest marketplace of a product", () => {
  const codes = ["AMAZON", "MYNTRA"];
  assert.deepEqual(marketplaceMedians(sample(), codes), [
    { code: "AMAZON", median: 1.3, n: 2 }, { code: "MYNTRA", median: -15, n: 2 },
  ]);
  assert.deepEqual(cheapestOn(sample()[0], codes), { code: "MYNTRA", pct: -20 });
  assert.equal(cheapestOn(sample()[2], codes), null);
});

test("search and sort", () => {
  const codes = ["AMAZON", "MYNTRA"];
  assert.equal(matchesQuery({ product: "Cyan Oud", size: "100ML" }, " oud 100"), true);
  assert.equal(matchesQuery({ product: "Cyan Oud", size: "100ML" }, "musk"), false);
  assert.equal(matchesQuery({ product: "Cyan Oud" }, ""), true);
  const ids = (mode) => sortRows(sample(), mode, codes).map((r) => r.variantId);
  assert.deepEqual(ids("gap"), [1, 2, 4, 3]);
  assert.deepEqual(ids("rank"), [1, 2, 4, 3]);
  assert.deepEqual(ids("name"), [1, 2, 3, 4]);
});

test("the trend sentence names the cheapest marketplace and how it moved", () => {
  const point = (date, a, m) => ({ date, listed: { AMAZON: { median: { pct: a } }, MYNTRA: { median: { pct: m } } } });
  const names = { AMAZON: "Amazon", MYNTRA: "Myntra" };
  const series = [point("2026-10-01", 1, -8), point("2026-11-01", 1, -9), point("2026-11-05", 1, -10)];
  assert.deepEqual(trendInsight(series, ["AMAZON", "MYNTRA"], names),
    { code: "MYNTRA", name: "Myntra", text: "median 10% below us, widened 2 pts in 30 days." });
  assert.equal(trendInsight([point("2026-11-05", 2, 0)], ["AMAZON", "MYNTRA"], names).code, null);
  assert.equal(trendInsight([], ["AMAZON"], names), null);
});

test("relative days and check times", () => {
  const now = new Date(2026, 11, 28, 15, 0);
  assert.equal(agoText("2026-12-28", now), "today");
  assert.equal(agoText("2026-12-27", now), "yesterday");
  assert.equal(agoText("2026-12-25", now), "3 days ago");
  assert.equal(agoText(null, now), "–");
  assert.equal(checkedText(new Date(2026, 11, 28, 9, 5).toISOString(), now), "Today 09:05");
  assert.equal(checkedText(new Date(2026, 11, 27, 21, 30).toISOString(), now), "Yesterday 21:30");
  assert.equal(checkedText(new Date(2026, 11, 20, 8, 0).toISOString(), now), "20 Dec 08:00");
});

const history = [
  { date: "2026-11-01", ours: 1589, marketplaces: { A: { price: 1500, oos: false }, B: { price: 1400, oos: false } } },
  { date: "2026-11-02", ours: 1589, marketplaces: { A: null, B: { price: null, oos: true } } },
  { date: "2026-11-03", ours: 1429, marketplaces: { A: { price: 1429, oos: false }, B: { price: 1286, oos: false } } },
];

test("our price changes, highs and lows, and lowest per marketplace", () => {
  assert.deepEqual(priceChanges(history), [{ date: "2026-11-03", from: 1589, to: 1429 }]);
  assert.deepEqual(ourPriceStats(history), { highest: 1589, highestDay: "2026-11-01", lowest: 1429, lowestDay: "2026-11-03", average: (1589 + 1589 + 1429) / 3 });
  assert.equal(ourPriceStats([]), null);
  assert.deepEqual(lowestByMarketplace(history, ["A", "B"]), { A: 1429, B: 1286 });
});

test("chart rows in rupees and as a gap against our price", () => {
  const price = historyRows(history, ["A", "B"], "price");
  assert.deepEqual([price[0].ours, price[0].A, price[1].A, price[1].B], [1589, 1500, null, null]);
  const gap = historyRows(history, ["A", "B"], "gap");
  assert.deepEqual([gap[0].A, gap[2].B, gap[1].A, "ours" in gap[0]], [-5.6, -10, null, false]);
});

test("stats and out-of-stock spans", () => {
  assert.deepEqual(stats([null, 100, 200]), { highest: 200, lowest: 100, average: 150, latest: 200, versusAverage: 33.33333333333333 });
  assert.equal(stats([null]), null);
  const day = (date, oos) => ({ date, marketplaces: { A: oos === null ? null : { oos } } });
  const spans = outOfStockSpans([day("2026-11-01", true), day("2026-11-02", true), day("2026-11-03", false), day("2026-11-04", true)], "A");
  assert.equal(spans.length, 2);
  assert.equal(spans[0][1] - spans[0][0], 2 * 24 * 60 * 60 * 1000);
});

test("one entry per size", () => {
  const options = productOptions([
    { variantId: 1, product: "Oud", sizes: [{ variantId: 1, label: "50ML" }, { variantId: 2, label: "100ML" }] },
    { variantId: 3, product: "Blu", sizes: [{ variantId: 3, label: "90ML" }] },
  ]);
  assert.deepEqual(options, [
    { variantId: 1, label: "Oud · 50ML" }, { variantId: 2, label: "Oud · 100ML" }, { variantId: 3, label: "Blu" },
  ]);
});
