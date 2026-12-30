jest.mock("../../../shared/db/models/BrandSnapshot.mongo", () => ({
  BrandSnapshot: {},
  BrandSnapshotData: {},
}));
jest.mock("../../../shared/db/mongo", () => ({ connectMongo: jest.fn(async () => {}) }));

const express = require("express");
const request = require("supertest");
const logger = require("../../../shared/utils/logger");
const { buildBrandSnapshotRouter } = require("../../../modules/brand-snapshot");

const KEY = "test-service-key";

function appWith(service) {
  const app = express();
  app.use(express.json());
  app.use("/", buildBrandSnapshotRouter({ service }));
  return app;
}

const post = (app, body, key = KEY) =>
  request(app).post("/internal/brand-snapshot/generate").set("x-snapshot-service-key", key).send(body);

describe("POST /internal/brand-snapshot/generate", () => {
  beforeEach(() => {
    process.env.SNAPSHOT_SERVICE_KEY = KEY;
  });
  afterEach(() => {
    delete process.env.SNAPSHOT_SERVICE_KEY;
    jest.restoreAllMocks();
  });

  test("routes by brand_name (the tenant routing key), not the numeric brand_id", async () => {
    const service = { generate: jest.fn(async () => ({ status: "READY" })) };
    const res = await post(appWith(service), {
      brand_id: 21,
      brand_name: "TEST STORE GODS",
      onboarding_job_id: "job1",
    });
    expect(res.status).toBe(200);
    expect(service.generate).toHaveBeenCalledWith(
      expect.objectContaining({ brandKey: "TEST STORE GODS", onboardingJobId: "job1" }),
    );
  });

  test("400 when brand_name is missing (a numeric id alone cannot be routed)", async () => {
    const service = { generate: jest.fn() };
    const res = await post(appWith(service), { brand_id: 21, onboarding_job_id: "job1" });
    expect(res.status).toBe(400);
    expect(service.generate).not.toHaveBeenCalled();
  });

  test("a failure returns a safe 500 AND is logged for operators", async () => {
    const errSpy = jest.spyOn(logger, "error").mockImplementation(() => {});
    const err = Object.assign(new Error("tenant route unavailable: not_found"), { code: "route_unavailable" });
    const service = { generate: jest.fn(async () => { throw err; }) };
    const res = await post(appWith(service), { brand_id: 21, brand_name: "gods", onboarding_job_id: "job1" });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ status: "FAILED", error: "generation failed" });
    expect(JSON.stringify(res.body)).not.toMatch(/tenant route/);
    expect(errSpy).toHaveBeenCalledWith(
      "[brand-snapshot] generate request failed",
      expect.objectContaining({ brand: "GODS", code: "route_unavailable" }),
    );
  });

  test("202 while another request holds the snapshot", async () => {
    const service = { generate: jest.fn(async () => ({ status: "GENERATING" })) };
    const res = await post(appWith(service), { brand_name: "gods", onboarding_job_id: "job1" });
    expect(res.status).toBe(202);
  });

  test("401 with a wrong key", async () => {
    const res = await post(appWith({ generate: jest.fn() }), { brand_name: "gods", onboarding_job_id: "j" }, "nope");
    expect(res.status).toBe(401);
  });
});
