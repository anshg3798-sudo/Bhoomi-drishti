"""One bounded Earth Engine computation. JSON request on stdin, JSON result on stdout.

Uses the official SDK and Application Default Credentials, or a service account file.
No authentication prompts, synthetic observations, or fallback data in this worker.
"""
import calendar
import json
import os
import sys


def compute(request, ee):
    region = ee.Geometry(request["geometry"], proj="EPSG:4326", geodesic=False)
    reduction = dict(geometry=region, scale=30, crs="EPSG:6933", maxPixels=20_000_000, tileScale=4)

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
        raise ValueError("No Sentinel-2 scenes cover this area and period. Choose different dates.")
    if counts["rainDays"] != expected:
        raise ValueError(f"CHIRPS has {counts['rainDays']} of {expected} daily images for {year}. Select an earlier complete year.")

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


def main():
    try:
        import ee
    except ImportError:
        print(json.dumps({"error": "Install server/geospatial/requirements.txt and set GEE_PYTHON to that Python interpreter.", "code": "DEPENDENCY_MISSING"}))
        return
    try:
        request = json.load(sys.stdin)
        project = os.environ.get("GEE_PROJECT_ID", "").strip()
        if not project:
            raise ValueError("Set GEE_PROJECT_ID to an Earth Engine enabled Google Cloud project.")
        key_file = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
        if key_file:
            # Standard Google service account JSON; kept on the server only.
            import google.auth
            credentials, _ = google.auth.load_credentials_from_file(key_file, scopes=["https://www.googleapis.com/auth/earthengine", "https://www.googleapis.com/auth/cloud-platform"])
        else:
            import google.auth
            credentials, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/earthengine", "https://www.googleapis.com/auth/cloud-platform"])
        ee.Initialize(credentials=credentials, project=project)
        ee.data.setDeadline(90000)
        print(json.dumps({"data": compute(request, ee)}, allow_nan=False))
    except ValueError as error:
        print(json.dumps({"error": str(error), "code": "NO_DATA"}))
    except Exception:
        # SDK failures can include credential paths or signed URLs. Do not send
        # their raw text to browsers or logs. A local admin can run SDK diagnostics.
        print(json.dumps({"error": "Earth Engine could not process the request. Check server credentials, project registration, dataset access and quota, then retry.", "code": "PROVIDER_UNAVAILABLE"}))


if __name__ == "__main__":
    main()
