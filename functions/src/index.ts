import { onRequest, type HttpsOptions } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { adminDb } from "./lib/firebase-admin";
import { logger } from "./lib/logger";
import { syncImportedDriveChanges } from "./lib/googleDriveLibrary";
import { sendTaskDueDigest } from "./lib/taskDigest";
import { ApiError } from "./middleware/errorHandler";
import { createLazyAppHandler } from "./lazyApp";
import {
  allowedOrigins,
  deploymentLabelOptions,
  FUNCTION_SECRET_BINDINGS,
  RUNTIME_SERVICE_ACCOUNTS,
} from "./functionConfig";

export { web } from "./web";
export {
  API_ROUTE_GROUPS,
  DEPLOYMENT_FINGERPRINT_LABEL,
  deploymentLabelOptions,
  FUNCTION_SECRET_BINDINGS,
  GAME_SERVICE_SECRET_BINDINGS,
  getDeploymentLabels,
  RUNTIME_SERVICE_ACCOUNTS,
} from "./functionConfig";

const commonOptions: HttpsOptions = {
  cors: [
    ...allowedOrigins,
    /^https:\/\/aresfirst-portal--[a-z0-9-]+\.web\.app$/,
  ],
  invoker: "public",
  maxInstances: 10,
  concurrency: 20,
};

const publicHandler = createLazyAppHandler(
  async () => (await import("./apps/public")).publicApp,
);
const coreHandler = createLazyAppHandler(
  async () => (await import("./apps/core")).coreApp,
);
const mediaHandler = createLazyAppHandler(
  async () => (await import("./apps/media")).mediaApp,
);
const driveHandler = createLazyAppHandler(
  async () => (await import("./apps/drive")).driveApp,
);
const communicationsHandler = createLazyAppHandler(
  async () => (await import("./apps/communications")).communicationsApp,
);

export const publicApi = onRequest(
  {
    ...commonOptions,
    ...deploymentLabelOptions("publicApi"),
    memory: "512MiB",
    timeoutSeconds: 60,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.publicApi,
    secrets: [...FUNCTION_SECRET_BINDINGS.publicApi],
  },
  publicHandler,
);
export const coreApi = onRequest(
  {
    ...commonOptions,
    ...deploymentLabelOptions("coreApi"),
    memory: "512MiB",
    timeoutSeconds: 60,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.coreApi,
    secrets: [...FUNCTION_SECRET_BINDINGS.coreApi],
  },
  coreHandler,
);
export const mediaApi = onRequest(
  {
    ...commonOptions,
    ...deploymentLabelOptions("mediaApi"),
    memory: "1GiB",
    timeoutSeconds: 300,
    concurrency: 10,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.mediaApi,
    secrets: [...FUNCTION_SECRET_BINDINGS.mediaApi],
  },
  mediaHandler,
);
export const driveApi = onRequest(
  {
    ...commonOptions,
    ...deploymentLabelOptions("driveApi"),
    memory: "512MiB",
    timeoutSeconds: 60,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.driveApi,
    secrets: [...FUNCTION_SECRET_BINDINGS.driveApi],
  },
  driveHandler,
);
export const communicationsApi = onRequest(
  {
    ...commonOptions,
    ...deploymentLabelOptions("communicationsApi"),
    memory: "512MiB",
    timeoutSeconds: 60,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.communicationsApi,
    secrets: [...FUNCTION_SECRET_BINDINGS.communicationsApi],
  },
  communicationsHandler,
);

export const cleanupOldInquiries = onSchedule(
  {
    ...deploymentLabelOptions("cleanupOldInquiries"),
    schedule: "0 0 * * *",
    retryCount: 3,
    minBackoffSeconds: 60,
    maxBackoffSeconds: 300,
    maxRetrySeconds: 1800,
    memory: "256MiB",
    timeoutSeconds: 60,
    concurrency: 80,
    maxInstances: 1,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.cleanupOldInquiries,
    secrets: ["ENCRYPTION_SECRET"],
  },
  async (_event) => {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - 180);
    const cutoffIso = cutoffDate.toISOString();
    logger.info(
      "cleanup",
      `Starting deletion of inquiries older than ${cutoffIso}`,
    );

    try {
      let deletedCount = 0;
      while (true) {
        const snapshot = await adminDb
          .collection("inquiries")
          .where("createdAt", "<", cutoffIso)
          .limit(400)
          .get();
        if (snapshot.empty) break;

        const batch = adminDb.batch();
        snapshot.docs.forEach((document) => batch.delete(document.ref));
        await batch.commit();
        deletedCount += snapshot.size;
        if (snapshot.size < 400) break;
      }
      logger.info(
        "cleanup",
        `Successfully cleaned up ${deletedCount} old inquiries.`,
      );
    } catch (error) {
      logger.error("cleanup", "Error running inquiries cleanup task", error);
      // A failed retention run must remain failed so Cloud Scheduler/Functions
      // retries and production alerts can detect that stale PII was not removed.
      throw error;
    }
  },
);

