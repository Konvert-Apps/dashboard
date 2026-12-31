const express = require("express");
const request = require("supertest");
const { createPriceChangeController, createPriceChangeReader, parseId, lwp30d } = require("../../../modules/shopify/priceChangeController");

const KEY = "pipeline-secret";
const body = {
  shop_name: "demo-store",
  shop_url: "https://demo-store.myshopify.com",
  product_id: "gid://shopify/Product/111",
  variant_id: 222,
  product_name: "Face Wash",
  variant_name: "100ml",
  previous_price: "499.00",
  current_price: "449.00",
};

function fixture({ lookup = { data: { brand_id: "bbb", write: { host: "writer", port: 3306, user: "pipe", password: "enc", database: "BBB" } } }, existing = [] } = {}) {
  const calls = [];
  const query = jest.fn(async (sql, options) => {
    calls.push({ sql, replacements: options?.replacements });
    if (sql.includes("SELECT id")) return existing;
    if (sql.includes("INSERT INTO")) return { insertId: 7 };
    return [];
  });
  const http = { post: jest.fn(async () => { if (lookup instanceof Error) throw lookup; return lookup; }) };
  const decrypt = jest.fn((value) => `plain-${value}`);
  const connect = jest.fn(() => ({ sequelize: { query } }));
  const handler = createPriceChangeController({
    env: { X_PIPELINE_KEY: KEY, TENANT_ROUTER_URL: "http://router" },
    http, decrypt, connect, now: () => new Date("2026-12-30T10:00:00Z"),
  });
  const app = express();
  app.use(express.json());
  app.post("/price-change", handler);
  return { app, calls, http, decrypt, connect };
}

