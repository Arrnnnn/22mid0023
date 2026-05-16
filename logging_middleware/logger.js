const axios = require("axios");
require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });

// Valid values as per the AffordMed spec (lowercase only)
const VALID_STACKS = ["backend", "frontend"];
const VALID_LEVELS = ["debug", "info", "warn", "error", "fatal"];
const VALID_PACKAGES = [
  // backend only
  "cache", "controller", "cron_job", "db", "domain",
  "handler", "repository", "route", "service",
  // shared (backend + frontend)
  "auth", "config", "middleware", "utils",
];

/**
 * Reusable Log function — sends a structured log entry to the AffordMed
 * evaluation server. Must be called throughout the codebase to capture
 * the full lifecycle of the application.
 *
 * @param {string} stack   - "backend" | "frontend"
 * @param {string} level   - "debug" | "info" | "warn" | "error" | "fatal"
 * @param {string} pkg     - package name e.g. "handler", "db", "middleware"
 * @param {string} message - descriptive log message
 * @returns {Promise<object|undefined>} server response or undefined on failure
 */
async function Log(stack, level, pkg, message) {
  // Validate inputs before sending to avoid wasting API calls
  if (!VALID_STACKS.includes(stack)) {
    console.error(`[Logger] Invalid stack: "${stack}". Must be one of: ${VALID_STACKS.join(", ")}`);
    return;
  }
  if (!VALID_LEVELS.includes(level)) {
    console.error(`[Logger] Invalid level: "${level}". Must be one of: ${VALID_LEVELS.join(", ")}`);
    return;
  }
  if (!VALID_PACKAGES.includes(pkg)) {
    console.error(`[Logger] Invalid package: "${pkg}". Must be one of: ${VALID_PACKAGES.join(", ")}`);
    return;
  }

  const payload = {
    stack,
    level,
    package: pkg,
    message,
  };

  try {
    const response = await axios.post(
      process.env.LOG_SERVER_URL,
      payload,
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.ACCESS_TOKEN}`,
        },
      }
    );
    console.log(
      `[Logger] ✓ logID: ${response.data.logID} | ${level.toUpperCase()} | ${pkg} | ${message}`
    );
    return response.data;
  } catch (err) {
    const status = err.response ? err.response.status : "N/A";
    const errMsg = err.response ? JSON.stringify(err.response.data) : err.message;
    console.error(`[Logger] ✗ Failed to send log (HTTP ${status}): ${errMsg}`);
  }
}

module.exports = { Log };
