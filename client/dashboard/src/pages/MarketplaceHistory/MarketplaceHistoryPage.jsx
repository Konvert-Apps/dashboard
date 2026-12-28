import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, FormControl, MenuItem, Select, Skeleton, Stack } from "@mui/material";
import { PageHeader, Segmented } from "../../components/datum/index.js";
import { FunnelRangeOrDatePicker } from "../../components/DailyFunnelPanel.jsx";
import { getMarketplaceOverview } from "../../lib/api.js";
import {
  RANGES, checkedText, kpiChange, kpis, marketplaceMedians, matchesQuery, productOptions, rangeParams, sortRows,
} from "./marketplaceFormat.js";
import { DATE_PRESETS } from "./datePresets.js";
import KpiCards from "./components/KpiCards.jsx";
import MarketplacePills from "./components/MarketplacePills.jsx";
import TrendChart from "./components/TrendChart.jsx";
import ProductsTable from "./components/ProductsTable.jsx";
import ProductHistory from "./components/ProductHistory.jsx";
import "./marketplace.css";

// The response is kept with the request it answers, so a slower earlier brand or range is never shown.
function useOverview(brandKey, params, pincode, attempt) {
  const key = JSON.stringify([brandKey, params, pincode, attempt]);
  const [state, setState] = useState({ key: null, brandKey: null, data: null, error: false });
  useEffect(() => {
    const controller = new AbortController();
    const [brand, range, pin] = JSON.parse(key);
    getMarketplaceOverview({ brandKey: brand, ...range, pincode: pin, signal: controller.signal }).then((res) => {
      if (res.aborted) return;
      setState({ key, brandKey: brand, data: res.error ? null : res.data, error: Boolean(res.error) });
    });
    return () => controller.abort();
  }, [key]);
  const current = state.key === key;
  // While a new range loads, the same brand's previous answer stays on screen.
  return {
    data: state.brandKey === brandKey ? state.data : null,
    error: current && state.error,
    loading: !current,
  };
}

