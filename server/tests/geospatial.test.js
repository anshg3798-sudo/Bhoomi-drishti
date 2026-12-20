const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validateGeometry, validateRequest } = require("../services/areaValidation");
const { calculateRUSLE } = require("../services/rusleService");
const { createAnalyzer, buildResult } = require("../services/geospatialService");
const { getDataMode } = require("../services/satelliteService");

const geometry = { type: "Polygon", coordinates: [[[91.65, 26.1], [91.8, 26.1], [91.8, 26.2], [91.65, 26.2], [91.65, 26.1]]] };
const body = { geometry, startDate: "2024-01-01", endDate: "2024-04-01", rainfallYear: 2023 };
const raw = () => ({ areaM2: 166e6, validAreaM2: 140e6, ndviAreaM2: 150e6, counts: { scenes: 21, rainDays: 365 }, factors: { R: 805, K: 0.03, LS: 1.2, C: 0.15 }, ndvi: { ndvi: 0.61 }, rainfall: { rainfall: 2000 }, terrain: { elevation: 112, slope: 7.2 } });

test("geometry: WGS84 rectangle and Feature, orientation-independent spherical area", () => {
  const result = validateGeometry(geometry);
  assert.ok(result.areaKm2 > 160 && result.areaKm2 < 170);
  assert.deepEqual(result.bbox, [91.65, 26.1, 91.8, 26.2]);
  assert.equal(validateGeometry({ type: "Feature", geometry }).areaKm2, result.areaKm2);
  assert.equal(validateGeometry({ ...geometry, coordinates: [[...geometry.coordinates[0]].reverse()] }).areaKm2, result.areaKm2);
});

