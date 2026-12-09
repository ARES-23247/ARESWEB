import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Outlet, Link, Navigate } from "react-router-dom";
import { MotionConfig } from "framer-motion";
import { AuthProvider } from "@/context/AuthContext";
import { HelmetProvider } from "react-helmet-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import LayoutWrapper from "@/components/layout/LayoutWrapper";
import ErrorBoundary from "@/components/ErrorBoundary";
import AnalyticsTracker from "@/components/AnalyticsTracker";
import OfflineIndicator from "@/components/OfflineIndicator";
import SEO from "@/components/SEO";

// Create TanStack Query Client
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

// Lazy-load public pages for optimal bundle splitting
const BuzzhexPage = lazy(() => import("@/app/buzzhex/page"));
const Home = lazy(() => import("@/app/page"));
const AboutPage = lazy(() => import("@/app/about/page"));
const AcademyPage = lazy(() => import("@/app/academy/page"));
const ArcadePage = lazy(() => import("@/app/arcade/page"));
const AcademyPlaygroundPage = lazy(() => import("@/app/academy/playground/page"));
const AccessibilityPage = lazy(() => import("@/app/accessibility/page"));
const BrandPage = lazy(() => import("@/app/brand/page"));
const BiobuzzSimulatorPage = lazy(() => import("@/app/biobuzz/simulator/page"));
const BiobuzzScoreCalculatorPage = lazy(() => import("@/app/biobuzz/score-calculator/page"));
const BuzzelloPage = lazy(() => import("@/app/buzzello/page"));
const BuzzlePage = lazy(() => import("@/app/buzzle/page"));
const BuzzleWordToolsPage = lazy(() => import("@/app/buzzle/word-tools/page"));
const WaggleWayPage = lazy(() => import("@/app/waggle-way/page"));
const WaggleWayBuilderPage = lazy(() => import("@/app/waggle-way/builder/page"));
const PollenPage = lazy(() => import("@/app/pollen/page"));
const BlogFeedPage = lazy(() => import("@/app/blog/page"));
const BlogPostPage = lazy(() => import("@/app/blog/[slug]/page"));
const CalendarPage = lazy(() => import("@/app/calendar/page"));
const DeveloperApiPage = lazy(() => import("@/app/developer-api/page"));
const EventDetailPage = lazy(() => import("@/app/events/[id]/page"));
const FinanceLedgerPage = lazy(() => import("@/app/finance/page"));
const GalleryPage = lazy(() => import("@/app/gallery/page"));
const VideosPage = lazy(() => import("@/app/videos/page"));
const JoinPage = lazy(() => import("@/app/join/page"));
const LeaderboardPage = lazy(() => import("@/app/leaderboard/page"));
const LocationMorgantownPage = lazy(() => import("@/app/location-morgantown/page"));
const OutreachPage = lazy(() => import("@/app/outreach/page"));
const PrivacyPage = lazy(() => import("@/app/privacy/page"));
const RobotsFeedPage = lazy(() => import("@/app/robots/page"));
const RoboticsWestVirginiaPage = lazy(() => import("@/app/robotics-west-virginia/page"));
const RobotDetailPage = lazy(() => import("@/app/robots/[id]/page"));
const SeasonsPage = lazy(() => import("@/app/seasons/page"));
const SponsorsPage = lazy(() => import("@/app/sponsors/page"));
const StorePage = lazy(() => import("@/app/store/page"));
const TasksRedirect = lazy(() => import("@/app/tasks/page"));
const TermsPage = lazy(() => import("@/app/terms/page"));
const TechStackPage = lazy(() => import("@/app/tech-stack/page"));
const TournamentsFeedPage = lazy(() => import("@/app/tournaments/page"));
const TournamentDetailPage = lazy(() => import("@/app/tournaments/[id]/page"));

