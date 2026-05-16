const axios = require("axios");
const { Log } = require("../../logging_middleware/logger");

const BASE_URL = "http://4.224.186.213/evaluation-service";

/**
 * Returns auth headers using the current ACCESS_TOKEN from environment.
 * Called at request time so a refreshed token is always used.
 */
function getAuthHeaders() {
  return {
    Authorization: `Bearer ${process.env.ACCESS_TOKEN}`,
    "Content-Type": "application/json",
  };
}

/**
 * Fetch all depots from the evaluation server.
 * Each depot: { ID: number, MechanicHours: number }
 *
 * @returns {Promise<Array>}
 */
async function fetchDepots() {
  try {
    await Log("backend", "debug", "repository", "GET /evaluation-service/depots");
    const response = await axios.get(`${BASE_URL}/depots`, {
      headers: getAuthHeaders(),
    });
    await Log(
      "backend",
      "info",
      "repository",
      `Depots response received: ${response.data.depots?.length} records`
    );
    return response.data.depots;
  } catch (err) {
    const status = err.response ? err.response.status : "N/A";
    await Log(
      "backend",
      "error",
      "repository",
      `Failed to fetch depots (HTTP ${status}): ${err.message}`
    );
    throw new Error(`Failed to fetch depots: ${err.message}`);
  }
}

/**
 * Fetch all vehicles (maintenance tasks) from the evaluation server.
 * Each vehicle: { TaskID: string, Duration: number, Impact: number }
 *
 * @returns {Promise<Array>}
 */
async function fetchVehicles() {
  try {
    await Log("backend", "debug", "repository", "GET /evaluation-service/vehicles");
    const response = await axios.get(`${BASE_URL}/vehicles`, {
      headers: getAuthHeaders(),
    });
    await Log(
      "backend",
      "info",
      "repository",
      `Vehicles response received: ${response.data.vehicles?.length} records`
    );
    return response.data.vehicles;
  } catch (err) {
    const status = err.response ? err.response.status : "N/A";
    await Log(
      "backend",
      "error",
      "repository",
      `Failed to fetch vehicles (HTTP ${status}): ${err.message}`
    );
    throw new Error(`Failed to fetch vehicles: ${err.message}`);
  }
}

module.exports = { fetchDepots, fetchVehicles };
