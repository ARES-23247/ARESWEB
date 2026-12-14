type OutreachMetrics = { hours: number; peopleReached: number };

export async function loadOutreachMetrics(
  limit: 50 | 100,
): Promise<OutreachMetrics[]> {
  const logs: OutreachMetrics[] = [];
  const seen = new Set<string>();
  let suffix = "";
  for (let page = 0; page < 1000 / limit; page++) {
    const response = await fetch(`/api/outreach?limit=${limit}${suffix}`);
    if (!response.ok)
      throw new Error(
        `HTTP ${response.status}: Unable to load outreach records.`,
      );
    const data = await response.json();
    if (
      !Array.isArray(data?.logs) ||
      data.logs.length > limit ||
      data.success === false
    ) {
      throw new Error("Invalid outreach response.");
    }
    for (const log of data.logs) {
      if (
        !Number.isFinite(log?.hours) ||
        log.hours < 0 ||
        !Number.isFinite(log.peopleReached) ||
        log.peopleReached < 0
      ) {
        throw new Error("Invalid outreach statistics.");
      }
      logs.push(log);
    }
    const cursor = data.nextCursor;
    if (
      cursor == null &&
      (data.hasMore === false || data.hasMore === undefined)
    )
      return logs;
    if (
      typeof cursor !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(cursor) ||
      seen.has(cursor) ||
      data.hasMore === false
    )
      throw new Error("Incomplete outreach records.");
    seen.add(cursor);
    suffix = `&cursor=${encodeURIComponent(cursor)}`;
  }
  throw new Error("Unable to verify complete outreach totals.");
}

export async function publishedCount(
  key: "seasons" | "awards",
): Promise<number> {
  const response = await fetch(`/api/${key}`);
  if (!response.ok)
    throw new Error("Unable to load live public impact records.");
  const data = await response.json();
  const rows = data?.[key];
  if (
    !Array.isArray(rows) ||
    data.success === false ||
    data.hasMore ||
    data.nextCursor
  ) {
    throw new Error(`Incomplete ${key} records.`);
  }
  for (const row of rows) {
    if (typeof row?.id !== "string" || !row.id)
      throw new Error(`Invalid ${key} record.`);
  }
  return rows.length;
}
