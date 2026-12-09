import { logger } from "@/utils/logger";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  collection,
  deleteField,
  doc,
  limit as firestoreLimit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  updateDoc,
  getDocs,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebaseFirestore";
import { useAuth } from "@/context/AuthContext";
import {
  normalizeLearningMetadata,
  type LearningMetadata,
} from "@/lib/learningContent";

export const DOCUMENT_PAGE_SIZE = 75;
export const MAX_DOCUMENTS_LOADED = 300;
export const REVISION_PAGE_SIZE = 50;

export type DocumentConnectionState = "loading" | "connected" | "offline" | "error";

export class DocumentSlugConflictError extends Error {
  constructor(slug: string) {
    super(`A record already exists at slug "${slug}". Choose a unique slug.`);
    this.name = "DocumentSlugConflictError";
  }
}

export interface DocRecord extends Partial<LearningMetadata> {
  slug: string;
  title: string;
  category: string;
  sortOrder: number;
  description: string;
  content: string;
  status: string;
  isDeleted: number;
  displayInAreslib: number;
  displayInMathCorner: number;
  displayInScienceCorner: number;
  isPortfolio: number;
  isExecutiveSummary: number;
  fileUrl?: string;
  createdAt?: string;
  author?: string;
  date?: string;
  thumbnail?: string;
  mediaPhotoIds?: string[];
  updatedAt?: string;
  original_authorNickname?: string;
  original_authorAvatar?: string;
  approvalStatus?: string;
  approvedBy?: string;
  approvedAt?: string;
  lastEditedByUid?: string;
  importedFrom?: string;
  studioEntryId?: string;
  studioRevision?: number;
  studioWorkspace?: string;
  publishedSnapshot?: Record<string, unknown>;
}

export interface DocRevision extends Partial<LearningMetadata> {
  id: string;
  title: string;
  category: string;
  sortOrder: number;
  description: string;
  content: string;
  status: string;
  displayInAreslib: number;
  displayInMathCorner: number;
  displayInScienceCorner: number;
  isPortfolio: number;
  isExecutiveSummary: number;
  editedBy: string;
  editedByName: string;
  editedByAvatar: string;
  timestamp: string;
  fileUrl?: string;
  createdAt?: string;
  author?: string;
  date?: string;
  thumbnail?: string;
  mediaPhotoIds?: string[];
}

export interface SaveDocumentOptions {
  isCreate?: boolean;
}

export function contentOwnerDocumentId(
  collectionName: string,
  slug: string,
): string {
  return `${collectionName}__${slug}`;
}

const PUBLISHED_SNAPSHOT_ALLOWED_KEYS = [
  "title",
  "content",
  "summary",
  "category",
  "library",
  "slug",
  "author",
  "coverImage",
  "fileUrl",
  "fileName",
  "fileType",
  "mediaPhotoIds",
  "snippet",
  "thumbnail",
  "authorAvatar",
  "date",
  "description",
  "sortOrder",
  "displayInAreslib",
  "displayInMathCorner",
  "displayInScienceCorner",
  "isPortfolio",
  "isExecutiveSummary",
  "original_authorNickname",
  "original_authorAvatar",
  "searchIndexable",
  "learningSchemaVersion",
  "subject",
  "topics",
  "contentType",
  "level",
  "estimatedMinutes",
  "pathMemberships",
  "prerequisites",
  "objectives",
  "platforms",
  "sourceReferences",
  "appliesToVersion",
  "reviewedAt",
  "reviewedByLabel",
  "safetyScope",
  "instructionalContractVersion",
  "createdAt",
  "updatedAt",
  "publishedAt",
  "datePublished",
] as const;

export function extractPublishedDocSnapshot(
  existingData: Record<string, unknown>,
): Record<string, unknown> {
  if (
    existingData.approvalStatus === "pending_approval" &&
    existingData.publishedSnapshot &&
    typeof existingData.publishedSnapshot === "object" &&
    !Array.isArray(existingData.publishedSnapshot)
  ) {
    return existingData.publishedSnapshot as Record<string, unknown>;
  }
  const snapshot: Record<string, unknown> = {};
  for (const key of PUBLISHED_SNAPSHOT_ALLOWED_KEYS) {
    if (Object.hasOwn(existingData, key) && existingData[key] !== undefined) {
      snapshot[key] = existingData[key];
    } else if (key !== "searchIndexable") {
      // Shadow absent-on-live editable fields as null so resolvePublishedContentData
      // keeps the published view unchanged across both 1st and subsequent staged edits.
      snapshot[key] = null;
    }
  }
  return snapshot;
}

