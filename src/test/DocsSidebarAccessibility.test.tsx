import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DocsSidebar from "@/components/docs/DocsSidebar";
import { useSidebarStore } from "@/store/sidebarStore";

describe("DocsSidebar mobile accessibility", () => {
  beforeEach(() => {
    useSidebarStore.getState().setDocsOpen(false);
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({
      matches: false,
      media: "(min-width: 1024px)",
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  afterEach(() => vi.unstubAllGlobals());

  it("portals modal drawer with clickable backdrop, isolates page landmarks, and restores focus on Escape", async () => {
    const { container } = render(
      <MemoryRouter>
        <header data-testid="site-header">Site Header</header>
        <div>
          <DocsSidebar
            groupedDocs={[]}
            searchQuery=""
            onSearchQueryChange={vi.fn()}
            onSearchOpen={vi.fn()}
            basePath="/academy"
          />
          <main data-testid="lesson-content">Lesson content</main>
        </div>
      </MemoryRouter>,
    );

    const trigger = screen.getByRole("button", {
      name: "Open documentation navigation",
    });
    expect(trigger).toHaveAttribute("type", "button");
    const sidebar = document.getElementById("documentation-sidebar");
    expect(sidebar).toHaveAttribute("aria-hidden", "true");
    expect(sidebar).not.toHaveAttribute("role", "dialog");

    trigger.focus();
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", {
      name: "Documentation navigation",
    });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    // Background container holding <header> and <main> is isolated via document.body portal siblings.
    expect(container).toHaveAttribute("aria-hidden", "true");
    expect(container).toHaveProperty("inert", true);
    // Backdrop inside the portal remains clickable (not inert).
    const portal = document.querySelector("[data-docs-sidebar-portal]");
    expect(portal).not.toBeNull();
    const backdrop = portal!.querySelector('button[aria-label="Close documentation navigation"][tabindex="-1"]');
    expect(backdrop).not.toBeNull();
    expect(backdrop).not.toHaveProperty("inert", true);
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Open documentation navigation" })).toHaveFocus();
    });
    expect(container).not.toHaveAttribute("aria-hidden");
    expect(container).not.toHaveProperty("inert", true);

    // Clicking the backdrop also closes the drawer cleanly.
    fireEvent.click(screen.getByRole("button", { name: "Open documentation navigation" }));
    const reopenedPortal = document.querySelector("[data-docs-sidebar-portal]")!;
    const reopenedBackdrop = reopenedPortal.querySelector('button[aria-label="Close documentation navigation"][tabindex="-1"]')!;
    fireEvent.click(reopenedBackdrop);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
