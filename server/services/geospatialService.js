const { spawn } = require("node:child_process");
const path = require("node:path");
const { AnalysisError, validateRequest } = require("./areaValidation");
const { calculateRUSLE } = require("./rusleService");
const { serverDirectory, resolvePython } = require("./geospatialRuntime");

function providerConfiguration() {
  return {
    provider: "Google Earth Engine",
    configured: Boolean(process.env.GEE_PROJECT_ID?.trim()),
    // Configuration is not a successful authentication or dataset availability check.
    verified: false,
    message: process.env.GEE_PROJECT_ID?.trim()
      ? "Project configured; credentials and data access are checked when analysis runs."
      : "Live analysis needs GEE_PROJECT_ID and server-side Google credentials. See PHASE1.md."
  };
}

function runWorker(request, { check = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(resolvePython(), [path.join(__dirname, "../geospatial/earth_engine.py"), ...(check ? ["--check"] : [])], {
      cwd: serverDirectory, stdio: ["pipe", "pipe", "pipe"], shell: false, windowsHide: true
    });
    let stdout = "", settled = false;
    const finish = (error, data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(data);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new AnalysisError("Earth Engine exceeded the 110 second processing limit. Try a smaller area or shorter vegetation period.", 504, "PROVIDER_TIMEOUT"));
    }, 110000);
    child.on("error", () => finish(new AnalysisError("Could not start the geospatial worker. Check GEE_PYTHON and Python dependencies.", 503, "WORKER_UNAVAILABLE")));
    child.stdin.on("error", () => {});
    // Drain stderr, but never forward SDK/credential details to clients.
    child.stderr.resume();
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
      if (stdout.length > 1024 * 1024) {
        child.kill("SIGKILL");
        finish(new AnalysisError("Unexpected response from geospatial worker.", 502, "INVALID_PROVIDER_RESPONSE"));
      }
    });
    child.on("close", () => {
      if (settled) return;
      try {
        const response = JSON.parse(stdout);
        if (response.error) {
          const status = response.code === "NO_DATA" ? 422 : 503;
          finish(new AnalysisError(response.error, status, response.code));
        } else if (response.data) finish(null, response.data);
        else throw new Error("Empty result");
      } catch {
        finish(new AnalysisError("Geospatial worker returned an invalid response.", 502, "INVALID_PROVIDER_RESPONSE"));
      }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

const SOURCES = [
  { id: "COPERNICUS/S2_SR_HARMONIZED", name: "Sentinel-2 surface reflectance", resolution: "10 m spectral bands; 20 m scene classification", url: "https://developers.google.com/earth-engine/datasets/catalog/COPERNICUS_S2_SR_HARMONIZED" },
  { id: "UCSB-CHG/CHIRPS/DAILY", name: "CHIRPS v2 daily rainfall", resolution: "0.05° (approximately 5.6 km)", url: "https://developers.google.com/earth-engine/datasets/catalog/UCSB-CHG_CHIRPS_DAILY" },
  { id: "USGS/SRTMGL1_003", name: "SRTM elevation (February 2000)", resolution: "30 m", url: "https://developers.google.com/earth-engine/datasets/catalog/USGS_SRTMGL1_003" },
  { id: "projects/soilgrids-isric/*_mean", name: "SoilGrids 2.0 modeled topsoil, 0–5 cm", resolution: "250 m", url: "https://docs.isric.org/globaldata/soilgrids/access_on_gee.html" }
];

function finite(value, label, low, high) {
  if (!Number.isFinite(value) || value < low || value > high) {
    throw new AnalysisError(`No usable ${label} data for this area. Try another boundary or period.`, 422, "INSUFFICIENT_DATA");
  }
  return value;
}
function buildResult(request, raw, now = new Date()) {
  const area = finite(raw.areaM2, "analysis area", 1, Infinity);
  const valid = finite(raw.validAreaM2, "common land coverage", 0, area * 1.01);
  const coverage = Math.min(1, valid / area);
  if (coverage < 0.5) throw new AnalysisError("Less than 50% of this area has usable land, vegetation, soil and terrain data. Choose a clearer period or a smaller land boundary.", 422, "INSUFFICIENT_COVERAGE");
  const ndvi = finite(raw.ndvi?.ndvi, "NDVI", -1, 1);
  const rainfall = finite(raw.rainfall?.rainfall, "annual rainfall", 0, 30000);
  const elevation = finite(raw.terrain?.elevation, "elevation", -500, 9000);
  const slope = finite(raw.terrain?.slope, "slope", 0, 90);
  const factors = {
    R: finite(raw.factors?.R, "rainfall erosivity", 0, 12000),
    K: finite(raw.factors?.K, "soil erodibility", 0, 0.15),
    LS: finite(raw.factors?.LS, "terrain factor", 0, 1000),
    C: finite(raw.factors?.C, "cover factor", 0, 1),
    P: request.practiceFactor
  };
  const rusle = calculateRUSLE(factors);
  const warnings = [
    "Screening estimate: the product of area-mean R, K, LS and C is not the mean of pixel-level soil loss. Field validation is required.",
    "R uses the empirical Indian relation R = 79 + 0.363 × annual rainfall (mm), not storm EI30 erosivity. Calibrate locally; outside India, the estimate is exploratory only.",
    `LS uses SRTM slope with a uniform assumed slope length of ${request.slopeLengthM} m; it does not model flow accumulation.`,
    "C uses exp(-2 × NDVI / (1 - NDVI)), with NDVI clipped to 0–0.99. Seasonal vegetation is not annual crop-management history.",
    request.soilK === null ? "K is estimated by the EPIC soil-texture/carbon relationship on modeled SoilGrids topsoil and converted to SI units with 0.1317." : "K is a user-supplied metric value, not a satellite measurement.",
    `P = ${request.practiceFactor} is a user assumption${request.practiceFactor === 1 ? " (no credited conservation practice)" : "; verify conservation practices on the ground"}.`,
    "CHIRPS rainfall remains approximately 5.6 km data and SoilGrids remains 250 m data. The 30 m processing grid does not improve their spatial resolution.",
    "SRTM is a historical terrain snapshot; RUSLE describes sheet and rill erosion, not landslides, riverbank erosion or sediment delivery."
  ];
  if (coverage < 0.8) warnings.unshift("Usable common land coverage is below 80%; results represent only the valid subset of this boundary.");
  const sources = request.soilK === null ? SOURCES : SOURCES.slice(0, 3);
  return {
    success: true, dataMode: "LIVE", provider: "Google Earth Engine", name: request.name,
    geometry: request.geometry, bbox: request.bbox,
    period: { startDate: request.startDate, endDateExclusive: request.endDate, rainfallYear: request.rainfallYear },
    observations: { ndvi, annualRainfallMm: rainfall, elevationM: elevation, slopeDegrees: slope },
    quality: {
      areaKm2: area / 1e6, validLandAreaKm2: valid / 1e6,
      commonCoveragePercent: coverage * 100,
      ndviCoveragePercent: Math.min(100, finite(raw.ndviAreaM2, "vegetation coverage", 0, area * 1.01) / area * 100),
      sentinelSceneCount: finite(raw.counts?.scenes, "scene count", 1, 100000),
      rainfallDayCount: finite(raw.counts?.rainDays, "rainfall day count", 365, 366),
      processingScaleM: 30,
      aggregation: "NDVI is a median composite of per-scene NDVI on SCL classes 4, 5 and 7. Factors are means over common valid land pixels on a 30 m WGS84 cylindrical equal-area grid (EPSG:6933 definition supplied as WKT); observations are area summaries."
    },
    rusle: { ...rusle, aggregation: "Product of area-mean factors (screening estimate)", factorMethods: {
      R: "79 + 0.363 × annual CHIRPS precipitation; empirical Indian proxy",
      K: request.soilK === null ? "EPIC equation on SoilGrids sand, silt, clay and organic carbon; US customary K × 0.1317 to SI" : "User-supplied metric K",
      LS: `(slopeLength / 22.13)^0.5 × (65.41 sin²θ + 4.56 sinθ + 0.065); length = ${request.slopeLengthM} m`,
      C: "exp(-2 × NDVI / (1 - NDVI)); NDVI clipped to 0–0.99",
      P: "User-specified practice factor; default 1"
    } },
    assumptions: { slopeLengthM: request.slopeLengthM, practiceFactor: request.practiceFactor, soilK: request.soilK },
    sources, warnings, computedAt: now.toISOString(), methodVersion: "phase1-1.1"
  };
}

// Per-process cache: bounded memory, expiry, and shared in-flight requests.
// Failures are never cached. A maximum of two workers protects EE quota/memory.
function createAnalyzer({ worker = runWorker, configured = () => providerConfiguration().configured, ttlMs = 3600000, maxEntries = 100, maxConcurrent = 2, clock = () => Date.now() } = {}) {
  const cache = new Map(), pending = new Map();
  return async function analyze(body) {
    const request = validateRequest(body);
    if (!configured()) throw new AnalysisError("Live analysis is not configured. Set GEE_PROJECT_ID and server-side Google credentials using PHASE1.md. Demo data is available only in the explicit demo mode.", 503, "PROVIDER_NOT_CONFIGURED");
    const key = JSON.stringify(request);
    const entry = cache.get(key);
    if (entry && entry.expires > clock()) return { ...entry.value, cache: { hit: true, ttlSeconds: Math.ceil((entry.expires - clock()) / 1000) } };
    if (entry) cache.delete(key);
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= maxConcurrent) throw new AnalysisError("The geospatial processor is busy. Retry shortly.", 429, "PROCESSOR_BUSY");
    const promise = (async () => {
      const raw = await worker(request);
      const value = buildResult(request, raw);
      if (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
      cache.set(key, { value, expires: clock() + ttlMs });
      return { ...value, cache: { hit: false, ttlSeconds: Math.ceil(ttlMs / 1000) } };
    })();
    pending.set(key, promise);
    try { return await promise; } finally { pending.delete(key); }
  };
}

module.exports = { analyze: createAnalyzer(), createAnalyzer, providerConfiguration, runWorker, buildResult };
