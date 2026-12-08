import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentSlugConflictError, DOCUMENT_PAGE_SIZE, useDocumentSync, } from "@/hooks/useDocumentSync";

const firestoreMocks = vi.hoisted(() => ({
  collection: vi.fn(() => ({ kind: "collection" })),
  deleteField: vi.fn(() => ({ kind: "deleteField" })),
  doc: vi.fn((...parts: string[]) => ({ kind: "doc", parts })),
  limit: vi.fn((count: number) => ({ kind: "limit", count })),
  onSnapshot: vi.fn(),
  orderBy: vi.fn(() => ({ kind: "orderBy" })),
  query: vi.fn((...parts: unknown[]) => ({ kind: "query", parts })),
  runTransaction: vi.fn(),
  updateDoc: vi.fn(() => Promise.resolve()),
  getDocs: vi.fn(),
}));

vi.mock("firebase/firestore", () => ({
  collection: firestoreMocks.collection,
  deleteField: firestoreMocks.deleteField,
  doc: firestoreMocks.doc,
  limit: firestoreMocks.limit,
  onSnapshot: firestoreMocks.onSnapshot,
  orderBy: firestoreMocks.orderBy,
  query: firestoreMocks.query,
  runTransaction: firestoreMocks.runTransaction,
  updateDoc: firestoreMocks.updateDoc,
  getDocs: firestoreMocks.getDocs,
}));

vi.mock("@/lib/firebase", () => ({ db: { kind: "database" } }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: { uid: "member-1", displayName: "Member", photoURL: null },
  }),
  useOptionalAuth: () => undefined,
}));

interface SnapshotShape {
  docs: unknown[];
  empty: boolean;
  size: number;
  metadata: { fromCache: boolean };
}

function subscribeWith(snapshot: SnapshotShape) {
  firestoreMocks.onSnapshot.mockImplementation((
    _query: unknown,
    _options: unknown,
    next: (value: SnapshotShape) => void,
  ) => {
    next(snapshot);
    return vi.fn();
  });
}

const payload = {
  title: "Safety Manual",
  category: "guide",
  sortOrder: 0,
  description: "A manual",
  content: "# Safety",
  status: "draft",
  isDeleted: 0,
  displayInAreslib: 0,
  displayInMathCorner: 0,
  displayInScienceCorner: 0,
  isPortfolio: 0,
  isExecutiveSummary: 0,
};