function Page({ brandKey }) {
  const [preset, setPreset] = useState("3M");
  const [custom, setCustom] = useState(null);
  const [marketplace, setMarketplace] = useState("all");
  const [pincode, setPincode] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("gap");
  const [openId, setOpenId] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const historyRef = useRef(null);

  const params = rangeParams(preset, custom);
  const { data, loading, error } = useOverview(brandKey, params, pincode, attempt);

  const marketplaces = useMemo(() => data?.marketplaces || [], [data]);
  const products = useMemo(() => data?.products || [], [data]);
  const names = useMemo(() => Object.fromEntries(marketplaces.map((m) => [m.code, m.name])), [marketplaces]);
  const allCodes = marketplaces.map((m) => m.code);
  const shown = marketplace === "all" ? marketplaces : marketplaces.filter((m) => m.code === marketplace);
  const codes = shown.map((m) => m.code);
  const hasProducts = data && data.available !== false && products.length > 0;
  const codeKey = codes.join("|");

  const now = useMemo(() => kpis(products, codes, "now"), [products, codeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = useMemo(() => kpiChange(now, kpis(products, codes, "then")), [products, codeKey, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const overall = useMemo(() => kpis(products, allCodes, "now"), [products, allCodes.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const medians = useMemo(() => marketplaceMedians(products, allCodes), [products, allCodes.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  const tableRows = useMemo(() => {
    const listed = products.filter((row) => codes.some((code) => row.cells[code] && row.cells[code].state !== "unlisted"));
    return sortRows(listed.filter((row) => matchesQuery(row, query)), sort, codes);
  }, [products, codeKey, query, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const listedRows = useMemo(() => products.filter((row) => codes.some((code) => row.cells[code] && row.cells[code].state !== "unlisted")),
    [products, codeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // The product shown in the history: the chosen one, else the best seller.
  const known = (id) => products.some((row) => row.sizes?.some((s) => s.variantId === id));
  const selectedId = known(openId) ? openId : sortRows(listedRows, "rank", codes)[0]?.variantId ?? null;
  const selectedRow = products.find((row) => row.sizes?.some((s) => s.variantId === selectedId)) || null;
  const selectedSize = selectedRow?.sizes?.find((s) => s.variantId === selectedId)?.label;
  const options = useMemo(() => productOptions(listedRows), [listedRows]);
  const openProduct = (variantId) => {
    setOpenId(variantId);
    historyRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const stale = marketplaces.filter((m) => m.stalenessDays >= 2);
  const lastCheck = marketplaces.map((m) => m.lastCheckedAt).filter(Boolean).sort().pop();
  const found = overall.found;
  const description = data?.asOf
    ? `How each marketplace is priced against our website price · ${products.length} ${products.length === 1 ? "product" : "products"} · ${found} of ${overall.possible} listings found${overall.oos ? `, ${overall.oos} out of stock` : ""}${lastCheck ? ` · last check ${checkedText(lastCheck)}` : ""}`
    : "How each marketplace is priced against our website price, and how prices moved over time.";

  return (
    <div className="mh-page">
      <PageHeader
        title="Marketplace Pricing"
        description={description}
        actions={(
          <div className="mh-header-tools">
            {(data?.pincodes?.length || 0) > 0 && codes.includes("BLINKIT") ? (
              <FormControl size="small" sx={{ minWidth: 140 }}>
                <Select
                  value={data.pincode || pincode}
                  onChange={(event) => setPincode(event.target.value)}
                  inputProps={{ "aria-label": "Blinkit pincode" }}
                  sx={{ fontSize: "0.8125rem", height: 32 }}
                >
                  {data.pincodes.map((p) => <MenuItem key={p} value={p} sx={{ fontSize: "0.8125rem" }}>Blinkit {p}</MenuItem>)}
                </Select>
              </FormControl>
            ) : null}
            <Segmented
              ariaLabel="Date range"
              options={RANGES}
              value={custom ? null : preset}
              onChange={(value) => { setPreset(value); setCustom(null); }}
            />
            <FunnelRangeOrDatePicker
              compact
              presets={DATE_PRESETS}
              startDate={params.start || data?.firstDay}
              endDate={params.end || data?.asOf}
              onApply={(start, end) => setCustom({ start, end })}
            />
          </div>
        )}
      />

      {error && (
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}>
          Could not load marketplace prices.
        </Alert>
      )}
      {loading && !data && !error && (
        <Stack spacing={1.5} role="status" aria-label="Loading marketplace prices">
          <Skeleton variant="rounded" height={118} />
          <Skeleton variant="rounded" height={40} />
          <Skeleton variant="rounded" height={300} />
          <Skeleton variant="rounded" height={380} />
        </Stack>
      )}
      {data && data.available === false && (
        <Alert severity="info">Marketplace tracking is not set up for this brand yet.</Alert>
      )}
      {data && data.available !== false && products.length === 0 && (
        <Alert severity="info">No marketplace listings yet. They appear once matches are made or approved.</Alert>
      )}
      {stale.length > 0 && (
        <Alert severity="warning">
          {stale.map((m) => `${m.name}: last checked ${m.stalenessDays} days ago`).join(" · ")}. Prices there may be out of date.
        </Alert>
      )}

      {hasProducts && (
        <Stack spacing={2.5} sx={{ opacity: loading ? 0.6 : 1 }} aria-busy={loading}>
          <KpiCards now={now} change={change} />
          <MarketplacePills overallRate={overall.undercutRate} medians={medians} names={names} value={marketplace} onChange={setMarketplace} />
          <TrendChart series={data.series || []} marketplaces={shown} />
          <ProductsTable
            rows={tableRows}
            total={listedRows.length}
            marketplaces={shown}
            query={query}
            onQuery={setQuery}
            sort={sort}
            onSort={setSort}
            openId={selectedId}
            onOpen={openProduct}
          />
          <div ref={historyRef} className="mh-anchor">
            <ProductHistory
              brandKey={brandKey}
              variantId={selectedId}
              row={selectedRow ? { ...selectedRow, size: selectedSize ?? selectedRow.size } : null}
              options={options}
              onSelect={setOpenId}
              marketplace={marketplace}
              pincode={data.pincode}
            />
          </div>
        </Stack>
      )}
    </div>
  );
}

// A new brand starts from the default filters.
export default function MarketplaceHistoryPage({ brandKey }) {
  return <Page key={brandKey} brandKey={brandKey} />;
}
