const express = require("express");
const request = require("supertest");
const { createPriceChangeController, parseId } = require("../../../modules/shopify/priceChangeController");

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

function fixture({ lookup = { data: { brand_id: "bbb" } }, existing = [] } = {}) {
  const calls = [];
  const query = jest.fn(async (sql, options) => {
    calls.push({ sql, replacements: options?.replacements });
    if (sql.includes("SELECT id")) return existing;
    if (sql.includes("INSERT INTO")) return { insertId: 7 };
    return [];
  });
  const http = { post: jest.fn(async () => { if (lookup instanceof Error) throw lookup; return lookup; }) };
  const resolveRoute = jest.fn(async () => ({ host: "db", dbName: "BBB" }));
  const connect = jest.fn(() => ({ sequelize: { query } }));
  const handler = createPriceChangeController({
    env: { X_PIPELINE_KEY: KEY, TENANT_ROUTER_URL: "http://router" },
    http, resolveRoute, connect, now: () => new Date("2026-12-30T10:00:00Z"),
  });
  const app = express();
  app.use(express.json());
  app.post("/price-change", handler);
  return { app, calls, http, resolveRoute, connect };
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
    expect(f.resolveRoute).toHaveBeenCalledWith("BBB");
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
