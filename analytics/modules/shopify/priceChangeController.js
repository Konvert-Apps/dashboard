const { timingSafeEqual } = require("node:crypto");
const axios = require("axios");
const { LRUCache } = require("lru-cache");
const logger = require("../../shared/utils/logger");
const { resolveTenantRoute } = require("../../shared/db/tenantRouterClient");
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
    received_at DATETIME NOT NULL,
    PRIMARY KEY (id),
    KEY idx_variant_received (variant_id, received_at),
    KEY idx_product_received (product_id, received_at)
  )`;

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

function createPriceChangeController({
  env = process.env,
  http = axios,
  resolveRoute = resolveTenantRoute,
  connect = getTenantConnection,
  now = () => new Date(),
} = {}) {
  const brandByShop = new LRUCache({ max: 200, ttl: 300_000 });
  const preparedBrands = new Set();

  // The shop to look up: the myshopify name when we have it, else the store URL.
  async function brandForShop(shop) {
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
      brandByShop.set(shop, brand);
      return brand;
    } catch (err) {
      if (err instanceof RequestError) throw err;
      const status = err?.response?.status;
      if (status === 404) throw new RequestError(404, "unknown shop");
      if (status === 409) throw new RequestError(409, "shop maps to more than one brand");
      logger.error("[priceChange] brand lookup failed", { status, error: err?.message });
      throw new RequestError(503, "brand lookup unavailable");
    }
  }

  return async function handlePriceChange(req, res) {
    // The key comes first: nothing else about the request is read or logged until it is valid.
    if (!hasValidPipelineKey(req, env)) {
      return res.status(401).json({ error: "Unauthorized: Invalid Pipeline Key" });
    }
    try {
      const change = readBody(req.body);
      const brand = await brandForShop(change.shopName || change.shopUrl);

      const route = await resolveRoute(brand);
      if (!route || route.error) {
        if (route?.error === "not_found") throw new RequestError(404, "unknown shop");
        throw new RequestError(503, "tenant routing unavailable");
      }
      const conn = connect(route);
      const query = (sql, replacements) => conn.sequelize.query(sql, replacements ? { replacements } : {});

      const brandKey = `${route.host}|${route.dbName}`;
      if (!preparedBrands.has(brandKey)) {
        await query(CREATE_TABLE_SQL);
        preparedBrands.add(brandKey);
      }

      const received = now().toISOString().slice(0, 19).replace("T", " ");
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

      const result = await query(
        `INSERT INTO ${TABLE}
           (shop_name, shop_url, product_id, variant_id, product_name, variant_name, previous_price, current_price, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [change.shopName, change.shopUrl, change.productId, change.variantId, change.productName, change.variantName,
          change.previousPrice, change.currentPrice, received],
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

module.exports = { createPriceChangeController, hasValidPipelineKey, parseId, readBody, CREATE_TABLE_SQL };
