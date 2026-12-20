# Phase 1 — Real geospatial intelligence

## What is implemented

The `/analysis` page defaults to **Real area analysis**. Draw a rectangle (two corners), draw a polygon (vertices then **Finish boundary**), or import/paste a WGS84 GeoJSON Polygon. Select Sentinel-2 dates and a complete rainfall calendar year, inspect RUSLE assumptions, then run the analysis. Download JSON to retain the boundary, input choices, full-precision factors, sources, coverage and computation timestamp.

An example boundary near Guwahati is selected initially. Region examples reuse the uploaded project's approximate bounding boxes; they are **not verified administrative boundaries** and their district names should not be interpreted as spatial validation. Draw or import the actual land boundary for a real study.

## Quick runtime setup

From `server`, run `npm run geo:setup`. It creates a local Python virtual environment and installs the worker dependency on Windows, macOS and Linux. Do not copy `.venv` or `node_modules` between machines; install them on each machine. The worker automatically uses `server/.venv`; leave `GEE_PYTHON` empty unless you need a different interpreter.

After configuring your project and Google identity, run `npm run geo:check`. It performs a real authenticated compute probe, validates the analysis projection and checks Sentinel-2, CHIRPS, SRTM and SoilGrids dataset metadata. Run `npm run geo:smoke` to process the fixed 6.64 km² example boundary near Guwahati end to end (2024 vegetation and 2023 rainfall). It exits unsuccessfully with a clear message when configuration or access is missing; successful metadata access is separate from a verified area analysis. This command does not generate fake observations or automatically accept Google terms, enable billing, create an account or register eligibility.

The API always loads `server/.env` regardless of the shell's working directory. Vite reads only `PORT` from the server's environment for the API proxy; backend credentials are not exposed in the client bundle. The example defaults to port 5000. If you deliberately change it, the development proxy follows it automatically. Cloud testing should avoid port 8000, which is reserved by the environment.

## Connect Google Earth Engine

1. Create or choose a Google Cloud project. Register it for Earth Engine at <https://console.cloud.google.com/earth-engine> and enable the Earth Engine API. Follow Google's current commercial/noncommercial access and verification requirements.
2. Give the runtime identity the appropriate Earth Engine and service-usage permissions on that project (for example, Earth Engine Resource Viewer and Service Usage Consumer for read/computation access). Confirm your organization permits access to the chosen datasets.
3. Authenticate the **server**, using either Application Default Credentials (ADC) or a service account. The worker intentionally does not open an interactive sign-in flow.

For local ADC with the Google Cloud CLI:

```sh
gcloud auth application-default login
gcloud auth application-default set-quota-project YOUR_PROJECT_ID
```

For a service account, prefer an attached/workload identity in a hosted environment. A downloaded service-account JSON may also be supplied using `GOOGLE_APPLICATION_CREDENTIALS`; store it outside the repository and restrict its filesystem permissions. Do not upload it in chat or expose it to React.

The setup command is recommended; the equivalent manual installation from the project root is:

```sh
python3 -m venv server/.venv
server/.venv/bin/python -m pip install -r server/geospatial/requirements.txt
```

On Windows PowerShell:

```powershell
py -m venv server/.venv
server/.venv/Scripts/python.exe -m pip install -r server/geospatial/requirements.txt
```

Copy `server/.env.example` to `server/.env` and set:

```dotenv
GEE_PROJECT_ID=your-earth-engine-enabled-project
GEE_PYTHON=
# Optional, only when using a credential file instead of default ADC:
GOOGLE_APPLICATION_CREDENTIALS=/private/path/to/service-account.json
PORT=5000
```

If overriding `GEE_PYTHON` on Windows, use an absolute forward-slash path such as `C:/projects/Bhoomi-drishti/server/.venv/Scripts/python.exe`. Leave `GOOGLE_APPLICATION_CREDENTIALS` empty if ADC/attached identity supplies credentials. A path to an unrelated Python interpreter will return a dependency error. Restart the API after changing environment settings.

