import { forwardRef } from "react";
import { EXPORT_FOOTER, EXPORT_HEIGHT, EXPORT_WIDTH } from "./brandSnapshotModel.js";

// The standalone, shareable report. Fixed canvas, inline styles with its own dark palette, so the
// output never depends on the viewport, the app theme, the sidebar or any page chrome.
const C = {
  bg: "#0b0b10",
  panel: "#15161e",
  line: "#272a36",
  text: "#eceef4",
  muted: "#9096a8",
  accent: "#a78bfa",
  accent2: "#f472b6",
};
const font = '"Geist", "Inter", system-ui, -apple-system, "Segoe UI", sans-serif';

const box = { background: C.panel, border: `1px solid ${C.line}`, borderRadius: 12, padding: 20, boxSizing: "border-box" };
const h2 = { margin: "0 0 12px", fontSize: 17, fontWeight: 600, color: C.text };
const cellL = { padding: "7px 6px", textAlign: "left", color: C.text, fontSize: 14, borderTop: `1px solid ${C.line}` };
const cellR = { ...cellL, textAlign: "right", fontVariantNumeric: "tabular-nums" };
const th = { padding: "6px", fontSize: 12, color: C.muted, fontWeight: 600, textAlign: "left" };
const clip = { maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

function Table({ cols, rows, empty }) {
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed" }}>
      <colgroup>
        {cols.map((c) => (
          <col key={c.key} style={{ width: c.w }} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {cols.map((c) => (
            <th key={c.key} style={{ ...th, textAlign: c.right ? "right" : "left" }}>
              {c.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.rank}>
            {cols.map((c) => (
              <td key={c.key} style={c.right ? cellR : { ...cellL, ...(c.clip ? clip : null) }}>
                {r[c.key]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {rows.length === 0 ? (
        <tfoot>
          <tr>
            <td colSpan={cols.length} style={{ ...cellL, color: C.muted }}>
              {empty}
            </td>
          </tr>
        </tfoot>
      ) : null}
    </table>
  );
}

const utmCols = [
  { key: "rank", header: "#", w: 30 },
  { key: "source", header: "Source", clip: true },
  { key: "sessions", header: "Sessions", right: true, w: 80 },
  { key: "orders", header: "Orders", right: true, w: 70 },
  { key: "revenue", header: "Revenue", right: true, w: 110 },
  { key: "cvr", header: "CVR", right: true, w: 70 },
];
const productCols = [
  { key: "rank", header: "#", w: 30 },
  { key: "product", header: "Product", clip: true },
  { key: "orders", header: "Orders", right: true, w: 70 },
  { key: "units", header: "Units", right: true, w: 70 },
  { key: "revenue", header: "Revenue", right: true, w: 110 },
  { key: "share", header: "Share", right: true, w: 70 },
];
const pageCols = [
  { key: "rank", header: "#", w: 30 },
  { key: "page", header: "Page", clip: true },
  { key: "sessions", header: "Sessions", right: true, w: 80 },
  { key: "orders", header: "Orders", right: true, w: 70 },
  { key: "revenue", header: "Revenue", right: true, w: 110 },
  { key: "cvr", header: "CVR", right: true, w: 70 },
];

const SnapshotExportCard = forwardRef(function SnapshotExportCard({ vm }, ref) {
  const sp = vm.storePerformance;
  return (
    <div
      ref={ref}
      data-testid="brand-snapshot-export"
      style={{
        width: EXPORT_WIDTH,
        height: EXPORT_HEIGHT,
        background: C.bg,
        color: C.text,
        fontFamily: font,
        padding: 48,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        gap: 20,
        overflow: "hidden",
      }}
    >
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: 3, color: C.accent }}>DATUM</div>
          <h1 style={{ margin: "6px 0 4px", fontSize: 40, fontWeight: 700 }}>Brand Snapshot</h1>
          <div style={{ color: C.muted, fontSize: 16 }}>Baseline snapshot · {vm.periodDays ? `${vm.periodDays}-day period` : "baseline period"}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: 26, fontWeight: 600 }}>{vm.brandName}</div>
          <div style={{ color: C.muted, fontSize: 16 }}>Period: {vm.period}</div>
        </div>
      </header>
      <div style={{ height: 3, background: `linear-gradient(90deg, ${C.accent}, ${C.accent2})`, borderRadius: 2 }} />

      <section style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 12 }}>
        {vm.kpis.map((k) => (
          <div key={k.key} style={box}>
            <div style={{ color: C.muted, fontSize: 13 }}>{k.label}</div>
            <div style={{ fontSize: 28, fontWeight: 700, marginTop: 6 }}>{k.value}</div>
          </div>
        ))}
      </section>

      <section style={box}>
        <h2 style={h2}>Funnel</h2>
        <div style={{ display: "grid", gap: 8 }}>
          {vm.funnel.steps.map((s) => (
            <div key={s.key} style={{ display: "grid", gridTemplateColumns: "110px 1fr 120px", gap: 14, alignItems: "center" }}>
              <span style={{ color: C.muted, fontSize: 14 }}>{s.label}</span>
              <div style={{ background: C.bg, height: 22, borderRadius: 6 }}>
                <div style={{ width: `${s.widthPct}%`, height: "100%", borderRadius: 6, background: `linear-gradient(90deg, ${C.accent}, ${C.accent2})` }} />
              </div>
              <span style={{ textAlign: "right", fontSize: 15, fontWeight: 600 }}>{s.count}</span>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 40, marginTop: 14, fontSize: 14, color: C.muted }}>
          {vm.funnel.rates.map((r) => (
            <span key={r.key}>
              {r.label}: <b style={{ color: C.text }}>{r.value}</b>
            </span>
          ))}
        </div>
      </section>

      <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
        <div style={box}>
          <h2 style={h2}>Top 5 UTM Sources by Revenue</h2>
          <Table cols={utmCols} rows={vm.utm.top} empty="No UTM data in this period" />
        </div>
        <div style={box}>
          <h2 style={h2}>Weakest 5 UTM Sources by CVR</h2>
          <Table cols={utmCols} rows={vm.utm.weakest} empty="No sources met the minimum session threshold" />
        </div>
      </section>

      <section style={box}>
        <h2 style={h2}>Top 10 Products by Revenue</h2>
        <Table cols={productCols} rows={vm.products} empty="No product sales in this period" />
      </section>

      <section style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: 20 }}>
        <div style={box}>
          <h2 style={h2}>{vm.pagesTitle}</h2>
          <Table cols={pageCols} rows={vm.pages} empty="No page data in this period" />
        </div>
        <div style={box}>
          <h2 style={h2}>Current Store Performance</h2>
          {sp ? (
            <>
              <div style={{ fontSize: 56, fontWeight: 700 }}>{sp.hasScore ? sp.score : "Unavailable"}</div>
              <div style={{ color: C.muted, fontSize: 14, marginTop: 4 }}>{sp.hasScore ? sp.summary : sp.unavailableNote}</div>
              <div style={{ color: C.muted, fontSize: 14, marginTop: 4 }}>{sp.sourceLabel}</div>
              <div style={{ marginTop: 12 }}>
                <Table
                  cols={[
                    { key: "rank", header: "#", w: 30 },
                    { key: "page", header: "Page", clip: true },
                    { key: "score", header: "Score", right: true, w: 70 },
                  ]}
                  rows={sp.pages}
                  empty="No pages evaluated"
                />
              </div>
            </>
          ) : (
            <div style={{ color: C.muted }}>Performance score unavailable</div>
          )}
        </div>
      </section>

      <footer style={{ marginTop: "auto", textAlign: "center", color: C.muted, fontSize: 14 }}>{EXPORT_FOOTER}</footer>
    </div>
  );
});

export default SnapshotExportCard;
