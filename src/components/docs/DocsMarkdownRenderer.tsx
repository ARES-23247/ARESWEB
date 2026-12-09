import React, { memo, lazy, Suspense } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { Link as LinkIcon } from "lucide-react";
import { safeContentImageUrl, safeContentLinkUrl } from "@/lib/contentUrls";
import AuthenticatedImage from "@/components/media/AuthenticatedImage";
import { ACADEMY_SIM_COMPONENTS, SIM_TAG_NAMES } from "../generated/sim-registry";

// ── Lazy-loaded Non-Sim Components ─────────────────────────────────────
const ConfigVisualizer = lazy(() => import("./ConfigVisualizer"));
const SimulationPlayground = lazy(() => import("../SimulationPlayground"));
const CodePlayground = lazy(() => import("./CodePlayground"));
const ScreenshotGallery = lazy(() => import("./ScreenshotGallery"));
const InteractiveTutorial = lazy(() => import("../InteractiveTutorial"));

function SimLoader() {
  return (
    <div role="status" aria-live="polite" className="flex justify-center items-center py-8">
      <div aria-hidden="true" className="w-8 h-8 border-4 border-ares-red/30 border-t-ares-red rounded-full animate-spin" />
      <span className="sr-only">Loading interactive simulation...</span>
    </div>
  );
}

function LazyWrap({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<SimLoader />}>{children}</Suspense>;
}

interface DocsMarkdownRendererProps {
  content: string;
}

const EMBED_HOSTS = new Set([
  "www.youtube.com",
  "youtube.com",
  "www.youtube-nocookie.com",
  "player.vimeo.com",
]);

const MermaidDiagram = React.lazy(() => import("./MermaidDiagram"));
const LazyMermaidWrap = ({ children }: { children: React.ReactNode }) => (
  <React.Suspense fallback={<div className="my-6 h-32 rounded-lg border border-white/10 bg-black/25" />}>{children}</React.Suspense>
);

export function validateEmbedUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.port || parsed.username || parsed.password || !EMBED_HOSTS.has(parsed.hostname)) return undefined;
    const isYouTubeEmbed = parsed.hostname.includes("youtube") && /^\/embed\/[A-Za-z0-9_-]{11}$/.test(parsed.pathname);
    const isVimeoEmbed = parsed.hostname === "player.vimeo.com" && /^\/video\/\d+$/.test(parsed.pathname);
    return isYouTubeEmbed || isVimeoEmbed ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function extractReactNodeText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractReactNodeText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractReactNodeText(node.props.children);
  }
  return "";
}

