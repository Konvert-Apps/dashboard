// Pure helpers of the Marketplace history page. No imports, so `node --test` can load this file.

export const DASH = "–";

export const COLORS = {
  AMAZON: "#f59e0b",
  FLIPKART: "#3b82f6",
  MYNTRA: "#a855f7",
  BLINKIT: "#d9a406",
  NYKAA: "#14b8a6",
  ZEPTO: "#ec4899",
};
export const colorOf = (code) => COLORS[code] || "#64748b";

export const RANGES = [
  { value: "1M", label: "1M", days: 30 },
  { value: "3M", label: "3M", days: 90 },
  { value: "6M", label: "6M", days: 180 },
  { value: "all", label: "All" },
];

const pad = (n) => String(n).padStart(2, "0");
export const isoDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

// What to ask the API for. `custom` ({start, end}) wins over the preset.
export function rangeParams(preset, custom, today = new Date()) {
  if (custom?.start && custom?.end) return { start: custom.start, end: custom.end };
  const days = RANGES.find((r) => r.value === preset)?.days;
  if (!days) return { range: "all" };
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1));
  return { start: isoDay(start), end: isoDay(today) };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function shortDay(day) {
  const [, month, date] = String(day || "").split("-").map(Number);
  return month ? `${date} ${MONTHS[month - 1]}` : DASH;
}

export const dayTime = (day) => Date.parse(`${day}T00:00:00Z`);
export const timeDay = (time) => new Date(time).toISOString().slice(0, 10);

const rupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
export const money = (value) => (value === null || value === undefined ? DASH : `₹${rupees.format(value)}`);

// "par" within 1%, "deep" 15% or more below us.
export function band(pct) {
  if (pct === null || pct === undefined) return "none";
  if (Math.abs(pct) <= 1) return "par";
  if (pct <= -15) return "deep";
  return pct < 0 ? "below" : "above";
}

export function gapText(gap, unit) {
  const state = band(gap?.pct);
  if (state === "none") return DASH;
  if (state === "par") return "at par";
  const arrow = gap.pct < 0 ? "▼" : "▲";
  return unit === "abs" ? `${arrow} ${money(Math.abs(gap.abs))}` : `${arrow} ${Math.round(Math.abs(gap.pct))}%`;
}

// "▼ 13% (₹199)": both the percentage and the rupee gap.
export function gapBoth(gap) {
  const state = band(gap?.pct);
  if (state === "none") return DASH;
  if (state === "par") return "at par";
  return `${gap.pct < 0 ? "▼" : "▲"} ${Math.round(Math.abs(gap.pct))}% (${money(Math.abs(gap.abs))})`;
}

// One dropdown entry per size of every product row; "Name · size" when a product has several sizes.
export function productOptions(rows) {
  return rows.flatMap((row) => (row.sizes?.length > 1
    ? row.sizes.map((s) => ({ variantId: s.variantId, label: `${row.product} · ${s.label}` }))
    : [{ variantId: row.variantId, label: row.product }]));
}

export function signed(value, unit) {
  if (value === null || value === undefined) return DASH;
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return unit === "abs" ? `${sign}${money(Math.abs(value))}` : `${sign}${Math.abs(value).toFixed(1)}%`;
}

export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// ---- Pricing helpers ----------------------------------------------------------------------------------------------

// How a gap is shown: "deep" 15%+ below us, "below" 5-15% below, "slight" 1-5% below, "par" within 1%, "above" dearer.
export function tier(pct) {
  if (pct === null || pct === undefined) return "none";
  if (Math.abs(pct) <= 1) return "par";
  if (pct <= -15) return "deep";
  if (pct <= -5) return "below";
  return pct < 0 ? "slight" : "above";
}