A project ID is reported as **configured, not verified**. Only a successful analysis proves the identity can read the datasets and run the computation. Registration, identity permissions, dataset coverage and quota can fail independently.

## Data processing and units

| Output | Dataset / calculation | Interpretation |
| --- | --- | --- |
| NDVI | `COPERNICUS/S2_SR_HARMONIZED`, `(B8 - B4) / (B8 + B4)` | Dimensionless vegetation index. The common reflectance scale cancels in this ratio. |
| Cloud/land mask | Sentinel-2 SCL classes 4, 5, 7 retained | Vegetation, bare land and unclassified land; masks cloud, shadow, cirrus, snow, water and invalid pixels. SCL is an imperfect classifier. |
| Vegetation composite | Per-scene NDVI, then pixel-wise median | The ratio is calculated before the temporal median. A clear observation at least once is not evidence of full temporal completeness. |
| Rainfall | `UCSB-CHG/CHIRPS/DAILY`, daily precipitation summed for Jan 1–Jan 1 | mm per complete calendar year; validates 365/366 images and daily pixel coverage. |
| Elevation and slope | `USGS/SRTMGL1_003` and `ee.Terrain.slope` | Elevation in metres; slope in degrees. Terrain is the historical February 2000 SRTM snapshot. |
| Soil properties | `projects/soilgrids-isric/{sand,silt,clay,soc}_mean`, 0–5 cm bands | Textures g/kg ÷ 10 → percent; organic carbon dg/kg ÷ 100 → percent carbon. These are modeled soil properties, not current satellite measurements. |

Scene count includes all intersecting Sentinel-2 granules, not distinct cloud-free days. Cloud masking is per pixel; scenes are not discarded using an arbitrary whole-scene cloud threshold.

Computation uses a fixed 30 m WGS84 cylindrical equal-area grid equivalent to EPSG:6933, supplied using its explicit WKT definition because Earth Engine rejected the authority-code shorthand during live testing and default nearest-neighbor resampling. There is no `bestEffort` coarsening. CHIRPS remains approximately 5.6 km data, SoilGrids remains 250 m data, and SCL is 20 m data; the output grid does not create finer observations. Environmental observation summaries use their available valid pixels; RUSLE factors use the intersection of valid land, vegetation, rainfall, soil and terrain pixels.

A common valid area below 50% is rejected. Between 50% and 80% produces a coverage warning. Water, cloud or missing data are never replaced by zero or regional demo constants. No output should be treated as a high-resolution rainfall map.

CHIRPS v2 is a historical daily product whose catalog currently announces the end of production after December 2026. This implementation validates complete years at runtime. Add and validate a CHIRPS v3 provider before using years not covered by v2; it does not silently switch data products.

## RUSLE factors

`A = R × K × LS × C × P`, with the numerical result reported in t/ha/year under the selected empirical assumptions.

- **R**: `79 + 0.363 × annual rainfall in mm`, an empirical Indian rainfall-total proxy frequently attributed to Singh et al. (1981). Daily rainfall totals cannot measure storm EI30 erosivity. Validate the relation and its unit convention against regional literature before decision-making. Outside India this relation is exploratory only.
- **K**: EPIC soil-texture/carbon relationship (Williams / Sharpley & Williams family of methods), calculated per soil pixel and converted from US customary K to metric K with `0.1317`. A user-supplied metric K overrides the modeled soil route and removes SoilGrids from the source list. The topsoil model is not a field soil test or a locally calibrated erodibility measurement.
- **LS**: `(slopeLength / 22.13)^0.5 × (65.41 sin²θ + 4.56 sinθ + 0.065)`, where θ is the SRTM slope in radians and slope length defaults to 22.13 m. This is a simplified USLE length/steepness expression; no measured hillslope length or DEM flow accumulation is implied. Valid input length: 1–300 m.
- **C**: `exp(-2 × NDVI / (1 - NDVI))`, the Van der Knijff et al. (2000) screening relationship, using median-composite NDVI clipped to 0–0.99. It is not an observed annual crop-management factor.
- **P**: a user assumption, default `1` (no credited conservation benefit), range 0.01–1. Satellite vegetation does not prove conservation practices.

