const express = require("express");
const router = express.Router();
const { runRUSLE, runForecast, runRisk, runFullAnalysis, getPriorityZones } = require("../controllers/analysisController");

const { runGeospatialAnalysis, getGeospatialStatus } = require("../controllers/geospatialController");
const { protect } = require("../middleware/authMiddleware");

router.get("/geospatial/status", getGeospatialStatus);
router.post("/geospatial", protect, runGeospatialAnalysis);
router.post("/rusle", runRUSLE);
router.post("/forecast", runForecast);
router.post("/risk", runRisk);
router.post("/run", runFullAnalysis);

module.exports = router;
