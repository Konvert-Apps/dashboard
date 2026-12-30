const { QueryTypes } = require("sequelize");
const { resolveUtmAggregateSource } = require("../../services/metricsAggregateService");

// Narrow, batched aggregates for the sections that have no existing canonical query.
// Every function takes the tenant connection and the ONE period computed for the snapshot.

const PATH_KEY = (col) =>
  `(CASE WHEN ${col} = '/' THEN '/' ELSE NULLIF(LOWER(TRIM(TRAILING '/' FROM ${col})), '') END)`;
// Same revenue basis as the product-conversion report.
const LINE_SALES = "SUM((line_item_price * line_item_quantity) - COALESCE(discount_amount_per_line_item, 0))";

function select(conn, sql, replacements) {
  return conn.query(sql, { type: QueryTypes.SELECT, replacements });
}

// Per-source totals from the same aggregate table the dashboard UTM filter uses.
async function queryUtmBySource(conn, start, end) {
  const source = resolveUtmAggregateSource({ utm_source: "x" }, "daily");
  const dateColumn = source.dateColumn || "metric_date";
  const rows = await select(
    conn,
    `SELECT utm_source AS source,
            COALESCE(SUM(sales), 0) AS revenue,
            COALESCE(SUM(orders), 0) AS orders,
            COALESCE(SUM(sessions), 0) AS sessions
       FROM ${source.table}
      WHERE ${dateColumn} >= ? AND ${dateColumn} <= ?
      GROUP BY utm_source`,
    [start, end],
  );
  return rows.map((r) => ({
    source: r.source || "direct",
    revenue: Number(r.revenue || 0),
    orders: Number(r.orders || 0),
    sessions: Number(r.sessions || 0),
  }));
}

// Revenue per product (line items) with titles, in one query.
async function queryProductRevenue(conn, start, end, limit) {
  const rows = await select(
    conn,
    `SELECT o.product_id AS product_id,
            COUNT(DISTINCT o.order_name) AS orders,
            SUM(o.line_item_quantity) AS units,
            ${LINE_SALES} AS revenue
       FROM shopify_orders o
      WHERE o.created_date >= ? AND o.created_date <= ? AND o.product_id IS NOT NULL
      GROUP BY o.product_id
      ORDER BY revenue DESC
      LIMIT ${Number(limit)}`,
    [start, end],
  );
  if (!rows.length) return [];
  const ids = rows.map((r) => r.product_id);
  const titles = await select(
    conn,
    `SELECT product_id, MAX(title) AS title FROM product_landing_mapping
      WHERE product_id IN (${ids.map(() => "?").join(", ")}) GROUP BY product_id`,
    ids,
  ).catch(() => []);
  const titleById = new Map(titles.map((t) => [String(t.product_id), t.title]));
  return rows.map((r) => ({
    product_id: String(r.product_id),
    title: titleById.get(String(r.product_id)) || null,
    orders: Number(r.orders || 0),
    units: Number(r.units || 0),
    revenue: Number(r.revenue || 0),
  }));
}

// Top landing pages by sessions in the period; orders / revenue attributed from the orders table.
async function queryTopPages(conn, start, end, limit) {
  const pages = await select(
    conn,
    `SELECT ${PATH_KEY("page_path")} AS path, SUM(sessions) AS sessions
       FROM mv_page_sessions_by_path_daily
      WHERE date >= ? AND date <= ?
      GROUP BY path
      HAVING path IS NOT NULL
      ORDER BY sessions DESC
      LIMIT ${Number(limit)}`,
    [start, end],
  );
  if (!pages.length) return [];
  const paths = pages.map((p) => p.path);
  const sales = await select(
    conn,
    `SELECT ${PATH_KEY("landing_page_path")} AS path,
            COUNT(DISTINCT order_name) AS orders,
            ${LINE_SALES} AS revenue
       FROM shopify_orders
      WHERE created_date >= ? AND created_date <= ?
        AND landing_page_path IS NOT NULL AND landing_page_path <> ''
      GROUP BY path
      HAVING path IN (${paths.map(() => "?").join(", ")})`,
    [start, end, ...paths],
  ).catch(() => []);
  const byPath = new Map(sales.map((s) => [s.path, s]));
  return pages.map((p) => {
    const s = byPath.get(p.path);
    const sessions = Number(p.sessions || 0);
    const orders = Number(s?.orders || 0);
    return {
      path: p.path,
      sessions,
      orders,
      revenue: Number(s?.revenue || 0),
      conversion_rate: sessions > 0 ? orders / sessions : 0,
    };
  });
}

// Latest date present in each source, so the snapshot records how fresh its data was.
async function queryDataCutoffs(conn) {
  const probes = {
    overall_summary: "SELECT MAX(date) AS d FROM overall_summary",
    page_sessions: "SELECT MAX(date) AS d FROM mv_page_sessions_by_path_daily",
    orders: "SELECT MAX(created_date) AS d FROM shopify_orders",
  };
  const out = {};
  for (const [key, sql] of Object.entries(probes)) {
    const rows = await select(conn, sql, []).catch(() => []);
    const d = rows[0]?.d;
    out[key] = d ? String(d instanceof Date ? d.toISOString().slice(0, 10) : d).slice(0, 10) : null;
  }
  return out;
}

module.exports = {
  queryUtmBySource,
  queryProductRevenue,
  queryTopPages,
  queryDataCutoffs,
};
