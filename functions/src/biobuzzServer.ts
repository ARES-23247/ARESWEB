import { createServer, type IncomingMessage, type Server } from "node:http";
import { isIP } from "node:net";
import { WebSocketServer, WebSocket } from "ws";
import { BiobuzzRooms } from "./lib/biobuzzRooms";
import { createBiobuzzApp } from "./apps/biobuzz";
import { allowedOrigins } from "./functionConfig";
import { adminDb } from "./lib/firebase-admin";
import { logger } from "./lib/logger";
import { ApiError, globalErrorHandler } from "./middleware/errorHandler";
import express from "express";
import rateLimit from "express-rate-limit";
import { OAuth2Client } from "google-auth-library";
import { asyncHandler } from "./lib/utils";
import type { ClientMessage } from "./generated/games/biobuzz/protocol";

const PREVIEW_ORIGIN_PATTERN = /^https:\/\/aresfirst-portal--[a-z0-9-]+\.web\.app$/;
const HANDSHAKE_TIMEOUT_MS = 3000;
const INITIAL_CONTROL_TIMEOUT_MS = 5000;
const MAX_PENDING_PER_IP = 4;
const MAX_UPGRADES_PER_IP_WINDOW = 30;
const UPGRADE_WINDOW_MS = 60_000;
const MAX_UPGRADE_WINDOW_ENTRIES = 1000;

function normalizeIp(candidate: string): string | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("::ffff:")) {
    const mapped = trimmed.slice(7);
    if (isIP(mapped) === 4) return mapped;
  }
  return isIP(trimmed) ? trimmed : null;
}

/**
 * Resolve the client IP using rightmost single-hop `trust proxy = 1` semantics
 * (matching Express `app.set("trust proxy", 1)` behind Google Cloud Run GFE),
 * preventing clients from spoofing leftmost `X-Forwarded-For` prefixes.
 */
function extractClientIp(req: IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"];
  const raw = Array.isArray(forwarded) ? forwarded.join(",") : forwarded;
  if (typeof raw === "string" && raw.trim()) {
    const hops = raw.split(",");
    for (let i = hops.length - 1; i >= 0; i--) {
      const valid = normalizeIp(hops[i]);
      if (valid) return valid.slice(0, 128);
    }
  }
  return (normalizeIp(req.socket.remoteAddress ?? "") ?? "unknown").slice(0, 128);
}