describe("useDocumentSync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true, });
  });

  it("treats an empty server snapshot as connected rather than sandbox data", async () => {
    subscribeWith({ docs: [], empty: true, size: 0, metadata: { fromCache: false }, });
    const { result } = renderHook(() => useDocumentSync("documents", (record) => record.isDeleted !== 1));

    await waitFor(() => expect(result.current.loadingList).toBe(false));
    expect(result.current.connectionState).toBe("connected");
    expect(result.current.isLive).toBe(true);
    expect(result.current.docs).toEqual([]);
  });

  it("distinguishes offline cache and listener errors", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false, });
    subscribeWith({ docs: [], empty: true, size: 0, metadata: { fromCache: true }, });
    const offlineHook = renderHook(() => useDocumentSync("documents", () => true));
    await waitFor(() => expect(offlineHook.result.current.connectionState).toBe("offline"));
    offlineHook.unmount();

    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true, });
    firestoreMocks.onSnapshot.mockImplementation((
      _query: unknown,
      _options: unknown,
      _next: unknown,
      error: (value: Error & { code?: string }) => void,
    ) => {
      const failure = Object.assign(new Error("permission denied"), { code: "permission-denied", });
      error(failure);
      return vi.fn();
    });
    const errorHook = renderHook(() => useDocumentSync("documents", () => true));
    await waitFor(() => expect(errorHook.result.current.connectionState).toBe("error"));
    expect(errorHook.result.current.listError).toContain("permission-denied");
  });

  it("loads records in bounded groups", async () => {
    const docs = Array.from({ length: DOCUMENT_PAGE_SIZE }, (_, index) => ({
      id: `doc-${index}`,
      data: () => ({ ...payload, title: `Document ${index}` }),
    }));
    subscribeWith({
      docs,
      empty: false,
      size: docs.length,
      metadata: { fromCache: false },
    });
    const { result } = renderHook(() =>
      useDocumentSync("documents", () => true),
    );

    await waitFor(() =>
      expect(result.current.docs).toHaveLength(DOCUMENT_PAGE_SIZE),
    );
    expect(firestoreMocks.limit).toHaveBeenCalledWith(DOCUMENT_PAGE_SIZE);
    expect(result.current.hasMore).toBe(true);

    act(() => result.current.loadMore());
    expect(firestoreMocks.limit).toHaveBeenLastCalledWith(
      DOCUMENT_PAGE_SIZE * 2,
    );
  });

  it("atomically rejects a create that would overwrite an existing slug", async () => {
    subscribeWith({
      docs: [],
      empty: true,
      size: 0,
      metadata: { fromCache: false },
    });
    const transactionSet = vi.fn();
    firestoreMocks.runTransaction.mockImplementation(
      async (
        _db: unknown,
        callback: (transaction: {
          get: () => Promise<{ exists: () => boolean }>;
          set: typeof transactionSet;
        }) => Promise<void>,
      ) =>
        callback({
          get: async () => ({ exists: () => true }),
          set: transactionSet,
        }),
    );
    const { result } = renderHook(() =>
      useDocumentSync("documents", () => true),
    );

    await expect(
      result.current.saveDoc("safety", payload, "Member", "", {
        isCreate: true,
      }),
    ).rejects.toBeInstanceOf(DocumentSlugConflictError);
    expect(transactionSet).not.toHaveBeenCalled();
  });

  it("merges website edits so server-owned Drive metadata is preserved", async () => {
    subscribeWith({
      docs: [],
      empty: true,
      size: 0,
      metadata: { fromCache: false },
    });
    const transactionSet = vi.fn();
    firestoreMocks.runTransaction.mockImplementation(
      async (
        _db: unknown,
        callback: (transaction: {
          get: () => Promise<{ exists: () => boolean }>;
          set: typeof transactionSet;
        }) => Promise<void>,
      ) =>
        callback({
          get: async () => ({ exists: () => false }),
          set: transactionSet,
        }),
    );
    const { result } = renderHook(() =>
      useDocumentSync("documents", () => true),
    );

    await act(() =>
      result.current.saveDoc("drive-file", payload, "Member", ""),
    );
    expect(transactionSet).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      payload,
      { merge: true },
    );
  });

  it("creates a private ownership record in the same transaction as a member draft", async () => {
    subscribeWith({
      docs: [],
      empty: true,
      size: 0,
      metadata: { fromCache: false },
    });
    const transactionSet = vi.fn();
    firestoreMocks.runTransaction.mockImplementation(
      async (
        _db: unknown,
        callback: (transaction: {
          get: () => Promise<{ exists: () => boolean }>;
          set: typeof transactionSet;
        }) => Promise<void>,
      ) =>
        callback({
          get: async () => ({ exists: () => false }),
          set: transactionSet,
        }),
    );
    const { result } = renderHook(() =>
      useDocumentSync("documents", () => true),
    );

    await act(() =>
      result.current.saveDoc("member-draft", payload, "Member", "", {
        isCreate: true,
      }),
    );

    expect(firestoreMocks.doc).toHaveBeenCalledWith(
      expect.anything(),
      "content_owners",
      "documents__member-draft",
    );
    expect(transactionSet).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        collectionName: "documents",
        contentId: "member-draft",
        ownerUid: "member-1",
      }),
    );
  });

  it("archives and restores content without deleting it", async () => {
    subscribeWith({
      docs: [],
      empty: true,
      size: 0,
      metadata: { fromCache: false },
    });
    const { result } = renderHook(() =>
      useDocumentSync("documents", () => true),
    );

    await act(() => result.current.deleteDoc("safety"));
    expect(firestoreMocks.updateDoc).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ isDeleted: 1 }),
    );

    await act(() => result.current.restoreDoc("safety"));
    expect(firestoreMocks.updateDoc).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ isDeleted: 0 }),
    );
  });

  it("clears stale approval metadata and records the active editor when saving a pending blog post update", async () => {
    subscribeWith({
      docs: [],
      empty: true,
      size: 0,
      metadata: { fromCache: false },
    });
    const transactionSet = vi.fn();
    firestoreMocks.runTransaction.mockImplementation(
      async (
        _db: unknown,
        callback: (transaction: {
          get: () => Promise<{ exists: () => boolean }>;
          set: typeof transactionSet;
        }) => Promise<void>,
      ) =>
        callback({
          get: async () => ({ exists: () => true }),
          set: transactionSet,
        }),
    );
    const { result } = renderHook(() =>
      useDocumentSync("posts", () => true),
    );

    await act(() =>
      result.current.saveDoc(
        "published-post",
        {
          ...payload,
          status: "pending_approval",
          approvalStatus: "pending_approval",
        },
        "Member",
        "",
        { isCreate: false },
      ),
    );

    expect(transactionSet).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        status: "pending_approval",
        approvalStatus: "pending_approval",
        approvedBy: { kind: "deleteField" },
        approvedAt: { kind: "deleteField" },
        approvedByUid: { kind: "deleteField" },
        approvedByRole: { kind: "deleteField" },
        isApproved: { kind: "deleteField" },
        lastEditedByUid: "member-1",
      }),
      { merge: true },
    );

    transactionSet.mockClear();
    await act(() =>
      result.current.saveDoc(
        "published-post",
        {
          ...payload,
          status: "published",
          approvalStatus: "approved",
          approvedBy: "Coach",
          approvedAt: "2026-11-02T12:00:00.000Z",
        },
        "Coach",
        "",
      ),
    );

    expect(transactionSet).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        status: "published",
        approvalStatus: "approved",
        approvedBy: "Coach",
        lastEditedByUid: { kind: "deleteField" },
      }),
      { merge: true },
    );
  });

  it("records the active editor on pending updates across docs and documents collections", async () => {
    subscribeWith({
      docs: [],
      empty: true,
      size: 0,
      metadata: { fromCache: false },
    });
    const transactionSet = vi.fn();
    firestoreMocks.runTransaction.mockImplementation(
      async (
        _db: unknown,
        callback: (transaction: {
          get: () => Promise<{ exists: () => boolean }>;
          set: typeof transactionSet;
        }) => Promise<void>,
      ) =>
        callback({
          get: async () => ({ exists: () => true }),
          set: transactionSet,
        }),
    );

    for (const collectionName of ["docs", "documents"] as const) {
      transactionSet.mockClear();
      const { result } = renderHook(() =>
        useDocumentSync(collectionName, () => true),
      );
      await act(() =>
        result.current.saveDoc(
          "published-item",
          {
            ...payload,
            status: "pending_approval",
            approvalStatus: "pending_approval",
          },
          "Member",
          "",
          { isCreate: false },
        ),
      );
      expect(transactionSet).toHaveBeenNthCalledWith(
        1,
        expect.anything(),
        expect.objectContaining({
          status: "pending_approval",
          approvalStatus: "pending_approval",
          lastEditedByUid: "member-1",
        }),
        { merge: true },
      );
    }
  });

  it("captures and preserves publishedSnapshot when staging pending edits on a published record", async () => {
    subscribeWith({
      docs: [],
      empty: true,
      size: 0,
      metadata: { fromCache: false },
    });
    const transactionSet = vi.fn();
    let existingDocData: Record<string, unknown> = {
      title: "Live Published Post",
      content: "Original live content",
      status: "published",
      approvalStatus: "approved",
      authorId: "server-uid-excluded",
      importedFrom: "google-drive",
    };
    firestoreMocks.runTransaction.mockImplementation(
      async (
        _db: unknown,
        callback: (transaction: {
          get: () => Promise<{ exists: () => boolean; data: () => Record<string, unknown> }>;
          set: typeof transactionSet;
        }) => Promise<void>,
      ) =>
        callback({
          get: async () => ({ exists: () => true, data: () => existingDocData }),
          set: transactionSet,
        }),
    );

    const { result } = renderHook(() => useDocumentSync("posts", () => true));
    await act(() =>
      result.current.saveDoc(
        "live-post",
        {
          ...payload,
          title: "Proposed Edit 1",
          content: "Proposed content 1",
          status: "pending_approval",
          approvalStatus: "pending_approval",
        },
        "Member",
        "",
        { isCreate: false },
      ),
    );

    const firstStagedPayload = transactionSet.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(firstStagedPayload).toEqual(
      expect.objectContaining({
        title: "Proposed Edit 1",
        status: "published",
        approvalStatus: "pending_approval",
        publishedSnapshot: expect.objectContaining({
          title: "Live Published Post",
          content: "Original live content",
          category: null,
          description: null,
          mediaPhotoIds: null,
        }),
      }),
    );
    expect(firstStagedPayload.publishedSnapshot).not.toHaveProperty("authorId");
    expect(firstStagedPayload.publishedSnapshot).not.toHaveProperty("importedFrom");

    // Subsequent pending edit preserves the original publishedSnapshot
    existingDocData = {
      title: "Proposed Edit 1",
      content: "Proposed content 1",
      status: "published",
      approvalStatus: "pending_approval",
      publishedSnapshot: {
        title: "Live Published Post",
        content: "Original live content",
      },
    };
    transactionSet.mockClear();
    await act(() =>
      result.current.saveDoc(
        "live-post",
        {
          ...payload,
          title: "Proposed Edit 2",
          content: "Proposed content 2",
          status: "published",
          approvalStatus: "pending_approval",
        },
        "Member",
        "",
        { isCreate: false },
      ),
    );

    expect(transactionSet).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        title: "Proposed Edit 2",
        status: "published",
        approvalStatus: "pending_approval",
        publishedSnapshot: {
          title: "Live Published Post",
          content: "Original live content",
        },
      }),
      { merge: true },
    );
  });

  it("never writes user.displayName, user.photoURL, or raw UID DiceBear URLs into revision documents", async () => {
    subscribeWith({
      docs: [],
      empty: true,
      size: 0,
      metadata: { fromCache: false },
    });
    const transactionSet = vi.fn();
    firestoreMocks.runTransaction.mockImplementation(
      async (
        _db: unknown,
        callback: (transaction: {
          get: () => Promise<{ exists: () => boolean; data: () => Record<string, unknown> }>;
          set: typeof transactionSet;
        }) => Promise<void>,
      ) =>
        callback({
          get: async () => ({ exists: () => false, data: () => ({}) }),
          set: transactionSet,
        }),
    );

    const { result } = renderHook(() => useDocumentSync("posts", () => true));
    await act(() =>
      result.current.saveDoc("privacy-post", payload, "", "", { isCreate: true }),
    );

    const revisionCall = transactionSet.mock.calls.find(
      ([, data]) => data && typeof data === "object" && "editedBy" in (data as Record<string, unknown>),
    );
    expect(revisionCall).toBeDefined();
    const revisionPayload = revisionCall?.[1] as Record<string, unknown>;
    expect(revisionPayload.editedByName).toBe("ARES Member");
    expect(revisionPayload.editedByName).not.toBe("Member");
    expect(revisionPayload.editedByAvatar).toBe("");
    expect(JSON.stringify(revisionPayload)).not.toContain("dicebear");
  });

  it("ignores stale out-of-order fetchRevisions responses", async () => {
    subscribeWith({
      docs: [],
      empty: true,
      size: 0,
      metadata: { fromCache: false },
    });
    let resolveFirst!: (snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => void;
    let resolveSecond!: (snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => void;
    firestoreMocks.getDocs
      .mockReturnValueOnce(new Promise((res) => { resolveFirst = res; }))
      .mockReturnValueOnce(new Promise((res) => { resolveSecond = res; }));

    const { result } = renderHook(() => useDocumentSync("posts", () => true));
    let firstPromise!: Promise<void>;
    let secondPromise!: Promise<void>;
    act(() => {
      firstPromise = result.current.fetchRevisions("slug-old");
      secondPromise = result.current.fetchRevisions("slug-new");
    });

    await act(async () => {
      resolveSecond({
        docs: [{ id: "rev-new", data: () => ({ ...payload, title: "New Slug Rev", timestamp: "2026-11-02" }) }],
      });
      await secondPromise;
    });
    expect(result.current.revisions.map((r) => r.id)).toEqual(["rev-new"]);

    await act(async () => {
      resolveFirst({
        docs: [{ id: "rev-old", data: () => ({ ...payload, title: "Old Slug Rev", timestamp: "2026-11-01" }) }],
      });
      await firstPromise;
    });
    expect(result.current.revisions.map((r) => r.id)).toEqual(["rev-new"]);
  });
});
