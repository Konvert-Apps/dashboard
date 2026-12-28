import { DASH, signedPct } from "../marketplaceFormat.js";
import { Dot } from "./Dot.jsx";

// "All 44% undercut", "Amazon +1%", ...: pick a marketplace to focus the cards, chart and table on it.
export default function MarketplacePills({ overallRate, medians, names, value, onChange }) {
  return (
    <div className="mh-pills" role="group" aria-label="Marketplace">
      <button type="button" className={`mh-mpill${value === "all" ? " is-active" : ""}`} aria-pressed={value === "all"} onClick={() => onChange("all")}>
        <strong>All</strong>
        {overallRate !== null ? <span className="mh-mpill-bad">{overallRate}% undercut</span> : null}
      </button>
      {medians.map(({ code, median }) => (
        <button
          key={code}
          type="button"
          className={`mh-mpill${value === code ? " is-active" : ""}`}
          aria-pressed={value === code}
          title={`Median gap against our price on ${names[code]}`}
          onClick={() => onChange(value === code ? "all" : code)}
        >
          <Dot code={code} />
          <strong>{names[code]}</strong>
          <span className={median !== null && median < -1 ? "mh-mpill-bad" : median !== null && median > 1 ? "mh-mpill-good" : ""}>
            {median === null ? DASH : median === 0 ? "0%" : signedPct(median)}
          </span>
        </button>
      ))}
    </div>
  );
}
