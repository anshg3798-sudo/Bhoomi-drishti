import { useEffect, useState, useCallback, useRef } from "react";
import api from "../api/client";

export function useAnalysis(regionId) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const active = useRef(null);
  const run = useCallback(async () => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    if (!regionId) { setLoading(false); return; }
    setLoading(true);
    setData(null);
    setError(null);
    try {
      const { data: res } = await api.post("/analysis/run", { region: regionId, mode: "DEMO" }, { signal: controller.signal });
      if (!controller.signal.aborted) setData(res);
    } catch (err) {
      if (!controller.signal.aborted) setError(err?.response?.data?.message || "Failed to run analysis. Please try again.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [regionId]);
  useEffect(() => { run(); return () => active.current?.abort(); }, [run]);
  return { data, loading, error, refetch: run };
}
