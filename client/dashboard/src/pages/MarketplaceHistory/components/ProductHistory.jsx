import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Autocomplete, FormControl, MenuItem, Select, TextField } from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import { DataTable, Panel, Segmented } from "../../../components/datum/index.js";
import { getMarketplaceProduct } from "../../../lib/api.js";
import {
  DASH, RANGES, checkedText, colorOf, dayTime, historyRows, lowestByMarketplace, money, ourPriceStats, priceChanges,
  rangeParams, shortDay, signedPct, timeDay,
} from "../marketplaceFormat.js";
import { Dot } from "./Dot.jsx";
import { GapPill } from "./PriceCell.jsx";

const HALF_DAY = 12 * 60 * 60 * 1000;
const OURS = "var(--dz-text)";
const tick = { fontSize: 11, fill: "var(--dz-muted)" };
const PRESETS = RANGES.filter((r) => r.value !== "all");
const SPAN = { "1M": "last month", "3M": "last 3 months", "6M": "last 6 months" };
const MODES = [{ value: "price", label: "Price ₹" }, { value: "gap", label: "Gap %" }];
const TABS = [{ value: "today", label: "Today" }, { value: "days", label: "Day by day" }];
const STOCK = { in: "In stock", out: "Out of stock", unknown: "Not stated" };

// The answer is kept with the request it belongs to, so a slower earlier product or range is never shown.
function useProductHistory(brandKey, variantId, params, pincode) {
  const key = JSON.stringify([brandKey, variantId, params, pincode]);
  const [state, setState] = useState({ key: null, data: null, error: false });
  useEffect(() => {
    if (!variantId) return undefined;
    const controller = new AbortController();
    const [brand, variant, range, pin] = JSON.parse(key);
    getMarketplaceProduct({ brandKey: brand, variantId: variant, ...range, pincode: pin, signal: controller.signal }).then((res) => {
      if (res.aborted) return;
      setState({ key, data: res.error ? null : res.data, error: Boolean(res.error) });
    });
    return () => controller.abort();
  }, [key, variantId]);
  return state.key === key ? { ...state, loading: false } : { data: null, error: false, loading: Boolean(variantId) };
}

