"use client";

import { useState, useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { fetchTournaments } from "@/lib/tournamentApi";
import SEO from "@/components/SEO";
import { GreekMeander } from "@/components/GreekMeander";
import {
  Trophy,
  Calendar,
  MapPin,
  Activity,
  TrendingUp,
  Search,
  Lock,
  ChevronRight,
  ShieldAlert,
} from "lucide-react";
import { PublicDataState } from "@/components/PublicDataState";
import { formatDateOnly } from "@/lib/dateOnly";
import PublicResults from "./PublicResults";
import FtcGlossaryBanner from "./components/FtcGlossaryBanner";

export default function TournamentsFeedPage() {
  const {
    user,
    authorizedUser,
    loading: authLoading,
    loginWithGoogle,
  } = useAuth();
  const [activeTab, setActiveTab] = useState<"all" | "upcoming" | "past">(
    "all",
  );
  const [viewMode, setViewMode] = useState<"vault" | "public">("vault");
  const [searchQuery, setSearchQuery] = useState("");

  const isAuthorized = useMemo(() => {
    return !!(user && authorizedUser && authorizedUser.role !== "unverified");
  }, [user, authorizedUser]);

  const {
    data: tournaments = [],
    isLoading: dataLoading,
    isError: dataError,
    error,
    refetch,
  } = useQuery({
    queryKey: ["tournaments"],
    queryFn: () => fetchTournaments(50),
    enabled: isAuthorized,
    staleTime: 60_000,
  });

  // Filtered tournaments based on tab and search query
  const filteredTournaments = useMemo(() => {
    return tournaments.filter((t) => {
      const matchesTab = activeTab === "all" || t.status === activeTab;
      const matchesSearch =
        t.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        t.location.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (t.description &&
          t.description.toLowerCase().includes(searchQuery.toLowerCase()));
      return matchesTab && matchesSearch;
    });
  }, [tournaments, activeTab, searchQuery]);

  // Summaries Calculations
  const stats = useMemo(() => {
    const list = tournaments;
    const upcomingCount = list.filter((t) => t.status === "upcoming").length;
    const pastCount = list.filter((t) => t.status === "past").length;
    const pastWithOpr = list.filter(
      (t) => t.status === "past" && (t.opr || 0) > 0,
    );
    const avgOpr = pastWithOpr.length
      ? Math.round(
          (pastWithOpr.reduce((acc, t) => acc + (t.opr || 0), 0) /
            pastWithOpr.length) *
            10,
        ) / 10
      : 0;
    const peakOpr = pastWithOpr.length
      ? Math.max(...pastWithOpr.map((t) => t.opr || 0))
      : 0;

    return {
      total: list.length,
      upcoming: upcomingCount,
      past: pastCount,
      avgOpr,
      peakOpr,
    };
  }, [tournaments]);

  // Loader if auth state is initializing
  if (authLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label="Authenticating tournament access"
        className="flex flex-col justify-center items-center min-h-[60vh] bg-obsidian text-marble"
      >
        <div className="w-10 h-10 border-4 border-ares-red/35 border-t-ares-red rounded-full animate-spin mb-4" />
        <p className="text-[10px] font-black uppercase tracking-widest text-ares-gold/85 motion-safe:animate-pulse font-heading">
          Authenticating Terminal...
        </p>
      </div>
    );
  }

  // Public Competition Hub when signed out or unverified
  if (!isAuthorized) {
    return (
      <div className="w-full min-h-screen bg-obsidian text-marble py-12 flex flex-col relative overflow-hidden">
        <SEO
          title="Tournaments & Competition History | ARES 23247"
          description="Official FIRST Tech Challenge competition schedule, match records, and OPR history for ARES 23247."
          noindex={false}
        />
        <div className="absolute top-0 left-0 w-full z-10">
          <GreekMeander
            variant="thin"
            opacity="opacity-30"
            className="w-full"
          />
        </div>

        <header className="w-full max-w-5xl mx-auto px-6 pt-8 pb-10 z-10">
          <div className="inline-flex items-center gap-2 bg-white/5 text-ares-gold border border-white/10 px-3.5 py-1.5 ares-cut-sm text-xs font-black uppercase tracking-widest mb-5">
            <Trophy size={13} aria-hidden="true" />
            <span>FIRST® Tech Challenge #23247</span>
          </div>
          <h1 className="text-4xl md:text-6xl font-black uppercase tracking-tight font-heading text-white">
            Competition Hub &amp; Match Results
          </h1>
          <p className="mt-3 text-base text-marble/80 max-w-2xl leading-relaxed">
            Explore ARES 23247&apos;s regional qualifiers, state championships, and published
            Offensive Power Ratings (OPR), cross-linked with our seasonal robots and awards.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              to="/seasons"
              className="inline-flex items-center gap-1.5 rounded border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-white hover:border-ares-gold/50 focus-visible:ring-2 focus-visible:ring-ares-cyan"
            >
              Season Dossiers &amp; Awards <ChevronRight size={14} aria-hidden="true" />
            </Link>
            <Link
              to="/robots"
              className="inline-flex items-center gap-1.5 rounded border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-white hover:border-ares-gold/50 focus-visible:ring-2 focus-visible:ring-ares-cyan"
            >
              Robot Fleet &amp; CAD <ChevronRight size={14} aria-hidden="true" />
            </Link>
            <Link
              to="/calendar"
              className="inline-flex items-center gap-1.5 rounded border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-white hover:border-ares-gold/50 focus-visible:ring-2 focus-visible:ring-ares-cyan"
            >
              Team Calendar <ChevronRight size={14} aria-hidden="true" />
            </Link>
          </div>
        </header>

        <PublicResults />

        <div className="mt-14 w-full max-w-5xl mx-auto px-6 z-10">
          <div className="glass-card p-6 sm:p-8 border border-white/10 bg-black/50 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 shrink-0 bg-ares-red/15 border border-ares-red/45 ares-cut flex items-center justify-center">
                <Lock className="text-ares-gold w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-white uppercase font-heading tracking-tight">
                  Scouting &amp; Tournaments Vault
                </h2>
                <p className="text-marble/70 text-xs sm:text-sm leading-relaxed mt-1 max-w-xl">
                  Stand scouting logs, alliance simulation tools, and pit command checklists are
                  reserved for verified ARES 23247 students, mentors, and coaches.
                </p>
                {user && authorizedUser?.role === "unverified" && (
                  <div className="mt-3 p-3 bg-ares-red/10 border border-ares-red/30 rounded-lg flex items-start gap-2 text-left">
                    <ShieldAlert
                      size={15}
                      className="text-ares-gold shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="text-xs font-bold text-white uppercase">
                        Verification Required
                      </p>
                      <p className="text-[11px] text-marble/80 mt-0.5">
                        Signed in as <strong>{user.email}</strong> — awaiting coach or administrator
                        role verification.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={loginWithGoogle}
              className="shrink-0 clipped-button bg-ares-red hover:bg-ares-bronze transition-all text-white font-bold text-xs tracking-wider uppercase inline-flex items-center justify-center gap-2 px-6 py-3 shadow-xl cursor-pointer focus-visible:ring-2 focus-visible:ring-ares-cyan"
            >
              Sign In with Google
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-h-screen bg-obsidian text-marble py-8">
      <SEO
        title="Tournaments & Scouting Analytics"
        description="Scouting logs, robot stats, match schedule checklists, and team OPR trackers from regional to world championship levels."
        noindex={true}
      />
      <div className="w-full max-w-7xl mx-auto px-6 py-12 md:py-20">
        {/* Breadcrumb Header */}
        <header className="mb-12 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-2 bg-ares-red/10 text-ares-gold border border-ares-bronze/30 px-3.5 py-1 rounded-full text-[10px] font-black uppercase tracking-widest mb-6">
              <Trophy size={12} className="text-ares-gold" aria-hidden="true" />
              <span>ARES 23247 Competition Logs</span>
            </div>
            <h1 className="text-4xl md:text-6xl font-black uppercase tracking-tight font-heading mb-4 text-white">
              Tournament{" "}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-ares-red-light to-ares-gold">
                Scouting Vault
              </span>
            </h1>
            <p className="text-sm text-marble/60 max-w-2xl leading-relaxed">
              Access tactical match checklists, custom driver feedback loops, and
              comparative team analytics. Synthesizing robot telemetry to optimize
              our autonomous paths.
            </p>
          </div>
          <div
            className="flex gap-2 bg-black/40 p-1 ares-cut-sm border border-white/10 self-start lg:self-end"
            role="group"
            aria-label="Tournament view mode"
          >
            <button
              type="button"
              onClick={() => setViewMode("vault")}
              aria-pressed={viewMode === "vault"}
              className={`px-4 py-2 text-[10px] font-black uppercase tracking-wider ares-cut-sm transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan ${
                viewMode === "vault"
                  ? "bg-ares-red text-white shadow-lg"
                  : "text-marble/70 hover:text-white"
              }`}
            >
              Team Scouting View
            </button>
            <button
              type="button"
              onClick={() => setViewMode("public")}
              aria-pressed={viewMode === "public"}
              className={`px-4 py-2 text-[10px] font-black uppercase tracking-wider ares-cut-sm transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan ${
                viewMode === "public"
                  ? "bg-ares-gold text-black shadow-lg"
                  : "text-marble/70 hover:text-white"
              }`}
            >
              Public Results View
            </button>
          </div>
        </header>

        {viewMode === "public" ? (
          <PublicResults />
        ) : (
          <>
            <FtcGlossaryBanner />
        {/* Summary Counter Grid */}
        <section
          className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-10"
          aria-label="Tournaments Summary Analytics"
        >
          <div className="bg-white/5 border border-white/10 ares-cut p-5 relative overflow-hidden backdrop-blur-sm flex flex-col justify-between">
            <span className="text-[10px] font-black uppercase tracking-widest text-marble/55">
              Total Logged
            </span>
            <span className="text-3xl md:text-4xl font-extrabold text-white mt-2 font-heading">
              {stats.total}
            </span>
            <div className="absolute right-3 bottom-3 text-ares-red/15">
              <Trophy size={48} />
            </div>
          </div>

          <div className="bg-white/5 border border-white/10 ares-cut p-5 relative overflow-hidden backdrop-blur-sm flex flex-col justify-between">
            <span className="text-[10px] font-black uppercase tracking-widest text-ares-gold">
              Upcoming Events
            </span>
            <span className="text-3xl md:text-4xl font-extrabold text-ares-gold mt-2 font-heading">
              {stats.upcoming}
            </span>
            <div className="absolute right-3 bottom-3 text-ares-gold/15">
              <Calendar size={48} />
            </div>
          </div>

          <div className="bg-white/5 border border-white/10 ares-cut p-5 relative overflow-hidden backdrop-blur-sm flex flex-col justify-between">
            <span className="text-[10px] font-black uppercase tracking-widest text-white">
              Past Tournaments
            </span>
            <span className="text-3xl md:text-4xl font-extrabold text-white mt-2 font-heading">
              {stats.past}
            </span>
            <div className="absolute right-3 bottom-3 text-ares-red/10">
              <Activity size={48} />
            </div>
          </div>

          <div className="bg-white/5 border border-white/10 ares-cut p-5 relative overflow-hidden backdrop-blur-sm flex flex-col justify-between">
            <span className="text-[10px] font-black uppercase tracking-widest text-transparent bg-clip-text bg-gradient-to-r from-ares-red-light to-ares-gold">
              Peak Team OPR
            </span>
            <span className="text-3xl md:text-4xl font-extrabold text-white mt-2 font-heading">
              {stats.peakOpr > 0 ? stats.peakOpr : "N/A"}
            </span>
            <div className="absolute right-3 bottom-3 text-ares-gold/10">
              <TrendingUp size={48} />
            </div>
          </div>

          <div className="bg-white/5 border border-white/10 ares-cut p-5 relative overflow-hidden backdrop-blur-sm flex flex-col justify-between">
            <span className="text-[10px] font-black uppercase tracking-widest text-transparent bg-clip-text bg-gradient-to-r from-ares-red-light to-ares-gold">
              Average Team OPR
            </span>
            <span className="text-3xl md:text-4xl font-extrabold text-white mt-2 font-heading">
              {stats.avgOpr > 0 ? stats.avgOpr : "N/A"}
            </span>
            <div className="absolute right-3 bottom-3 text-ares-cyan/10">
              <TrendingUp size={48} />
            </div>
          </div>
        </section>

        {/* Filter and Search Bar */}
        <section className="flex flex-col md:flex-row gap-4 items-center justify-between border-b border-white/5 pb-6 mb-10">
          {/* Tabs */}
          <div
            role="group"
            className="flex gap-2 w-full md:w-auto bg-black/40 p-1 ares-cut-sm border border-white/5"
            aria-label="Filter tournaments by status"
          >
            {(["all", "upcoming", "past"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                aria-pressed={activeTab === tab}
                className={`flex-1 md:flex-none px-5 py-2 text-xs font-black uppercase tracking-wider ares-cut-sm transition-all cursor-pointer ${
                  activeTab === tab
                    ? "bg-ares-red text-white shadow-lg"
                    : "text-marble/60 hover:text-white"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          {/* Search Box */}
          <div className="relative w-full md:w-80">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 text-marble/40"
              size={16}
            />
            <label htmlFor="tournament-search" className="sr-only">
              Search tournaments by name or location
            </label>
            <input
              id="tournament-search"
              type="text"
              placeholder="Search by name or location..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-white/5 border border-white/10 rounded-lg pl-10 pr-4 py-2.5 text-xs text-white placeholder-marble/60 focus:outline-none focus:border-ares-red transition-all"
            />
          </div>
        </section>

        {/* Tournaments Grid */}
        {dataError && (
          <PublicDataState
            title="Unable to load tournament records"
            message={
              tournaments.length > 0
                ? "The last confirmed tournament list is still shown below, but its refresh failed."
                : "The scouting vault could not be reached. Check your connection or sign in again, then retry."
            }
            diagnostic={error instanceof Error ? error.message : String(error)}
            onRetry={() => void refetch()}
          />
        )}
        {dataLoading ? (
          <div role="status" aria-live="polite" className="flex flex-col items-center justify-center py-20 text-marble/65">
            <div aria-hidden="true" className="w-8 h-8 border-2 border-ares-red/35 border-t-ares-red rounded-full animate-spin mb-4" />
            <span className="text-xs uppercase tracking-widest font-black">
              Loading Tournament Data...
            </span>
          </div>
        ) : dataError &&
          tournaments.length === 0 ? null : tournaments.length === 0 ? (
          <div className="text-center py-20 bg-white/5 border border-dashed border-white/10 rounded-2xl">
            <Trophy
              className="mx-auto text-marble/25 mb-4"
              size={48}
              aria-hidden="true"
            />
            <h2 className="text-lg font-bold text-white uppercase">
              No Tournament Records Yet
            </h2>
            <p className="text-xs text-marble/65 mt-1">
              A coach or administrator can publish the first tournament from the
              dashboard.
            </p>
          </div>
        ) : filteredTournaments.length === 0 ? (
          <div className="text-center py-20 bg-white/5 border border-dashed border-white/10 rounded-2xl">
            <Search
              className="mx-auto text-marble/25 mb-4"
              size={48}
              aria-hidden="true"
            />
            <h2 className="text-lg font-bold text-white uppercase">
              No Matches for These Filters
            </h2>
            <p className="text-xs text-marble/65 mt-1">
              Try a different status or clear the search field.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {filteredTournaments.map((t) => (
              <Link
                to={`/tournaments/${t.id}`}
                key={t.id}
                className="hero-card group bg-white/5 border border-white/10 p-6 flex flex-col justify-between hover:border-ares-red/30 transition-all duration-300"
              >
                <div>
                  <div className="flex justify-between items-start mb-4">
                    {/* Location Badge */}
                    <div className="flex items-center gap-1.5 bg-white/5 border border-white/10 px-3 py-1 rounded-full text-[10px] font-bold text-marble/80">
                      <MapPin
                        size={10}
                        className="text-ares-gold"
                        aria-hidden="true"
                      />
                      <span>{t.location}</span>
                    </div>
                    {/* Status Badge */}
                    <span
                      className={`px-2.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider ${
                        t.status === "upcoming"
                          ? "bg-ares-gold/20 text-ares-gold border border-ares-gold/30"
                          : "bg-ares-red text-white border border-ares-red"
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>

                  <h2 className="text-xl font-bold uppercase tracking-tight text-white mb-2 group-hover:text-ares-gold transition-colors font-heading">
                    {t.name}
                  </h2>

                  {(t.seasonName || t.challengeName) && (
                    <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-ares-gold/85">
                      {[t.seasonName, t.challengeName]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}

                  <p className="text-xs text-marble/60 leading-relaxed line-clamp-3 mb-6">
                    {t.description ||
                      "No description provided for this competition."}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-4 border-t border-white/5 mt-auto">
                  <div className="flex items-center gap-4 text-xs font-semibold">
                    <span className="flex items-center gap-1 text-marble/50">
                      <Calendar size={12} />
                      {formatDateOnly(t.date, {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </span>
                    {(t.opr || 0) > 0 && (
                      <span className="flex items-center gap-1 text-ares-gold">
                        <Activity size={12} />
                        OPR: {t.opr}
                      </span>
                    )}
                  </div>

                  <span className="text-[10px] uppercase font-black tracking-widest text-ares-gold group-hover:text-white transition-colors flex items-center gap-1">
                    Scouting Board{" "}
                    <ChevronRight
                      size={14}
                      className="group-hover:translate-x-1 transition-transform"
                    />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
          </>
        )}
      </div>
    </div>
  );
}