K equation, using sand `SAN`, silt `SIL`, clay `CLA` in percent and organic carbon `OC` in percent:

```text
SN1 = 1 - SAN/100
K_US = (0.2 + 0.3 exp(-0.0256 SAN (1 - SIL/100)))
       × (SIL/(CLA + SIL))^0.3
       × (1 - 0.25 OC/(OC + exp(3.72 - 2.95 OC)))
       × (1 - 0.7 SN1/(SN1 + exp(-5.51 + 22.9 SN1)))
K_SI = 0.1317 × K_US
```

The application multiplies **area-mean factors over common valid land**, using full numerical precision; the UI rounds for readability. A product of factor means is not a spatial mean of pixel-wise erosion. The result is an area-representative screening estimate. It does not describe sediment delivery, riverbank erosion, landslides or erosion hotspots within the boundary. The selected vegetation period can differ from the rainfall year; both are retained in the output and must be chosen to suit the study.

Risk categories use the existing application's screening bins: <5 Very Low, <10 Low, <20 Moderate, <40 High, otherwise Very High. These are UI bins, not a validated regional hazard classification. No live-derived forecast, flood/drought risk, confidence percentage or hydrological path is generated in Phase 1.

## API contract

`POST /api/analysis/geospatial` needs an application Bearer token. For local exploration, the existing `/api/auth/demo-login` returns a demo token. Replace this publicly accessible demo account route with production authentication before exposing a quota-backed server to untrusted traffic.

Example body:

```json
{
  "name": "My study area",
  "geometry": {
    "type": "Polygon",
    "coordinates": [[[91.65,26.10],[91.80,26.10],[91.80,26.20],[91.65,26.20],[91.65,26.10]]]
  },
  "startDate": "2024-01-01",
  "endDate": "2024-04-01",
  "rainfallYear": 2023,
  "slopeLengthM": 22.13,
  "practiceFactor": 1
}
```

An optional numeric `soilK` (0.001–0.1 in SI units) replaces SoilGrids K. Geometry may also be a GeoJSON Feature. The UI unwraps a one-feature FeatureCollection; the API accepts a geometry or Feature. Holes and MultiPolygons are intentionally unsupported.

Boundaries must be simple, closed Polygons with 3–200 unique vertices, 0.1–10,000 km², latitude −50° to +50°, and at most a 5° × 5° extent. Antarctica and high latitudes are outside CHIRPS/SRTM common coverage. Antimeridian crossings are unsupported. Dates are validated calendar dates; the start is inclusive and end exclusive, the vegetation interval is 14–366 days, starts on/after 2017-03-28, and cannot extend into the future. Rainfall year is 1981 through the previous calendar year, subject to catalog completeness.

Success includes `dataMode: LIVE`, input boundary and periods, observations, quality/coverage, factors, factor methods, assumptions, sources, warnings, computation time, method version and cache status. It has no synthetic time series.

| Status | Meaning |
| --- | --- |
| 400 | Invalid boundary, dates or numeric assumptions |
| 401 | Missing/expired application token |
| 422 | Missing or insufficient environmental data, incomplete rainfall year, low common coverage |
| 429 | Both processing slots busy; `Retry-After: 10` |
| 502 | Invalid worker response |
| 503 | Missing configuration/dependencies or provider access failure |
| 504 | Worker exceeded 110 seconds |

`GET /api/analysis/geospatial/status` returns configuration and limits. It does not execute a paid or authenticated data query and cannot establish provider readiness.

`/api/analysis/run` remains a DEMO endpoint and rejects live-mode/geometry requests. Its environmental values cannot become LIVE by changing environment configuration. The existing overview, risk map, priority zones, forecasting and recommendations remain explicit demo features.

## Performance and operations