function Tip({ active, payload, label, names, mode }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="mh-tip">
      <strong>{shortDay(timeDay(label))}</strong>
      {payload.filter((p) => p.value !== null && p.value !== undefined).map((p) => (
        <div key={p.dataKey}>
          <span>{p.dataKey === "ours" ? "Our site" : names[p.dataKey]}</span>
          <span>{mode === "price" ? money(p.value) : signedPct(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

function Stat({ label, value, hint }) {
  return (
    <div className="mh-stat">
      <span className="mh-kpi-label">{label}</span>
      <span className="mh-stat-value">{value}</span>
      <span className="mh-kpi-sub">{hint}</span>
    </div>
  );
}

// Price history of the selected product: our price against each marketplace, plus today's table and a day-by-day table.
export default function ProductHistory({ brandKey, variantId, row, options, onSelect, marketplace, pincode }) {
  const [preset, setPreset] = useState("3M");
  const [modeChoice, setMode] = useState("price");
  // "all" follows the page's marketplace pills; "ours" is the brand website (Shopify price) on its own.
  const [source, setSource] = useState("all");
  const [tab, setTab] = useState("today");
  const [hidden, setHidden] = useState(() => new Set());
  const params = useMemo(() => rangeParams(preset, null), [preset]);
  const { data, loading, error } = useProductHistory(brandKey, variantId, params, pincode);

  const listed = data?.marketplaces || [];
  const names = Object.fromEntries(listed.map((m) => [m.code, m.name]));
  // A source the opened product is not listed on falls back to "all".
  const activeSource = source === "all" || source === "ours" || listed.some((m) => m.code === source) ? source : "all";
  const oursOnly = activeSource === "ours";
  // A gap needs a marketplace to compare with, so the brand website alone is always shown as a price.
  const mode = oursOnly ? "price" : modeChoice;
  const pageCodes = marketplace === "all" ? listed.map((m) => m.code) : listed.filter((m) => m.code === marketplace).map((m) => m.code);
  const codes = oursOnly ? [] : activeSource === "all" ? pageCodes : [activeSource];
  const series = useMemo(() => data?.series || [], [data]);
  const ready = data && data.available !== false;
  const rows = useMemo(() => historyRows(series, codes, mode), [series, codes.join("|"), mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const changes = useMemo(() => priceChanges(series), [series]);
  const ours = useMemo(() => ourPriceStats(series), [series]);
  const lowest = useMemo(() => lowestByMarketplace(series, codes), [series, codes.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = (data?.current || []).filter((r) => codes.includes(r.code));
  const cheapest = current.filter((r) => r.state === "ok" && r.price != null).sort((a, b) => a.price - b.price)[0];
  const toggle = (key) => setHidden((now) => {
    const next = new Set(now);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const selected = options.find((o) => o.variantId === variantId) || null;
  const dots = rows.length <= 21;

  const todayColumns = [
    { key: "mp", header: "Marketplace", render: (r) => <span className="mh-mpname"><Dot code={r.code} color={r.code === "ours" ? OURS : undefined} /> {r.code === "ours" ? "Our site" : names[r.code]}{r.url ? (
      <a className="mh-open" href={r.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${names[r.code]} listing`}><OpenInNewIcon fontSize="inherit" /></a>
    ) : null}</span> },
    { key: "price", header: "Price", align: "right", render: (r) => (r.code === "ours" ? money(data.ourPrice) : r.state === "oos" ? <span className="mh-oos">Out of stock</span> : r.state === "ok" ? money(r.price) : <span className="mh-muted">Not checked</span>) },
    { key: "low", header: `Lowest, ${preset}`, align: "right", render: (r) => money(r.code === "ours" ? ours?.lowest : lowest[r.code]) },
    { key: "gap", header: "vs ours", align: "right", render: (r) => (r.code === "ours" ? <span className="mh-muted">baseline</span> : r.state === "ok" ? <GapPill pct={r.gap?.pct} /> : DASH) },
    { key: "stock", header: "Stock", render: (r) => (r.code === "ours" ? "In stock" : STOCK[r.stock] || DASH) },
    { key: "checked", header: "Checked", align: "right", render: (r) => (r.code === "ours" ? <span className="mh-muted">Live</span> : checkedText(r.checkedAt)) },
  ];
  const todayRows = [{ code: "ours" }, ...current];

  const dayColumns = [
    { key: "date", header: "Date", render: (r) => shortDay(r.date) },
    { key: "ours", header: "Our site", align: "right", render: (r) => money(r.ours) },
    ...codes.map((code) => ({
      key: code,
      header: names[code],
      align: "right",
      render: (r) => (r.oos[code] ? <span className="mh-oos">Out of stock</span> : money(r.price[code])),
    })),
  ];
  const dayRows = [...series].reverse().slice(0, 60).map((point) => ({
    date: point.date,
    ours: point.ours,
    price: Object.fromEntries(codes.map((code) => [code, point.marketplaces?.[code]?.price ?? null])),
    oos: Object.fromEntries(codes.map((code) => [code, Boolean(point.marketplaces?.[code]?.oos)])),
  }));

  return (
    <Panel
      title={<>Price history{row ? <> · {row.product} <span className="mh-title-size">{row.size}</span></> : null}</>}
      subtitle={`Day by day. Our site price against each marketplace${row?.rank ? ` · order rank #${row.rank}` : ""}`}
    >
      <div className="dz-pb mh-history">
        <div className="mh-history-controls">
          <Autocomplete
            size="small"
            autoHighlight
            disableClearable
            options={options}
            value={selected}
            onChange={(_event, option) => onSelect(option.variantId)}
            getOptionLabel={(option) => option.label}
            isOptionEqualToValue={(a, b) => a.variantId === b.variantId}
            noOptionsText="No matching product"
            sx={{ width: 260, maxWidth: "100%", "& .MuiInputBase-root": { fontSize: "0.8125rem" } }}
            renderInput={(inputParams) => <TextField {...inputParams} inputProps={{ ...inputParams.inputProps, "aria-label": "Product" }} />}
          />
          <FormControl size="small" sx={{ minWidth: 180 }}>
            <Select
              value={activeSource}
              onChange={(event) => setSource(event.target.value)}
              inputProps={{ "aria-label": "Price source" }}
              sx={{ fontSize: "0.8125rem", height: 32 }}
            >
              <MenuItem value="all" sx={{ fontSize: "0.8125rem" }}>All marketplaces</MenuItem>
              {listed.map((m) => <MenuItem key={m.code} value={m.code} sx={{ fontSize: "0.8125rem" }}>{m.name}</MenuItem>)}
              <MenuItem value="ours" sx={{ fontSize: "0.8125rem" }}>Brand website (Shopify)</MenuItem>
            </Select>
          </FormControl>
          <Segmented
            ariaLabel="Show price or gap"
            options={oursOnly ? MODES.filter((m) => m.value === "price") : MODES}
            value={mode}
            onChange={setMode}
          />
          <Segmented ariaLabel="History range" options={PRESETS} value={preset} onChange={setPreset} />
        </div>

        {loading && <div className="dz-tbl-empty" role="status">Loading price history…</div>}
        {error && <div className="dz-tbl-empty" role="alert">Could not load this product's history.</div>}
        {!variantId && <div className="dz-tbl-empty">Select a product above.</div>}

        {ready && (
          <>
            <div className="mh-stats4">
              <Stat label="Our highest" value={money(ours?.highest)} hint={ours ? shortDay(ours.highestDay) : DASH} />
              <Stat label="Our average" value={money(ours?.average)} hint={SPAN[preset]} />
              <Stat label="Our lowest" value={money(ours?.lowest)} hint={ours ? `since ${shortDay(ours.lowestDay)}` : DASH} />
              {oursOnly ? (
                <Stat label="Price now" value={money(data.ourPrice)} hint="Shopify, live" />
              ) : (
                <Stat
                  label="Cheapest now"
                  value={cheapest ? money(cheapest.price) : DASH}
                  hint={cheapest ? `${names[cheapest.code]}${cheapest.gap?.pct != null && cheapest.gap.pct < -1 ? `, ${Math.abs(Math.round(cheapest.gap.pct))}% below us` : ", not below us"}` : "No prices yet"}
                />
              )}
            </div>

            {changes.length > 0 && (
              <div className="mh-changes">
                <span className="mh-muted">Our price changes:</span>
                {changes.slice(-4).map((c) => (
                  <span key={c.date} className="mh-change">{shortDay(c.date)} {c.to < c.from ? "▼" : "▲"} {money(c.from)} → {money(c.to)}</span>
                ))}
              </div>
            )}

            {rows.length === 0 ? <div className="dz-tbl-empty">No price checks in this range.</div> : (
              <div className="mh-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={rows} margin={{ top: 12, right: 16, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke="var(--dz-grid)" vertical={false} />
                    <XAxis dataKey="time" type="number" scale="time" domain={[`dataMin - ${HALF_DAY}`, `dataMax + ${HALF_DAY}`]}
                      ticks={rows.length <= 8 ? rows.map((r) => r.time) : undefined}
                      tickFormatter={(t) => shortDay(timeDay(t))} tick={tick} tickLine={false} />
                    {mode === "price" ? (
                      <YAxis tickFormatter={(v) => money(v)} tick={tick} tickLine={false} axisLine={false} width={64}
                        domain={[(min) => Math.floor((min * 0.97) / 10) * 10, (max) => Math.ceil((max * 1.03) / 10) * 10]} />
                    ) : (
                      <YAxis tickFormatter={(v) => (v === 0 ? "0%" : signedPct(v))} tick={tick} tickLine={false} axisLine={false} width={48}
                        domain={[(min) => Math.min(-5, Math.floor(min - 1)), (max) => Math.max(5, Math.ceil(max + 1))]} />
                    )}
                    {mode === "gap" && <ReferenceLine y={0} stroke="var(--dz-muted)" strokeDasharray="4 4" />}
                    {mode === "price" && changes.map((c) => (
                      <ReferenceLine key={c.date} x={dayTime(c.date)} stroke="#d9a406" strokeDasharray="3 4" />
                    ))}
                    <Tooltip content={<Tip names={names} mode={mode} />} />
                    {mode === "price" && !hidden.has("ours") && (
                      <Line dataKey="ours" type="stepAfter" stroke={OURS} strokeWidth={3} isAnimationActive={false} dot={dots ? { r: 3, fill: OURS } : false} />
                    )}
                    {codes.filter((code) => !hidden.has(code)).map((code) => (
                      <Line key={code} dataKey={code} stroke={colorOf(code)} strokeWidth={2} isAnimationActive={false}
                        dot={dots ? { r: 2.5, fill: colorOf(code) } : false} />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="mh-legendpills" role="group" aria-label="Show lines">
              {mode === "price" && (
                <button type="button" className={`mh-lpill${hidden.has("ours") ? "" : " is-on"}`} style={{ "--mh-color": OURS }} aria-pressed={!hidden.has("ours")} onClick={() => toggle("ours")}>
                  <Dot color={OURS} /> Our site
                </button>
              )}
              {codes.map((code) => (
                <button key={code} type="button" className={`mh-lpill${hidden.has(code) ? "" : " is-on"}`} style={{ "--mh-color": colorOf(code) }} aria-pressed={!hidden.has(code)} onClick={() => toggle(code)}>
                  <Dot code={code} /> {names[code]}
                </button>
              ))}
              {mode === "price" && changes.length > 0 && <span className="mh-muted mh-legend-note"><span className="mh-dash" /> Our price change</span>}
            </div>

            <Segmented ariaLabel="Table view" options={TABS} value={tab} onChange={setTab} />
            {tab === "today" ? (
              <DataTable ariaLabel="Current prices" columns={todayColumns} rows={todayRows} getRowKey={(r) => r.code} />
            ) : (
              <DataTable ariaLabel="Prices day by day" columns={dayColumns} rows={dayRows} getRowKey={(r) => r.date} emptyLabel="No price checks in this range." />
            )}
            <p className="mh-note">“Lowest” is the lowest price in the selected range. Gaps compare each marketplace's listed price with our website price that day.</p>
          </>
        )}
      </div>
    </Panel>
  );
}