// "−10%", "+4%", "0%": a signed whole-number gap.
export function signedPct(pct) {
  if (pct === null || pct === undefined) return DASH;
  const value = Math.round(pct);
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value)}%`;
}

const UNDER = -1; // a listing is "below us" past this gap; within 1% either way it is at par
const round1 = (value) => (value === null ? null : Math.round(value * 10) / 10);

// The listings of the chosen marketplaces. `when` is "now" or "then" (30 days before the latest check).
function listingsOf(rows, codes, when) {
  const out = [];
  for (const row of rows) {
    for (const code of codes) {
      const cell = row.cells?.[code];
      if (!cell || cell.state === "unlisted") continue;
      if (when === "then") {
        if (!cell.then) continue;
        out.push({ row, code, state: cell.then.state, pct: cell.then.pct ?? null });
      } else {
        out.push({ row, code, state: cell.state, pct: cell.state === "ok" ? cell.gap?.pct ?? null : null });
      }
    }
  }
  return out;
}

// The five numbers at the top: how many priced listings are below us, how deep, at par, critical, and the top sellers.
export function kpis(rows, codes, when = "now") {
  const items = listingsOf(rows, codes, when);
  const priced = items.filter((i) => i.state === "ok" && i.pct !== null);
  const under = priced.filter((i) => i.pct < UNDER);
  const parity = priced.filter((i) => Math.abs(i.pct) <= 1);
  const critical = priced.filter((i) => i.pct <= -15);
  const top = rows.filter((row) => row.rank && row.rank <= 5 && codes.some((c) => row.cells?.[c] && row.cells[c].state !== "unlisted"));
  const topHit = top.filter((row) => priced.some((i) => i.row === row && i.pct <= -10));
  const rate = (n) => (priced.length ? Math.round((n / priced.length) * 100) : null);
  return {
    products: rows.length,
    found: items.length,
    possible: rows.length * codes.length,
    oos: items.filter((i) => i.state === "oos").length,
    priced: priced.length,
    undercut: under.length,
    undercutRate: rate(under.length),
    depth: round1(under.length ? under.reduce((sum, i) => sum + i.pct, 0) / under.length : null),
    parity: parity.length,
    parityRate: rate(parity.length),
    critical: critical.length,
    criticalProducts: new Set(critical.map((i) => i.row)).size,
    topTotal: top.length,
    topUndercut: topHit.length,
  };
}

// Change against the earlier snapshot, or null when there is no earlier data.
export function kpiChange(now, then) {
  if (!then || !then.priced) return null;
  const diff = (a, b) => (a === null || b === null ? null : round1(a - b));
  return {
    undercutRate: diff(now.undercutRate, then.undercutRate),
    depth: diff(now.depth, then.depth),
    parity: now.parity - then.parity,
    critical: now.critical - then.critical,
    topUndercut: now.topUndercut - then.topUndercut,
  };
}

// One entry per marketplace: its median gap over the products it sells, for the pills under the cards.
export function marketplaceMedians(rows, codes) {
  return codes.map((code) => {
    const gaps = listingsOf(rows, [code], "now").filter((i) => i.state === "ok" && i.pct !== null).map((i) => i.pct);
    return { code, median: round1(median(gaps)), n: gaps.length };
  });
}

// The lowest gap of a product over the chosen marketplaces; null when nothing was priced.
export function cheapestOn(row, codes) {
  let best = null;
  for (const code of codes) {
    const cell = row.cells?.[code];
    if (cell?.state !== "ok" || cell.gap?.pct === null || cell.gap?.pct === undefined) continue;
    if (!best || cell.gap.pct < best.pct) best = { code, pct: cell.gap.pct };
  }
  return best;
}

export function matchesQuery(row, query) {
  const text = String(query || "").trim().toLowerCase();
  return !text || `${row.product} ${row.size || ""}`.toLowerCase().includes(text);
}

export const SORTS = [
  { value: "gap", label: "Biggest gap first" },
  { value: "rank", label: "Best sellers first" },
  { value: "name", label: "Product A–Z" },
];

// "gap": deepest undercut first, products nobody undercuts last. "rank": order rank, unranked last. "name": A to Z.
export function sortRows(rows, mode, codes) {
  const list = [...rows];
  if (mode === "name") return list.sort((a, b) => String(a.product).localeCompare(String(b.product)));
  if (mode === "rank") return list.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || String(a.product).localeCompare(String(b.product)));
  const gapOf = (row) => cheapestOn(row, codes)?.pct ?? Infinity;
  return list.sort((a, b) => gapOf(a) - gapOf(b) || (a.rank ?? Infinity) - (b.rank ?? Infinity));
}

// "today", "yesterday", "3 days ago" for a check time or a YYYY-MM-DD day.
export function agoText(value, now = new Date()) {
  if (!value) return DASH;
  const time = /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? Date.parse(`${value}T00:00:00`) : Date.parse(value);
  if (Number.isNaN(time)) return DASH;
  const start = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(now) - start(new Date(time))) / 86400000);
  if (days <= 0) return "today";
  return days === 1 ? "yesterday" : `${days} days ago`;
}

// "Today 09:12" / "Yesterday 21:30" / "24 Dec 09:12" from a check timestamp.
export function checkedText(value, now = new Date()) {
  if (!value) return DASH;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return DASH;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const ago = agoText(value, now);
  if (ago === "today") return `Today ${time}`;
  if (ago === "yesterday") return `Yesterday ${time}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${time}`;
}

// The one-line reading of the trend chart: which marketplace is cheapest and whether the gap widened in 30 days.
// `series` is the overview series ({ date, listed: { CODE: { median: { pct } } } }); `names` maps code to name.
export function trendInsight(series, codes, names) {
  const last = series[series.length - 1];
  if (!last) return null;
  const latest = (point, code) => point?.listed?.[code]?.median?.pct ?? null;
  const ranked = codes.map((code) => ({ code, pct: latest(last, code) })).filter((e) => e.pct !== null).sort((a, b) => a.pct - b.pct);
  if (!ranked.length) return null;
  const best = ranked[0];
  if (best.pct >= -1) return { code: null, text: "No marketplace is priced below us right now." };
  const cutoff = new Date(Date.parse(`${last.date}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
  const earlier = [...series].reverse().find((point) => point.date <= cutoff);
  const before = latest(earlier, best.code);
  let change = "";
  if (before !== null) {
    const moved = round1(Math.abs(best.pct) - Math.abs(before));
    if (Math.abs(moved) >= 0.5) change = `, ${moved > 0 ? "widened" : "narrowed"} ${Math.abs(Math.round(moved))} pts in 30 days`;
  }
  return { code: best.code, name: names[best.code] || best.code, text: `median ${Math.round(Math.abs(best.pct))}% below us${change}.` };
}

