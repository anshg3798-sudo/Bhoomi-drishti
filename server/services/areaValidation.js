const EARTH_RADIUS = 6371008.8;

class AnalysisError extends Error {
  constructor(message, status = 400, code = "INVALID_REQUEST") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function fail(message) { throw new AnalysisError(message); }
function orient(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
function onSegment(a, b, c) {
  return Math.abs(orient(a, b, c)) < 1e-12 && c[0] >= Math.min(a[0], b[0]) && c[0] <= Math.max(a[0], b[0]) && c[1] >= Math.min(a[1], b[1]) && c[1] <= Math.max(a[1], b[1]);
}
function intersects(a, b, c, d) {
  const [o1, o2, o3, o4] = [orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)];
  return (o1 * o2 < 0 && o3 * o4 < 0) || onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}
function sphericalArea(ring) {
  const radians = Math.PI / 180;
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[i + 1];
    sum += (x2 - x1) * radians * (2 + Math.sin(y1 * radians) + Math.sin(y2 * radians));
  }
  return Math.abs(sum) * EARTH_RADIUS ** 2 / 2 / 1e6;
}

function validateGeometry(input) {
  const geometry = input?.type === "Feature" ? input.geometry : input;
  if (geometry?.type !== "Polygon" || !Array.isArray(geometry.coordinates) || geometry.coordinates.length !== 1) {
    fail("Choose one Polygon with a single outer ring (holes and MultiPolygons are not supported in Phase 1).");
  }
  const ring = geometry.coordinates[0];
  if (!Array.isArray(ring) || ring.length < 4 || ring.length > 201) fail("The boundary must contain 3–200 vertices and a closing coordinate.");
  for (const point of ring) {
    if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) fail("Coordinates must be finite [longitude, latitude] pairs in WGS84.");
    if (Math.abs(point[0]) > 180 || Math.abs(point[1]) > 50) fail("Phase 1 supports latitudes between 50°S and 50°N, where CHIRPS and SRTM overlap.");
  }
  if (ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1]) fail("The Polygon ring must be closed.");
  const unique = new Set(ring.slice(0, -1).map(p => p.join(",")));
  if (unique.size !== ring.length - 1) fail("The boundary contains duplicate vertices.");
  for (let i = 0; i < ring.length - 1; i++) {
    for (let j = i + 1; j < ring.length - 1; j++) {
      if (j === i + 1 || (i === 0 && j === ring.length - 2)) continue;
      if (intersects(ring[i], ring[i + 1], ring[j], ring[j + 1])) fail("The boundary crosses or touches itself. Draw a simple polygon.");
    }
  }
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  const bbox = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  if (bbox[2] - bbox[0] > 5 || bbox[3] - bbox[1] > 5) fail("Keep the area within a 5° × 5° extent; antimeridian boundaries are unsupported.");
  const areaKm2 = sphericalArea(ring);
  if (areaKm2 < 0.1 || areaKm2 > 10000) fail("Choose an area between 0.1 and 10,000 km².");
  return { geometry: { type: "Polygon", coordinates: [ring.map(p => [...p])] }, bbox, areaKm2 };
}

function numberInRange(value, fallback, low, high, label) {
  const n = value === undefined ? fallback : value;
  if (!Number.isFinite(n) || n < low || n > high) fail(`${label} must be a number between ${low} and ${high}.`);
  return n;
}
function date(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(`${label} must use YYYY-MM-DD.`);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) fail(`${label} is not a valid date.`);
  return parsed;
}
function validateRequest(body, now = new Date()) {
  if (!body || typeof body !== "object") fail("A JSON analysis request is required.");
  const area = validateGeometry(body.geometry);
  const start = date(body.startDate, "Start date"), end = date(body.endDate, "End date");
  const days = (end - start) / 86400000;
  if (start < new Date("2017-03-28") || end > now || days < 14 || days > 366) fail("Select a past Sentinel-2 period of 14–366 days, starting on or after 2017-03-28. End date is exclusive.");
  const rainfallYear = numberInRange(body.rainfallYear, now.getUTCFullYear() - 1, 1981, now.getUTCFullYear() - 1, "Rainfall year");
  if (!Number.isInteger(rainfallYear)) fail("Rainfall year must be a complete calendar year.");
  return {
    ...area,
    name: typeof body.name === "string" ? body.name.trim().slice(0, 100) || "Custom area" : "Custom area",
    startDate: body.startDate, endDate: body.endDate, rainfallYear,
    // Fixed, explicit analysis grid; do not silently coarsen via bestEffort.
    scale: 30,
    slopeLengthM: numberInRange(body.slopeLengthM, 22.13, 1, 300, "Slope length"),
    practiceFactor: numberInRange(body.practiceFactor, 1, 0.01, 1, "Practice factor P"),
    soilK: body.soilK === undefined ? null : numberInRange(body.soilK, null, 0.001, 0.1, "Metric soil erodibility K")
  };
}

module.exports = { AnalysisError, validateGeometry, validateRequest, sphericalArea };