describe("POST /price-change", () => {
  it("rejects a missing or wrong key before doing anything else", async () => {
    const f = fixture();
    await request(f.app).post("/price-change").send(body).expect(401);
    await request(f.app).post("/price-change").set("x-pipeline-key", "nope").send(body).expect(401);
    expect(f.http.post).not.toHaveBeenCalled();
    expect(f.connect).not.toHaveBeenCalled();
  });

  it("rejects invalid payloads", async () => {
    const f = fixture();
    const send = (extra) => request(f.app).post("/price-change").set("x-pipeline-key", KEY).send({ ...body, ...extra });
    await send({ shop_name: undefined, shop_url: undefined }).expect(400);
    await send({ product_id: "abc" }).expect(400);
    await send({ variant_id: null }).expect(400);
    await send({ current_price: "-5" }).expect(400);
    await send({ current_price: "free" }).expect(400);
    await send({ previous_price: "x" }).expect(400);
  });

  it("stores a change, creating the table first and reading Shopify ids", async () => {
    const f = fixture();
    const res = await request(f.app).post("/price-change").set("x-pipeline-key", KEY).send(body).expect(201);
    expect(res.body).toEqual({ success: true, id: 7 });
    expect(f.connect).toHaveBeenCalledWith({ brandId: "BBB", host: "writer", port: 3306, user: "pipe", password: "plain-enc", dbName: "BBB" });
    expect(f.calls[0].sql).toContain("CREATE TABLE IF NOT EXISTS shopify_price_changes");
    const insert = f.calls.find((c) => c.sql.includes("INSERT INTO"));
    expect(insert.replacements).toEqual([
      "demo-store", "https://demo-store.myshopify.com", "111", "222", "Face Wash", "100ml", 499, 449, 449, "2026-12-30 10:00:00",
    ]);
    // A table made before lwp_30d existed gets the column added.
    expect(f.calls.some((c) => c.sql.includes("ADD COLUMN lwp_30d"))).toBe(true);
  });

  it("stores the lowest price of the last 30 days, not just the new price", async () => {
    const facts = { low: "420.00", before: "450.00", first: { previous_price: "500.00", received_at: "2020-01-01 00:00:00" } };
    const calls = [];
    const query = jest.fn(async (sql, options) => {
      calls.push({ sql, replacements: options?.replacements });
      if (sql.includes("SELECT id")) return [];
      if (sql.includes("MIN(current_price)")) return [{ low: facts.low }];
      if (sql.includes("received_at <")) return [{ current_price: facts.before }];
      if (sql.includes("ORDER BY received_at ASC")) return [facts.first];
      if (sql.includes("COUNT(*)")) return [{ n: 1 }];
      if (sql.includes("INSERT INTO")) return { insertId: 8 };
      return [];
    });
    const handler = createPriceChangeController({
      env: { X_PIPELINE_KEY: KEY, TENANT_ROUTER_URL: "http://router" },
      http: { post: async () => ({ data: { brand_id: "bbb", write: { host: "w", user: "u", password: "p", database: "BBB" } } }) },
      decrypt: (v) => v, connect: () => ({ sequelize: { query } }), now: () => new Date("2026-12-30T10:00:00Z"),
    });
    const app = express();
    app.use(express.json());
    app.post("/price-change", handler);
    // price goes up 450 -> 520; the 420 inside the window is still the lowest
    await request(app).post("/price-change").set("x-pipeline-key", KEY).send({ ...body, previous_price: "450", current_price: "520" }).expect(201);
    const windowQuery = calls.find((c) => c.sql.includes("MIN(current_price)"));
    expect(windowQuery.replacements).toEqual(["222", "2026-11-30 10:00:00"]);
    const insert = calls.find((c) => c.sql.includes("INSERT INTO"));
    expect(insert.replacements[8]).toBe(420);
    expect(calls.some((c) => c.sql.includes("ADD COLUMN"))).toBe(false); // column already there
  });

  it("accepts a first price (no previous price)", async () => {
    const f = fixture();
    await request(f.app).post("/price-change").set("x-pipeline-key", KEY).send({ ...body, previous_price: null }).expect(201);
    expect(f.calls.find((c) => c.sql.includes("INSERT INTO")).replacements[6]).toBeNull();
  });

  it("stores a repeated change once", async () => {
    const f = fixture({ existing: [{ id: 3 }] });
    const res = await request(f.app).post("/price-change").set("x-pipeline-key", KEY).send(body).expect(200);
    expect(res.body).toEqual({ success: true, duplicate: true });
    expect(f.calls.some((c) => c.sql.includes("INSERT INTO"))).toBe(false);
  });

  it("looks the shop up by its myshopify domain when shop_name is a display name", async () => {
    const f = fixture();
    await request(f.app).post("/price-change").set("x-pipeline-key", KEY)
      .send({ ...body, shop_name: "Demo Store India", shop_url: "demo-store.myshopify.com" }).expect(201);
    expect(f.http.post.mock.calls[0][1]).toEqual({ shop: "demo-store.myshopify.com" });
  });

  it("falls back to shop_name when the domain is not known", async () => {
    const f = fixture();
    f.http.post.mockImplementationOnce(async () => { throw Object.assign(new Error("x"), { response: { status: 404 } }); });
    await request(f.app).post("/price-change").set("x-pipeline-key", KEY).send(body).expect(201);
    expect(f.http.post.mock.calls.map((c) => c[1].shop)).toEqual(["https://demo-store.myshopify.com", "demo-store"]);
  });

  it("maps lookup failures to 404 / 409 / 503", async () => {
    const fail = (status) => Object.assign(new Error("x"), { response: { status } });
    await request(fixture({ lookup: fail(404) }).app).post("/price-change").set("x-pipeline-key", KEY).send(body).expect(404);
    await request(fixture({ lookup: fail(409) }).app).post("/price-change").set("x-pipeline-key", KEY).send(body).expect(409);
    await request(fixture({ lookup: fail(500) }).app).post("/price-change").set("x-pipeline-key", KEY).send(body).expect(503);
  });
});

