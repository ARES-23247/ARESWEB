import { defineConfig } from "vitest/config";

process.env.ENCRYPTION_SECRET = "dummy-encryption-secret-must-be-32-chars-long";
process.env.ABUSE_HMAC_SECRET = "dummy-abuse-hmac-secret-must-be-32-chars-long";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.{test,spec}.ts"],
    exclude: ["src/**/*.emulator.test.ts"],
    clearMocks: true,
    restoreMocks: true,
    coverage: {
      // Canonical package rules retain their coverage ratchets in the root suite.
      // These deployment copies are generated verbatim and tested through the adapters below.
      exclude: ["src/generated/**", "**/*.{test,spec}.ts", "src/lib/__tests__/helpers/**"],
      thresholds: {
        "src/functionConfig.ts": { lines: 85, functions: 100 },
        "src/lib/biobuzzRooms.ts": { lines: 85, functions: 100 },
        "src/apps/biobuzz.ts": { lines: 85, functions: 100 },
        "src/biobuzzServer.ts": { lines: 85, functions: 100 },
        "src/lib/waggle*.ts": { lines: 85, functions: 100 },
        "src/routes/waggleWay.ts": { lines: 85, functions: 100 },
        "src/lib/ftcScoutSync.ts": { lines: 85, functions: 100 },
        "src/lib/siteAnnouncement.ts": { lines: 85, functions: 100 },
        "src/lib/siteAnnouncementDelivery.ts": { lines: 85, functions: 100 },
        "src/lib/boundedQuery.ts": { lines: 85, functions: 100 },
        "src/lib/calendarReminders.ts": { lines: 85, functions: 100 },
        "src/routes/polls.ts": { lines: 85, functions: 100 },
        "src/routes/tournamentOperations.ts": { lines: 85, functions: 100 },
        "src/lib/contentVisibility.ts": {
          lines: 100,
          functions: 100,
          branches: 100,
        },
        // Preserve the measured legacy baseline and enforce the full standard
        // on the shared authorization, validation, and error middleware.
        lines: 65,
        functions: 82,
        "src/middleware/**/*.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/simulations.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/appCheckCanary.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/sponsorLogoUpload.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/linkAuthorizedUser.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/publicMedia.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/managedPhotoMedia.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/bluesky.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/socialSyndication.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/learningContent.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/contentDtos.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/aiControls.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/gameMatches.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/buzzelloGame.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/buzzelloGameDefinition.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/buzzello.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/buzzleGameDefinition.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/gameResourceBudget.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/buzzle.ts": {
          lines: 85,
          functions: 100,
        },
        "src/lib/publicArtifactCache.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/feed.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/content.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/contentApproval.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/calendarFeedRoutes.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/calendarLocationRoutes.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/calendarManageRoutes.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/calendarOccurrenceRoutes.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/calendarPublicRoutes.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/calendarShared.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/studioIntegrations.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/seasons.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/finance.ts": {
          lines: 85,
          functions: 100,
        },
        "src/routes/portfolio.ts": {
          lines: 85,
          functions: 100,
        },
      },
    },
  },
});
