require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
const express = require("express");
const axios = require("axios");
const { Log } = require("../logging_middleware/logger");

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

// ── Constants ─────────────────────────────────────────────────────────────────
const NOTIFICATION_API = "http://4.224.186.213/evaluation-service/notifications";

/**
 * Type weights for priority scoring.
 * Placement is most critical, then Result, then Event.
 */
const TYPE_WEIGHT = {
  Placement: 3,
  Result: 2,
  Event: 1,
};

/**
 * Compute a priority score for a notification.
 *
 * Formula: priorityScore = typeWeight × 10 + recencyScore × 10
 * recencyScore = 1 / (1 + ageInHours)  — decays toward 0 as notification ages
 *
 * This ensures type always dominates, but a very recent lower-type notification
 * can outrank an old higher-type one within a reasonable window.
 *
 * @param {{ Type: string, Timestamp: string }} notification
 * @returns {number}
 */
function computePriorityScore(notification) {
  const weight = TYPE_WEIGHT[notification.Type] ?? 1;
  const ageMs = Date.now() - new Date(notification.Timestamp).getTime();
  const ageInHours = ageMs / (1000 * 60 * 60);
  const recencyScore = 1 / (1 + ageInHours);
  return weight * 10 + recencyScore * 10;
}

/**
 * Min-Heap — used to maintain the top-N notifications efficiently.
 *
 * Why a min-heap?
 * We keep the N highest-scoring items. The heap's minimum is always at the top,
 * so we can quickly check if a new item beats the current worst in the top-N.
 * Insertion: O(log N) — far better than re-sorting the full list each time.
 *
 * This is important for the "new notifications keep coming in" requirement
 * mentioned in Stage 6.
 */
class MinHeap {
  constructor() {
    this.heap = [];
  }

  size() {
    return this.heap.length;
  }

  peek() {
    return this.heap[0];
  }

  push(item) {
    this.heap.push(item);
    this._bubbleUp(this.heap.length - 1);
  }

  pop() {
    const top = this.heap[0];
    const last = this.heap.pop();
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this._sinkDown(0);
    }
    return top;
  }

  _bubbleUp(i) {
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (this.heap[i].priorityScore < this.heap[parent].priorityScore) {
        [this.heap[i], this.heap[parent]] = [this.heap[parent], this.heap[i]];
        i = parent;
      } else break;
    }
  }

  _sinkDown(i) {
    const n = this.heap.length;
    while (true) {
      let smallest = i;
      const left = 2 * i + 1;
      const right = 2 * i + 2;
      if (left < n && this.heap[left].priorityScore < this.heap[smallest].priorityScore)
        smallest = left;
      if (right < n && this.heap[right].priorityScore < this.heap[smallest].priorityScore)
        smallest = right;
      if (smallest !== i) {
        [this.heap[i], this.heap[smallest]] = [this.heap[smallest], this.heap[i]];
        i = smallest;
      } else break;
    }
  }
}

/**
 * Select the top-N notifications by priority score using a min-heap.
 * Time complexity: O(total × log N)
 *
 * @param {Array} notifications - all notifications from the API
 * @param {number} n - how many top notifications to return
 * @returns {Array} top N notifications sorted by priority descending
 */
function getTopNByPriority(notifications, n) {
  const heap = new MinHeap();

  for (const notif of notifications) {
    const scored = { ...notif, priorityScore: computePriorityScore(notif) };

    if (heap.size() < n) {
      heap.push(scored);
    } else if (scored.priorityScore > heap.peek().priorityScore) {
      // New item beats the current minimum — evict minimum, add new item
      heap.pop();
      heap.push(scored);
    }
  }

  // Extract all items and sort descending by priority score
  const result = [];
  while (heap.size() > 0) result.push(heap.pop());
  return result.sort((a, b) => b.priorityScore - a.priorityScore);
}

// ── GET /priority-inbox ───────────────────────────────────────────────────────
// Fetches all notifications from the AffordMed evaluation server,
// scores each one using type weight + recency, and returns the top N.
// Query param: ?n=10 (default 10)
app.get("/priority-inbox", async (req, res) => {
  const n = parseInt(req.query.n) || 10;

  await Log(
    "backend",
    "info",
    "route",
    `Priority inbox requested — top ${n} notifications`
  );

  try {
    // Fetch all notifications from evaluation server
    await Log(
      "backend",
      "debug",
      "service",
      "Fetching notifications from evaluation server"
    );

    const response = await axios.get(NOTIFICATION_API, {
      headers: {
        Authorization: `Bearer ${process.env.ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
    });

    const notifications = response.data.notifications;

    await Log(
      "backend",
      "info",
      "service",
      `Fetched ${notifications.length} notifications successfully`
    );

    // Score and select top N using min-heap
    await Log(
      "backend",
      "debug",
      "domain",
      `Scoring ${notifications.length} notifications, selecting top ${n} by priority`
    );

    const topN = getTopNByPriority(notifications, n);

    await Log(
      "backend",
      "info",
      "domain",
      `Top ${n} selected — highest: score=${topN[0]?.priorityScore?.toFixed(2)}, type=${topN[0]?.Type}, msg="${topN[0]?.Message}"`
    );

    return res.status(200).json({
      success: true,
      total: notifications.length,
      showing: topN.length,
      priorityInbox: topN,
    });
  } catch (err) {
    const status = err.response ? err.response.status : "N/A";
    await Log(
      "backend",
      "error",
      "handler",
      `Failed to process priority inbox (HTTP ${status}): ${err.message}`
    );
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
const PORT = process.env.NOTIFICATIONS_PORT || 4002;
app.listen(PORT, async () => {
  console.log(`Campus Notifications BE running on http://localhost:${PORT}`);
  await Log("backend", "info", "config", `Notifications service started on port ${PORT}`);
});
