const { mongoose } = require("../mongo");

// Brand Snapshot: a baseline picture of a brand, generated once after onboarding.
// `brand_snapshots` holds the metadata / lifecycle; `brand_snapshot_data` holds the
// payload (one document per snapshot) so status checks never load the big document.

const STATUSES = ["QUEUED", "GENERATING", "READY", "FAILED"];

const brandSnapshotSchema = new mongoose.Schema(
  {
    brand_id: { type: String, required: true, index: false },
    brand_key: { type: String, required: true },
    snapshot_type: { type: String, required: true, default: "initial" },
    onboarding_job_id: { type: String, required: true },
    status: { type: String, enum: STATUSES, required: true, default: "QUEUED" },
    period_days: { type: Number, default: 30 },
    period_start: { type: String, default: null },
    period_end: { type: String, default: null },
    timezone: { type: String, default: null },
    data_cutoff: { type: Object, default: null },
    version: { type: Number, default: 1 },
    attempt: { type: Number, default: 0 },
    lease_expires_at: { type: Date, default: null },
    generated_at: { type: Date, default: null },
    // Internal only: never returned by the public API.
    error: { type: String, default: null },
  },
  { collection: "brand_snapshots", timestamps: true },
);

brandSnapshotSchema.index({ brand_id: 1, snapshot_type: 1, generated_at: -1 });
brandSnapshotSchema.index(
  { brand_id: 1, snapshot_type: 1, onboarding_job_id: 1 },
  { unique: true },
);
brandSnapshotSchema.index({ status: 1, lease_expires_at: 1 });

const brandSnapshotDataSchema = new mongoose.Schema(
  {
    snapshot_id: { type: mongoose.Schema.Types.ObjectId, required: true },
    brand_id: { type: String, required: true },
    kpis: { type: Object, default: null },
    funnel: { type: Object, default: null },
    utm: { type: Object, default: null },
    products: { type: Array, default: [] },
    pages: { type: Array, default: [] },
    store_performance: { type: Object, default: null },
  },
  { collection: "brand_snapshot_data", timestamps: true, minimize: false },
);

brandSnapshotDataSchema.index({ snapshot_id: 1 }, { unique: true });
brandSnapshotDataSchema.index({ brand_id: 1 });

const BrandSnapshot =
  mongoose.models.BrandSnapshot || mongoose.model("BrandSnapshot", brandSnapshotSchema);
const BrandSnapshotData =
  mongoose.models.BrandSnapshotData ||
  mongoose.model("BrandSnapshotData", brandSnapshotDataSchema);

module.exports = { BrandSnapshot, BrandSnapshotData, STATUSES };
