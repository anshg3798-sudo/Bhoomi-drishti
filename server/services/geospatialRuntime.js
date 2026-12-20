const fs = require("node:fs");
const path = require("node:path");

const serverDirectory = path.resolve(__dirname, "..");
function localPython(platform = process.platform) {
  return path.join(serverDirectory, ".venv", platform === "win32" ? "Scripts/python.exe" : "bin/python");
}
function resolvePython() {
  const explicit = process.env.GEE_PYTHON?.trim();
  if (explicit) return explicit;
  const local = localPython();
  return fs.existsSync(local) ? local : process.platform === "win32" ? "python" : "python3";
}

module.exports = { serverDirectory, localPython, resolvePython };
