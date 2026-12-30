import { useCallback, useEffect, useRef, useState } from "react";
import { doGet } from "../../lib/api.js";
import { normalizeSnapshotResponse, pollDelayMs, shouldPoll } from "./brandSnapshotModel.js";

// One GET /brand-snapshot per brand. Polls (every few seconds) only while QUEUED / GENERATING,
// stops on READY / FAILED / error, a capped number of times, and on unmount or brand change.
export default function useBrandSnapshot(brandKey) {
  const [result, setResult] = useState({ state: "loading" });
  const [timedOut, setTimedOut] = useState(false);
  const [nonce, setNonce] = useState(0);
  const timer = useRef(null);

  useEffect(() => {
    if (!brandKey) return undefined;
    const controller = new AbortController();
    let attempt = 0;
    let cancelled = false;
    setResult({ state: "loading" });
    setTimedOut(false);

    const run = async () => {
      const res = await doGet("/brand-snapshot", { brand_key: brandKey }, { signal: controller.signal });
      if (cancelled || res?.aborted) return;
      const next = normalizeSnapshotResponse(res);
      setResult(next);
      if (!shouldPoll(next.state)) return;
      attempt += 1;
      const delay = pollDelayMs(attempt);
      if (delay === null) {
        setTimedOut(true);
        return;
      }
      timer.current = setTimeout(run, delay);
    };
    run();

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer.current);
    };
  }, [brandKey, nonce]);

  const refetch = useCallback(() => setNonce((n) => n + 1), []);
  return { ...result, timedOut, refetch };
}
