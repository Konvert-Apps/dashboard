const { timingSafeEqual } = require("node:crypto");
const axios = require("axios");
const { LRUCache } = require("lru-cache");
const logger = require("../../shared/utils/logger");
const { resolveTenantRoute, decryptPassword } = require("../../shared/db/tenantRouterClient");
const { getTenantConnection } = require("../../shared/db/tenantConnection");

// Receives the Shopify Flow call that fires when a product's price changes and stores one row per change in the
// matching brand's database (table shopify_price_changes, created on first use).
//
// Flow body: { shop_name, shop_url, product_id, variant_id, product_name, variant_name, previous_price, current_price }

const TABLE = "shopify_price_changes";
const DUPLICATE_WINDOW_SECONDS = 60;

const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS ${TABLE} (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    shop_name VARCHAR(255) NULL,
    shop_url VARCHAR(512) NULL,
    product_id BIGINT UNSIGNED NOT NULL,
    variant_id BIGINT UNSIGNED NOT NULL,
    product_name VARCHAR(512) NULL,
    variant_name VARCHAR(255) NULL,
    previous_price DECIMAL(14,2) NULL,
    current_price DECIMAL(14,2) NOT NULL,
    lwp_30d DECIMAL(14,2) NULL,
    received_at DATETIME NOT NULL,
    PRIMARY KEY (id),
    KEY idx_variant_received (variant_id, received_at),
    KEY idx_product_received (product_id, received_at)
  )`;

// Tables created before lwp_30d existed.
const ADD_LWP_COLUMN_SQL = `ALTER TABLE ${TABLE} ADD COLUMN lwp_30d DECIMAL(14,2) NULL AFTER current_price`;
const LWP_WINDOW_DAYS = 30;

const dbTime = (date) => date.toISOString().slice(0, 19).replace("T", " ");
const num = (value) => (value === null || value === undefined ? null : Number(value));

// Lowest price the variant held in the 30 days up to `asOf`. Pure: the caller supplies the recorded facts.
//   incoming    the new current price (POST) or null (read)
//   windowMin   lowest current_price among rows received inside the window
//   atStart     current_price of the latest row received before the window (the price in effect when it opened)
//   earliest    { previous_price, received_at } of the variant's first-ever row (null if it has none)
//   windowStart "YYYY-MM-DD HH:MM:SS" start of the window
// The first row's previous price counts only when that row is inside the window: that price was held right up to it.
function lwp30d({ incoming = null, windowMin = null, atStart = null, earliest = null, windowStart }) {
  const candidates = [incoming, windowMin, atStart];
  if (earliest && String(earliest.received_at) >= windowStart) candidates.push(earliest.previous_price);
  const prices = candidates.map(num).filter((value) => value !== null && Number.isFinite(value));
  return prices.length ? Math.min(...prices) : null;
}

async function loadLwpFacts(query, variantId, windowStart) {
  const [inWindow, before, first] = await Promise.all([
    query(`SELECT MIN(current_price) AS low FROM ${TABLE} WHERE variant_id = ? AND received_at >= ?`, [variantId, windowStart]),
    query(
      `SELECT current_price FROM ${TABLE} WHERE variant_id = ? AND received_at < ?
        ORDER BY received_at DESC, id DESC LIMIT 1`,
      [variantId, windowStart],
    ),
    query(
      `SELECT previous_price, received_at FROM ${TABLE} WHERE variant_id = ? ORDER BY received_at ASC, id ASC LIMIT 1`,
      [variantId],
    ),
  ]);
  return {
    windowMin: inWindow?.[0]?.low ?? null,
    atStart: before?.[0]?.current_price ?? null,
    earliest: first?.[0] || null,
    windowStart,
  };
}

const windowStartFor = (asOf) => dbTime(new Date(asOf.getTime() - LWP_WINDOW_DAYS * 86400000));

class RequestError extends Error {
  constructor(status, error) {
    super(error);
    this.status = status;
    this.error = error;
  }
}

function equalKey(supplied, expected) {
  if (typeof supplied !== "string" || !supplied || !expected) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Same two variables as shared/middleware/requireAuthorOrPipeline.js.
function hasValidPipelineKey(req, env = process.env) {
  const supplied = req.headers["x-pipeline-key"];
  return equalKey(supplied, env.PIPELINE_AUTH_HEADER) || equalKey(supplied, env.X_PIPELINE_KEY);
}

// 123, "123" or a Shopify GID such as "gid://shopify/Product/123" -> "123".
function parseId(value) {
  const text = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : typeof value === "string" ? value.trim() : "";
  const match = /^(?:gid:\/\/shopify\/[A-Za-z]+\/)?(\d{1,20})(?:\?.*)?$/.exec(text);
  return match && match[1] !== "0" ? match[1] : null;
}

function parsePrice(value, { nullable }) {
  if (value === null || value === undefined || value === "") return nullable ? { value: null } : null;
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d{1,12}(\.\d{1,4})?$/.test(text)) return null;
  return { value: Math.round(Number(text) * 100) / 100 };
}

const clean = (value, max) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

function readBody(body) {
  const input = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const shopName = clean(input.shop_name, 255);
  const shopUrl = clean(input.shop_url, 512);
  if (!shopName && !shopUrl) throw new RequestError(400, "shop_name or shop_url is required");
  const productId = parseId(input.product_id);
  const variantId = parseId(input.variant_id);
  if (!productId) throw new RequestError(400, "invalid product_id");
  if (!variantId) throw new RequestError(400, "invalid variant_id");
  const current = parsePrice(input.current_price, { nullable: false });
  if (!current) throw new RequestError(400, "invalid current_price");
  const previous = parsePrice(input.previous_price, { nullable: true });
  if (!previous) throw new RequestError(400, "invalid previous_price");
  return {
    shopName,
    shopUrl,
    productId,
    variantId,
    productName: clean(input.product_name, 512),
    variantName: clean(input.variant_name, 255),
    previousPrice: previous.value,
    currentPrice: current.value,
  };
}

// shop -> brand through the tenant-router, cached for a few minutes.
function createShopBrandResolver({ env = process.env, http = axios } = {}) {
  const brandByShop = new LRUCache({ max: 200, ttl: 300_000 });

  return async function brandForShop(shop) {
    const cached = brandByShop.get(shop);
    if (cached) return cached;
    const base = (env.TENANT_ROUTER_URL || "http://tenant-router:3004").replace(/\/+$/, "");
    const key = env.X_PIPELINE_KEY || env.PIPELINE_AUTH_HEADER;
    try {
      const res = await http.post(`${base}/tenant/resolve-by-shop`, { shop }, {
        headers: { "x-pipeline-key": key, "Content-Type": "application/json" },
        timeout: Number(env.TENANT_ROUTER_TIMEOUT_MS || 5000),
      });
      const brand = typeof res.data?.brand_id === "string" ? res.data.brand_id.trim().toUpperCase() : "";
      if (!brand) throw new RequestError(503, "brand lookup unavailable");
      const found = { brand, write: res.data?.write || null };
      brandByShop.set(shop, found);
      return found;
    } catch (err) {
      if (err instanceof RequestError) throw err;
      const status = err?.response?.status;
      // 400: the tenant-router could not read it as a shop (e.g. a display name such as "Ajmal Perfumes India").
      if (status === 404 || status === 400) throw new RequestError(404, "unknown shop");
      if (status === 409) throw new RequestError(409, "shop maps to more than one brand");
      logger.error("[priceChange] brand lookup failed", { status, error: err?.message });
      throw new RequestError(503, "brand lookup unavailable");
    }
  };
}

function createPriceChangeController({
  env = process.env,
  http = axios,
  decrypt = decryptPassword,
  connect = getTenantConnection,
  now = () => new Date(),
} = {}) {
  const lookup = createShopBrandResolver({ env, http });
  // Flow sends shop_name as the store's display name ("Ajmal Perfumes India") and shop_url as the myshopify domain,
  // so try the domain first and fall back to the name.
  const brandForShop = async (...candidates) => {
    const options = candidates.filter(Boolean);
    let last = new RequestError(404, "unknown shop");
    for (const shop of options) {
      try {
        return await lookup(shop);
      } catch (err) {
        if (!(err instanceof RequestError) || err.status !== 404) throw err;
        last = err;
      }
    }
    throw last;
  };
  const preparedBrands = new Set();

  return async function handlePriceChange(req, res) {
    // The key comes first: nothing else about the request is read or logged until it is valid.
    if (!hasValidPipelineKey(req, env)) {
      return res.status(401).json({ error: "Unauthorized: Invalid Pipeline Key" });
    }
    try {
      const change = readBody(req.body);
      const { brand, write } = await brandForShop(change.shopUrl, change.shopName);

      // Writes go to the pipeline connection: the route used for dashboard reads is a read replica.
      const password = write ? decrypt(write.password) : "";
      if (!write || !write.host || !write.user || !write.database || !password) {
        logger.error("[priceChange] no write connection for brand", { brand });
        throw new RequestError(503, "write connection unavailable");
      }
      const conn = connect({
        brandId: brand,
        host: write.host,
        port: Number(write.port || 3306),
        user: write.user,
        password,
        dbName: write.database,
      });
      const query = (sql, replacements) => conn.sequelize.query(sql, replacements ? { replacements } : {});

      const brandKey = `${write.host}|${write.database}`;
      if (!preparedBrands.has(brandKey)) {
        await query(CREATE_TABLE_SQL);
        const column = await query(
          `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'lwp_30d'`,
          [TABLE],
        );
        if (!Number(column?.[0]?.n)) await query(ADD_LWP_COLUMN_SQL);
        preparedBrands.add(brandKey);
      }

      const asOf = now();
      const received = dbTime(asOf);
      // A Flow retry resends the same change: the same variant and prices within a minute is stored once.
      const repeat = await query(
        `SELECT id FROM ${TABLE}
          WHERE variant_id = ? AND current_price = ? AND previous_price <=> ?
            AND received_at >= DATE_SUB(?, INTERVAL ${DUPLICATE_WINDOW_SECONDS} SECOND)
          LIMIT 1`,
        [change.variantId, change.currentPrice, change.previousPrice, received],
      );
      if (Array.isArray(repeat) && repeat.length) {
        return res.status(200).json({ success: true, duplicate: true });
      }

      // Lowest price in the last 30 days, counting this change. A variant with no rows yet takes its first
      // previous price from this request.
      const facts = await loadLwpFacts(query, change.variantId, windowStartFor(asOf));
      const lwp = lwp30d({
        incoming: change.currentPrice,
        ...facts,
        earliest: facts.earliest || { previous_price: change.previousPrice, received_at: received },
      });

      const result = await query(
        `INSERT INTO ${TABLE}
           (shop_name, shop_url, product_id, variant_id, product_name, variant_name, previous_price, current_price,
            lwp_30d, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [change.shopName, change.shopUrl, change.productId, change.variantId, change.productName, change.variantName,
          change.previousPrice, change.currentPrice, lwp, received],
      );
      logger.info("[priceChange] stored", { brand, productId: change.productId, variantId: change.variantId });
      return res.status(201).json({ success: true, id: result?.insertId ?? null });
    } catch (err) {
      if (err instanceof RequestError) return res.status(err.status).json({ error: err.error });
      logger.error("[priceChange] failed", { error: err?.message });
      return res.status(503).json({ error: "could not store price change" });
    }
  };
}