/** Game-owned retention is independent of public traffic and cannot scan descendants. */
export const cleanupWaggleGardens = onSchedule(
  {
    ...deploymentLabelOptions("cleanupWaggleGardens"),
    schedule: "every 15 minutes",
    timeZone: "Etc/UTC",
    retryCount: 0,
    memory: "256MiB",
    cpu: "gcf_gen1",
    timeoutSeconds: 60,
    concurrency: 1,
    maxInstances: 1,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.gameService,
  },
  async (_event) => {
    try {
      const { cleanupWaggleCommunity } =
        await import("./lib/waggleCommunityCleanup");
      const counts = await cleanupWaggleCommunity();
      logger.info(
        "waggleRetention",
        "Waggle garden retention pass completed",
        counts,
      );
    } catch (error) {
      logger.error("waggleRetention", "Waggle garden retention pass failed", {
        reason: error instanceof Error ? error.name : "unknown",
      });
      // Preserve scheduler failure without exposing document paths in platform logs.
      throw new Error("Waggle garden retention failed.");
    }
  },
);

/**
 * Rebuilds the durable public sitemap out of band so anonymous requests never
 * fan out across the published Firestore collections.
 */
export const refreshPublicSitemap = onSchedule(
  {
    ...deploymentLabelOptions("refreshPublicSitemap"),
    schedule: "every 30 minutes",
    retryCount: 3,
    minBackoffSeconds: 60,
    maxBackoffSeconds: 300,
    maxRetrySeconds: 900,
    memory: "256MiB",
    timeoutSeconds: 120,
    concurrency: 1,
    maxInstances: 1,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.publicApi,
  },
  async (_event) => {
    const { refreshSitemapArtifact } = await import("./routes/sitemap");
    await refreshSitemapArtifact();
  },
);

/** Refreshes public simulation registry/source artifacts outside request paths. */
export const refreshSimulationArtifacts = onSchedule(
  {
    ...deploymentLabelOptions("refreshSimulationArtifacts"),
    schedule: "every 30 minutes",
    retryCount: 3,
    minBackoffSeconds: 60,
    maxBackoffSeconds: 300,
    maxRetrySeconds: 900,
    memory: "256MiB",
    timeoutSeconds: 120,
    concurrency: 1,
    maxInstances: 1,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.communicationsApi,
    secrets: ["GITHUB_PAT"],
  },
  async (_event) => {
    const simulations = await import("./routes/simulations");
    await simulations.refreshSimulationArtifacts();
  },
);

export const deliverSiteAnnouncement = onSchedule(
  {
    ...deploymentLabelOptions("deliverSiteAnnouncement"),
    schedule: "* * * * *",
    timeZone: "Etc/UTC",
    cpu: "gcf_gen1",
    memory: "256MiB",
    timeoutSeconds: 60,
    concurrency: 1,
    maxInstances: 1,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.communicationsApi,
    secrets: ["ZULIP_BOT_EMAIL", "ZULIP_API_KEY"],
    retryCount: 0,
  },
  async () => {
    const { deliverPendingAnnouncement } = await import("./lib/siteAnnouncementDelivery");
    await deliverPendingAnnouncement();
  },
);

/**
 * Delivers pre-event reminders, 24-hour advance notices, and daily morning
 * agendas from the ARES calendar and optional public Google Calendar feed to
 * Zulip. Short-circuits immediately when disabled in settings.
 */
export const deliverCalendarReminders = onSchedule(
  {
    ...deploymentLabelOptions("deliverCalendarReminders"),
    schedule: "every 5 minutes",
    timeZone: "Etc/UTC",
    cpu: "gcf_gen1",
    memory: "256MiB",
    timeoutSeconds: 60,
    concurrency: 1,
    maxInstances: 1,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.communicationsApi,
    secrets: ["ZULIP_BOT_EMAIL", "ZULIP_API_KEY"],
    retryCount: 0,
  },
  async () => {
    const { deliverCalendarReminders: runCalendarReminders } = await import("./lib/calendarReminders");
    await runCalendarReminders();
  },
);

// Daily 07:00 America/New_York: summarize
// overdue and imminent task due dates for the team's kanban stream.
export const taskDueDigest = onSchedule(
  {
    ...deploymentLabelOptions("taskDueDigest"),
    schedule: "0 7 * * *",
    timeZone: "America/New_York",
    memory: "256MiB",
    timeoutSeconds: 60,
    concurrency: 1,
    maxInstances: 1,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.communicationsApi,
    secrets: ["ZULIP_BOT_EMAIL", "ZULIP_API_KEY"],
    retryCount: 3,
  },
  async (_event) => {
    try {
      const delivered = await sendTaskDueDigest();
      if (!delivered) throw new Error("zulip_rejected_digest");
    } catch (error) {
      logger.error("taskDigest", "Scheduled due-date digest failed", {
        reason: error instanceof Error ? error.name : "unknown",
      });
      // Remain failed so Cloud Scheduler retries and the missed digest ships.
      throw error;
    }
  },
);

export const syncGoogleDriveChanges = onSchedule(
  {
    ...deploymentLabelOptions("syncGoogleDriveChanges"),
    schedule: "every 6 hours",
    memory: "256MiB",
    timeoutSeconds: 120,
    concurrency: 1,
    maxInstances: 1,
    serviceAccount: RUNTIME_SERVICE_ACCOUNTS.syncGoogleDriveChanges,
    secrets: [
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "GOOGLE_DRIVE_REFRESH_TOKEN",
    ],
    retryCount: 3,
  },
  async (_event) => {
    try {
      await syncImportedDriveChanges();
    } catch (error) {
      // A missing folder configuration is expected before an operator completes setup.
      if (error instanceof ApiError && error.status === 409) return;
      logger.warn(
        "drive",
        "Scheduled Google Drive change check did not complete",
        {
          reason: error instanceof Error ? error.name : "unknown",
        },
      );
      throw error;
    }
  },
);