function headingSlugFromChildren(children: React.ReactNode): string {
  return extractReactNodeText(children)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

export default memo(function DocsMarkdownRenderer({ content }: DocsMarkdownRendererProps) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      urlTransform={(url, key) =>
        (key === "src" ? safeContentImageUrl(url) : safeContentLinkUrl(url)) ?? ""
      }
      rehypePlugins={[
        rehypeRaw,
        [rehypeSanitize, {
          ...defaultSchema,
          tagNames: [
            ...(defaultSchema.tagNames || []),
            "iframe",
            // Non-sim components
            "configvisualizer", "simulationplayground", "codeplayground",
            "screenshotgallery", "interactivetutorial",
            // All sims from SIM_COMPONENTS (auto-populated)
            ...SIM_TAG_NAMES
          ],
          attributes: {
            ...(defaultSchema.attributes || {}),
            "*": [...(defaultSchema.attributes?.["*"] || []), "className"],
            iframe: [
              "src",
              "title",
              "width",
              "height",
              "frameborder",
              "allow",
              "allowfullscreen",
              "className"
            ]
          },
          protocols: {
            ...(defaultSchema.protocols || {}),
            href: ["http", "https", "mailto", "tel"],
            src: ["http", "https"]
          }
        }]
      ]}
      components={{
        // @ts-expect-error Custom component tag names
        configvisualizer: () => <LazyWrap><ConfigVisualizer /></LazyWrap>,
        simulationplayground: () => <LazyWrap><SimulationPlayground /></LazyWrap>,
        codeplayground: () => <LazyWrap><CodePlayground /></LazyWrap>,
        screenshotgallery: () => <LazyWrap><ScreenshotGallery /></LazyWrap>,
        interactivetutorial: () => <LazyWrap><InteractiveTutorial /></LazyWrap>,
        // All known tags receive an explicit state. Only the separately reviewed
        // Academy subset is allowed to execute inside curriculum content.
        ...Object.fromEntries(
          SIM_TAG_NAMES.map(tag => [tag, () => {
            const SimComponent = ACADEMY_SIM_COMPONENTS[tag];
            if (!SimComponent) {
              return (
                <p role="note" className="my-4 border border-ares-gold/35 bg-ares-gold/10 p-3 text-sm text-white">
                  This simulation has not been approved as an Academy learning interaction.
                </p>
              );
            }
            return <LazyWrap><SimComponent /></LazyWrap>;
          }])
        ),
        // The route already owns the document's single page-level heading. Treat
        // author-supplied Markdown H1s as sections so legacy content cannot create
        // an invalid heading outline or duplicate the visible page title.
        h1: ({ children }) => {
          const id = headingSlugFromChildren(children);
          return (
            <h2 id={id || undefined} className="text-3xl font-bold font-heading mt-10 mb-4 text-white border-b border-white/10 pb-2 scroll-m-24">
              {children}
            </h2>
          );
        },
        h2: ({ children }) => {
          const id = headingSlugFromChildren(children);
          return (
            <h2 id={id || undefined} className="text-2xl font-bold font-heading mt-8 mb-3 text-ares-gold scroll-m-24 group relative">
              {id && (
                <a href={`#${id}`} className="absolute -left-6 top-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity text-marble/60 hover:text-ares-cyan focus-visible:text-ares-cyan" aria-label="Link to section">
                  <LinkIcon size={18} />
                </a>
              )}
              {children}
            </h2>
          );
        },
        h3: ({ children }) => {
          const id = headingSlugFromChildren(children);
          return (
            <h3 id={id || undefined} className="inline-block text-xs font-heading font-black bg-ares-red text-white px-3 py-1 ares-cut-sm uppercase tracking-widest mt-6 mb-2 scroll-m-24 group relative">
              {id && (
                <a href={`#${id}`} className="absolute -left-6 top-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity text-marble/60 hover:text-ares-cyan focus-visible:text-ares-cyan" aria-label="Link to section">
                  <LinkIcon size={16} />
                </a>
              )}
              {children}
            </h3>
          );
        },
        h4: ({ children }) => <h4 className="text-lg font-bold font-heading mt-4 mb-2 text-marble">{children}</h4>,
        p: ({ children }) => <p className="my-4 leading-relaxed text-marble/90">{children}</p>,
        a: ({ href, children }) => {
          const safeUrl = safeContentLinkUrl(href);
          if (!safeUrl) return <span>{children}</span>;
          const opensNewTab = /^https?:/i.test(safeUrl);
          return (
            <a
              href={safeUrl}
              className="text-ares-cyan hover:text-ares-cyan/80 underline underline-offset-2"
              target={opensNewTab ? "_blank" : undefined}
              rel={opensNewTab ? "noopener noreferrer" : undefined}
            >
              {children}
            </a>
          );
        },
        ul: ({ children }) => <ul className="my-4 ml-6 list-disc space-y-2 text-marble/90 marker:text-ares-red">{children}</ul>,
        ol: ({ children }) => <ol className="my-4 ml-6 list-decimal space-y-2 text-marble/90 marker:text-ares-red">{children}</ol>,
        li: ({ children }) => <li className="ml-2">{children}</li>,
        code: ({ className, children }) => {
          // Inline code (no className) vs code block (has language className)
          if (!className) {
            return <code className="px-1.5 py-0.5 bg-white/5 text-ares-cyan font-mono text-sm rounded border border-white/10">{children}</code>;
          }
          // Mermaid fences render as diagrams; the rest stay syntax blocks.
          if (/language-mermaid/u.test(className)) {
            const source = String(children ?? "").replace(/\n$/, "");
            return (
              <LazyMermaidWrap>
                <MermaidDiagram code={source} />
              </LazyMermaidWrap>
            );
          }
          // Code blocks are handled by CodeBlock component
          return <code className={className}>{children}</code>;
        },
        pre: ({ children }) => {
          // If child is a code element with className, use CodeBlock component
          if (React.Children.toArray(children).some((child) => {
            if (typeof child === "object" && child && "type" in child && child.type === "code") {
              const props = child.props as { className?: string };
              return props.className?.startsWith("language-");
            }
            return false;
          })) {
            return <>{children}</>;
          }
          return <pre className="bg-obsidian border border-white/10 rounded-lg p-4 overflow-x-auto">{children}</pre>;
        },
        blockquote: ({ children }) => (
          <blockquote className="border-l-4 border-ares-gold/50 pl-4 py-2 my-4 italic text-marble/70 bg-white/5">
            {children}
          </blockquote>
        ),
        table: ({ children }) => <div className="overflow-x-auto my-6"><table className="min-w-full divide-y divide-white/10 border border-white/10">{children}</table></div>,
        thead: ({ children }) => <thead className="bg-white/5">{children}</thead>,
        tbody: ({ children }) => <tbody className="divide-y divide-white/5">{children}</tbody>,
        tr: ({ children }) => <tr className="hover:bg-white/3">{children}</tr>,
        th: ({ children }) => <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-white">{children}</th>,
        td: ({ children }) => <td className="px-4 py-3 text-sm text-marble/80">{children}</td>,
        hr: () => <hr className="my-8 border-t border-white/10" />,
        strong: ({ children }) => <strong className="font-bold text-white">{children}</strong>,
        em: ({ children }) => <em className="italic text-marble/80">{children}</em>,
        img: ({ src, alt }) => {
          const safeUrl = safeContentImageUrl(src);
          if (!safeUrl) {
            return (
              <span role="note" className="my-4 block rounded border border-white/10 bg-black/20 p-3 text-sm text-marble/70">
                Image unavailable{alt ? `: ${alt}` : ""}
              </span>
            );
          }
          return (
            <AuthenticatedImage
              src={safeUrl}
              alt={alt || ""}
              className="my-6 rounded-lg border border-white/10 max-w-full h-auto"
              loading="lazy"
              decoding="async"
            />
          );
        },
        iframe: ({ src, title }) => {
          const safeEmbedUrl = validateEmbedUrl(src);
          if (!safeEmbedUrl) {
            return (
              <p role="alert" className="my-4 border border-ares-red/45 bg-ares-red/15 p-3 text-sm text-white">
                This embedded frame was blocked. Only approved YouTube and Vimeo embed URLs are supported.
              </p>
            );
          }
          const embed = new URL(safeEmbedUrl);
          const isYouTube = embed.hostname !== "player.vimeo.com";
          const watchUrl = isYouTube
            ? `https://www.youtube.com/watch?v=${embed.pathname.split("/")[2]}`
            : safeEmbedUrl;
          return (
            <div className="my-6">
              <iframe
                src={safeEmbedUrl}
                title={title || "Embedded media"}
                className="w-full aspect-video rounded-lg border-none shadow-xl"
                // Approved external players need their own origin for storage APIs.
                // Same-site URLs and authored srcDoc/sandbox attributes are rejected.
                sandbox="allow-scripts allow-same-origin"
                referrerPolicy="strict-origin-when-cross-origin"
                allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                loading="lazy"
              />
              <a
                href={watchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-block text-ares-gold underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4"
              >
                {isYouTube ? "Watch on YouTube" : "Open video in a new tab"}
              </a>
            </div>
          );
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
});
