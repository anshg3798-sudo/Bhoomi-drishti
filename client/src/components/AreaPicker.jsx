import { useEffect, useState } from "react";
import { MapContainer, TileLayer, Polygon, Polyline, CircleMarker, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";

import { rectangleGeometry } from "../utils/geometry";

function MapClicks({ onPoint }) {
  useMapEvents({ click: event => onPoint([event.latlng.lng, event.latlng.lat]) });
  return null;
}
function FitArea({ geometry }) {
  const map = useMap();
  useEffect(() => {
    const points = geometry?.coordinates?.[0];
    if (points?.length) map.fitBounds(points.map(([lng, lat]) => [lat, lng]), { padding: [30, 30], maxZoom: 13, animate: false });
  }, [geometry, map]);
  return null;
}

export default function AreaPicker({ geometry, onChange, disabled }) {
  const [tool, setTool] = useState(null);
  const [points, setPoints] = useState([]);
  const [text, setText] = useState("");
  const [error, setError] = useState(null);
  const [tileError, setTileError] = useState(false);
  const selected = geometry?.coordinates?.[0]?.map(([lng, lat]) => [lat, lng]) || [];
  const draft = points.map(([lng, lat]) => [lat, lng]);

  function start(mode) { setPoints([]); setTool(mode); setError(null); }
  function point(coordinate) {
    if (!tool || disabled) return;
    if (points.length >= 200) { setError("Maximum 200 vertices. Finish or redraw the boundary."); return; }
    const next = [...points, coordinate];
    setPoints(next);
    if (tool === "rectangle" && next.length === 2) {
      onChange(rectangleGeometry(...next));
      setTool(null); setPoints([]);
    }
  }
  function finish() {
    onChange({ type: "Polygon", coordinates: [[...points, points[0]]] });
    setTool(null); setPoints([]);
  }
  function importGeometry(value) {
    try {
      if (value.length > 100000) throw new Error("GeoJSON must be smaller than 100 KB.");
      let input = JSON.parse(value);
      if (input.type === "FeatureCollection") {
        if (input.features?.length !== 1) throw new Error("Choose a GeoJSON containing exactly one Polygon feature.");
        input = input.features[0];
      }
      const polygon = input.type === "Feature" ? input.geometry : input;
      if (polygon?.type !== "Polygon" || polygon.coordinates?.length !== 1) throw new Error("Use a Polygon with one outer ring, without holes.");
      const ring = polygon.coordinates[0];
      if (!Array.isArray(ring) || ring.length < 4 || ring.length > 201 || ring.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite) || Math.abs(p[0]) > 180 || Math.abs(p[1]) > 50)) {
        throw new Error("Use 3–200 vertices as [longitude, latitude], within 50°S–50°N.");
      }
      if (ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1]) throw new Error("Close the Polygon ring by repeating the first coordinate.");
      onChange({ type: "Polygon", coordinates: [ring] }); setTool(null); setPoints([]); setError(null);
    } catch (err) { setError(err.message || "Invalid GeoJSON."); }
  }
  return (
    <section className="space-y-3" aria-label="Area of interest">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="geo-secondary" disabled={disabled} onClick={() => start("rectangle")}>Draw rectangle</button>
        <button type="button" className="geo-secondary" disabled={disabled} onClick={() => start("polygon")}>Draw polygon</button>
        {tool === "polygon" && <button type="button" className="geo-secondary" disabled={disabled || points.length < 3} onClick={finish}>Finish boundary ({points.length} points)</button>}
        {tool && <button type="button" className="geo-secondary" disabled={disabled} onClick={() => { setTool(null); setPoints([]); }}>Cancel drawing</button>}
      </div>
      <p className="text-xs text-[var(--color-text-muted)]" aria-live="polite">
        {tool === "rectangle" ? `Click ${points.length ? "the opposite corner" : "the first corner"} on the map.` : tool === "polygon" ? "Click each boundary vertex, then choose Finish boundary." : "Pan and zoom to your land, then draw its boundary or import GeoJSON below."}
      </p>
      <div className="relative z-0 h-[340px] overflow-hidden rounded-xl border border-[var(--color-border)]">
        <MapContainer center={[26.15, 91.73]} zoom={11} className="h-full w-full" scrollWheelZoom zoomAnimation={false}>
          <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" eventHandlers={{ tileerror: () => setTileError(true), tileload: () => setTileError(false) }} />
          <FitArea geometry={geometry} />
          <MapClicks onPoint={point} />
          {selected.length > 0 && <Polygon positions={selected} pathOptions={{ color: "#3f6b32", fillOpacity: 0.15 }} />}
          {draft.length > 1 && <Polyline positions={draft} pathOptions={{ color: "#93691b", dashArray: "5 5" }} />}
          {draft.map((p, i) => <CircleMarker key={i} center={p} radius={4} pathOptions={{ color: "#93691b" }} />)}
        </MapContainer>
      </div>
      {tileError && <p role="status" className="text-xs text-[var(--color-text-muted)]">The base map could not load. Check your connection or import a GeoJSON boundary to continue.</p>}
      <p className="text-xs text-[var(--color-text-faint)]">Land areas of 0.1–10,000 km² · 3–200 vertices · 50°S–50°N · one simple Polygon</p>
      <details className="rounded-lg border border-[var(--color-border)] p-3 text-sm">
        <summary className="cursor-pointer">Import or paste a GeoJSON boundary</summary>
        <div className="mt-3 space-y-3">
          <label className="block text-xs">GeoJSON file
            <input type="file" accept=".json,.geojson,application/json,application/geo+json" disabled={disabled} className="mt-2 block max-w-full" onChange={async event => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (file.size > 100000) { setError("GeoJSON must be smaller than 100 KB."); return; }
              try { const value = await file.text(); setText(value); importGeometry(value); } catch { setError("Could not read this GeoJSON file."); }
            }} />
          </label>
          <label className="block text-xs" htmlFor="geojson">Or paste WGS84 GeoJSON (coordinates use longitude, latitude)</label>
          <textarea id="geojson" className="geo-input w-full font-mono text-xs" rows={4} value={text} disabled={disabled} onChange={event => setText(event.target.value)} placeholder='{"type":"Polygon","coordinates":[[[91.65,26.10],[91.80,26.10],[91.80,26.20],[91.65,26.20],[91.65,26.10]]]}' />
          <button type="button" className="geo-secondary" disabled={disabled || !text.trim()} onClick={() => importGeometry(text)}>Use boundary</button>
          {geometry && <p className="break-all font-mono text-xs">Selected: {JSON.stringify(geometry)}</p>}
        </div>
      </details>
      {error && <p role="alert" className="text-sm text-[var(--color-red)]">{error}</p>}
    </section>
  );
}
