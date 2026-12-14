import { expect, it } from "vitest";
import { readBoundedPages } from "../boundedQuery";

it("continues at the last included snapshot, preserving ties and refusing partial totals", async () => {
  const rows = [0, 1, 2, 3, 4].map((id) => ({ id, date: "same" }));
  const query = (start: number): FirebaseFirestore.Query =>
    ({
      limit: (count: number) => ({
        get: async () => ({ docs: rows.slice(start, start + count) }),
      }),
      startAfter: (row: (typeof rows)[number]) => query(rows.indexOf(row) + 1),
    }) as unknown as FirebaseFirestore.Query;
  await expect(readBoundedPages(query(0), 2)).resolves.toEqual(rows);
  await expect(readBoundedPages(query(0), 2, 2)).rejects.toMatchObject({
    status: 503,
  });
});
