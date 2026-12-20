import { useEffect, useRef, useState } from "react";
import { Loader2, PlayCircle } from "lucide-react";
import AppLayout from "../components/AppLayout";
import AreaPicker from "../components/AreaPicker";
import { rectangleGeometry } from "../utils/geometry";
import GeospatialResults from "../components/GeospatialResults";
import RusleBreakdown from "../components/RusleBreakdown";
import { DataModeBadge } from "../components/Badges";
import { ErrorState } from "../components/States";
import { useRegion } from "../context/RegionContext";
import api from "../api/client";

function defaults() {
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 14);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 90);
  return { startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10), rainfallYear: new Date().getUTCFullYear() - 1 };
}
const INITIAL = defaults();

export default function Analysis() {
  const { regions, selectedRegionId, setSelectedRegionId, health } = useRegion();
  const [mode, setMode] = useState("LIVE");
  const [name, setName] = useState("Guwahati example area");
  const [geometry, setGeometry] = useState(() => rectangleGeometry([91.65, 26.1], [91.8, 26.2]));
  const [startDate, setStartDate] = useState(INITIAL.startDate);
  const [endDate, setEndDate] = useState(INITIAL.endDate);
  const [rainfallYear, setRainfallYear] = useState(INITIAL.rainfallYear);
  const [slopeLengthM, setSlopeLengthM] = useState(22.13);
  const [practiceFactor, setPracticeFactor] = useState(1);
  const [soilK, setSoilK] = useState("");
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const [failure, setFailure] = useState(null);
  const active = useRef(null);
  const provider = health?.geospatial;

  useEffect(() => () => active.current?.abort(), []);
  const inputKey = JSON.stringify([mode, name, geometry, startDate, endDate, rainfallYear, slopeLengthM, practiceFactor, soilK, selectedRegionId]);
  const result = outcome?.inputKey === inputKey ? outcome.data : null;
  const error = failure?.inputKey === inputKey ? failure.message : null;

  async function runAnalysis(event) {
    event.preventDefault();
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setRunning(true); setFailure(null); setOutcome(null);
    const live = mode === "LIVE";
    const body = live ? {
      name, geometry, startDate, endDate, rainfallYear: Number(rainfallYear),
      slopeLengthM: Number(slopeLengthM), practiceFactor: Number(practiceFactor),
      ...(soilK === "" ? {} : { soilK: Number(soilK) })
    } : { region: selectedRegionId, mode: "DEMO" };
    try {
      const { data } = await api.post(live ? "/analysis/geospatial" : "/analysis/run", body, { signal: controller.signal, timeout: 120000 });
      if (!controller.signal.aborted) setOutcome({ inputKey, data });
    } catch (err) {
      if (!controller.signal.aborted) setFailure({ inputKey, message: err.response?.data?.message || (err.code === "ECONNABORTED" ? "Analysis timed out. Try a smaller boundary or shorter vegetation period." : "Could not reach the analysis server. Check the connection and retry.") });
    } finally {
      if (!controller.signal.aborted) setRunning(false);
    }
  }

  return (
    <AppLayout>
      <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-6">
        <div className="space-y-2">
          <p className="eyebrow">Phase 1 · Geospatial intelligence</p>
          <h1 className="font-[var(--font-display)] text-2xl font-semibold">Understand the land you choose</h1>
          <p className="text-sm text-[var(--color-text-muted)]">Analyze satellite vegetation, rainfall, terrain and soil properties for your own boundary. Review the evidence behind each erosion estimate.</p>
        </div>
        <div className="flex flex-wrap gap-2" aria-label="Analysis data mode">
          <button type="button" disabled={running} aria-pressed={mode === "LIVE"} className={`geo-secondary ${mode === "LIVE" ? "font-bold ring-2 ring-[var(--color-green)]" : ""}`} onClick={() => setMode("LIVE")}>Real area analysis</button>
          <button type="button" disabled={running} aria-pressed={mode === "DEMO"} className={`geo-secondary ${mode === "DEMO" ? "font-bold ring-2 ring-[var(--color-amber)]" : ""}`} onClick={() => setMode("DEMO")}>Explore demo data</button>
        </div>
        {mode === "LIVE" && provider && <div className="geo-panel text-sm" role="status"><p className="font-semibold">{provider.configured ? "Earth Engine project configured" : "Earth Engine setup required"}</p><p className="mt-1 text-[var(--color-text-muted)]">{provider.message}</p></div>}
        <form onSubmit={runAnalysis} className="geo-panel space-y-5">
          <fieldset disabled={running} className="min-w-0 space-y-5">
            {mode === "LIVE" ? <>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="geo-label">Area name<input className="geo-input" value={name} onChange={event => setName(event.target.value)} maxLength={100} required /></label>
                <label className="geo-label">Optional example bounding box
                  <select className="geo-input" defaultValue="" onChange={event => {
                    const region = regions.find(r => r.id === event.target.value);
                    if (!region?.bbox) return;
                    const [[south, west], [north, east]] = region.bbox;
                    setGeometry(rectangleGeometry([west, south], [east, north]));
                    setName(`Example box near ${region.district || region.name}`);
                  }}>
                    <option value="">Choose an example or draw your own</option>
                    {regions.map(region => <option key={region.id} value={region.id}>{region.district || region.name}, {region.name}</option>)}
                  </select>
                </label>
              </div>
              <p className="text-xs text-[var(--color-text-faint)]">Examples reuse approximate demo bounding boxes for convenience. They are not verified district boundaries; inspect or replace the boundary before analysis.</p>
              <AreaPicker geometry={geometry} onChange={setGeometry} disabled={running} />
              <div className="grid gap-4 sm:grid-cols-3">
                <label className="geo-label">Vegetation start date<input className="geo-input" type="date" value={startDate} onChange={event => setStartDate(event.target.value)} min="2017-03-28" max={endDate} required /></label>
                <label className="geo-label">Vegetation end date (exclusive)<input className="geo-input" type="date" value={endDate} onChange={event => setEndDate(event.target.value)} min={startDate} max={new Date().toISOString().slice(0, 10)} required /></label>
                <label className="geo-label">Rainfall calendar year<input className="geo-input" type="number" value={rainfallYear} onChange={event => setRainfallYear(event.target.value)} min={1981} max={new Date().getUTCFullYear() - 1} step={1} required /></label>
              </div>
              <p className="text-xs text-[var(--color-text-faint)]">Choose 14–366 days for vegetation. Rainfall uses a separate complete year; if CHIRPS has not published all days, select an earlier year.</p>
              <details className="rounded-lg border border-[var(--color-border)] p-3">
                <summary className="cursor-pointer text-sm font-medium">RUSLE assumptions</summary>
                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  <label className="geo-label">Slope length (m)<input className="geo-input" type="number" min={1} max={300} step="any" value={slopeLengthM} onChange={event => setSlopeLengthM(event.target.value)} required /></label>
                  <label className="geo-label">Practice factor P<input className="geo-input" type="number" min={0.01} max={1} step="any" value={practiceFactor} onChange={event => setPracticeFactor(event.target.value)} required /></label>
                  <label className="geo-label">Optional metric soil K<input className="geo-input" type="number" min={0.001} max={0.1} step="any" placeholder="Automatic from SoilGrids" value={soilK} onChange={event => setSoilK(event.target.value)} /></label>
                </div>
                <p className="mt-3 text-xs text-[var(--color-text-muted)]">Defaults assume a 22.13 m slope length and P = 1 (no credited conservation). Leave K empty for modeled SoilGrids topsoil; a supplied K must use t·ha·h/(ha·MJ·mm). The rainfall erosivity relation is an Indian empirical proxy and requires local calibration.</p>
              </details>
            </> : <>
              <div className="flex items-center gap-3"><DataModeBadge mode="DEMO" /><p className="text-sm">Seeded observations for exploring the interface.</p></div>
              <label className="geo-label">Demo region<select className="geo-input" value={selectedRegionId} onChange={event => setSelectedRegionId(event.target.value)}>{regions.map(region => <option key={region.id} value={region.id}>{region.district || region.name}, {region.name}</option>)}</select></label>
            </>}
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={running || (mode === "LIVE" && !geometry)} className="flex items-center gap-2 rounded-lg bg-[var(--color-green)] px-5 py-3 text-sm font-semibold text-white disabled:opacity-60">
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}{running ? "Processing selected area…" : mode === "LIVE" ? "Analyze this area" : "Run demo analysis"}
            </button>
            {running && <button type="button" className="geo-secondary" onClick={() => { active.current?.abort(); setRunning(false); }}>Stop waiting</button>}
            {running && <p className="text-xs text-[var(--color-text-faint)]">Earth Engine may take up to 110 seconds. Results are cached for one hour. Stopping stops this browser request; server work may finish and be cached.</p>}
          </div>
        </form>
        {error && <div role="alert"><ErrorState message={error} /></div>}
        {result?.dataMode === "LIVE" && <GeospatialResults result={result} />}
        {result?.dataMode === "DEMO" && <section className="space-y-4"><div className="flex items-center gap-3"><h2 className="text-xl font-semibold">Demo: {result.region.district}, {result.region.name}</h2><DataModeBadge mode="DEMO" /></div><RusleBreakdown rusle={result.rusle} /><p className="text-sm text-[var(--color-text-muted)]">These seeded factors are for demonstration. Choose Real area analysis to process actual geospatial data.</p></section>}
      </div>
    </AppLayout>
  );
}
