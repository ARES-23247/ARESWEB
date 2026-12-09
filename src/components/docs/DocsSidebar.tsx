import { memo, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { siteConfig } from "@/lib/site-config";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Search, ChevronRight, ChevronDown, Menu, X, ExternalLink } from "lucide-react";
import { useSidebarStore } from "@/store/sidebarStore";
import type { PublicDocument } from "@/lib/publicContentApi";
import { useFocusTrap } from "@/lib/useFocusTrap";

export type DocRecord = PublicDocument;

interface DocsSidebarProps {
  groupedDocs: [string, DocRecord[]][];
  currentSlug?: string;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  onSearchOpen: () => void;
  basePath?: string;
}

function DocsSidebar({ groupedDocs, currentSlug, onSearchOpen, basePath = "/docs" }: DocsSidebarProps) {
  const docsOpen = useSidebarStore((s) => s.docsOpen);
  const docsExpandedCategories = useSidebarStore((s) => s.docsExpandedCategories);
  const toggleDocs = useSidebarStore((s) => s.toggleDocs);
  const toggleDocsCategory = useSidebarStore((s) => s.toggleDocsCategory);
  const setDocsExpandedCategories = useSidebarStore((s) => s.setDocsExpandedCategories);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [isDesktop, setIsDesktop] = useState(false);
  const sidebarRef = useFocusTrap<HTMLElement>(
    docsOpen && !isDesktop,
    toggleDocs,
  );

  useEffect(() => {
    const query = window.matchMedia?.("(min-width: 1024px)");
    if (!query) return;
    const update = () => setIsDesktop(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const expanded = new Set(docsExpandedCategories);
    if (expanded.size === 0) groupedDocs.forEach(([category]) => expanded.add(category));
    if (currentSlug) {
      groupedDocs.forEach(([category, docs]) => {
        if (docs.some((doc) => doc.slug === currentSlug)) expanded.add(category);
      });
    }
    if (expanded.size !== docsExpandedCategories.size) setDocsExpandedCategories(expanded);
  }, [currentSlug, docsExpandedCategories, groupedDocs, setDocsExpandedCategories]);

  useEffect(() => {
    if (!docsOpen || isDesktop) return;
    const portal = document.querySelector<HTMLElement>(
      "[data-docs-sidebar-portal]",
    );
    const siblings = Array.from(document.body.children).filter(
      (element): element is HTMLElement =>
        element instanceof HTMLElement && element !== portal,
    );
    const previousBodyOverflow = document.body.style.overflow;
    const previousStates = siblings.map((element) => ({
      element,
      inert: element.inert,
      ariaHidden: element.getAttribute("aria-hidden"),
    }));

    const triggerButton = triggerRef.current;
    document.body.style.overflow = "hidden";
    for (const element of siblings) {
      element.inert = true;
      element.setAttribute("aria-hidden", "true");
    }

    return () => {
      document.body.style.overflow = previousBodyOverflow;
      for (const { element, inert, ariaHidden } of previousStates) {
        element.inert = inert;
        if (ariaHidden === null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", ariaHidden);
      }
      queueMicrotask(() => triggerButton?.focus());
    };
  }, [docsOpen, isDesktop]);

  const toggleCat = useCallback((cat: string) => {
    toggleDocsCategory(cat);
  }, [toggleDocsCategory]);

  const sidebarContent = (
    <>
      <div className="mb-6 flex items-center justify-between gap-3 px-2">
        <Link to={basePath} className="flex items-center shadow-lg ares-cut-sm overflow-hidden group w-fit">
          <span className="bg-ares-red px-3 py-1.5 text-xs font-heading font-bold uppercase text-white tracking-wider border-r border-white/10">ARES</span>
          <span className="bg-white/10 text-white font-heading font-medium px-3 py-1.5 text-xs uppercase tracking-widest group-hover:bg-white/20 transition-colors">
            {basePath.includes("academy") ? "Academy" : "Lib"}
          </span>
        </Link>
        <button
          type="button"
          onClick={toggleDocs}
          aria-label="Close documentation navigation"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded border border-white/10 text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan lg:hidden"
        >
          <X aria-hidden="true" size={20} />
        </button>
      </div>

      <button
        type="button"
        onClick={onSearchOpen}
        className="w-full flex items-center gap-2 px-3 py-2 mb-6 ares-cut-sm bg-white/5 border border-white/10 text-white text-sm hover:border-ares-red/40 transition-colors"
      >
        <Search aria-hidden="true" size={14} />
        <span className="flex-1 text-left">Search docs...</span>
        <kbd className="text-xs bg-white/10 px-1.5 py-0.5 rounded font-mono">⌘K</kbd>
      </button>

      <nav aria-label="Documentation sections" className="space-y-1">
        {groupedDocs.map(([category, docs]) => (
          <div key={category}>
            <button
              type="button"
              onClick={() => toggleCat(category)}
              aria-expanded={docsExpandedCategories.has(category)}
              aria-controls={`docs-category-${category.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`}
              className="w-full flex items-center gap-2 px-2 py-1.5 text-xs font-bold uppercase tracking-widest text-white hover:text-ares-gold transition-colors"
            >
              {docsExpandedCategories.has(category) ? <ChevronDown aria-hidden="true" size={12} /> : <ChevronRight aria-hidden="true" size={12} />}
              {category}
            </button>
            <AnimatePresence>
              {docsExpandedCategories.has(category) && (
                <motion.div
                  id={`docs-category-${category.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`}
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden"
                >
                  {docs.map((doc) => (
                    <Link
                      key={doc.slug}
                      to={`${basePath}/${doc.slug}`}
                      className={`block pl-6 pr-2 py-1.5 text-sm ares-cut-sm transition-colors ${
                        currentSlug === doc.slug
                          ? "bg-ares-red text-white font-bold"
                          : "text-white/60 hover:text-white hover:bg-white/5"
                      }`}
                      aria-current={currentSlug === doc.slug ? "page" : undefined}
                      onClick={() => {
                        if (window.innerWidth < 1024) {
                          toggleDocs();
                        }
                      }}
                    >
                      {doc.title}
                    </Link>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        ))}
      </nav>

      <div className="mt-8 px-2 border-t border-white/8 pt-4 space-y-3">
        <a
          href={`https://${siteConfig.urls.githubOrg}.github.io/ARESLib/javadoc/index.html`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 text-sm text-white/60 hover:text-ares-gold transition-colors"
        >
          <ExternalLink aria-hidden="true" size={14} />
          API Javadoc
        </a>
      </div>
    </>
  );

  const mobilePortal = !isDesktop && docsOpen && typeof document !== "undefined"
    ? createPortal(
        <div data-docs-sidebar-portal className="fixed inset-0 z-[100] lg:hidden">
          <button
            type="button"
            tabIndex={-1}
            aria-label="Close documentation navigation"
            onClick={toggleDocs}
            className="absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
          />
          <aside
            ref={sidebarRef}
            id="documentation-sidebar"
            aria-label="Documentation navigation"
            role="dialog"
            aria-modal="true"
            tabIndex={-1}
            className="absolute inset-y-0 left-0 h-[100dvh] w-72 max-w-[85vw] bg-obsidian border-r border-white/10 overflow-y-auto overscroll-contain pt-6 pb-8 px-4 shadow-2xl"
          >
            {sidebarContent}
          </aside>
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`fixed bottom-6 right-6 z-40 lg:hidden bg-ares-red text-white w-12 h-12 rounded-full items-center justify-center shadow-lg font-bold ${
          docsOpen && !isDesktop ? "hidden" : "flex"
        }`}
        onClick={toggleDocs}
        aria-label="Open documentation navigation"
        aria-expanded={docsOpen}
        aria-controls="documentation-sidebar"
      >
        <Menu aria-hidden="true" size={20} />
      </button>

      {mobilePortal}

      {(isDesktop || !docsOpen) && (
        <aside
          id="documentation-sidebar"
          aria-label="Documentation navigation"
          aria-hidden={!isDesktop}
          inert={!isDesktop ? true : undefined}
          tabIndex={-1}
          className="fixed lg:sticky top-0 left-0 z-30 h-screen w-72 shrink-0 bg-obsidian border-r border-white/8 overflow-y-auto overscroll-contain transition-transform duration-300 -translate-x-full lg:translate-x-0 pt-24 pb-8 px-4"
        >
          {sidebarContent}
        </aside>
      )}
    </>
  );
}

export default memo(DocsSidebar);
