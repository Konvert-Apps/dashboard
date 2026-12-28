import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Panel } from "../../../components/datum/index.js";
import { colorOf, dayTime, shortDay, signedPct, timeDay, trendInsight } from "../marketplaceFormat.js";
import { Dot } from "./Dot.jsx";

const HALF_DAY = 12 * 60 * 60 * 1000;
const tick = { fontSize: 11, fill: "var(--dz-muted)" };

function Tip({ active, payload, label, names }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="mh-tip">
      <strong>{shortDay(timeDay(label))}</strong>
      {payload.filter((p) => p.value !== null && p.value !== undefined).map((p) => (
        <div key={p.dataKey}><span>{names[p.dataKey]}</span><span>{signedPct(p.value)}</span></div>
      ))}
    </div>
  );
}

// The median gap of each marketplace against our price, day by day. 0% is our price; below 0 is cheaper than us.
export default function TrendChart({ series, marketplaces }) {
  const [hidden, setHidden] = useState(() => new Set());
  const codes = marketplaces.map((m) => m.code);
  const names = useMemo(() => Object.fromEntries(marketplaces.map((m) => [m.code, m.name])), [marketplaces]);
  const rows = useMemo(() => series.map((point) => {
    const row = { time: dayTime(point.date) };
    for (const code of codes) row[code] = point.listed?.[code]?.median?.pct ?? null;
    return row;
  }), [series, codes.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const insight = useMemo(() => trendInsight(series, codes, names), [series, codes.join("|"), names]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (code) => setHidden((current) => {
    const next = new Set(current);
    if (next.has(code)) next.delete(code); else next.add(code);
    return next;
  });
  const dots = rows.length <= 21;

  return (
    <Panel
      title="Marketplace price vs our site"
      subtitle="Median gap, 0% is our price. Below 0 means cheaper than us."
    >
      <div className="dz-pb">
        {insight ? (
          <p className="mh-insight">
            {insight.name ? <strong>{insight.name}</strong> : null}{insight.name ? " is the cheapest marketplace: " : ""}{insight.text}
          </p>
        ) : null}
        {rows.length === 0 ? <div className="dz-tbl-empty">No price checks in this range.</div> : (
          <div className="mh-chart">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ top: 12, right: 16, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="var(--dz-grid)" vertical={false} />
                <XAxis dataKey="time" type="number" scale="time" domain={[`dataMin - ${HALF_DAY}`, `dataMax + ${HALF_DAY}`]}
                  ticks={rows.length <= 8 ? rows.map((r) => r.time) : undefined}
                  tickFormatter={(t) => shortDay(timeDay(t))} tick={tick} tickLine={false} />
                <YAxis tickFormatter={(v) => (v === 0 ? "0%" : signedPct(v))} tick={tick} tickLine={false} axisLine={false} width={48}
                  domain={[(min) => Math.min(-5, Math.floor(min - 1)), (max) => Math.max(5, Math.ceil(max + 1))]} />
                <ReferenceLine y={0} stroke="var(--dz-muted)" strokeDasharray="4 4" />
                <Tooltip content={<Tip names={names} />} />
                {codes.filter((code) => !hidden.has(code)).map((code) => (
                  <Line key={code} dataKey={code} type="stepAfter" stroke={colorOf(code)} strokeWidth={2} connectNulls={false}
                    isAnimationActive={false} dot={dots ? { r: 2.5, fill: colorOf(code) } : false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        <div className="mh-legendpills" role="group" aria-label="Show marketplaces">
          {marketplaces.map((m) => (
            <button
              key={m.code}
              type="button"
              className={`mh-lpill${hidden.has(m.code) ? "" : " is-on"}`}
              style={{ "--mh-color": colorOf(m.code) }}
              aria-pressed={!hidden.has(m.code)}
              onClick={() => toggle(m.code)}
            >
              <Dot code={m.code} /> {m.name}
            </button>
          ))}
        </div>
      </div>
    </Panel>
  );
}