function describeFirestoreError(error: unknown, operation: string): string {
  const code =
    typeof error === "object" && error && "code" in error
      ? String(error.code)
      : "unknown";
  const message = error instanceof Error ? error.message : String(error);
  return `${operation} failed [${code}]: ${message}`;
}

export function mapDocumentSnapshot(
  docSnap: QueryDocumentSnapshot<DocumentData>,
): DocRecord {
  const data = docSnap.data();
  const category = typeof data.category === "string" ? data.category : "General";
  return {
    slug: docSnap.id,
    title:
      typeof data.title === "string" && data.title.trim()
        ? data.title
        : "Untitled Record",
    category,
    sortOrder: typeof data.sortOrder === "number" ? data.sortOrder : 0,
    description:
      typeof data.description === "string"
        ? data.description
        : typeof data.snippet === "string"
          ? data.snippet
          : "",
    content: typeof data.content === "string" ? data.content : "",
    status: typeof data.status === "string" ? data.status : "draft",
    isDeleted: data.isDeleted === 1 ? 1 : 0,
    displayInAreslib: data.displayInAreslib === 1 ? 1 : 0,
    displayInMathCorner: data.displayInMathCorner === 1 ? 1 : 0,
    displayInScienceCorner: data.displayInScienceCorner === 1 ? 1 : 0,
    isPortfolio: data.isPortfolio === 1 ? 1 : 0,
    isExecutiveSummary: data.isExecutiveSummary === 1 ? 1 : 0,
    fileUrl: typeof data.fileUrl === "string" ? data.fileUrl : "",
    createdAt: typeof data.createdAt === "string" ? data.createdAt : "",
    author: typeof data.author === "string" ? data.author : "",
    date: typeof data.date === "string" ? data.date : "",
    thumbnail: typeof data.thumbnail === "string" ? data.thumbnail : "",
    mediaPhotoIds: Array.isArray(data.mediaPhotoIds)
      ? data.mediaPhotoIds.filter((value): value is string =>
          typeof value === "string" && /^[A-Za-z0-9_-]{1,300}$/.test(value),
        ).slice(0, 100)
      : [],
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "",
    original_authorNickname:
      typeof data.original_authorNickname === "string"
        ? data.original_authorNickname
        : "",
    original_authorAvatar:
      typeof data.original_authorAvatar === "string"
        ? data.original_authorAvatar
        : "",
    approvalStatus:
      typeof data.approvalStatus === "string" ? data.approvalStatus : undefined,
    approvedBy:
      typeof data.approvedBy === "string" ? data.approvedBy : undefined,
    approvedAt:
      typeof data.approvedAt === "string" ? data.approvedAt : undefined,
    lastEditedByUid:
      typeof data.lastEditedByUid === "string" ? data.lastEditedByUid : undefined,
    importedFrom:
      typeof data.importedFrom === "string" ? data.importedFrom : undefined,
    studioEntryId:
      typeof data.studioEntryId === "string" ? data.studioEntryId : undefined,
    studioRevision:
      typeof data.studioRevision === "number" ? data.studioRevision : undefined,
    studioWorkspace:
      typeof data.studioWorkspace === "string" ? data.studioWorkspace : undefined,
    publishedSnapshot:
      data.publishedSnapshot &&
      typeof data.publishedSnapshot === "object" &&
      !Array.isArray(data.publishedSnapshot)
        ? (data.publishedSnapshot as Record<string, unknown>)
        : undefined,
    ...normalizeLearningMetadata(data, {
      category,
      reference: data.displayInAreslib === 1
        && data.displayInMathCorner !== 1
        && data.displayInScienceCorner !== 1,
    }),
  };
}

