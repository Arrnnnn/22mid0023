require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const express = require("express");
const { Log } = require("../logging_middleware/logger");
const { fetchDepots, fetchVehicles } = require("./service/depotService");
const { knapsack } = require("./domain/knapsack");

const app = express();

// Parse JSON bodies gracefully
app.use((req, res, next) => {
  express.json()(req, res, (err) => {
    if (err) return next();
    next();
  });
});

// ── Logging Middleware — integrated as the FIRST middleware ───────────────────
app.use(async (req, res, next) => {
  await Log(
    "backend",
    "info",
    "middleware",
    `Incoming request: ${req.method} ${req.originalUrl}`
  );
  next();
});

// ── GET /schedule ─────────────────────────────────────────────────────────────
// Fetches depots + vehicles from the AffordMed evaluation server,
// runs 0/1 Knapsack per depot to maximise operational impact within
// the available mechanic-hour budget, and returns the optimal schedule.
app.get("/schedule", async (req, res) => {
  await Log("backend", "info", "route", "Schedule endpoint hit — starting vehicle scheduling");

  try {
    // Step 1: Fetch depots
    await Log("backend", "debug", "service", "Fetching depots from evaluation server");
    const depots = await fetchDepots();
    await Log("backend", "info", "service", `Fetched ${depots.length} depots successfully`);

    // Step 2: Fetch vehicles (tasks)
    await Log("backend", "debug", "service", "Fetching vehicles from evaluation server");
    const vehicles = await fetchVehicles();
    await Log("backend", "info", "service", `Fetched ${vehicles.length} vehicles successfully`);

    // Step 3: Run knapsack for each depot
    await Log("backend", "debug", "domain", "Running knapsack algorithm for each depot");
    const results = [];

    for (const depot of depots) {
      await Log(
        "backend",
        "debug",
        "domain",
        `Knapsack for depot ${depot.ID} — budget: ${depot.MechanicHours} hours, tasks: ${vehicles.length}`
      );

      const { selectedTasks, totalImpact, totalDuration } = knapsack(
        vehicles,
        depot.MechanicHours
      );

      await Log(
        "backend",
        "info",
        "domain",
        `Depot ${depot.ID}: selected ${selectedTasks.length} tasks | impact=${totalImpact} | duration=${totalDuration}/${depot.MechanicHours} hrs`
      );

      results.push({
        depotID: depot.ID,
        mechanicHoursBudget: depot.MechanicHours,
        totalDurationUsed: totalDuration,
        totalImpactScore: totalImpact,
        scheduledTasks: selectedTasks,
      });
    }

    await Log(
      "backend",
      "info",
      "route",
      `Scheduling complete for ${results.length} depots`
    );

    return res.status(200).json({ success: true, schedule: results });
  } catch (err) {
    await Log("backend", "error", "handler", `Scheduling failed: ${err.message}`);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ── 404 handler ───────────────────────────────────────────────────────────────
app.use(async (req, res) => {
  await Log("backend", "warn", "route", `Route not found: ${req.method} ${req.originalUrl}`);
  res.status(404).json({ error: "Route not found" });
});

// ── Global error handler ──────────────────────────────────────────────────────
app.use(async (err, req, res, next) => {
  await Log("backend", "error", "middleware", `Unhandled error: ${err.message}`);
  res.status(500).json({ error: "Internal server error" });
});

// ── Start server ──────────────────────────────────────────────────────────────
const PORT = process.env.SCHEDULER_PORT || 4001;
app.listen(PORT, async () => {
  console.log(`Vehicle Maintenance Scheduler running on http://localhost:${PORT}`);
  await Log("backend", "info", "config", `Scheduler started on port ${PORT}`);
});