test("geometry: malformed, open, crossed, repeated, oversized and unsupported boundaries rejected", () => {
  const polygon = ring => ({ type: "Polygon", coordinates: [ring] });
  for (const value of [null, {}, { type: "MultiPolygon" }, { ...geometry, coordinates: [...geometry.coordinates, ...geometry.coordinates] },
    polygon([[0, 0], [1, 0], [1, 1], [0, 1]]),
    polygon([[0, 0], [1, 1], [0, 1], [1, 0], [0, 0]]),
    polygon([[0, 0], [1, 0], [1, 0], [0, 0]]),
    polygon([[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]),
    polygon([[0, 51], [1, 51], [1, 52], [0, 51]]),
    polygon([[179, 0], [-179, 0], [-179, 1], [179, 0]]),
    polygon([[0, 0], [0.00001, 0], [0.00001, 0.00001], [0, 0]]),
    polygon([[0, 0], [NaN, 0], [0, 1], [0, 0]])]) {
    assert.throws(() => validateGeometry(value), error => error.status === 400);
  }
});

test("date windows, calendar correctness and complete rainfall year are enforced", () => {
  const now = new Date("2025-06-01T00:00:00Z");
  assert.equal(validateRequest(body, now).practiceFactor, 1);
  for (const edit of [
    { startDate: "2024-02-30" }, { startDate: "2024-3-01" }, { startDate: "2024-03-28" },
    { endDate: "2026-01-01" }, { startDate: "2016-01-01" }, { startDate: "2022-01-01" },
    { rainfallYear: 2025 }, { rainfallYear: 2023.5 }, { rainfallYear: "2023" }, { practiceFactor: 0 },
    { practiceFactor: 1.1 }, { soilK: null }, { soilK: -0.03 }, { slopeLengthM: Infinity }
  ]) assert.throws(() => validateRequest({ ...body, ...edit }, now));
});

test("RUSLE metric example, risk boundaries, and invalid numerical values", () => {
  const factors = { R: 805, K: 0.03, LS: 1.2, C: 0.15, P: 1 };
  const result = calculateRUSLE(factors);
  assert.equal(result.soilLoss, 4.35);
  assert.equal(result.riskCategory, "Very Low");
  assert.equal(calculateRUSLE({ R: 1000, K: 0.05, LS: 1, C: 0.2, P: 1 }).riskCategory, "Moderate");
  for (const edit of [{ R: Infinity }, { K: NaN }, { LS: -1 }, { C: 2 }, { P: "1" }]) assert.throws(() => calculateRUSLE({ ...factors, ...edit }));
});

test("live result has provenance, full-precision factors, assumptions, coverage and no synthetic forecasts", () => {
  const result = buildResult(validateRequest(body), raw());
  assert.equal(result.dataMode, "LIVE");
  assert.equal(result.rusle.soilLoss, 4.35);
  assert.equal(result.observations.annualRainfallMm, 2000);
  assert.equal(result.sources.length, 4);
  assert.equal(result.forecast, undefined);
  assert.match(result.warnings.join(" "), /product of area-mean/);
  assert.match(result.warnings.join(" "), /outside India/);
  const custom = buildResult(validateRequest({ ...body, soilK: 0.03 }), raw());
  assert.equal(custom.sources.length, 3);
  assert.match(custom.rusle.factorMethods.K, /User/);
});

test("missing, non-finite and low coverage data never becomes a result", () => {
  for (const edit of [{ validAreaM2: 50e6 }, { validAreaM2: null }, { ndvi: { ndvi: null } }, { factors: { R: Infinity } }, { rainfall: { rainfall: null } }]) {
    assert.throws(() => buildResult(validateRequest(body), { ...raw(), ...edit }), error => error.status === 422);
  }
});

test("in-flight requests share computation; cache expires and has bounded entries", async () => {
  let calls = 0, time = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const analyze = createAnalyzer({ configured: () => true, worker: async () => { calls++; await gate; return raw(); }, ttlMs: 1000, maxEntries: 1, clock: () => time });
  const a = analyze(body), b = analyze(body);
  release();
  await Promise.all([a, b]);
  assert.equal(calls, 1);
  assert.equal((await analyze(body)).cache.hit, true);
  time = 1001;
  await analyze(body);
  assert.equal(calls, 2);
  await analyze({ ...body, practiceFactor: 0.9 });
  await analyze(body);
  assert.equal(calls, 4);
});

test("provider errors are not cached, busy jobs are bounded, unconfigured never uses demo", async () => {
  let calls = 0;
  const failed = createAnalyzer({ configured: () => true, worker: async () => { calls++; throw new Error("upstream down"); } });
  await assert.rejects(failed(body)); await assert.rejects(failed(body));
  assert.equal(calls, 2);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const bounded = createAnalyzer({ configured: () => true, maxConcurrent: 1, worker: async () => { await gate; return raw(); } });
  const first = bounded(body);
  await assert.rejects(bounded({ ...body, practiceFactor: 0.9 }), error => error.status === 429);
  release(); await first;
  await assert.rejects(createAnalyzer({ configured: () => false })(body), error => error.status === 503 && error.code === "PROVIDER_NOT_CONFIGURED");
});

test("project configuration cannot relabel demo data as LIVE", () => {
  const previous = process.env.GEE_PROJECT_ID;
  process.env.GEE_PROJECT_ID = "configured-but-unverified";
  assert.equal(getDataMode(), "DEMO");
  if (previous === undefined) delete process.env.GEE_PROJECT_ID; else process.env.GEE_PROJECT_ID = previous;
});

test("HTTP: auth, validation, provider-unavailable and explicit demo routing", async (t) => {
  const app = require("../server");
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const root = `http://127.0.0.1:${server.address().port}/api`;
  const post = (route, value, token) => fetch(root + route, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(value) });
  assert.equal((await post("/analysis/geospatial", body)).status, 401);
  const login = await (await post("/auth/demo-login", { role: "farmer" })).json();
  assert.ok(login.token);
  assert.equal((await post("/analysis/geospatial", {}, login.token)).status, 400);
  const previous = process.env.GEE_PROJECT_ID;
  delete process.env.GEE_PROJECT_ID;
  try {
    const response = await post("/analysis/geospatial", body, login.token);
    assert.equal(response.status, 503);
    const data = await response.json();
    assert.equal(data.code, "PROVIDER_NOT_CONFIGURED");
    assert.equal(data.dataMode, undefined);
  } finally { if (previous !== undefined) process.env.GEE_PROJECT_ID = previous; }
  assert.equal((await post("/analysis/run", { region: "assam", mode: "LIVE" })).status, 400);
  const demo = await (await post("/analysis/run", { region: "assam", mode: "DEMO" })).json();
  assert.equal(demo.dataMode, "DEMO");
  assert.ok(demo.rusle);
});
