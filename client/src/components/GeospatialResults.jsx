import { DataModeBadge } from "./Badges";
import RusleBreakdown from "./RusleBreakdown";

const format = (value, digits = 2) => Number(value).toLocaleString(undefined, { maximumFractionDigits: digits });

export default function GeospatialResults({ result }) {
  const { observations: data, quality, period } = result;
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = "bhoomi-drishti-analysis.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="space-y-5" aria-label="Geospatial results">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold">{result.name}</h2>
        <DataModeBadge mode={result.dataMode} />
        <span className="text-xs text-[var(--color-text-faint)]">{result.cache.hit ? "Cached result" : "Computed from Earth Engine"}</span>
        <button type="button" onClick={download} className="geo-secondary sm:ml-auto">Download analysis JSON</button>
      </div>
      <p className="text-sm text-[var(--color-text-muted)]">Vegetation: {period.startDate} to {period.endDateExclusive} (end exclusive) · Rainfall: full calendar year {period.rainfallYear}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Vegetation index", format(data.ndvi, 3), "NDVI · median composite"],
          ["Annual rainfall", format(data.annualRainfallMm), "mm · CHIRPS"],
          ["Mean elevation", format(data.elevationM), "m · SRTM"],
          ["Mean slope", format(data.slopeDegrees), "degrees · SRTM"]
        ].map(([label, value, unit]) => <div key={label} className="geo-panel"><p className="text-xs text-[var(--color-text-faint)]">{label}</p><p className="mt-2 text-2xl font-semibold">{value}</p><p className="mt-1 text-xs text-[var(--color-text-muted)]">{unit}</p></div>)}
      </div>
      <div className="geo-panel space-y-2">
        <h3 className="font-semibold">Coverage and data quality</h3>
        <p className="text-sm">{format(quality.commonCoveragePercent, 1)}% usable common land coverage · {format(quality.validLandAreaKm2)} of {format(quality.areaKm2)} km²</p>
        <p className="text-sm">{quality.sentinelSceneCount} intersecting Sentinel-2 scenes · {quality.rainfallDayCount} daily rainfall images · {format(quality.ndviCoveragePercent, 1)}% NDVI coverage</p>
        <p className="text-xs text-[var(--color-text-muted)]">{quality.aggregation}</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3"><RusleBreakdown rusle={{ ...result.rusle, factors: Object.fromEntries(Object.entries(result.rusle.factors).map(([key, value]) => [key, Number(value.toPrecision(5))])) }} /><p className="text-xs text-[var(--color-text-muted)]">{result.rusle.aggregation}. Calculation uses unrounded factors.</p></div>
        <div className="geo-panel">
          <h3 className="font-semibold">How these factors were derived</h3>
          <dl className="mt-3 space-y-4 text-sm">{Object.entries(result.rusle.factorMethods).map(([key, method]) => <div key={key}><dt className="font-semibold">{key}</dt><dd className="mt-1 text-[var(--color-text-muted)]">{method}</dd></div>)}</dl>
        </div>
      </div>
      <div className="geo-panel border-[var(--color-amber)]/50">
        <h3 className="font-semibold">Assumptions and limits</h3>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-[var(--color-text-muted)]">{result.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
      </div>
      <div className="geo-panel">
        <h3 className="font-semibold">Data provenance</h3>
        <ul className="mt-3 space-y-3 text-sm">{result.sources.map(source => <li key={source.id}><a className="underline" href={source.url} target="_blank" rel="noreferrer">{source.name}</a><p className="mt-1 text-xs text-[var(--color-text-faint)]">{source.id} · {source.resolution}</p></li>)}</ul>
        <p className="mt-4 text-xs text-[var(--color-text-faint)]">Computed {new Date(result.computedAt).toLocaleString()} · Method {result.methodVersion}</p>
      </div>
    </section>
  );
}