async function getDocsWithTimeout(
  queryRef: Query<DocumentData>,
  timeoutMs = 5_000,
): Promise<QuerySnapshot<DocumentData>> {
  let timeoutId: number | undefined;
  try {
    return await Promise.race([
      getDocs(queryRef),
      new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(
          () =>
            reject(
              new Error(
                `Firestore request timed out after ${timeoutMs} milliseconds.`,
              ),
            ),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
  }
}

export const useDocumentSync = (
  collectionName: string,
  filterFn: (doc: DocRecord) => boolean,
) => {
  const { user } = useAuth();
  const [allDocs, setAllDocs] = useState<DocRecord[]>([]);
  const [connectionState, setConnectionState] =
    useState<DocumentConnectionState>("loading");
  const [listError, setListError] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [listLimit, setListLimit] = useState(DOCUMENT_PAGE_SIZE);
  const [hasMore, setHasMore] = useState(false);
  const [revisions, setRevisions] = useState<DocRevision[]>([]);
  const [loadingRevisions, setLoadingRevisions] = useState(false);
  const [revisionError, setRevisionError] = useState<string | null>(null);
  const revisionRequestSeqRef = useRef(0);

  useEffect(() => {
    setLoadingList(true);
    setConnectionState("loading");
    setListError(null);

    const docsQuery = query(
      collection(db, collectionName),
      firestoreLimit(listLimit),
    );
    const unsubscribe = onSnapshot(
      docsQuery,
      { includeMetadataChanges: true },
      (snapshot) => {
        const list = snapshot.docs.map(mapDocumentSnapshot);
        setAllDocs(list);
        setHasMore(
          snapshot.size === listLimit && listLimit < MAX_DOCUMENTS_LOADED,
        );
        setConnectionState(
          snapshot.metadata.fromCache && !navigator.onLine
            ? "offline"
            : "connected",
        );
        setListError(null);
        setLoadingList(false);
      },
      (error) => {
        const diagnostic = describeFirestoreError(
          error,
          `Loading ${collectionName}`,
        );
        logger.error(diagnostic, error);
        setListError(diagnostic);
        setConnectionState(navigator.onLine ? "error" : "offline");
        setLoadingList(false);
      },
    );

    return unsubscribe;
  }, [collectionName, listLimit]);

  const fetchRevisions = useCallback(
    async (slug: string) => {
      if (!slug) return;
      const requestSeq = ++revisionRequestSeqRef.current;
      setLoadingRevisions(true);
      setRevisionError(null);
      try {
        const revisionsQuery = query(
          collection(db, collectionName, slug, "revisions"),
          orderBy("timestamp", "desc"),
          firestoreLimit(REVISION_PAGE_SIZE),
        );
        const snapshot = await getDocsWithTimeout(revisionsQuery);
        if (requestSeq !== revisionRequestSeqRef.current) return;
        const list = snapshot.docs.map((revisionSnapshot) => ({
          id: revisionSnapshot.id,
          ...revisionSnapshot.data(),
        })) as DocRevision[];
        setRevisions(list);
      } catch (error) {
        if (requestSeq !== revisionRequestSeqRef.current) return;
        const diagnostic = describeFirestoreError(
          error,
          "Loading revision history",
        );
        logger.error(diagnostic, error);
        setRevisionError(diagnostic);
        setRevisions([]);
      } finally {
        if (requestSeq === revisionRequestSeqRef.current) {
          setLoadingRevisions(false);
        }
      }
    },
    [collectionName],
  );

  const saveDoc = async (
    slug: string,
    payload: Omit<DocRecord, "slug">,
    userNickname: string,
    userProfileAvatar: string,
    options: SaveDocumentOptions = {},
  ) => {
    const documentRef = doc(db, collectionName, slug);
    const now = new Date().toISOString();
    const revId = `rev_${Date.now()}`;
    const metadata = normalizeLearningMetadata(payload as unknown as Record<string, unknown>, {
      category: payload.category,
      reference: payload.displayInAreslib === 1
        && payload.displayInMathCorner !== 1
        && payload.displayInScienceCorner !== 1,
    });
    const isPendingApprovalSave =
      payload.approvalStatus === "pending_approval"
      || payload.approvalStatus === "pending"
      || payload.status === "pending_approval"
      || payload.status === "pending";
    const isApprovedPublishSave =
      payload.status === "published"
      && payload.approvalStatus === "approved";
    const documentPayload: Record<string, unknown> = {
      ...payload,
      ...(isPendingApprovalSave
        ? {
            approvedBy: deleteField(),
            approvedAt: deleteField(),
            approvedByUid: deleteField(),
            approvedByRole: deleteField(),
            isApproved: deleteField(),
            ...(!options.isCreate && user?.uid
              ? { lastEditedByUid: user.uid }
              : {}),
          }
        : isApprovedPublishSave
          ? { lastEditedByUid: deleteField(), publishedSnapshot: deleteField() }
          : {}),
    };
    const revisionData: DocRevision | null = user
      ? {
          id: revId,
          title: payload.title,
          description: payload.description,
          content: payload.content,
          category: payload.category || "",
          sortOrder: payload.sortOrder || 0,
          status: payload.status,
          displayInAreslib: payload.displayInAreslib || 0,
          displayInMathCorner: payload.displayInMathCorner || 0,
          displayInScienceCorner: payload.displayInScienceCorner || 0,
          isPortfolio: payload.isPortfolio || 0,
          isExecutiveSummary: payload.isExecutiveSummary || 0,
          fileUrl: payload.fileUrl || "",
          createdAt: payload.createdAt || "",
          author: payload.author || "",
          date: payload.date || "",
          thumbnail: payload.thumbnail || "",
          mediaPhotoIds: payload.mediaPhotoIds || [],
          ...metadata,
          editedBy: user.uid,
          editedByName: userNickname?.trim() || "ARES Member",
          editedByAvatar: userProfileAvatar?.trim() || "",
          timestamp: now,
        }
      : null;

    await runTransaction(db, async (transaction) => {
      if (options.isCreate) {
        const existing = await transaction.get(documentRef);
        if (existing.exists()) throw new DocumentSlugConflictError(slug);
      } else if (isPendingApprovalSave) {
        const existing = await transaction.get(documentRef);
        if (existing.exists() && typeof existing.data === "function") {
          const existingData = existing.data();
          if (existingData?.status === "published") {
            documentPayload.status = "published";
            documentPayload.approvalStatus = "pending_approval";
            documentPayload.publishedSnapshot = extractPublishedDocSnapshot(existingData);
          }
        }
      }
      // Preserve server-owned integration metadata (for example Drive source
      // identity and sync state) when a member edits the website fields.
      transaction.set(documentRef, documentPayload, { merge: true });
      if (options.isCreate && user) {
        transaction.set(
          doc(
            db,
            "content_owners",
            contentOwnerDocumentId(collectionName, slug),
          ),
          {
            collectionName,
            contentId: slug,
            ownerUid: user.uid,
            createdAt: now,
          },
        );
      }
      if (revisionData) {
        transaction.set(doc(db, collectionName, slug, "revisions", revId), revisionData);
      }
    });
  };

  const archiveDoc = async (slug: string) => {
    await updateDoc(doc(db, collectionName, slug), {
      isDeleted: 1,
      updatedAt: new Date().toISOString(),
    });
  };

  const restoreDoc = async (slug: string) => {
    await updateDoc(doc(db, collectionName, slug), {
      isDeleted: 0,
      updatedAt: new Date().toISOString(),
    });
  };

  const docs = allDocs.filter(filterFn);
  const archivedDocs = allDocs.filter(
    (record) => record.isDeleted === 1 && filterFn({ ...record, isDeleted: 0 }),
  );

  return {
    docs,
    archivedDocs,
    loadingList,
    isLive: connectionState === "connected",
    connectionState,
    listError,
    loadedCount: allDocs.length,
    hasMore,
    loadMore: () => setListLimit((current) => Math.min(current + DOCUMENT_PAGE_SIZE, MAX_DOCUMENTS_LOADED)),
    revisions,
    loadingRevisions,
    revisionError,
    fetchRevisions,
    saveDoc,
    deleteDoc: archiveDoc,
    restoreDoc,
  };
};