// ---- Product history helpers (from /marketplace/product) ----------------------------------------------------------

// Days on which our price changed: [{ date, from, to }].
export function priceChanges(series) {
  const changes = [];
  let previous = null;
  for (const point of series) {
    if (point.ours === null || point.ours === undefined) continue;
    if (previous !== null && point.ours !== previous) changes.push({ date: point.date, from: previous, to: point.ours });
    previous = point.ours;
  }
  return changes;
}

// Our price: highest (with its first day), average, lowest (with the first day it was reached), over the range.
export function ourPriceStats(series) {
  const points = series.filter((p) => p.ours !== null && p.ours !== undefined);
  if (!points.length) return null;
  const highest = points.reduce((a, b) => (b.ours > a.ours ? b : a));
  const lowest = points.reduce((a, b) => (b.ours < a.ours ? b : a));
  return {
    highest: highest.ours,
    highestDay: highest.date,
    lowest: lowest.ours,
    lowestDay: lowest.date,
    average: points.reduce((sum, p) => sum + p.ours, 0) / points.length,
  };
}

// The lowest price each marketplace had in the range.
export function lowestByMarketplace(series, codes) {
  const out = {};
  for (const code of codes) {
    const prices = series.map((p) => p.marketplaces?.[code]?.price).filter((v) => v !== null && v !== undefined);
    out[code] = prices.length ? Math.min(...prices) : null;
  }
  return out;
}

// Chart rows. mode "price": rupees; mode "gap": each marketplace against our price that day, in percent.
export function historyRows(series, codes, mode) {
  return series.map((point) => {
    const row = { time: dayTime(point.date), date: point.date };
    if (mode === "price") row.ours = point.ours;
    for (const code of codes) {
      const price = point.marketplaces?.[code]?.price ?? null;
      row[code] = mode === "price" ? price : price !== null && point.ours ? Math.round(((price - point.ours) / point.ours) * 1000) / 10 : null;
    }
    return row;
  });
}

export function stats(values) {
  const list = values.filter((v) => v !== null && v !== undefined);
  if (!list.length) return null;
  const mean = list.reduce((sum, v) => sum + v, 0) / list.length;
  const latest = list[list.length - 1];
  return {
    highest: Math.max(...list),
    lowest: Math.min(...list),
    average: mean,
    latest,
    versusAverage: mean ? ((latest - mean) / mean) * 100 : 0,
  };
}

// Runs of consecutive out-of-stock days of one marketplace, as [fromTime, toTime] with half a day of width.
export function outOfStockSpans(series, code) {
  const half = 12 * 60 * 60 * 1000;
  const spans = [];
  let open = null;
  for (const point of series) {
    const time = dayTime(point.date);
    if (point.marketplaces[code]?.oos) {
      if (!open) open = [time - half, time + half];
      else open[1] = time + half;
    } else if (open) {
      spans.push(open);
      open = null;
    }
  }
  if (open) spans.push(open);
  return spans;
}
