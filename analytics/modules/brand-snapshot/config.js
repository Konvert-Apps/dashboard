function intEnv(name, fallback, min = 0) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value >= min ? value : fallback;
}

// Read at call time so tests and deploys can change them without a reload.
function getConfig() {
  return {
    periodDays: 30,
    utmTopLimit: 5,
    utmWeakestLimit: 5,
    utmMinSessions: intEnv("SNAPSHOT_UTM_MIN_SESSIONS", 50),
    productLimit: 10,
    pageLimit: 5,
    psiPageCount: 5,
    psiMinSuccess: intEnv("SNAPSHOT_PSI_MIN_SUCCESS", 3, 1),
    psiTimeoutMs: intEnv("SNAPSHOT_PSI_TIMEOUT_MS", 60000, 1000),
    psiAttempts: intEnv("SNAPSHOT_PSI_ATTEMPTS", 2, 1),
    staleMinutes: intEnv("SNAPSHOT_STALE_MINUTES", 15, 1),
  };
}

module.exports = { getConfig };
