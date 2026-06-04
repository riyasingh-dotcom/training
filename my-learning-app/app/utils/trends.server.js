import googleTrends from "google-trends-api";

// Max concurrent queries per batch — stays within Google's unofficial rate limit
const CHUNK_SIZE = 5;
// Delay between batches (ms) to avoid being throttled
const INTER_CHUNK_DELAY_MS = 300;

// Queries Google Trends interestOverTime for each product title individually.
// Returns a Map<title, score> where score is 0–100 (Google's interest index).
//
// Why individual queries (not batched)?
//   When multiple keywords are passed in one call, Google returns RELATIVE scores
//   (highest keyword = 100, others proportional to it). For fair cross-product
//   ranking we need ABSOLUTE scores — one keyword per call gives that directly.
//
// Performance note:
//   Each call takes ~200–500ms. Chunks of 5 run concurrently so total time is
//   roughly (Math.ceil(titles.length / 5) * 300ms) + network overhead.
//   For 10 products ≈ 1–2 seconds. For 50+ products consider caching scores.
function normalizeKeyword(title) {
  return title
    .toLowerCase()
    .replace(/premium|pro|anti-slip|adjustable|foldable|usb|rechargeable/gi, "")
    .replace(/\d+(\.\d+)?l/gi, "")
    .trim();
}
export async function getProductTrendScores(productTitles, country = "IN") {
  const scores = new Map();

  const startTime = new Date();
  startTime.setDate(startTime.getDate() - 30); // last 30 days of interest data

  for (let i = 0; i < productTitles.length; i += CHUNK_SIZE) {
    const chunk = productTitles.slice(i, i + CHUNK_SIZE);

    // Run this chunk concurrently; allSettled so one failure doesn't abort others
    await Promise.allSettled(
      chunk.map(async (title) => {
        try {
          const keyword = normalizeKeyword(title);

          const raw = await googleTrends.interestOverTime({
            keyword,
            geo: country,
            startTime,
            endTime: new Date(),
          });

          const data = JSON.parse(raw);
          const timeline = data?.default?.timelineData ?? [];

          // Take the most recent data point
          const latest = timeline[timeline.length - 1];
          // hasData[0] is false when Google has no data for that keyword/period
          const score =
            latest?.hasData?.[0] === true ? (latest.value?.[0] ?? 0) : 0;

          scores.set(title, score);
        } catch {
          // API blocked, rate-limited, or keyword returned no data — score 0
          scores.set(title, 0);
        }
      }),
    );

    // Pause between batches to avoid Google throttling
    if (i + CHUNK_SIZE < productTitles.length) {
      await new Promise((resolve) =>
        setTimeout(resolve, INTER_CHUNK_DELAY_MS),
      );
    }
  }

  return scores;
}
