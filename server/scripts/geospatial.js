const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { serverDirectory, localPython } = require("../services/geospatialRuntime");
require("dotenv").config({ path: path.join(serverDirectory, ".env") });

function run(command, args, timeout = 120000) {
  const result = spawnSync(command, args, { cwd: serverDirectory, stdio: "inherit", shell: false, timeout, windowsHide: true });
  if (result.error || result.status !== 0) {
    throw new Error(result.error?.code === "ENOENT" ? "Python is unavailable. Install Python 3.10+ and add it to PATH, or set GEE_PYTHON." : "Setup command failed. Check the error above and retry.");
  }
}

async function main() {
  const action = process.argv[2];
  if (action === "setup") {
    const interpreter = localPython();
    if (!fs.existsSync(interpreter)) {
      // Bootstrap from installed Python, never from a copied virtual environment.
      let bootstrap;
      const candidates = process.env.GEE_PYTHON?.trim() ? [[process.env.GEE_PYTHON.trim()]] : process.platform === "win32" ? [["py", "-3"], ["python"]] : [["python3"], ["python"]];
      for (const candidate of candidates) {
        const probe = spawnSync(candidate[0], [...candidate.slice(1), "-c", "import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)"], { stdio: "ignore", shell: false, timeout: 10000 });
        if (!probe.error && probe.status === 0) { bootstrap = candidate; break; }
      }
      if (!bootstrap) throw new Error("Install Python 3.10+ and add it to PATH, then run npm run geo:setup again.");
      run(bootstrap[0], [...bootstrap.slice(1), "-m", "venv", path.join(serverDirectory, ".venv")]);
    }
    run(interpreter, ["-m", "pip", "install", "--disable-pip-version-check", "--no-cache-dir", "-r", "geospatial/requirements.txt"], 300000);
    console.log("\nGeospatial Python environment installed. Leave GEE_PYTHON empty to use server/.venv automatically.");
    console.log("Next: set GEE_PROJECT_ID, configure Google Application Default Credentials or a service account, then run npm run geo:check.");
  } else if (action === "smoke") {
    const { analyze } = require("../services/geospatialService");
    console.log("Running a live integration check on a fixed example boundary near Guwahati (2024 vegetation, 2023 rainfall).");
    const request = {
      name: "Guwahati example — live integration check",
      geometry: { type: "Polygon", coordinates: [[[91.65, 26.10], [91.68, 26.10], [91.68, 26.12], [91.65, 26.12], [91.65, 26.10]]] },
      startDate: "2024-01-01", endDate: "2024-04-01", rainfallYear: 2023
    };
    try {
      const result = await analyze(request);
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      console.error(`${error.code || "ANALYSIS_FAILED"}: ${error.message}`);
      process.exitCode = 1;
    }
  } else if (action === "check") {
    const { runWorker } = require("../services/geospatialService");
    try {
      const result = await runWorker(null, { check: true });
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      console.error(`${error.code || "CHECK_FAILED"}: ${error.message}`);
      process.exitCode = 1;
    }
  } else {
    throw new Error("Use npm run geo:setup to install Python dependencies npm run geo:check to verify Earth Engine access, or npm run geo:smoke to test a real area.");
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
