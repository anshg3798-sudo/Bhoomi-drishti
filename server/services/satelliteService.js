/** Legacy demo observations. Live AOI processing lives in geospatialService.js.
 * Configuring a project never changes the provenance of these seeded values.
 */
const demoRegions = require("../data/demoRegions");
const { providerConfiguration } = require("./geospatialService");
function isLiveModeConfigured() { return providerConfiguration().configured; }
function getDataMode() { return "DEMO"; }
function findRegion(regionId) {
  return demoRegions.find(r => r.id === regionId || r.name.toLowerCase() === String(regionId).toLowerCase()) || null;
}
async function getSentinelData(regionId) {
  const r = findRegion(regionId);
  return r ? { ndvi: r.ndvi, ndviTrend: r.ndviTrend, source: "Sentinel-2 (demo)", mode: "DEMO" } : null;
}
async function getRainfallData(regionId) {
  const r = findRegion(regionId);
  return r ? { rainfall: r.rainfall, rainfallAnomaly: r.rainfallAnomaly, source: "CHIRPS (demo)", mode: "DEMO" } : null;
}
async function getElevationData(regionId) {
  const r = findRegion(regionId);
  return r ? { elevation: r.elevation, slope: r.slope, source: "SRTM (demo)", mode: "DEMO" } : null;
}
async function getSoilData(regionId) {
  const r = findRegion(regionId);
  return r ? { K: r.rusle.K, soilMoisture: r.soilMoisture, source: "SoilGrids (demo)", mode: "DEMO" } : null;
}
module.exports = { isLiveModeConfigured, getDataMode, findRegion, getSentinelData, getNDVIData: getSentinelData, getRainfallData, getElevationData, getSoilData };
