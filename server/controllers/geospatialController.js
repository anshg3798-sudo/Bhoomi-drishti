const { analyze, providerConfiguration } = require("../services/geospatialService");

async function runGeospatialAnalysis(req, res) {
  try {
    const result = await analyze(req.body);
    return res.json(result);
  } catch (error) {
    const status = error.status || 500;
    if (status === 429) res.set("Retry-After", "10");
    return res.status(status).json({ success: false, code: error.code || "ANALYSIS_FAILED", message: status === 500 ? "Geospatial analysis failed." : error.message });
  }
}

function getGeospatialStatus(req, res) {
  return res.json({ success: true, ...providerConfiguration(), limits: { minAreaKm2: 0.1, maxAreaKm2: 10000, maxVertices: 200, minLatitude: -50, maxLatitude: 50, processingScaleM: 30 } });
}

module.exports = { runGeospatialAnalysis, getGeospatialStatus };
