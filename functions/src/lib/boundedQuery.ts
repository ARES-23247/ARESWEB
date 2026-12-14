import { ApiError } from "../middleware/errorHandler";

/**
 * For complete reports only. Firestore uses document ID as its final ordering
 * key, so snapshot cursors also advance over equal field values. Never return
 * a partial aggregate if the read budget is exhausted.
 */
export async function readBoundedPages(
  query: FirebaseFirestore.Query,
  pageSize: number,
  maxPages = 8,
): Promise<FirebaseFirestore.QueryDocumentSnapshot[]> {
  const documents: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  let page = query;
  for (let index = 0; index < maxPages; index++) {
    const { docs } = await page.limit(pageSize + 1).get();
    documents.push(...docs.slice(0, pageSize));
    if (docs.length <= pageSize) return documents;
    page = query.startAfter(docs[pageSize - 1]);
  }
  throw new ApiError(
    503,
    "The complete report is too large to load safely.",
    "REPORT_LIMIT",
  );
}
