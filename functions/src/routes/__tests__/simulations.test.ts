import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import simulationsRouter, { refreshSimulationArtifacts } from "../simulations";

const artifactMocks = vi.hoisted(() => {
  const artifacts = new Map<string, {
    body: string;
    contentType: string;
    generatedAt: string;
    etag: string;
  }>();
  const read = vi.fn(async (key: string) => artifacts.get(key) ?? null);
  const write = vi.fn(async (key: string, body: string, contentType: string) => {
    const artifact = {
      body,
      contentType,
      generatedAt: "2026-08-26T12:00:00.000Z",
      etag: `"etag-${key}"`,
    };
    artifacts.set(key, artifact);
    return artifact;
  });
  return { artifacts, read, write };
});

vi.mock("../../lib/publicArtifactCache", () => ({
  readPublicArtifact: artifactMocks.read,
  writePublicArtifact: artifactMocks.write,
}));

const { mockAdminDocGet, mockAdminDocSet, mockRunTransaction } = vi.hoisted(() => ({
  mockAdminDocGet: vi.fn(),
  mockAdminDocSet: vi.fn().mockResolvedValue(undefined),
  mockRunTransaction: vi.fn().mockImplementation(async (callback: (tx: any) => Promise<unknown>) => callback({
    get: async () => ({ exists: false, data: () => undefined }),
    set: vi.fn(),
  })),
}));

// Mock Firebase Admin
vi.mock("../../lib/firebase-admin", () => ({
  adminDb: {
    collection: vi.fn().mockReturnValue({
      doc: vi.fn().mockReturnValue({
        get: mockAdminDocGet,
        set: mockAdminDocSet,
      }),
    }),
    runTransaction: mockRunTransaction,
  },
}));

