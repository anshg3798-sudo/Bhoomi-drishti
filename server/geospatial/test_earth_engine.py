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
        for value in ["COPERNICUS/S2_SR_HARMONIZED", "UCSB-CHG/CHIRPS/DAILY", "USGS/SRTMGL1_003", "projects/soilgrids-isric/clay_mean", "soc_0-5cm_mean", "sand_0-5cm_mean", "silt_0-5cm_mean", "B8", "B4", "SCL", "Cylindrical_Equal_Area", "standard_parallel_1", "0.1317", "0.363", "65.41"]:
            self.assertIn(value, graph)
        for function in ["Image.subtract", "Image.divide", "Image.updateMask", "Terrain.slope", "reduce.median", "Image.reduceRegion", "Image.exp"]:
            self.assertIn(function, graph)
        self.assertNotIn("bestEffort", graph)
        self.assertNotIn('"constantValue": "EPSG:6933"', graph)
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


class WorkerFailureTest(unittest.TestCase):
    def run_main(self, initializer, compute_error=None, check=False):
        from contextlib import redirect_stdout
        from io import StringIO
        from unittest.mock import patch
        from earth_engine import main
        output = StringIO()
        with patch('earth_engine.initialize', side_effect=initializer if isinstance(initializer, Exception) else None, return_value=initializer), \
             patch('earth_engine.compute', side_effect=compute_error, return_value={'ok': True}), \
             patch('earth_engine.check_access', return_value={'verified': True}), \
             patch('sys.stdin', StringIO('{}')), \
             patch('sys.argv', ['earth_engine.py'] + (['--check'] if check else [])), redirect_stdout(output):
            main()
        return json.loads(output.getvalue())

    def test_configuration_failure_is_not_an_environmental_data_error(self):
        from earth_engine import ConfigurationError
        result = self.run_main(ConfigurationError('Set GEE_PROJECT_ID'))
        self.assertEqual(result['code'], 'PROVIDER_NOT_CONFIGURED')

    def test_authentication_value_error_is_sanitized(self):
        result = self.run_main(ValueError('private credential path /private/key.json and secret'))
        self.assertEqual(result['code'], 'AUTHENTICATION_FAILED')
        self.assertNotIn('/private', json.dumps(result))
        self.assertNotIn('secret', json.dumps(result))

    def test_only_explicit_safe_no_data_errors_are_exposed(self):
        from earth_engine import NoDataError
        result = self.run_main('fixture-project', NoDataError('No usable scenes'))
        self.assertEqual(result['code'], 'NO_DATA')
        self.assertEqual(result['error'], 'No usable scenes')
        result = self.run_main('fixture-project', ValueError('provider private detail'))
        self.assertEqual(result['code'], 'PROVIDER_UNAVAILABLE')
        self.assertNotIn('private detail', json.dumps(result))

    def test_check_command_does_not_parse_analysis_geometry(self):
        result = self.run_main('fixture-project', check=True)
        self.assertEqual(result, {'data': {'verified': True}})

if __name__ == "__main__": unittest.main()
