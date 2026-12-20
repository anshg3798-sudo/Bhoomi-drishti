"""One bounded Earth Engine computation. JSON request on stdin, JSON result on stdout.

Uses the official SDK and Application Default Credentials, or a service account file.
No authentication prompts, synthetic observations, or fallback data in this worker.
"""
import calendar
import json
import os
import sys
from datetime import datetime, timezone


class NoDataError(ValueError):
    """Only safe, user-facing environmental data errors use this type."""


class ConfigurationError(Exception):
    pass


# Earth Engine does not resolve the EPSG:6933 authority code in this runtime.
# Supply its WGS84 cylindrical equal-area definition explicitly in supported WKT.
ANALYSIS_CRS_WKT = (
    'PROJCS["WGS 84 / NSIDC EASE-Grid 2.0 Global",'
    'GEOGCS["WGS 84",DATUM["WGS_1984",'
    'SPHEROID["WGS 84",6378137,298.257223563]],'
    'PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],'
    'PROJECTION["Cylindrical_Equal_Area"],'
    'PARAMETER["standard_parallel_1",30],'
    'PARAMETER["central_meridian",0],'
    'PARAMETER["false_easting",0],PARAMETER["false_northing",0],'
    'UNIT["metre",1]]'
)


def compute(request, ee):
    region = ee.Geometry(request["geometry"], proj="EPSG:4326", geodesic=False)
    reduction = dict(geometry=region, scale=30, crs=ANALYSIS_CRS_WKT, maxPixels=20_000_000, tileScale=4)

    def mean(image, scale=30):
        return image.reduceRegion(reducer=ee.Reducer.mean(), **{**reduction, "scale": scale})

    def ndvi_image(image):
        scl = image.select("SCL")
        # Retain vegetation, bare land, and unclassified land only. Water, cloud,
        # cirrus, shadows, snow, saturated and missing pixels are not soil surfaces.
        land = scl.eq(4).Or(scl.eq(5)).Or(scl.eq(7))
        red, nir = image.select("B4"), image.select("B8")
        denominator = nir.add(red)
        return (nir.subtract(red).divide(denominator)
                .updateMask(land.And(denominator.gt(0)))
                .rename("ndvi").copyProperties(image, ["system:time_start"]))

    scenes = (ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
              .filterBounds(region).filterDate(request["startDate"], request["endDate"]))
    # Fetch counts before building a composite so empty collections yield a useful error.
    year = request["rainfallYear"]
    rain = (ee.ImageCollection("UCSB-CHG/CHIRPS/DAILY")
            .filterDate(f"{year}-01-01", f"{year + 1}-01-01").select("precipitation"))
    counts = ee.Dictionary({"scenes": scenes.size(), "rainDays": rain.size()}).getInfo()
    expected = 366 if calendar.isleap(year) else 365
    if not counts["scenes"]:
        raise NoDataError("No Sentinel-2 scenes cover this area and period. Choose different dates.")
    if counts["rainDays"] != expected:
        raise NoDataError(f"CHIRPS has {counts['rainDays']} of {expected} daily images for {year}. Select an earlier complete year.")

    ndvi = scenes.map(ndvi_image).median().rename("ndvi")
    annual_rain = rain.sum().rename("rainfall")
    # Prevent a pixel with missing daily data from appearing to have a full-year sum.
    annual_rain = annual_rain.updateMask(rain.count().eq(expected))
    elevation = ee.Image("USGS/SRTMGL1_003").select("elevation")
    slope = ee.Terrain.slope(elevation).rename("slope")
    theta = slope.multiply(3.141592653589793 / 180).sin()
    ls = (theta.pow(2).multiply(65.41).add(theta.multiply(4.56)).add(0.065)
          .multiply((request["slopeLengthM"] / 22.13) ** 0.5).rename("LS"))
    # Van der Knijff et al. (2000) screening cover relationship, not a measured C.
    cover_ndvi = ndvi.clamp(0, 0.99)
    cover = cover_ndvi.multiply(-2).divide(ee.Image(1).subtract(cover_ndvi)).exp().rename("C")
    # Empirical Indian rainfall-total proxy. EI30 erosivity cannot be measured
    # from daily CHIRPS totals. Expose this assumption on every result.
    erosivity = annual_rain.multiply(0.363).add(79).rename("R")

    if request["soilK"] is None:
        def soil(prop):
            return ee.Image(f"projects/soilgrids-isric/{prop}_mean").select(f"{prop}_0-5cm_mean")
        # SoilGrids textures: g/kg -> percent. SOC: dg/kg -> percent carbon.
        sand, silt, clay, carbon = soil("sand").divide(10), soil("silt").divide(10), soil("clay").divide(10), soil("soc").divide(100)
        sn1 = ee.Image(1).subtract(sand.divide(100))
        a = sand.multiply(-0.0256).multiply(ee.Image(1).subtract(silt.divide(100))).exp().multiply(0.3).add(0.2)
        b = silt.divide(clay.add(silt)).pow(0.3)
        c = ee.Image(1).subtract(carbon.multiply(0.25).divide(carbon.add(carbon.multiply(-2.95).add(3.72).exp())))
        d = ee.Image(1).subtract(sn1.multiply(0.7).divide(sn1.add(sn1.multiply(22.9).subtract(5.51).exp())))
        soil_k = a.multiply(b).multiply(c).multiply(d).multiply(0.1317).rename("K")
        soil_k = soil_k.updateMask(clay.add(silt).gt(0))
    else:
        soil_k = ee.Image.constant(request["soilK"]).rename("K")

    # Common terrestrial support for representative factors. Never substitute
    # missing soil/terrain/cloud values with zero or a regional demo constant.
    factors = ee.Image.cat([erosivity, soil_k, ls, cover])
    common_mask = factors.mask().reduce(ee.Reducer.min()).gt(0)
    factors = factors.updateMask(common_mask)
    pixel_area = ee.Image.pixelArea()
    area_m2 = pixel_area.rename("area").reduceRegion(ee.Reducer.sum(), **reduction).get("area")
    valid_m2 = pixel_area.updateMask(common_mask).rename("valid").reduceRegion(ee.Reducer.sum(), **reduction).get("valid")
    ndvi_m2 = pixel_area.updateMask(ndvi.mask()).rename("ndviArea").reduceRegion(ee.Reducer.sum(), **reduction).get("ndviArea")
    # Environmental summaries use the explicit analysis grid, including for small
    # boundaries that do not contain a coarse CHIRPS pixel center. Nearest-neighbor
    # resampling adds no spatial rainfall information.
    result = ee.Dictionary({
        "counts": counts,
        "factors": mean(factors),
        "ndvi": mean(ndvi),
        "terrain": mean(ee.Image.cat([elevation, slope])),
        "rainfall": mean(annual_rain),
        "areaM2": area_m2,
        "validAreaM2": valid_m2,
        "ndviAreaM2": ndvi_m2,
    }).getInfo()
    return result