const isMissingTable = (err) => {
  const e = (err && (err.original || err.parent)) || err || {};
  return e.code === "ER_NO_SUCH_TABLE" || e.errno === 1146;
};

// GET /shopify/price-change?product_id=...&shop_name=...  -- open, read-only (no authentication, by design).
// Returns the product name and, per variant, the latest current and previous price recorded for it.
function createPriceChangeReader({
  env = process.env,
  http = axios,
  resolveRoute = resolveTenantRoute,
  connect = getTenantConnection,
  lwpOnly = false, // true: only the 30-day lowest price per variant (GET /shopify/price-change/lwp)
} = {}) {
  const brandForShop = createShopBrandResolver({ env, http });

  return async function handlePriceLookup(req, res) {
    try {
      const productId = parseId(req.query?.product_id);
      const shop = clean(typeof req.query?.shop_name === "string" ? req.query.shop_name : "", 255);
      if (!productId) throw new RequestError(400, "invalid product_id");
      if (!shop) throw new RequestError(400, "shop_name is required");

      const { brand } = await brandForShop(shop);
      const route = await resolveRoute(brand);
      if (!route || route.error) {
        if (route?.error === "not_found") throw new RequestError(404, "unknown shop");
        throw new RequestError(503, "tenant routing unavailable");
      }
      const conn = connect(route);

      let rows;
      try {
        // The newest change of every variant of the product.
        rows = await conn.sequelize.query(
          `SELECT c.variant_id, c.variant_name, c.product_name, c.previous_price, c.current_price, c.received_at
             FROM ${TABLE} c
             JOIN (SELECT variant_id, MAX(id) AS id FROM ${TABLE} WHERE product_id = ? GROUP BY variant_id) latest
               ON latest.id = c.id
            ORDER BY c.variant_id`,
          { replacements: [productId] },
        );
      } catch (err) {
        if (isMissingTable(err)) rows = []; // no change has been recorded for this brand yet
        else throw err;
      }
      if (!Array.isArray(rows) || rows.length === 0) throw new RequestError(404, "no price recorded for this product");

      const money = num;
      const newest = rows.reduce((a, b) => (String(b.received_at) > String(a.received_at) ? b : a));
      // Recomputed now, so a low older than 30 days drops out even when no new change has arrived.
      const windowStart = windowStartFor(new Date());
      const readQuery = (sql, replacements) => conn.sequelize.query(sql, { replacements });
      const variants = await Promise.all(rows.map(async (row) => {
        const lwp = lwp30d(await loadLwpFacts(readQuery, row.variant_id, windowStart));
        if (lwpOnly) return { variant_id: String(row.variant_id), variant_name: row.variant_name, lwp_30d: lwp };
        return {
          variant_id: String(row.variant_id),
          variant_name: row.variant_name,
          current_price: money(row.current_price),
          previous_price: money(row.previous_price),
          lwp_30d: lwp,
          updated_at: `${String(row.received_at).replace(" ", "T")}Z`,
        };
      }));
      return res.status(200).json({ product_id: productId, product_name: newest.product_name, variants });
    } catch (err) {
      if (err instanceof RequestError) return res.status(err.status).json({ error: err.error });
      logger.error("[priceChange] lookup failed", { error: err?.message });
      return res.status(503).json({ error: "could not read price" });
    }
  };
}

module.exports = {
  createPriceChangeController, createPriceChangeReader, hasValidPipelineKey, parseId, readBody, CREATE_TABLE_SQL, lwp30d,
};