describe("GET /price-change", () => {
  function reader(rows, { lookup = { data: { brand_id: "bbb" } }, lwpOnly = false } = {}) {
    // Facts for lwp_30d per variant: 222 has recorded nothing else, 223 held 700 when the window opened.
    const query = jest.fn(async (sql, options) => {
      const variant = options?.replacements?.[0];
      if (sql.includes("MIN(current_price)")) return [{ low: variant === "222" ? "449.00" : "799.00" }];
      if (sql.includes("received_at <")) return variant === "223" ? [{ current_price: "700.00" }] : [];
      if (sql.includes("ORDER BY received_at ASC")) return [];
      return rows;
    });
    const http = { post: jest.fn(async () => { if (lookup instanceof Error) throw lookup; return lookup; }) };
    const handler = createPriceChangeReader({
      lwpOnly,
      env: { X_PIPELINE_KEY: KEY, TENANT_ROUTER_URL: "http://router" }, http,
      resolveRoute: async () => ({ host: "db", dbName: "BBB" }),
      connect: () => ({ sequelize: { query } }),
    });
    const app = express();
    app.get("/price-change", handler);
    return { app, query };
  }

  it("needs no key and returns the latest prices per variant", async () => {
    const f = reader([
      { variant_id: "222", variant_name: "100ml", product_name: "Face Wash", previous_price: "499.00", current_price: "449.00", received_at: "2026-12-30 10:00:00" },
      { variant_id: "223", variant_name: "200ml", product_name: "Face Wash", previous_price: null, current_price: "799.00", received_at: "2026-12-29 09:00:00" },
    ]);
    const res = await request(f.app).get("/price-change").query({ product_id: "111", shop_name: "demo-store" }).expect(200);
    expect(f.query.mock.calls[0][1].replacements).toEqual(["111"]);
    expect(res.body).toEqual({
      product_id: "111",
      product_name: "Face Wash",
      variants: [
        { variant_id: "222", variant_name: "100ml", current_price: 449, previous_price: 499, lwp_30d: 449, updated_at: "2026-12-30T10:00:00Z" },
        { variant_id: "223", variant_name: "200ml", current_price: 799, previous_price: null, lwp_30d: 700, updated_at: "2026-12-29T09:00:00Z" },
      ],
    });
  });

  it("the lwp endpoint returns only the 30-day lowest price per variant", async () => {
    const f = reader([
      { variant_id: "222", variant_name: "100ml", product_name: "Face Wash", previous_price: "499.00", current_price: "449.00", received_at: "2026-12-30 10:00:00" },
    ], { lwpOnly: true });
    const res = await request(f.app).get("/price-change").query({ product_id: "111", shop_name: "demo-store" }).expect(200);
    expect(res.body).toEqual({
      product_id: "111",
      product_name: "Face Wash",
      variants: [{ variant_id: "222", variant_name: "100ml", lwp_30d: 449 }],
    });
  });

  it("validates the parameters and reports unknown products and shops", async () => {
    const f = reader([]);
    await request(f.app).get("/price-change").query({ shop_name: "demo-store" }).expect(400);
    await request(f.app).get("/price-change").query({ product_id: "x", shop_name: "demo-store" }).expect(400);
    await request(f.app).get("/price-change").query({ product_id: "111" }).expect(400);
    await request(f.app).get("/price-change").query({ product_id: "111", shop_name: "demo-store" }).expect(404);
    const missing = Object.assign(new Error("x"), { response: { status: 404 } });
    await request(reader([], { lookup: missing }).app).get("/price-change").query({ product_id: "111", shop_name: "nope" }).expect(404);
  });
});

describe("lwp30d", () => {
  const windowStart = "2026-12-01 00:00:00";
  const inside = "2026-12-10 00:00:00";
  const outside = "2026-10-01 00:00:00";

  it("first ever change: the lower of the new price and the price it replaced", () => {
    expect(lwp30d({ incoming: 449, earliest: { previous_price: "499.00", received_at: inside }, windowStart })).toBe(449);
    expect(lwp30d({ incoming: 520, earliest: { previous_price: "450.00", received_at: inside }, windowStart })).toBe(450);
  });

  it("keeps the earlier low after a price increase", () => {
    expect(lwp30d({ incoming: 520, windowMin: "450.00", earliest: { previous_price: "500", received_at: inside }, windowStart })).toBe(450);
  });

  it("ignores a low older than the window but counts the price in effect when it opened", () => {
    // 400 was 40 days ago and was replaced by 450 before the window; 450 is what the window opens with.
    expect(lwp30d({ incoming: 520, atStart: "450.00", earliest: { previous_price: "9999", received_at: outside }, windowStart })).toBe(450);
  });

  it("ignores a null previous price and handles no data", () => {
    expect(lwp30d({ incoming: 300, earliest: { previous_price: null, received_at: inside }, windowStart })).toBe(300);
    expect(lwp30d({ windowStart })).toBeNull();
  });
});

describe("parseId", () => {
  it("reads numbers, strings and Shopify GIDs", () => {
    expect(parseId(123)).toBe("123");
    expect(parseId("123")).toBe("123");
    expect(parseId("gid://shopify/ProductVariant/456")).toBe("456");
    expect(parseId("gid://shopify/Product/abc")).toBeNull();
    expect(parseId("0")).toBeNull();
    expect(parseId(null)).toBeNull();
  });
});