def initialize(ee):
    project = os.environ.get("GEE_PROJECT_ID", "").strip()
    if not project:
        raise ConfigurationError("Set GEE_PROJECT_ID in server/.env to an Earth Engine enabled Google Cloud project.")
    import google.auth
    scopes = ["https://www.googleapis.com/auth/earthengine", "https://www.googleapis.com/auth/cloud-platform"]
    key_file = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
    if key_file:
        credentials, _ = google.auth.load_credentials_from_file(key_file, scopes=scopes)
    else:
        credentials, _ = google.auth.default(scopes=scopes)
    ee.Initialize(credentials=credentials, project=project)
    ee.data.setDeadline(90000)
    return project


def check_access(ee, project):
    # This is an actual authenticated provider query, not a configured flag.
    # Check dataset metadata without processing a user area or inventing observations.
    checks = ee.Dictionary({
        "computeProbe": ee.Number(1),
        "analysisProjection": ee.Projection(ANALYSIS_CRS_WKT),
        "sentinelBands": ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED").first().bandNames(),
        "rainfallBands": ee.ImageCollection("UCSB-CHG/CHIRPS/DAILY").first().bandNames(),
        "terrainBands": ee.Image("USGS/SRTMGL1_003").bandNames(),
        "soilBands": ee.Image("projects/soilgrids-isric/clay_mean").bandNames(),
    }).getInfo()
    return {"provider": "Google Earth Engine", "project": project,
            "verifiedAt": datetime.now(timezone.utc).isoformat(), "checks": checks,
            "note": "Provider compute and dataset metadata access verified; run an area analysis to verify observations and coverage."}


def main():
    try:
        import ee
    except ImportError:
        print(json.dumps({"error": "Run npm run geo:setup in server, or install geospatial/requirements.txt in GEE_PYTHON.", "code": "DEPENDENCY_MISSING"}))
        return
    try:
        project = initialize(ee)
    except ConfigurationError as error:
        print(json.dumps({"error": str(error), "code": "PROVIDER_NOT_CONFIGURED"}))
        return
    except Exception:
        # No raw SDK messages: credential failures can include private paths/URLs.
        print(json.dumps({"error": "Google credentials or Earth Engine project access are unavailable. Configure ADC or GOOGLE_APPLICATION_CREDENTIALS, verify project registration and permissions, then run npm run geo:check.", "code": "AUTHENTICATION_FAILED"}))
        return
    try:
        if "--check" in sys.argv[1:]:
            data = check_access(ee, project)
        else:
            data = compute(json.load(sys.stdin), ee)
        print(json.dumps({"data": data}, allow_nan=False))
    except NoDataError as error:
        print(json.dumps({"error": str(error), "code": "NO_DATA"}))
    except Exception:
        print(json.dumps({"error": "Earth Engine could not process the request. Check dataset access and quota, then retry with a smaller area or shorter period.", "code": "PROVIDER_UNAVAILABLE"}))


if __name__ == "__main__":
    main()
