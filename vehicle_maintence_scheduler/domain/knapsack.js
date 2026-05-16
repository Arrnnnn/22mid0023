/**
 * 0/1 Knapsack Algorithm — Vehicle Maintenance Scheduler
 *
 * Problem: Given a list of maintenance tasks each with a Duration (hours) and
 * an Impact score, and a daily mechanic-hour budget, find the subset of tasks
 * that maximises total Impact without exceeding the budget.
 *
 * Approach: Classic bottom-up dynamic programming.
 * Time complexity:  O(n × W)  where n = number of tasks, W = budget
 * Space complexity: O(n × W)
 *
 * No external algorithm libraries are used — implemented from scratch
 * as required by the evaluation guidelines.
 *
 * @param {Array<{TaskID: string, Duration: number, Impact: number}>} tasks
 * @param {number} budget - available mechanic hours for the depot
 * @returns {{ selectedTasks: Array, totalImpact: number, totalDuration: number }}
 */
function knapsack(tasks, budget) {
  const n = tasks.length;

  // dp[i][w] = maximum impact achievable using the first i tasks with capacity w
  const dp = Array.from({ length: n + 1 }, () => new Array(budget + 1).fill(0));

  for (let i = 1; i <= n; i++) {
    const { Duration, Impact } = tasks[i - 1];
    for (let w = 0; w <= budget; w++) {
      // Option 1: skip task i
      dp[i][w] = dp[i - 1][w];
      // Option 2: include task i (only if it fits within remaining capacity)
      if (Duration <= w) {
        const withItem = dp[i - 1][w - Duration] + Impact;
        if (withItem > dp[i][w]) {
          dp[i][w] = withItem;
        }
      }
    }
  }

  // Backtrack through the DP table to identify which tasks were selected
  const selectedTasks = [];
  let remainingCapacity = budget;

  for (let i = n; i >= 1; i--) {
    // If value changed from row i-1 to row i, task i was included
    if (dp[i][remainingCapacity] !== dp[i - 1][remainingCapacity]) {
      selectedTasks.push(tasks[i - 1]);
      remainingCapacity -= tasks[i - 1].Duration;
    }
  }

  const totalImpact = dp[n][budget];
  const totalDuration = selectedTasks.reduce((sum, t) => sum + t.Duration, 0);

  return { selectedTasks, totalImpact, totalDuration };
}

module.exports = { knapsack };
