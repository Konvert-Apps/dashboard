const crypto = require("crypto");
const express = require("express");
const { requirePermission } = require("../../shared/middleware/identityEdge");
const { brandContext } = require("../../shared/middleware/brandContext");
const { resolveTenantRoute } = require("../../shared/db/tenantRouterClient");
const { getTenantConnection } = require("../../shared/db/tenantConnection");
const { connectMongo } = require("../../shared/db/mongo");
const { buildMetricsSnapshotService } = require("../../services/metricsSnapshotService");
const { storeBaseUrl } = require("../../shared/utils/storeUrl");
const logger = require("../../shared/utils/logger");
const repository = require("./repository");
const queries = require("./queries");
const psi = require("./psiClient");
const { buildService } = require("./service");

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Service-to-service guard: header key compared in constant time. 503 when unset so a
// missing deploy variable can never turn the endpoint into an open one.
function requireSnapshotServiceKey(req, res, next) {
  const expected = process.env.SNAPSHOT_SERVICE_KEY;
  if (!expected) return res.status(503).json({ error: "Snapshot service not configured" });
  if (!safeEqual(req.headers["x-snapshot-service-key"], expected)) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  return next();
}

function buildBrandSnapshotRouter(overrides = {}) {
  const service =
    overrides.service ||
    buildService({
      repository,
      queries,
      psi,
      metricsService: buildMetricsSnapshotService({}),
      resolveRoute: resolveTenantRoute,
      getConnection: getTenantConnection,
      storeBaseUrl,
    });
  const router = express.Router();

  // Public: the logged-in brand's snapshot. The brand comes from brandContext (session), never the body.
  router.get(
    "/brand-snapshot",
    requirePermission("overall_snapshot"),
    brandContext,
    async (req, res) => {
      try {
        await connectMongo();
        const out = await service.getForBrand(req.brandKey, "initial");
        return res.status(out.httpStatus).json(out.body);
      } catch (err) {
        logger.error("[brand-snapshot] read failed", { brand: req.brandKey, err: err.message });
        return res.status(500).json({ error: "Could not load the brand snapshot" });
      }
    },
  );

  // Internal: called by deployment-service. 200 READY, 202 GENERATING, 5xx = retry.
  router.post("/internal/brand-snapshot/generate", requireSnapshotServiceKey, async (req, res) => {
    // brand_name is the routing key (tenant brand_id = upper-cased brand name). The numeric
    // brand_id from onboarding is only informational and is not used for lookups.
    const { brand_id, brand_name, snapshot_type, onboarding_job_id, period_days } = req.body || {};
    const brandKey = String(brand_name || "").trim();
    if (!brandKey || !onboarding_job_id) {
      return res.status(400).json({ error: "brand_name and onboarding_job_id are required" });
    }
    try {
      await connectMongo();
      const out = await service.generate({
        brandKey,
        snapshotType: snapshot_type || "initial",
        onboardingJobId: String(onboarding_job_id),
        periodDays: period_days,
      });
      return res.status(out.status === "READY" ? 200 : 202).json({ status: out.status });
    } catch (err) {
      // Never send internal detail to the caller, but always leave a trace for operators.
      logger.error("[brand-snapshot] generate request failed", {
        brand: brandKey.toUpperCase(),
        brand_num: brand_id,
        code: err.code,
        err: err.message,
      });
      return res.status(500).json({ status: "FAILED", error: "generation failed" });
    }
  });

  return router;
}

module.exports = { buildBrandSnapshotRouter, requireSnapshotServiceKey };
