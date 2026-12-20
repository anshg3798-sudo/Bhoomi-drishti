"""Offline SDK graph tests; these do not replace credentialed integration tests."""
import json
import unittest
import ee
from ee import apitestcase
from earth_engine import compute

REQUEST = {
    "geometry": {"type": "Polygon", "coordinates": [[[91.65, 26.1], [91.8, 26.1], [91.8, 26.2], [91.65, 26.2], [91.65, 26.1]]]},
    "startDate": "2024-01-01", "endDate": "2024-04-01", "rainfallYear": 2023,
    "slopeLengthM": 22.13, "soilK": None,
}

class WorkerGraphTest(apitestcase.ApiTestCase):
    def build(self, request=None, counts=None):
        self.graphs = []
        def evaluate(obj):
            self.graphs.append(json.loads(obj.serialize()))
            if len(self.graphs) == 1:
                return counts or {"scenes": 12, "rainDays": 365}
            return {"fixture": True}
        ee.data.computeValue = evaluate
        return compute(request or REQUEST, ee)

    def test_real_sdk_accepts_full_graph_and_expected_bands(self):
        self.assertEqual(self.build(), {"fixture": True})
        graph = json.dumps(self.graphs[-1])
        for value in ["COPERNICUS/S2_SR_HARMONIZED", "UCSB-CHG/CHIRPS/DAILY", "USGS/SRTMGL1_003", "projects/soilgrids-isric/clay_mean", "soc_0-5cm_mean", "sand_0-5cm_mean", "silt_0-5cm_mean", "B8", "B4", "SCL", "EPSG:6933", "0.1317", "0.363", "65.41"]:
            self.assertIn(value, graph)
        for function in ["Image.subtract", "Image.divide", "Image.updateMask", "Terrain.slope", "reduce.median", "Image.reduceRegion", "Image.exp"]:
            self.assertIn(function, graph)
        self.assertNotIn("bestEffort", graph)
        self.assertIn('"constantValue": 30', graph)
        self.assertEqual(len(self.graphs), 2)

    def test_manual_k_does_not_load_soilgrids(self):
        self.build({**REQUEST, "soilK": 0.03})
        graph = json.dumps(self.graphs[-1])
        self.assertNotIn("soilgrids", graph)
        self.assertIn('"constantValue": 0.03', graph)

    def test_empty_satellite_or_incomplete_rainfall_is_rejected(self):
        for counts in [{"scenes": 0, "rainDays": 365}, {"scenes": 12, "rainDays": 364}]:
            with self.assertRaises(ValueError): self.build(counts=counts)
        with self.assertRaises(ValueError):
            self.build({**REQUEST, "rainfallYear": 2024}, {"scenes": 12, "rainDays": 365})
        self.assertEqual(self.build({**REQUEST, "rainfallYear": 2024}, {"scenes": 12, "rainDays": 366}), {"fixture": True})

if __name__ == "__main__": unittest.main()
