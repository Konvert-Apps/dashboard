const express = require("express");
const request = require("supertest");
const { createPriceChangeController, createPriceChangeReader, parseId } = require("../../../modules/shopify/priceChangeController");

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
      "demo-store", "https://demo-store.myshopify.com", "111", "222", "Face Wash", "100ml", 499, 449, "2026-12-30 10:00:00",
    ]);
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

  it("maps lookup failures to 404 / 409 / 503", async () => {
    const fail = (status) => Object.assign(new Error("x"), { response: { status } });
    await request(fixture({ lookup: fail(404) }).app).post("/price-change").set("x-pipeline-key", KEY).send(body).expect(404);
    await request(fixture({ lookup: fail(409) }).app).post("/price-change").set("x-pipeline-key", KEY).send(body).expect(409);
    await request(fixture({ lookup: fail(500) }).app).post("/price-change").set("x-pipeline-key", KEY).send(body).expect(503);
  });
});

describe("GET /price-change", () => {
  function reader(rows, { lookup = { data: { brand_id: "bbb" } } } = {}) {
    const query = jest.fn(async () => rows);
    const http = { post: jest.fn(async () => { if (lookup instanceof Error) throw lookup; return lookup; }) };
    const handler = createPriceChangeReader({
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
        { variant_id: "222", variant_name: "100ml", current_price: 449, previous_price: 499, updated_at: "2026-12-30T10:00:00Z" },
        { variant_id: "223", variant_name: "200ml", current_price: 799, previous_price: null, updated_at: "2026-12-29T09:00:00Z" },
      ],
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