- One Python process per uncached computation; at most two per Node process.
- Matching in-flight requests share a promise. Successful results are cached for one hour, at most 100 entries; failures are never cached.
- Two Earth Engine round trips per successful computation: collection counts, then the combined statistics graph.
- Image reductions are bounded by `maxPixels: 20,000,000`, `tileScale: 4`, fixed scale; worker wall time is 110 seconds and client timeout is 120 seconds.
- Canceling a browser request stops waiting; the shared server computation may complete and populate the cache. This avoids canceling work needed by another caller.
- Memory caches and worker limits are per API process. A multi-instance deployment needs a shared cache/queue and per-user rate limiting.
- The downloaded JSON is the persistence mechanism for this new workflow; live results are not yet stored in MongoDB. The 100-entry in-memory cache disappears on restart.
- The same dependency installation built the uploaded baseline and this change: initial JavaScript referenced by index.html decreased from 1,016,894 bytes to 420,238 bytes (58.7% smaller), and gzip-compressed initial JavaScript from 294,611 to 131,260 bytes (55.4% smaller). These are bundle-size measurements, not measured improvements in real Earth Engine latency. React routes are lazy loaded, removing chart/map bundles from initial landing-page loading. Requests for legacy region analysis are canceled on selection changes and stale responses cannot overwrite the current region.

## Verification performed in this change

- `npm test` in `server`: ten tests covering geometry, dates, factor validation, known RUSLE arithmetic, provenance, missing coverage, cache expiry/eviction, in-flight deduplication, concurrency, failure behavior, and actual Express routes/authentication.
- Python offline tests also distinguish configuration, authentication and missing-data errors, verify credential-path sanitization, and exercise the access-check command. The official Earth Engine SDK builds/serializes the full processing graph using its bundled algorithm fixtures; tests cover dataset/band choices, grid, manual K, empty scenes, complete and leap-year rainfall. These mock evaluation and do not fetch observations.
- Client production build and configured linter; the existing app has nonfatal lint warnings.
- Headless Chromium: rectangle drawing, invalid GeoJSON feedback, explicit missing-configuration errors, demo mode, result display/export with an API fixture, stale-result invalidation, desktop/mobile layout and JavaScript errors.
- External OpenStreetMap tiles were reachable with the server HTTP client, but headless Chromium could not validate the environment proxy certificate for tile requests. Drawing and GeoJSON flows were verified; tile rendering in a normally trusted browser still needs a visual check. The interface now shows a useful base-map failure message and permits GeoJSON import. TLS verification was not disabled.
- Actual Node → Python worker execution with an intentionally missing credential file returns a provider-unavailable error without leaking paths or returning demo data.

### Credentialed live verification — 2026-12-20

Method version `phase1-1.1` passed an actual Earth Engine run after fixing the unsupported projection shorthand. Both the worker pipeline and the authenticated Express endpoint were exercised, including cache reuse. `geo:check` now also verifies the analysis projection, so a metadata-only success cannot hide this projection failure.

The fixed example Polygon spans longitude 91.65–91.68 and latitude 26.10–26.12 near Guwahati; vegetation is 2024-01-01 through 2024-04-01 (exclusive), rainfall is calendar year 2023.

| Measured result | Value |
| --- | --- |
| Boundary area | 6.6429 km² |
| Common valid land | 4.9441 km² (74.43%) |
| Sentinel-2 scenes / rainfall days | 19 / 365 |
| Mean composite NDVI | 0.375636 |
| Annual precipitation | 1,407.85 mm |
| Mean elevation / slope | 84.11 m / 7.97° |
| Screening RUSLE soil loss | 27.16 t/ha/year |

The direct pipeline request took 7.14 seconds. A subsequent authenticated HTTP request took 3.314 seconds, and its application-cache repeat took 5 milliseconds. These are individual observations for this small boundary; they do not establish a general latency guarantee. Coverage below 80% correctly generated a warning, and the model retained its empirical-factor and terrain assumptions.

This verifies live processing and interoperability, not field accuracy or regional calibration. Compare known study areas with independent reference data before using estimates for decisions. Live credentials stay in the private runtime configuration and are excluded from source archives and Git.

The uploaded `server/.env.example` contained a database credential. It has been removed from the deliverable. Rotate that original database password; removing it from the current source does not revoke copies already shared or stored in repository history. The delivered ZIP excludes `.git`, runtime credentials, caches, dependency directories and build outputs.