export function attachBiobuzzSockets(
  server: Server,
  rooms: BiobuzzRooms,
  origins: readonly string[],
  maxRooms = 5,
) {
  const maxPending = Math.min(16, maxRooms * 4 + 4);
  const maxSockets = maxRooms * 4 + maxPending;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 32768,
    perMessageDeflate: {
      threshold: 1024,
      serverNoContextTakeover: true,
      clientNoContextTakeover: true,
      concurrencyLimit: 4,
      zlibDeflateOptions: { level: 1 },
    },
  });

  let pendingTotal = 0;
  const pendingByIp = new Map<string, number>();
  const upgradeWindowByIp = new Map<string, { count: number; resetAt: number }>();

  function allowUpgradeRate(ip: string): boolean {
    const now = Date.now();
    if (upgradeWindowByIp.size >= MAX_UPGRADE_WINDOW_ENTRIES) {
      for (const [key, entry] of upgradeWindowByIp) {
        if (entry.resetAt <= now) upgradeWindowByIp.delete(key);
      }
      while (upgradeWindowByIp.size >= MAX_UPGRADE_WINDOW_ENTRIES) {
        const oldestKey = upgradeWindowByIp.keys().next().value;
        if (oldestKey === undefined) break;
        upgradeWindowByIp.delete(oldestKey);
      }
    }
    const existing = upgradeWindowByIp.get(ip);
    if (!existing || existing.resetAt <= now) {
      upgradeWindowByIp.set(ip, { count: 1, resetAt: now + UPGRADE_WINDOW_MS });
      return true;
    }
    if (existing.count >= MAX_UPGRADES_PER_IP_WINDOW) return false;
    existing.count += 1;
    return true;
  }

  function releasePending(ip: string) {
    pendingTotal = Math.max(0, pendingTotal - 1);
    const current = pendingByIp.get(ip) ?? 0;
    if (current <= 1) pendingByIp.delete(ip);
    else pendingByIp.set(ip, current - 1);
  }

  server.on("upgrade", (req, socket, head) => {
    const reqOrigin = req.headers.origin;
    if (
      req.url !== "/play" ||
      !reqOrigin ||
      (!origins.includes(reqOrigin) && !PREVIEW_ORIGIN_PATTERN.test(reqOrigin))
    ) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const ip = extractClientIp(req);
    const ipPending = pendingByIp.get(ip) ?? 0;
    if (
      wss.clients.size >= maxSockets ||
      pendingTotal >= maxPending ||
      ipPending >= MAX_PENDING_PER_IP ||
      !allowUpgradeRate(ip)
    ) {
      socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const currentIpPending = pendingByIp.get(ip) ?? 0;
      if (
        wss.clients.size > maxSockets ||
        pendingTotal >= maxPending ||
        currentIpPending >= MAX_PENDING_PER_IP
      ) {
        ws.close(1013, "Try again later");
        return;
      }
      pendingTotal += 1;
      pendingByIp.set(ip, currentIpPending + 1);
      wss.emit("connection", ws, ip);
    });
  });

  wss.on("connection", (ws: WebSocket, clientIp: string = "unknown") => {
    let binding: ReturnType<BiobuzzRooms["attach"]> | null = null;
    let pendingReleased = false;
    const clearPending = () => {
      if (pendingReleased) return;
      pendingReleased = true;
      releasePending(clientIp);
    };
    let lastPong = Date.now();
    ws.on("pong", () => {
      lastPong = Date.now();
    });
    const heartbeat = setInterval(() => {
      if (!binding) return;
      if (Date.now() - lastPong > 3000) ws.terminate();
      else ws.ping();
    }, 1000);
    const timeout = setTimeout(
      () => ws.close(1008, "Handshake required"),
      HANDSHAKE_TIMEOUT_MS,
    );
    ws.on("error", () => ws.close());
    ws.on("message", (raw) => {
      try {
        const m = JSON.parse(raw.toString()) as ClientMessage;
        if (!binding) {
          if (
            m?.type !== "hello" ||
            m.version !== 1 ||
            typeof m.roomId !== "string" ||
            !/^[a-f0-9]{36}$/.test(m.roomId) ||
            typeof m.token !== "string" ||
            !/^[A-Za-z0-9_-]{43}$/.test(m.token)
          ) {
            throw new ApiError(401, "Invalid player handshake.");
          }
          binding = rooms.attach(m.roomId, m.token, {
            send: (message) => {
              if (ws.readyState === WebSocket.OPEN) {
                if (ws.bufferedAmount > 256 * 1024) {
                  ws.close(1013, "Connection too slow");
                  return;
                }
                ws.send(JSON.stringify(message));
              }
            },
            close: () => ws.close(),
          });
          clearPending();
          lastPong = Date.now();
          clearTimeout(timeout);
        } else {
          binding.receive(m);
        }
      } catch (e) {
        ws.send(
          JSON.stringify({
            type: "error",
            message:
              e instanceof ApiError ? e.message : "Invalid simulator message.",
          }),
        );
        if (!binding || (e instanceof ApiError && e.status === 429)) {
          ws.close(1008);
        }
      }
    });
    ws.on("close", () => {
      clearPending();
      clearInterval(heartbeat);
      clearTimeout(timeout);
      binding?.detach();
    });
  });

  return wss;
}