// Lazy-load dashboard pages
const DashboardLayout = lazy(() => import("@/app/dashboard/layout"));
const DashboardPage = lazy(() => import("@/app/dashboard/page"));
const DashboardProfilePage = lazy(() => import("@/app/dashboard/profile/page"));
const DashboardBlogPage = lazy(() => import("@/app/dashboard/blog/page"));
const DashboardDocumentsPage = lazy(() => import("@/app/dashboard/documents/page"));
const DashboardAcademyPage = lazy(() => import("@/app/dashboard/academy/page"));
const DashboardAreslibPage = lazy(() => import("@/app/dashboard/areslib/page"));
const DashboardSimulationsPage = lazy(() => import("@/app/dashboard/simulations/page"));
const DashboardEventsPage = lazy(() => import("@/app/dashboard/events/page"));
const DashboardPhotosPage = lazy(() => import("@/app/dashboard/photos/page"));
const DashboardTasksPage = lazy(() => import("@/app/dashboard/tasks/page"));
const DashboardVideosPage = lazy(() => import("@/app/dashboard/videos/page"));
const DashboardInquiriesPage = lazy(() => import("@/app/dashboard/inquiries/page"));
const DashboardUsersPage = lazy(() => import("@/app/dashboard/users/page"));
const DashboardZulipPage = lazy(() => import("@/app/dashboard/zulip/page"));
const DashboardPollsPage = lazy(() => import("@/app/dashboard/polls/page"));
const DashboardSponsorsPage = lazy(() => import("@/app/dashboard/sponsors/page"));
const DashboardSeasonsPage = lazy(() => import("@/app/dashboard/seasons/page"));
const DashboardFinancePage = lazy(() => import("@/app/dashboard/finance/page"));
const DashboardOutreachPage = lazy(() => import("@/app/dashboard/outreach/page"));
const DashboardTournamentsPage = lazy(() => import("@/app/dashboard/tournaments/page"));
const DashboardAnnouncementsPage = lazy(() => import("@/app/dashboard/announcements/page"));
const DashboardPortfolioPage = lazy(() => import("@/app/dashboard/portfolio/page"));

// Premium fallback loader with ARES branding
function AppLoading() {
  return (
    <div role="status" aria-live="polite" aria-label="Loading page" className="flex flex-col justify-center items-center min-h-[60vh] bg-obsidian text-marble">
      <div aria-hidden="true" className="w-10 h-10 border-4 border-ares-red/35 border-t-ares-red rounded-full animate-spin mb-4" />
      <p className="text-[10px] font-black uppercase tracking-widest text-ares-gold/85 motion-safe:animate-pulse font-heading">
        Synchronizing Systems...
      </p>
    </div>
  );
}

