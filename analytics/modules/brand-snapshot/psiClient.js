const axios = require("axios");
const logger = require("../../shared/utils/logger");

const PSI_ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

// Same parameters as speed-audit-pipeline-ec2 (mobile, performance category).
// Returns { status: "ok", score } (0-100) or { status: "failed", reason }.
// Never throws and never logs the API key.
async function fetchPerformanceScore(url, { timeoutMs = 60000, attempts = 2, http = axios } = {}) {
  const apiKey = process.env.PAGESPEED_API_KEY;
  if (!apiKey) return { status: "failed", reason: "psi_key_missing" };

  let reason = "psi_error";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const res = await http.get(PSI_ENDPOINT, {
        params: { url, key: apiKey, strategy: "mobile", category: "PERFORMANCE" },
        timeout: timeoutMs,
      });
      const raw = res?.data?.lighthouseResult?.categories?.performance?.score;
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        reason = "psi_no_score";
      } else {
        return { status: "ok", score: Math.round(raw * 100) };
      }
    } catch (err) {
      const code = err?.response?.status;
      reason = code ? `psi_http_${code}` : "psi_unreachable";
    }
  }
  logger.warn("[brand-snapshot] psi failed", { url, reason });
  return { status: "failed", reason };
}

module.exports = { fetchPerformanceScore };
