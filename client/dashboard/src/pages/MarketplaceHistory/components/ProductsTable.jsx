import { FormControl, MenuItem, Select, TextField, useMediaQuery } from "@mui/material";
import { DataTable, Panel } from "../../../components/datum/index.js";
import { DASH, SORTS, cheapestOn, colorOf, money } from "../marketplaceFormat.js";
import { Dot } from "./Dot.jsx";
import GapCell, { GapPill } from "./PriceCell.jsx";

const compact = { fontSize: "0.8125rem" };
const short = (name) => String(name || "").slice(0, 3);

function ProductName({ row }) {
  return (
    <div className="mh-product">
      <span className="mh-product-name">{row.product}{row.size ? <small> {row.size}</small> : null}</span>
      <span className="mh-product-meta">{row.rank ? `Order rank #${row.rank}` : "No recent sales"}</span>
    </div>
  );
}

function Cheapest({ row, codes, names }) {
  const best = cheapestOn(row, codes);
  if (!best || best.pct >= -1) return <span className="mh-muted" title="No marketplace is below our price">{DASH}</span>;
  return (
    <span className="mh-cheapest"><Dot code={best.code} /> {names[best.code]} <GapPill pct={best.pct} /></span>
  );
}

// "Products by marketplace": one row per product with its gap on every marketplace. Selecting a row shows its history.
export default function ProductsTable({
  rows, total, marketplaces, query, onQuery, sort, onSort, openId, onOpen,
}) {
  const mobile = useMediaQuery("(max-width: 900px)");
  const codes = marketplaces.map((m) => m.code);
  const names = Object.fromEntries(marketplaces.map((m) => [m.code, m.name]));
  const isOpen = (row) => row.sizes?.some((s) => s.variantId === openId);
  const empty = <div className="dz-tbl-empty">{query ? "No product matches your search." : "No products to show."}</div>;

  const columns = [
    { key: "product", header: "Product", className: "mh-col-product", render: (row) => <ProductName row={row} /> },
    { key: "ourPrice", header: "Our price", render: (row) => <span className="mh-price">{money(row.ourPrice)}</span> },
    ...marketplaces.map((m) => ({ key: m.code, header: m.name, render: (row) => <GapCell cell={row.cells[m.code]} name={m.name} /> })),
    { key: "cheapest", header: "Cheapest on", render: (row) => <Cheapest row={row} codes={codes} names={names} /> },
  ];

  return (
    <Panel
      title="Products by marketplace"
      subtitle={`Latest check. Select a product to see its price history below.${total !== rows.length ? ` ${rows.length} of ${total} shown.` : ""}`}
      flush
      actions={(
        <div className="mh-panel-tools">
          <TextField
            size="small"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder="Search product"
            inputProps={{ "aria-label": "Search product" }}
            sx={{ width: 190, "& .MuiInputBase-root": compact }}
          />
          <FormControl size="small" sx={{ minWidth: 170 }}>
            <Select value={sort} onChange={(event) => onSort(event.target.value)} inputProps={{ "aria-label": "Sort products" }} sx={compact}>
              {SORTS.map((s) => <MenuItem key={s.value} value={s.value} sx={compact}>{s.label}</MenuItem>)}
            </Select>
          </FormControl>
        </div>
      )}
      footer={<span className="mh-muted">Red is 15%+ below our price, amber is 5 to 15% below. Gap is the marketplace price against our website price.</span>}
    >
      {mobile ? (
        rows.length === 0 ? empty : (
          <ul className="mh-cards-list" aria-label="Products by marketplace">
            {rows.map((row) => {
              const best = cheapestOn(row, codes);
              return (
                <li key={row.variantId}>
                  <button type="button" className={`mh-pcard${isOpen(row) ? " is-open" : ""}`} onClick={() => onOpen(row.variantId)}>
                    <span className="mh-pcard-top">
                      <span className="mh-product-name">{row.product}{row.size ? <small> {row.size}</small> : null}</span>
                      {best && best.pct < -1 ? <GapPill pct={best.pct} /> : null}
                    </span>
                    <span className="mh-product-meta">{row.rank ? `Order rank #${row.rank}` : "No recent sales"}</span>
                    <span className="mh-pcard-line">
                      Our price <strong>{money(row.ourPrice)}</strong>
                      {best && best.pct < -1 ? <> · cheapest on <strong style={{ color: colorOf(best.code) }}>{names[best.code]}</strong></> : null}
                    </span>
                    <span className="mh-pcard-grid">
                      {marketplaces.map((m) => (
                        <span key={m.code} className="mh-pcard-cell">
                          <span className="mh-muted"><Dot code={m.code} /> {short(m.name)}</span>
                          <GapCell cell={row.cells[m.code]} name={m.name} />
                        </span>
                      ))}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : (
        <DataTable
          ariaLabel="Marketplace gaps by product"
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.variantId}
          empty={empty}
          rowProps={(row) => ({
            className: `mh-row${isOpen(row) ? " is-open" : ""}`,
            tabIndex: 0,
            "aria-selected": isOpen(row),
            "aria-label": `${row.product}. Show price history`,
            onClick: () => onOpen(row.variantId),
            onKeyDown: (event) => {
              if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                onOpen(row.variantId);
              }
            },
          })}
        />
      )}
    </Panel>
  );
}
