import { DASH } from "../marketplaceFormat.js";

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// "▲ 1 pt vs 30 days ago"; `bad` says whether a rise is bad news for us (more undercutting) or good (more at par).
function Change({ value, unit, badWhenUp = true, deeper = false }) {
  if (value === null || value === undefined) return <span className="mh-kpi-delta">no earlier data</span>;
  if (value === 0) return <span className="mh-kpi-delta">no change vs 30 days ago</span>;
  const up = value > 0;
  const bad = deeper ? !up : badWhenUp ? up : !up;
  const word = deeper ? (up ? " shallower" : " deeper") : "";
  return (
    <span className={`mh-kpi-delta ${bad ? "is-bad" : "is-good"}`}>
      {up ? "▲" : "▼"} {Math.abs(value)}{unit ? ` ${unit}` : ""}{word} vs 30 days ago
    </span>
  );
}

// Five numbers about how marketplaces are priced against our site. `change` compares with 30 days earlier.
export default function KpiCards({ now, change }) {
  const hasData = now.priced > 0;
  return (
    <div className="mh-kpis" role="group" aria-label="Summary">
      <div className="mh-kpi">
        <span className="mh-kpi-label">Undercut rate</span>
        <span className={`mh-kpi-value${now.undercutRate ? " is-bad" : ""}`}>{hasData ? `${now.undercutRate}%` : DASH}</span>
        <span className="mh-kpi-sub">{now.undercut} of {now.priced} live listings are priced below us</span>
        <Change value={change?.undercutRate} unit="pt" />
      </div>
      <div className="mh-kpi">
        <span className="mh-kpi-label">Average undercut depth</span>
        <span className={`mh-kpi-value${now.depth !== null ? " is-bad" : ""}`}>{now.depth === null ? DASH : `${now.depth < 0 ? "−" : "+"}${Math.abs(now.depth).toFixed(1)}%`}</span>
        <span className="mh-kpi-sub">on those {plural(now.undercut, "listing", "listings")}</span>
        <Change value={change?.depth} unit="pts" deeper />
      </div>
      <div className="mh-kpi">
        <span className="mh-kpi-label">At parity (±1%)</span>
        <span className="mh-kpi-value">{hasData ? `${now.parityRate}%` : DASH}</span>
        <span className="mh-kpi-sub">{plural(now.parity, "listing matches", "listings match")} our price</span>
        <Change value={change?.parity} unit={Math.abs(change?.parity ?? 0) === 1 ? "listing" : "listings"} badWhenUp={false} />
      </div>
      <div className="mh-kpi">
        <span className="mh-kpi-label">Critical, 15%+ below</span>
        <span className={`mh-kpi-value${now.critical ? " is-bad" : ""}`}>{now.critical}</span>
        <span className="mh-kpi-sub">listings, across {plural(now.criticalProducts, "product", "products")}</span>
        <Change value={change?.critical} unit="" />
      </div>
      <div className="mh-kpi">
        <span className="mh-kpi-label">Top sellers undercut</span>
        <span className={`mh-kpi-value${now.topUndercut ? " is-bad" : ""}`}>{now.topTotal ? `${now.topUndercut} of ${now.topTotal}` : DASH}</span>
        <span className="mh-kpi-sub">top 5 by order rank, 10%+ cheaper somewhere</span>
        <Change value={change?.topUndercut} unit="" />
      </div>
    </div>
  );
}