function NotFoundPage() {
  return (
    <div className="flex flex-col justify-center items-center min-h-[70vh] bg-obsidian text-marble p-6">
      <SEO title="Page Not Found" description="This ARES 23247 page does not exist." noindex />
      <h1 className="text-5xl font-black uppercase text-white tracking-widest font-heading mb-4">404</h1>
      <p className="text-marble/60 text-sm mb-8">Page not found.</p>
      <Link to="/" className="clipped-button bg-ares-red text-white uppercase text-xs">Go Home</Link>
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
    <QueryClientProvider client={queryClient}>
      <HelmetProvider>
        <BrowserRouter>
          <AnalyticsTracker />
          <AuthProvider>
            <LayoutWrapper>
              <OfflineIndicator />
              <ErrorBoundary>
                <Suspense fallback={<AppLoading />}>
                <Routes>
                  <Route path="/" element={<Home />} />
                  <Route path="/about" element={<AboutPage />} />
                  <Route path="/academy" element={<AcademyPage />} />
                  <Route path="/buzzhex" element={<BuzzhexPage />} />
                  <Route path="/arcade" element={<ArcadePage />} />
                  <Route path="/academy/playground" element={<AcademyPlaygroundPage />} />
                  <Route path="/academy/:slug" element={<AcademyPage />} />
                  <Route path="/docs" element={<AcademyPage />} />
                  <Route path="/docs/:slug" element={<AcademyPage />} />
                  <Route path="/accessibility" element={<AccessibilityPage />} />
                  <Route path="/biobuzz" element={<Navigate to="/biobuzz/simulator" replace />} />
                  <Route path="/biobuzz/simulator" element={<BiobuzzSimulatorPage />} />
                  <Route path="/biobuzz/score-calculator" element={<BiobuzzScoreCalculatorPage />} />
          <Route path="/brand" element={<BrandPage />} />
                  <Route path="/buzzello" element={<BuzzelloPage />} />
                  <Route path="/buzzle" element={<BuzzlePage />} />
                  <Route path="/buzzle/word-tools" element={<BuzzleWordToolsPage />} />
                  <Route path="/pollen" element={<PollenPage />} />
                  <Route path="/waggle-way" element={<WaggleWayPage />} />
                  <Route path="/waggle-way/community" element={<WaggleWayPage openCommunity />} />
                  <Route path="/waggle-way/builder" element={<WaggleWayBuilderPage />} />
                  <Route path="/blog" element={<BlogFeedPage />} />
                  <Route path="/blog/:slug" element={<BlogPostPage />} />
                  <Route path="/calendar" element={<CalendarPage />} />
                  <Route path="/developer-api" element={<DeveloperApiPage />} />
                  <Route path="/events/:id" element={<EventDetailPage />} />
                  <Route path="/finance" element={<FinanceLedgerPage />} />
                  <Route path="/gallery" element={<GalleryPage />} />
                  <Route path="/videos" element={<VideosPage />} />
                  <Route path="/join" element={<JoinPage />} />
                  <Route path="/leaderboard" element={<LeaderboardPage />} />
                  <Route path="/location-morgantown" element={<LocationMorgantownPage />} />
                  <Route path="/outreach" element={<OutreachPage />} />
                  <Route path="/privacy" element={<PrivacyPage />} />
                  <Route path="/robots" element={<RobotsFeedPage />} />
                  <Route path="/robotics-west-virginia" element={<RoboticsWestVirginiaPage />} />
                  <Route path="/robots/:id" element={<RobotDetailPage />} />
                  <Route path="/seasons" element={<SeasonsPage />} />
                  <Route path="/sponsors" element={<SponsorsPage />} />
                  <Route path="/store" element={<StorePage />} />
                  <Route path="/tasks" element={<TasksRedirect />} />
                  <Route path="/tech-stack" element={<TechStackPage />} />
                  <Route path="/terms" element={<TermsPage />} />
                  <Route path="/tournaments" element={<TournamentsFeedPage />} />
                  <Route path="/tournaments/:id" element={<TournamentDetailPage />} />
                  
                  {/* Dashboard routes nested under DashboardLayout */}
                  <Route path="/dashboard" element={<DashboardLayout><Outlet /></DashboardLayout>}>
                    <Route index element={<DashboardPage />} />
                    <Route path="today" element={<Navigate to="/dashboard" replace />} />
                    <Route path="profile" element={<DashboardProfilePage />} />
                    <Route path="tasks" element={<DashboardTasksPage />} />
                    <Route path="blog" element={<DashboardBlogPage />} />
                    <Route path="events" element={<DashboardEventsPage />} />
                    <Route path="documents" element={<DashboardDocumentsPage />} />
                    <Route path="academy" element={<DashboardAcademyPage />} />
                    <Route path="areslib" element={<DashboardAreslibPage />} />
                    <Route path="simulations" element={<DashboardSimulationsPage />} />
                    <Route path="videos" element={<DashboardVideosPage />} />
                    <Route path="photos" element={<DashboardPhotosPage />} />
                    <Route path="inquiries" element={<DashboardInquiriesPage />} />
                    <Route path="users" element={<DashboardUsersPage />} />
                    <Route path="zulip" element={<DashboardZulipPage />} />
                    <Route path="polls" element={<DashboardPollsPage />} />
                    <Route path="sponsors" element={<DashboardSponsorsPage />} />
                    <Route path="seasons" element={<DashboardSeasonsPage />} />
                    <Route path="finance" element={<DashboardFinancePage />} />
                    <Route path="outreach" element={<DashboardOutreachPage />} />
                    <Route path="tournaments" element={<DashboardTournamentsPage />} />
                    <Route path="announcements" element={<DashboardAnnouncementsPage />} />
                    <Route path="portfolio" element={<DashboardPortfolioPage />} />
                  </Route>
                  
                  {/* 404 Route */}
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </Suspense>
            </ErrorBoundary>
          </LayoutWrapper>
        </AuthProvider>
      </BrowserRouter>
    </HelmetProvider>
  </QueryClientProvider>
  </MotionConfig>
  );
}
