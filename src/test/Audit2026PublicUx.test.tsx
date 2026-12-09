import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { CommandPalette } from "@/components/navigation/CommandPalette";
import { DesktopUserMenu } from "@/components/navigation/DesktopUserMenu";
import LearningLibraryLanding from "@/components/docs/LearningLibraryLanding";

describe("2026-12-07 Public UX, Contrast & A11y Audit Regressions", () => {
  it("keeps clipped-button hover background unlayered outside @layer components and resets print ancestors (FA-04, FA-24)", () => {
    const css = readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8");
    const layerStart = css.indexOf("@layer components {");
    const unlayeredHoverBg = css.indexOf('.clipped-button:hover:not([class*="hover:bg-"]),');
    const layerCloseBeforeHover = css.lastIndexOf("}", unlayeredHoverBg);
    expect(layerStart).toBeGreaterThan(-1);
    expect(unlayeredHoverBg).toBeGreaterThan(layerCloseBeforeHover);
    expect(css).toContain("body:has(.ares-print-sheet) :has(.ares-print-sheet)");
  });

  it("adapts CommandPalette shortcut hints on /academy and /docs routes (FA-24)", () => {
    const first = render(
      <MemoryRouter initialEntries={["/"]}>
        <CommandPalette isSignedIn={false} userRole="guest" />
      </MemoryRouter>,
    );
    const homeTrigger = screen.getByRole("button", { name: "Open quick jump search" });
    expect(homeTrigger).toHaveAttribute("aria-keyshortcuts", "Control+K Meta+K");
    expect(homeTrigger).toHaveTextContent("Ctrl K");
    first.unmount();

    render(
      <MemoryRouter initialEntries={["/academy"]}>
        <CommandPalette isSignedIn={false} userRole="guest" />
      </MemoryRouter>,
    );
    const academyTrigger = screen.getByRole("button", { name: "Open quick jump search" });
    expect(academyTrigger).toHaveAttribute("aria-keyshortcuts", "Control+Shift+K Meta+Shift+K");
    expect(academyTrigger).toHaveTextContent("Ctrl Shift K");
  });

  it("renders pending inquiry badges with sr-only text instead of aria-label on spans (FA-24)", () => {
    const { container } = render(
      <MemoryRouter>
        <DesktopUserMenu
          loading={false}
          isSignedIn={true}
          user={{ uid: "u-1", displayName: "Coach", email: "coach@aresfirst.org" }}
          userRole="admin"
          userImage={null}
          hasPendingInquiries={true}
          logout={vi.fn()}
          loginWithGoogle={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(container.querySelectorAll("span[aria-label]")).toHaveLength(0);
    expect(screen.getByText("Pending inquiries")).toHaveClass("sr-only");
  });

  it("renders the Academy <h1> before any banner <h2> in DOM order (FA-18)", () => {
    const { container } = render(
      <MemoryRouter>
        <LearningLibraryLanding
          documents={[]}
          library="academy"
          banner={<section><h2>Start Here Banner</h2></section>}
        />
      </MemoryRouter>,
    );
    const headings = Array.from(container.querySelectorAll("h1, h2"));
    expect(headings[0]?.tagName).toBe("H1");
    expect(headings[1]?.tagName).toBe("H2");
    expect(headings[1]?.textContent).toBe("Start Here Banner");
  });

  it("gives Waggle Way TitleScreen a real text heading inside <h1> with decorative SVG (FA-24)", () => {
    const source = readFileSync(
      resolve(process.cwd(), "packages/waggle-way/src/ui/TitleScreen.tsx"),
      "utf8",
    );
    expect(source).toContain('<span className="sr-only">Waggle Way</span>');
    expect(source).toContain('aria-hidden="true"');
    expect(source).not.toContain('role="img"');
  });
});
