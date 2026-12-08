import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DocFormAttachmentFields from "@/components/dashboard/DocFormAttachmentFields";
import DocFormMetadataFields from "@/components/dashboard/DocFormMetadataFields";
import PhotoManagementDialogs from "@/app/dashboard/photos/PhotoManagementDialogs";
import { useSimulationChat } from "@/hooks/useSimulationChat";
import { authenticatedFetch } from "@/lib/api";
import type { ManagedAlbum, ManagedPhoto } from "@/lib/media";

vi.mock("@/lib/api", () => ({
  authenticatedFetch: vi.fn(),
}));

vi.mock("@/components/media/AuthenticatedImage", () => ({
  default: ({ alt }: { alt: string }) => <img alt={alt} />,
}));

vi.mock("@/components/PhotoPickerModal", () => ({
  default: () => null,
}));

function sseStreamResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("2026-12-07 Portal Audit Remediation Tests (FA-10, FA-12, FA-23)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
  });

  it("FA-12: useSimulationChat surfaces mid-stream SSE event:error payloads and aborts in-flight stream on simId switch", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      sseStreamResponse([
        'data: {"text":"Partial response "}\n\n',
        'event: error\ndata: {"error":"Vertex AI quota exceeded mid-stream"}\n\n',
      ]),
    );

    const { result, rerender } = renderHook(
      ({ simId }: { simId: string | null }) =>
        useSimulationChat({
          simId,
          files: { "App.tsx": "export default function App() { return null; }" },
          activeFile: "App.tsx",
          compileCode: vi.fn().mockResolvedValue(null),
          setFiles: vi.fn(),
          setPendingAiChanges: vi.fn(),
          examples: { arm: "", elevator: "" },
          consoleLogs: [],
          compileError: null,
        }),
      { initialProps: { simId: "sim-a" } },
    );

    await act(async () => {
      await result.current.handleChatSend("Build a PID tuner");
    });

    await waitFor(() => expect(result.current.isChatLoading).toBe(false));
    const lastMessage = result.current.chatMessages[result.current.chatMessages.length - 1];
    expect(lastMessage?.role).toBe("assistant");
    expect(lastMessage?.content).toContain("Vertex AI quota exceeded mid-stream");

    // Verify in-flight stream aborts when switching simId
    let capturedSignal: AbortSignal | undefined;
    vi.mocked(authenticatedFetch).mockImplementationOnce((_url, init) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {
        // intentionally pending until aborted
      });
    });

    act(() => {
      void result.current.handleChatSend("Still generating...");
    });
    await waitFor(() => expect(capturedSignal).toBeDefined());
    expect(capturedSignal?.aborted).toBe(false);

    rerender({ simId: "sim-b" });
    expect(capturedSignal?.aborted).toBe(true);
    expect(result.current.isChatLoading).toBe(false);
  });

  it("FA-10: PhotoManagementDialogs disables metadata inputs for students on public photos and enables them for mentors", () => {
    const publicAlbum: ManagedAlbum = {
      id: "album-pub",
      title: "Public Showcase",
      description: "",
      category: "Competition",
      coverImageUrl: "",
      coverPhotoId: null,
      isPublic: true,
      isArchived: false,
      mediaCount: 1,
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
    };
    const publicPhoto: ManagedPhoto = {
      id: "photo-pub-1",
      albumId: "album-pub",
      caption: "Robot pit shot",
      altText: "Robot on pit table",
      labels: ["pit"],
      publicUrl: "/api/photos/public/photo-pub-1/original",
      thumbnailUrl: "/api/photos/public/photo-pub-1/thumbnail",
      mediumUrl: "/api/photos/public/photo-pub-1/medium",
      width: 1200,
      height: 800,
      mimeType: "image/jpeg",
      fileSize: 100000,
      importedAt: "2026-10-01T00:00:00.000Z",
      isSynced: false,
      isArchived: false,
    };
    const baseProps = {
      albums: [publicAlbum],
      canContribute: true,
      canManage: false,
      photo: publicPhoto,
      photoDraft: {
        caption: "Robot pit shot",
        altText: "Robot on pit table",
        labels: "pit",
        albumId: "album-pub",
      },
      setPhotoDraft: vi.fn(),
      savingPhoto: false,
      onClosePhoto: vi.fn(),
      onSavePhoto: vi.fn(),
      onRequestPhotoArchive: vi.fn(),
      albumOpen: false,
      editingAlbum: null,
      albumDraft: {
        title: "",
        description: "",
        category: "Competition" as const,
        coverImageUrl: "",
        coverPhotoId: "",
        isPublic: false,
      },
      setAlbumDraft: vi.fn(),
      savingAlbum: false,
      onAlbumOpenChange: vi.fn(),
      onSaveAlbum: vi.fn(),
      editorError: null,
      pendingArchive: null,
      actionBusy: false,
      onArchiveOpenChange: vi.fn(),
      onConfirmArchive: vi.fn(),
    };

    // Student role: canPublishPublicPhotos=false -> inputs disabled/readOnly, no Save button
    const { rerender } = render(
      <PhotoManagementDialogs {...baseProps} canPublishPublicPhotos={false} />,
    );
    expect(screen.getByLabelText("Caption")).toBeDisabled();
    expect(screen.getByLabelText("Alt text")).toBeDisabled();
    expect(screen.getByLabelText(/Tags/i)).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Save details/i })).not.toBeInTheDocument();

    // Mentor role: canPublishPublicPhotos=true (even when canManage=false) -> inputs enabled, Save shown
    rerender(<PhotoManagementDialogs {...baseProps} canPublishPublicPhotos={true} />);
    expect(screen.getByLabelText("Caption")).toBeEnabled();
    expect(screen.getByLabelText("Alt text")).toBeEnabled();
    expect(screen.getByLabelText(/Tags/i)).toBeEnabled();
    expect(screen.getByRole("button", { name: /Save details/i })).toBeInTheDocument();
  });

  it("FA-10: DocFormAttachmentFields gates Drive Import Info button behind canManageDrive", () => {
    const driveUrl = "https://drive.google.com/file/d/1SAFE_FILE_ID_123/view";
    const { rerender } = render(
      <DocFormAttachmentFields
        variant="documents"
        canManageDrive={false}
        formFileUrl={driveUrl}
        setFormFileUrl={vi.fn()}
        formThumbnail=""
        setFormThumbnail={vi.fn()}
        setIsPhotoPickerOpen={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /Import Info/i })).not.toBeInTheDocument();

    rerender(
      <DocFormAttachmentFields
        variant="documents"
        canManageDrive={true}
        formFileUrl={driveUrl}
        setFormFileUrl={vi.fn()}
        formThumbnail=""
        setFormThumbnail={vi.fn()}
        setIsPhotoPickerOpen={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /Import Info/i })).toBeInTheDocument();
  });

  it("FA-23: DocFormMetadataFields shows review-gated disabled status for docs variant even for non-students, while keeping published option on blog", () => {
    const baseProps = {
      categories: ["Robotics & Engineering"],
      formCategory: "Robotics & Engineering",
      setFormCategory: vi.fn(),
      isCustomCategory: false,
      setIsCustomCategory: vi.fn(),
      customCategoryText: "",
      setCustomCategoryText: vi.fn(),
      formSortOrder: 1,
      setFormSortOrder: vi.fn(),
      formStatus: "draft",
      setFormStatus: vi.fn(),
      isStudent: false,
      formDisplayInMathCorner: true,
      setFormDisplayInMathCorner: vi.fn(),
      formDisplayInScienceCorner: false,
      setFormDisplayInScienceCorner: vi.fn(),
      formDisplayInAreslib: false,
      setFormDisplayInAreslib: vi.fn(),
      formIsPortfolio: false,
      setFormIsPortfolio: vi.fn(),
      formIsExecutiveSummary: false,
      setFormIsExecutiveSummary: vi.fn(),
    };

    const { rerender } = render(<DocFormMetadataFields {...baseProps} variant="docs" />);
    const docsSelect = screen.getByLabelText(/Release Status/i);
    expect(docsSelect).toBeDisabled();
    expect(screen.getByText(/Saves queue for review before publishing live/i)).toBeInTheDocument();

    rerender(<DocFormMetadataFields {...baseProps} variant="blog" />);
    const blogSelect = screen.getByLabelText(/^Status$/i);
    expect(blogSelect).toBeEnabled();
    expect(screen.getByRole("option", { name: /Published \(Live\)/i })).toBeInTheDocument();
  });
});
