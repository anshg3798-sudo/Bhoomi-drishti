# Bhoomi-Drishti

Geospatial soil-erosion screening and conservation prototype built with React, Express and an Earth Engine processing worker.

## Phase 1: real area analysis

Open **Analyze area** (`/analysis`) to draw a rectangle or polygon, import a GeoJSON boundary, select vegetation dates and a complete rainfall year, and run geospatial analysis. It processes:

- Sentinel-2 surface reflectance: NDVI from B8 and B4 with SCL masking and a temporal median.
- CHIRPS daily rainfall: a complete calendar-year precipitation total.
- SRTM: elevation and terrain slope.
- SoilGrids: modeled 0–5 cm soil texture and organic carbon for an estimated metric K factor, or a supplied K.
- RUSLE: location-dependent, area-representative factors with visible assumptions, data coverage, source provenance and JSON export.

**Live processing needs an Earth Engine enabled project and server-side Google credentials.** Setting a project ID alone does not establish live data access. A successful Earth Engine computation is required before a result is labeled LIVE. Unavailable data or credentials return an error; the live endpoint never falls back to demo observations.

Run `npm run geo:setup` in `server` to install the Python worker. After connecting Google, `npm run geo:check` verifies provider, analysis projection and dataset metadata access; `npm run geo:smoke` runs a real example-area analysis.

See [PHASE1.md](PHASE1.md) for Google setup, Windows instructions, scientific methods, limits, API requests and verification.

## Local setup

Prerequisites: Node.js 22.12+ (or Node.js 24), npm; Python 3.10+ for real analysis. MongoDB is optional and is not required for the live processing pipeline.

```sh
cd server
npm ci
cp .env.example .env
# Edit .env: keep MONGO_URI blank if you do not need persistence.
# Configure Earth Engine separately using PHASE1.md.
npm run dev
```

In a second terminal:

```sh
cd client
npm ci
npm run dev
```

Open the Vite address, sign in or choose **Explore demo overview**, then select **Analyze area**. Demo accounts work without MongoDB and can access the local live-analysis route once Earth Engine is configured. The API defaults to port 5000. The Vite development proxy follows `PORT` from `server/.env`. Set a strong `JWT_SECRET` for deployment. No Google key belongs in the client.

## Current scope

The analysis page defaults to real area analysis and includes an explicit demo option. The existing overview, risk map, priority zones, flood/drought indices, forecasts and recommendations continue to use the seeded Assam/Meghalaya dataset. They are labeled DEMO. Their hydrology paths and forecast confidence are demonstration outputs, not live-derived measurements.

Live Phase 1 results do not include invented flood/drought indices, forecasts, river flow paths or conservation confidence percentages. The soil-loss result is a screening product of area-mean factors, not a validated field prediction or pixel-level erosion map. Rainfall erosivity and cover are empirical estimates; slope length and conservation practice remain explicit user assumptions.

## Structure

```text
client/src/
  pages/Analysis.jsx                  Real-area workflow and explicit demo mode
  components/AreaPicker.jsx           Rectangle/polygon drawing and GeoJSON import
  components/GeospatialResults.jsx    Quality, factors, sources, JSON export
server/
  controllers/geospatialController.js API status and error mapping
  services/areaValidation.js          Boundary, dates and factor validation
  services/geospatialService.js       Worker, provenance, cache, concurrency limits
  geospatial/earth_engine.py          Official Earth Engine SDK processing
  geospatial/requirements.txt         Python dependency
  tests/geospatial.test.js            Numerical, validation, cache and API tests
```

## API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Legacy data mode, provider configuration and database status |
| GET | `/api/analysis/geospatial/status` | Configuration state (not verified access), processing limits |
| POST | `/api/analysis/geospatial` | Authenticated live Polygon analysis |
| POST | `/api/analysis/run` | Legacy seeded full analysis, DEMO only |
| POST | `/api/analysis/rusle` | Manual factor calculation, or demo region factors |
| POST | `/api/analysis/forecast` | Demo forecast |
| POST | `/api/analysis/risk` | Demo risk indices |
| GET | `/api/regions` | Example region names and approximate bounding boxes |
| GET | `/api/priority-zones` | Demo rankings |

Existing authentication, recommendations and citizen-report routes remain available. Reports persist only when MongoDB is connected; otherwise their store is in memory.

## Verification and performance

```sh
cd server
npm test
# After installing geospatial/requirements.txt in your chosen environment:
python -m unittest discover -s geospatial -p 'test_*.py' -v
cd ../client
npm run build
npm run lint
```

Live analysis caches successful requests for one hour, shares matching in-flight work and runs at most two workers per API process. It limits each request to 110 seconds, 10,000 km² and 200 boundary vertices. Failures are not cached. Routes load on demand, so map and chart libraries are not all loaded on the landing page. Region-request cancellation prevents older responses replacing the current selection.

These controls are per process. Before a public deployment, replace demo account access with production authentication, add application-level rate limiting and use a shared queue/cache when scaling across instances.