describe("Simulations Router Backend Endpoints", () => {
  let req: any;
  let res: any;
  let next: any;
  let fetchMock: any;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GITHUB_PAT = "mock-pat-key";
    artifactMocks.artifacts.clear();
    artifactMocks.artifacts.set("simulation-registry", {
      body: JSON.stringify({
        simulators: [
          { id: "climbingCenterOfMass", name: "Climbing Center of Mass" },
          { id: "legacySim", name: "Legacy Sim" },
          { id: "missingSim", name: "Missing Sim" },
        ],
      }),
      contentType: "application/json; charset=utf-8",
      generatedAt: "2026-08-26T12:00:00.000Z",
      etag: '"registry-etag"',
    });
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    req = {
      params: {},
      body: {},
      get: vi.fn(),
      user: {
        uid: "user_123",
        email: "test@example.com",
      },
    };
    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
      setHeader: vi.fn(),
      send: vi.fn(),
      end: vi.fn(),
    };
    next = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.GITHUB_PAT;
  });

  const getHandler = (path: string, method: string) => {
    const routeLayer = simulationsRouter.stack.find(
      (layer) => layer.route && layer.route.path === path && (layer.route as any).methods[method]
    );
    expect(routeLayer).toBeDefined();
    const stack = routeLayer!.route!.stack;
    return stack[stack.length - 1].handle;
  };

  describe("GET /api/simulations - List simulations", () => {
    it("should fetch simRegistry.json from GitHub and list simulations", async () => {
      artifactMocks.artifacts.clear();
      // Mock GitHub registry fetch response
      const registryData = {
        simulators: [
          { id: "armkg", name: "Arm Kinematics" },
          { id: "elevatorpid", name: "Elevator PID" },
        ],
      };
      fetchMock.mockResolvedValue({
        ok: true,
        text: vi.fn().mockResolvedValue(JSON.stringify(registryData)),
      });

      const handler = getHandler("/", "get");
      await handler(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.github.com/repos/ARES-23247/ARESWEB/contents/src/sims/simRegistry.json",
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: "Bearer mock-pat-key",
          }),
          signal: expect.any(AbortSignal),
        })
      );
      expect(res.json).toHaveBeenCalledWith({
        simulations: [
          expect.objectContaining({ id: "github:armkg", name: "Arm Kinematics" }),
          expect.objectContaining({ id: "github:elevatorpid", name: "Elevator PID" }),
        ],
      });
      expect(artifactMocks.write).toHaveBeenCalledWith(
        "simulation-registry",
        JSON.stringify(registryData),
        "application/json; charset=utf-8",
      );
      expect(res.setHeader).toHaveBeenCalledWith(
        "Cache-Control",
        expect.stringContaining("s-maxage=3600"),
      );
    });

    it("should expose an upstream failure if the GitHub registry is missing", async () => {
      artifactMocks.artifacts.clear();
      fetchMock.mockResolvedValue({ ok: false, status: 404, statusText: "Not Found" });

      const handler = getHandler("/", "get");
      await handler(req, res, next);

      expect(res.json).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.objectContaining({
        status: 502,
        code: "SIMULATION_UPSTREAM_ERROR",
      }));
    });
  });

  describe("GET /api/simulations/:id - Get simulation by ID", () => {
    it("should return simulation file contents from GitHub", async () => {
      req.params.id = "github:climbingCenterOfMass";

      fetchMock.mockResolvedValue({
        ok: true,
        text: vi.fn().mockResolvedValue("export default function Sim() {}"),
      });

      const handler = getHandler("/:id", "get");
      await handler(req, res, next);

      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.github.com/repos/ARES-23247/ARESWEB/contents/src/sims/climbingCenterOfMass/index.tsx",
        expect.any(Object)
      );
      expect(res.json).toHaveBeenCalledWith({
        simulation: expect.objectContaining({
          id: "github:climbingCenterOfMass",
          files: JSON.stringify({ "index.tsx": "export default function Sim() {}" }),
        }),
      });
    });

    it("should return 400 for invalid simulation ID patterns (path traversal block)", async () => {
      req.params.id = "github:../../sneaky-path";

      const handler = getHandler("/:id", "get");
      await handler(req, res, next);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      const err = next.mock.calls[0][0];
      expect(err.status).toBe(400);
      expect(err.message).toBe("Invalid simulation ID");
    });

    it("should return 404 for IDs outside the github: namespace", async () => {
      req.params.id = "gist:0123456789abcdef0123456789abcdef";

      const handler = getHandler("/:id", "get");
      await handler(req, res, next);

      expect(fetchMock).not.toHaveBeenCalled();
      const err = next.mock.calls[0][0];
      expect(err.status).toBe(404);
      expect(err.message).toBe("Simulation not found");
    });

    it("should fall back to the legacy flat-file path when the folder layout is missing", async () => {
      req.params.id = "github:legacySim";

      fetchMock
        .mockResolvedValueOnce({ ok: false, status: 404 })
        .mockResolvedValueOnce({
          ok: true,
          text: vi.fn().mockResolvedValue("export default function LegacySim() {}"),
        });

      const handler = getHandler("/:id", "get");
      await handler(req, res, next);

      expect(fetchMock).toHaveBeenNthCalledWith(
        2,
        "https://api.github.com/repos/ARES-23247/ARESWEB/contents/src/sims/legacySim.tsx",
        expect.any(Object)
      );
      expect(res.json).toHaveBeenCalledWith({
        simulation: expect.objectContaining({
          id: "github:legacySim",
          files: JSON.stringify({ "index.tsx": "export default function LegacySim() {}" }),
        }),
      });
    });

    it("should return 404 when neither the folder nor legacy path exists", async () => {
      req.params.id = "github:missingSim";

      fetchMock.mockResolvedValue({ ok: false, status: 404 });

      const handler = getHandler("/:id", "get");
      await handler(req, res, next);

      const err = next.mock.calls[0][0];
      expect(err.status).toBe(404);
      expect(err.message).toBe("Simulation not found in GitHub");
    });

    it("rejects valid-shaped but unregistered repository paths without an upstream request", async () => {
      req.params.id = "github:notInRegistry";

      await getHandler("/:id", "get")(req, res, next);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    });

    it("serves a durable source artifact without repeating the GitHub request", async () => {
      req.params.id = "github:climbingCenterOfMass";
      fetchMock.mockResolvedValue({
        ok: true,
        text: vi.fn().mockResolvedValue("export default function CachedSim() {}"),
      });
      const handler = getHandler("/:id", "get");

      await handler(req, res, next);
      vi.clearAllMocks();
      req.get = vi.fn();
      await handler(req, res, next);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        simulation: expect.objectContaining({
          files: JSON.stringify({ "index.tsx": "export default function CachedSim() {}" }),
        }),
      }));
    });
  });

  describe("scheduled simulation artifact refresh", () => {
    it("refreshes the validated registry and each registered source", async () => {
      artifactMocks.artifacts.clear();
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          text: vi.fn().mockResolvedValue(JSON.stringify({
            simulators: [
              { id: "armkg", name: "Arm Kinematics" },
              { id: "elevatorpid", name: "Elevator PID" },
            ],
          })),
        })
        .mockResolvedValueOnce({ ok: true, text: vi.fn().mockResolvedValue("arm source") })
        .mockResolvedValueOnce({ ok: true, text: vi.fn().mockResolvedValue("elevator source") });

      await refreshSimulationArtifacts();

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(artifactMocks.write).toHaveBeenCalledTimes(3);
      expect([...artifactMocks.artifacts.keys()]).toEqual(expect.arrayContaining([
        "simulation-registry",
        expect.stringMatching(/^simulation-source-[a-f0-9]{32}$/),
      ]));
    });
  });

  describe("POST /api/simulations - Retired direct publishing", () => {
    it("should direct authors to the repository contribution workflow", async () => {
      req.body = {
        name: "My Custom Sim",
        files: {
          "climbingCenterOfMass.tsx": "const test = 1;",
        },
      };

      const handler = getHandler("/", "post");
      await handler(req, res, next);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(Error));
      const err = next.mock.calls[0][0];
      expect(err.status).toBe(410);
      expect(err.message).toContain("Direct repository publishing has been retired");
    });

    it("should not parse or forward oversized legacy payloads", async () => {
      const hugeCode = "a".repeat(2.5 * 1024 * 1024);
      req.body = {
        name: "Bloated Sim",
        files: {
          "heavy.tsx": hugeCode,
        },
      };

      const handler = getHandler("/", "post");
      await handler(req, res, next);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      const err = next.mock.calls[0][0];
      expect(err.status).toBe(410);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("DELETE /api/simulations/:id - Retired direct deletion", () => {
    it("should reject deletion attempts with 410 Gone", async () => {
      req.params.id = "github:climbingCenterOfMass";

      const handler = getHandler("/:id", "delete");
      await handler(req, res, next);

      expect(fetchMock).not.toHaveBeenCalled();
      const err = next.mock.calls[0][0];
      expect(err.status).toBe(410);
      expect(err.message).toContain("Direct repository deletion has been retired");
    });
  });

  describe("GET /api/simulations/gist/:id - Fetch Gist", () => {
    it("should fetch gist from GitHub and map to standard simulation format", async () => {
      req.params.id = "0123456789abcdef0123456789abcdef";

      const gistResponse = {
        description: "My Physics Gist",
        owner: { login: "ares_dev" },
        public: true,
        created_at: "2026-05-24T12:00:00Z",
        updated_at: "2026-05-24T13:00:00Z",
        files: {
          "index.tsx": { content: "export default function GistSim() {}" },
        },
      };

      fetchMock.mockResolvedValue({
        ok: true,
        headers: { get: vi.fn().mockReturnValue(null) },
        text: vi.fn().mockResolvedValue(JSON.stringify(gistResponse)),
      });

      const handler = getHandler("/gist/:id", "get");
      await handler(req, res, next);

      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.github.com/gists/0123456789abcdef0123456789abcdef",
        expect.objectContaining({ redirect: "error", signal: expect.any(AbortSignal) })
      );
      expect(res.json).toHaveBeenCalledWith({
        simulation: expect.objectContaining({
          id: "gist:0123456789abcdef0123456789abcdef",
          name: "My Physics Gist",
          files: JSON.stringify({ "index.tsx": "export default function GistSim() {}" }),
        }),
      });
    });

    it("should reject invalid gist ID formats with 400 status", async () => {
      req.params.id = "invalid-gist-id-format";

      const handler = getHandler("/gist/:id", "get");
      await handler(req, res, next);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      const err = next.mock.calls[0][0];
      expect(err.status).toBe(400);
      expect(err.message).toBe("Invalid Gist ID");
    });

    it("should accept the 20-character legacy gist ID format", async () => {
      req.params.id = "0123456789abcdef0123";

      fetchMock.mockResolvedValue({
        ok: true,
        headers: { get: vi.fn().mockReturnValue(null) },
        text: vi.fn().mockResolvedValue(JSON.stringify({
          description: null,
          owner: {},
          public: false,
          created_at: "2026-05-24T12:00:00Z",
          updated_at: "2026-05-24T13:00:00Z",
          files: { "main.tsx": { content: "" } },
        })),
      });

      const handler = getHandler("/gist/:id", "get");
      await handler(req, res, next);

      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.github.com/gists/0123456789abcdef0123",
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
      expect(res.json).toHaveBeenCalledWith({
        simulation: expect.objectContaining({
          id: "gist:0123456789abcdef0123",
          name: "Gist Simulation",
          authorId: "anonymous",
          isPublic: 0,
          files: JSON.stringify({ "main.tsx": "" }),
        }),
      });
    });

    it("should return 404 when the gist does not exist", async () => {
      req.params.id = "0123456789abcdef0123456789abcdef";

      fetchMock.mockResolvedValue({ ok: false, status: 404 });

      const handler = getHandler("/gist/:id", "get");
      await handler(req, res, next);

      const err = next.mock.calls[0][0];
      expect(err.status).toBe(404);
      expect(err.message).toBe("Gist not found");
    });

    it("rejects oversized upstream Gist payloads with 413 and mounts distributed anonymous quota", async () => {
      const routeLayer = simulationsRouter.stack.find(
        (layer) => layer.route?.path === "/gist/:id" && (layer.route as any).methods.get,
      );
      expect(routeLayer).toBeDefined();
      expect(routeLayer!.route!.stack.map((layer) => layer.name)).toContain("enforceDistributedQuota");

      req.params.id = "0123456789abcdef0123456789abcdef";
      fetchMock.mockResolvedValue({
        ok: true,
        headers: { get: vi.fn().mockReturnValue(String((1024 * 1024) + 1)) },
        text: vi.fn().mockResolvedValue("x".repeat((1024 * 1024) + 1)),
      });

      await getHandler("/gist/:id", "get")(req, res, next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 413 }));
    });

    it("streams bounded ReadableStream Gist bodies and cancels oversized streams with 413", async () => {
      req.params.id = "0123456789abcdef0123456789abcdef";
      const validJson = JSON.stringify({
        description: "Streamed Gist",
        owner: { login: "ares_dev" },
        public: true,
        created_at: "2026-05-24T12:00:00Z",
        updated_at: "2026-05-24T13:00:00Z",
        files: { "index.tsx": { content: "export default function Streamed() {}" } },
      });
      fetchMock.mockResolvedValueOnce({
        ok: true,
        headers: { get: vi.fn().mockReturnValue(null) },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(validJson));
            controller.close();
          },
        }),
      });

      await getHandler("/gist/:id", "get")(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({
        simulation: expect.objectContaining({ name: "Streamed Gist" }),
      });

      fetchMock.mockResolvedValueOnce({
        ok: true,
        headers: { get: vi.fn().mockReturnValue(null) },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(600_000));
            controller.enqueue(new Uint8Array(600_000));
            controller.close();
          },
        }),
      });
      await getHandler("/gist/:id", "get")(req, res, next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 413 }));
    });
  });

  describe("POST /api/simulations/gist - Create Gist share", () => {
    it("mounts ensureTeamMember and per-user distributedQuota using ABUSE_HMAC_SECRET without ENCRYPTION_SECRET", async () => {
      const routeLayer = simulationsRouter.stack.find(
        (layer) => layer.route?.path === "/gist" && (layer.route as any).methods.post,
      );
      expect(routeLayer).toBeDefined();
      const stackNames = routeLayer!.route!.stack.map((layer) => layer.name);
      expect(stackNames[0]).toBe("ensureTeamMember");
      expect(stackNames[1]).toBe("enforceDistributedQuota");

      const originalEncryption = process.env.ENCRYPTION_SECRET;
      const originalAbuse = process.env.ABUSE_HMAC_SECRET;
      delete process.env.ENCRYPTION_SECRET;
      process.env.ABUSE_HMAC_SECRET = "a_very_strong_abuse_hmac_secret_that_is_at_least_32_characters_long_testing";
      try {
        const quotaMiddleware = routeLayer!.route!.stack[1].handle;
        const quotaNext = vi.fn();
        await quotaMiddleware(req, res, quotaNext);
        expect(quotaNext).toHaveBeenCalledWith();
      } finally {
        if (originalEncryption === undefined) delete process.env.ENCRYPTION_SECRET;
        else process.env.ENCRYPTION_SECRET = originalEncryption;
        if (originalAbuse === undefined) delete process.env.ABUSE_HMAC_SECRET;
        else process.env.ABUSE_HMAC_SECRET = originalAbuse;
      }
    });

    it("should create a public gist, record an audit log, and return its URL", async () => {
      req.body = {
        name: "My Shareable Sim",
        files: { "index.tsx": "export default function Sim() {}" },
      };

      fetchMock.mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          id: "0123456789abcdef0123456789abcdef",
          html_url: "https://gist.github.com/0123456789abcdef0123456789abcdef",
        }),
      });

      const handler = getHandler("/gist", "post");
      await handler(req, res, next);

      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.github.com/gists",
        expect.objectContaining({
          method: "POST",
          signal: expect.any(AbortSignal),
          headers: expect.objectContaining({
            Authorization: "Bearer mock-pat-key",
          }),
          body: JSON.stringify({
            description: "My Shareable Sim",
            public: true,
            files: { "index.tsx": { content: "export default function Sim() {}" } },
          }),
        })
      );
      expect(mockAdminDocSet).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "simulation.gist.create",
          actorUid: "user_123",
          gistId: "0123456789abcdef0123456789abcdef",
          fileCount: 1,
        }),
      );
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        gistId: "0123456789abcdef0123456789abcdef",
        url: "https://gist.github.com/0123456789abcdef0123456789abcdef",
      });
    });

    it("should substitute empty file contents and default the name", async () => {
      req.body = { files: { "empty.tsx": "" } };

      fetchMock.mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({ id: "abc", html_url: "https://gist.github.com/abc" }),
      });

      const handler = getHandler("/gist", "post");
      await handler(req, res, next);

      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.github.com/gists",
        expect.objectContaining({
          body: JSON.stringify({
            description: "ARESWEB Simulation Gist",
            public: true,
            files: { "empty.tsx": { content: "// Empty file" } },
          }),
        })
      );
    });

    it("should reject empty file maps with 400", async () => {
      req.body = { files: {} };

      const handler = getHandler("/gist", "post");
      await handler(req, res, next);

      expect(fetchMock).not.toHaveBeenCalled();
      const err = next.mock.calls[0][0];
      expect(err.status).toBe(400);
      expect(err.message).toBe("No files provided");
    });

    it("should fail closed when the GitHub PAT is not configured", async () => {
      delete process.env.GITHUB_PAT;
      req.body = { files: { "index.tsx": "const x = 1;" } };

      const handler = getHandler("/gist", "post");
      await handler(req, res, next);

      expect(fetchMock).not.toHaveBeenCalled();
      const err = next.mock.calls[0][0];
      expect(err.status).toBe(500);
      expect(err.message).toBe("GitHub PAT not configured");
    });

    it("should surface a 500 when gist creation is rejected upstream", async () => {
      req.body = { files: { "index.tsx": "const x = 1;" } };

      fetchMock.mockResolvedValue({ ok: false, status: 403 });

      const handler = getHandler("/gist", "post");
      await handler(req, res, next);

      const err = next.mock.calls[0][0];
      expect(err.status).toBe(500);
      expect(err.message).toBe("Failed to create GitHub Gist");
    });
  });
});
