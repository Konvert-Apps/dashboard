import { DASH, agoText, gapBoth, money, signedPct, tier } from "../marketplaceFormat.js";

// A gap on its own: a coloured pill 5%+ below us (red from 15%), plain text otherwise. Sign and text always shown.
export function GapPill({ pct, title }) {
  const state = tier(pct);
  if (state === "none") return <span className="mh-muted">{DASH}</span>;
  if (state === "par") return <span className="mh-gap is-par" title={title}>at par</span>;
  return <span className={`mh-gap is-${state}`} title={title}>{signedPct(pct)}</span>;
}

// One marketplace cell of the table: only the gap, with the price and details on hover.
export default function GapCell({ cell, name }) {
  if (!cell || cell.state === "unlisted") return <span className="mh-muted" title={`Not listed on ${name}`}>{DASH}</span>;
  if (cell.state === "unread") return <span className="mh-muted" title={`No usable price has been read from ${name} yet`}>{DASH}</span>;
  const ago = cell.stale ? agoText(cell.day) : null;
  if (cell.state === "oos") {
    return <span className="mh-oos" title={`Out of stock on ${name}${ago ? `, last read ${ago}` : ""}`}>Out of stock</span>;
  }
  const detail = [
    `${name}: ${money(cell.price)}`,
    gapBoth(cell.gap),
    cell.best != null && cell.best !== cell.price ? `${money(cell.best)} after offers` : null,
    ago ? `last read ${ago}` : null,
  ].filter((part) => part && part !== DASH).join(" · ");
  return (
    <span className={cell.stale ? "mh-stale" : undefined}>
      <GapPill pct={cell.gap?.pct} title={detail} />
    </span>
  );
}
