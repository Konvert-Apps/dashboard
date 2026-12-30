const { BrandSnapshot, BrandSnapshotData } = require("../../shared/db/models/BrandSnapshot.mongo");

// Mongo access for brand snapshots. Every state change is a single atomic update so two
// concurrent requests can never both generate the same snapshot.

async function upsertQueued({ brandId, brandKey, snapshotType, onboardingJobId, periodDays }) {
  return BrandSnapshot.findOneAndUpdate(
    { brand_id: brandId, snapshot_type: snapshotType, onboarding_job_id: onboardingJobId },
    {
      $setOnInsert: {
        brand_key: brandKey,
        status: "QUEUED",
        period_days: periodDays,
        version: 1,
        attempt: 0,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
}

// Claim for generation: QUEUED / FAILED, or GENERATING whose lease has expired (crashed worker).
async function claim(id, leaseMs, now = new Date()) {
  return BrandSnapshot.findOneAndUpdate(
    {
      _id: id,
      $or: [
        { status: { $in: ["QUEUED", "FAILED"] } },
        { status: "GENERATING", lease_expires_at: { $lt: now } },
      ],
    },
    {
      $set: { status: "GENERATING", lease_expires_at: new Date(now.getTime() + leaseMs), error: null },
      $inc: { attempt: 1 },
    },
    { new: true },
  ).lean();
}

async function renewLease(id, leaseMs, now = new Date()) {
  await BrandSnapshot.updateOne(
    { _id: id, status: "GENERATING" },
    { $set: { lease_expires_at: new Date(now.getTime() + leaseMs) } },
  );
}

// Data first, then the status flip: a READY snapshot always has its data.
async function complete(id, brandId, meta, data, now = new Date()) {
  await BrandSnapshotData.updateOne(
    { snapshot_id: id },
    { $set: { brand_id: brandId, ...data } },
    { upsert: true },
  );
  await BrandSnapshot.updateOne(
    { _id: id },
    {
      $set: {
        status: "READY",
        generated_at: now,
        lease_expires_at: null,
        error: null,
        period_start: meta.period_start,
        period_end: meta.period_end,
        timezone: meta.timezone,
        data_cutoff: meta.data_cutoff,
      },
    },
  );
}

async function fail(id, message) {
  await BrandSnapshot.updateOne(
    { _id: id },
    { $set: { status: "FAILED", lease_expires_at: null, error: String(message || "").slice(0, 500) } },
  );
}

// The latest snapshot of the type for a brand: READY ones by generated_at, else the newest attempt.
async function findLatest(brandId, snapshotType) {
  const ready = await BrandSnapshot.findOne({ brand_id: brandId, snapshot_type: snapshotType, status: "READY" })
    .sort({ generated_at: -1 })
    .lean();
  if (ready) return ready;
  return BrandSnapshot.findOne({ brand_id: brandId, snapshot_type: snapshotType })
    .sort({ createdAt: -1 })
    .lean();
}

async function findData(snapshotId) {
  return BrandSnapshotData.findOne({ snapshot_id: snapshotId }).lean();
}

module.exports = { upsertQueued, claim, renewLease, complete, fail, findLatest, findData };
