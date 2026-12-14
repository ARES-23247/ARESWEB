import { afterEach, expect, it, vi } from "vitest";
import { loadOutreachMetrics, publishedCount } from "@/lib/publicImpact";

afterEach(() => vi.unstubAllGlobals());

it("distinguishes verified zero totals from failed and malformed counts", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ logs: [] }))
    .mockResolvedValueOnce(Response.json({ awards: [] }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ seasons: [null] }))
    .mockResolvedValueOnce(Response.json({ awards: [], hasMore: true }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetchMock);
  await expect(loadOutreachMetrics(50)).resolves.toEqual([]);
  await expect(publishedCount("awards")).resolves.toBe(0);
  await expect(publishedCount("seasons")).rejects.toThrow(/Unable/);
  await expect(publishedCount("seasons")).rejects.toThrow(/Invalid/);
  await expect(publishedCount("awards")).rejects.toThrow(/Incomplete/);
  await expect(loadOutreachMetrics(100)).rejects.toThrow(/503/);
});

it("rejects incomplete, cyclic and over-budget outreach reports", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ logs: [{ hours: -1 }] }))
    .mockResolvedValueOnce(Response.json({ logs: [], hasMore: true }))
    .mockResolvedValueOnce(Response.json({ logs: [], nextCursor: "repeat" }))
    .mockResolvedValueOnce(Response.json({ logs: [], nextCursor: "repeat" }))
    .mockImplementation(() =>
      Response.json({
        logs: [],
        nextCursor: "c" + fetchMock.mock.calls.length,
      }),
    );
  vi.stubGlobal("fetch", fetchMock);
  await expect(loadOutreachMetrics(100)).rejects.toThrow(
    /Invalid outreach response/,
  );
  await expect(loadOutreachMetrics(100)).rejects.toThrow(
    /Invalid outreach statistics/,
  );
  await expect(loadOutreachMetrics(100)).rejects.toThrow(/Incomplete/);
  await expect(loadOutreachMetrics(100)).rejects.toThrow(/Incomplete/);
  await expect(loadOutreachMetrics(100)).rejects.toThrow(
    /complete outreach totals/,
  );
});