export function startBiobuzzServer() {
  const origin = process.env.BIOBUZZ_PUBLIC_ORIGIN;
  if (!origin) throw new Error("BIOBUZZ_PUBLIC_ORIGIN is required.");
  const url = new URL(origin);
  if (
    url.protocol !== "https:" &&
    !(process.env.NODE_ENV === "test" && url.hostname === "127.0.0.1")
  ) {
    throw new Error("Simulator origin must use HTTPS.");
  }
  const limit = Number(process.env.BIOBUZZ_MAX_ROOMS ?? "5");
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) {
    throw new Error("Invalid room admission limit.");
  }
  const rooms = new BiobuzzRooms({
    maxRooms: limit,
    socketUrl: origin.replace(/^http/, "ws") + "/play",
    persist: async (id, state) => {
      const ref = adminDb.collection("biobuzz_results").doc(id);
      // Firestore cannot store arrays directly inside arrays; preserve ordered stacks as records.
      const tally = {
        ...state.tally,
        flowers: state.tally.flowers.map((elements) => ({ elements })),
      };
      await adminDb.runTransaction(async (tx) => {
        if (!(await tx.get(ref)).exists) {
          tx.set(ref, {
            version: 1,
            ruleVersion: "BIOBUZZ-V1",
            score: state.score,
            tally,
            finishedAt: new Date(),
            expiresAt: new Date(Date.now() + 7 * 86400000),
          });
        }
      });
    },
  });
  rooms.drain();

  let controlPending = false;
  let initialControlSettled = false;
  let controlEpoch = 0;
  let stopped = false;
  const readControl = async () => {
    if (controlPending || stopped) return;
    controlPending = true;
    const epoch = controlEpoch;
    try {
      const doc = await adminDb
        .collection("internal_biobuzz_control")
        .doc("service")
        .get();
      if (stopped || epoch !== controlEpoch) return;
      rooms.setAdmission(doc.data()?.admissionOpen === true);
    } catch {
      if (stopped || epoch !== controlEpoch) return;
      rooms.drain();
      logger.warn(
        "biobuzz",
        "Admission control unavailable; local practice remains available.",
      );
    } finally {
      controlPending = false;
      initialControlSettled = true;
    }
  };
  const initialControl = readControl();
  const waitForInitialControl = (): Promise<void> => {
    if (initialControlSettled) return Promise.resolve();
    let timerId: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      initialControl,
      new Promise<void>((resolve) => {
        timerId = setTimeout(resolve, INITIAL_CONTROL_TIMEOUT_MS);
      }),
    ]).finally(() => {
      if (timerId !== undefined) clearTimeout(timerId);
    });
  };

  const app = express();
  const identity = new OAuth2Client();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.post(
    "/internal/admission",
    rateLimit({ windowMs: 3600000, max: 30 }),
    asyncHandler(async (req, _res, next) => {
      const token = req.headers.authorization?.match(
        /^Bearer ([A-Za-z0-9._-]+)$/,
      )?.[1];
      if (!token || req.headers.origin) {
        throw new ApiError(401, "Deployment identity required.");
      }
      let verified = false;
      try {
        const ticket = await identity.verifyIdToken({
          idToken: token,
          audience: origin,
        });
        const claims = ticket.getPayload();
        verified = claims?.sub === "100713596623775501367";
      } catch {
        verified = false;
      }
      if (!verified) throw new ApiError(403, "Deployment identity rejected.");
      next();
    }),
    express.json({ limit: "1kb" }),
    asyncHandler(async (req, res) => {
      if (
        !req.body ||
        typeof req.body.admissionOpen !== "boolean" ||
        Object.keys(req.body).length !== 1
      ) {
        throw new ApiError(400, "Specify admissionOpen only.");
      }
      await adminDb
        .collection("internal_biobuzz_control")
        .doc("service")
        .set({ admissionOpen: req.body.admissionOpen, updatedAt: new Date() });
      controlEpoch += 1;
      rooms.setAdmission(req.body.admissionOpen);
      initialControlSettled = true;
      res
        .set("Cache-Control", "no-store")
        .json({ accepting: rooms.accepting, active: rooms.active });
    }),
  );
  app.use(createBiobuzzApp(rooms));
  app.use(globalErrorHandler);

  const server = createServer((req, res) => {
    const needsControl =
      !initialControlSettled &&
      (req.url === "/health" || Boolean(req.url?.startsWith("/api/biobuzz")));
    const dispatch = () => {
      if (req.method === "GET" && req.url === "/health") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify({
            version: 1,
            accepting: rooms.accepting,
            active: rooms.active,
            rooms: rooms.size,
          }),
        );
        return;
      }
      app(req, res);
    };
    if (needsControl) {
      void waitForInitialControl().then(dispatch, dispatch);
      return;
    }
    dispatch();
  });

  const controlTimer = setInterval(() => {
    void readControl();
  }, 15000);
  const origins: string[] = [...allowedOrigins];
  if (process.env.NODE_ENV === "test") origins.push(url.origin);
  const wss = attachBiobuzzSockets(server, rooms, origins, limit);
  let previous = performance.now();
  let accumulator = 0;
  let lastLog = previous;
  const timer = setInterval(() => {
    const now = performance.now();
    const delta = (now - previous) / 1000;
    previous = now;
    accumulator += delta;
    if (accumulator > 0.5) {
      rooms.interruptAll();
      accumulator = 0;
    }
    while (accumulator >= 1 / 60) {
      rooms.step();
      accumulator -= 1 / 60;
    }
    if (now - lastLog >= 60000) {
      logger.info("biobuzz", "Simulator capacity", {
        rooms: rooms.size,
        rssMiB: Math.round(process.memoryUsage().rss / 1048576),
      });
      lastLog = now;
    }
  }, 8);
  server.listen(Number(process.env.PORT ?? 8080));
  const stop = () => {
    stopped = true;
    controlEpoch += 1;
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    rooms.drain();
    clearInterval(timer);
    clearInterval(controlTimer);
    rooms.interruptAll();
    rooms.close();
    wss.close();
    server.close();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  return { server, rooms, stop };
}

if (require.main === module) startBiobuzzServer();
