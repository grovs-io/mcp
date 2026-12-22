import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  ApiError,
  projectPost,
  projectRequest,
  instanceRequest,
  HEAVY_TIMEOUT_MS,
  getStatus,
  createProject,
  createLink,
  getLink,
  updateLink,
  searchLinks,
  getAnalyticsOverview,
  getLinkAnalytics,
  getTopLinks,
  configureRedirects,
  configureSdk,
  createCampaign,
  searchCampaigns,
  archiveLink,
  archiveCampaign,
} from "../api-client.js";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(data: unknown, status = 200, statusText = "OK") {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    json: () => Promise.resolve(data),
  };
}

beforeEach(() => {
  mockFetch.mockReset();
  process.env.GROVS_API_URL = "https://api.test.com";
});

afterEach(() => {
  delete process.env.GROVS_API_URL;
});

// --- request() core behavior ---

describe("request: success", () => {
  it("sends Bearer token and returns parsed JSON", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ user: "alice" }));

    const result = await getStatus("tok123");

    expect(result).toEqual({ user: "alice" });
    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toBe("https://api.test.com/api/v1/mcp/status");
    expect(opts.headers.Authorization).toBe("Bearer tok123");
  });

  it("always asks for JSON, so Rails doesn't fall back to an HTML 404 page", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({}));
    await getStatus("tok");
    const [, opts] = mockFetch.mock.calls[0];
    expect(opts.headers.Accept).toBe("application/json");
  });

  it("serializes body as JSON for POST requests", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ id: 1 }));

    await createProject("tok", "My App");

    const [, opts] = mockFetch.mock.calls[0];
    expect(opts.body).toBe(JSON.stringify({ name: "My App" }));
  });

  it("omits body for GET requests", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({}));

    await getStatus("tok");

    const [, opts] = mockFetch.mock.calls[0];
    expect(opts.body).toBeUndefined();
  });
});

describe("base URL", () => {
  it("drops a trailing slash from GROVS_API_URL", async () => {
    process.env.GROVS_API_URL = "https://api.test.com//";
    mockFetch.mockResolvedValueOnce(jsonResponse({}));
    await getStatus("tok");
    expect(mockFetch.mock.calls[0][0]).toBe("https://api.test.com/api/v1/mcp/status");
  });
});

describe("request: API error responses", () => {
  it("uses error field from JSON body", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ error: "Not found" }, 404, "Not Found"));

    try {
      await getStatus("tok");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as InstanceType<typeof ApiError>).status).toBe(404);
      expect((err as InstanceType<typeof ApiError>).message).toBe("Not found");
    }
  });

  it("uses message field from JSON body", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ message: "Rate limited" }, 429, "Too Many Requests"),
    );

    try {
      await getStatus("tok");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as InstanceType<typeof ApiError>).status).toBe(429);
      expect((err as InstanceType<typeof ApiError>).message).toBe("Rate limited");
    }
  });

  it("falls back to statusText when JSON body has no error/message", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({}, 500, "Internal Server Error"));

    await expect(getStatus("tok")).rejects.toThrow("Internal Server Error");
  });
});

describe("request: non-JSON responses", () => {
  it("uses statusText for non-JSON error response (e.g. HTML 502)", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 502,
      statusText: "Bad Gateway",
      json: () => Promise.reject(new SyntaxError("Unexpected token")),
    });

    try {
      await getStatus("tok");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as InstanceType<typeof ApiError>).status).toBe(502);
      expect((err as InstanceType<typeof ApiError>).message).toBe(
        "Grovs server error (HTTP 502 Bad Gateway)",
      );
    }
  });

  it("names the HTTP status when an HTML error page has no status text", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 504,
      statusText: "",
      json: () => Promise.reject(new SyntaxError("Unexpected token")),
    });

    await expect(getStatus("tok")).rejects.toThrow("Grovs server error (HTTP 504)");
  });

  it("gives get_status the long timeout", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    mockFetch.mockResolvedValueOnce(jsonResponse({}));
    await getStatus("tok");
    expect(spy).toHaveBeenCalledWith(HEAVY_TIMEOUT_MS);
    spy.mockRestore();
  });

  it("throws descriptive error for non-JSON 200 response", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: () => Promise.reject(new SyntaxError("Unexpected token")),
    });

    await expect(getStatus("tok")).rejects.toThrow("Invalid JSON response from server");
  });
});

describe("request: network errors", () => {
  it("wraps fetch failures as ApiError with status 0", async () => {
    mockFetch.mockRejectedValueOnce(new TypeError("fetch failed"));

    try {
      await getStatus("tok");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as InstanceType<typeof ApiError>).status).toBe(0);
      expect((err as InstanceType<typeof ApiError>).message).toBe("Network error: fetch failed");
    }
  });

  it("detects timeout via DOMException TimeoutError", async () => {
    const timeoutError = new DOMException("signal timed out", "TimeoutError");
    mockFetch.mockRejectedValueOnce(timeoutError);

    await expect(getStatus("tok")).rejects.toThrow("Request timed out");
  });

  it("handles non-Error thrown values (e.g. string)", async () => {
    mockFetch.mockRejectedValueOnce("connection reset");

    try {
      await getStatus("tok");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as InstanceType<typeof ApiError>).message).toBe(
        "Network error: connection reset",
      );
    }
  });

  it("passes AbortSignal.timeout to fetch", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({}));

    await getStatus("tok");

    const [, opts] = mockFetch.mock.calls[0];
    expect(opts.signal).toBeInstanceOf(AbortSignal);
  });
});

// --- URL encoding (security-critical) ---

describe("URL encoding", () => {
  beforeEach(() => {
    mockFetch.mockResolvedValue(jsonResponse({}));
  });

  it("encodes special chars in projectId query param", async () => {
    await createLink("tok", "a&b=c", { name: "test" });
    expect(mockFetch.mock.calls[0][0]).toContain("project_id=a%26b%3Dc");
  });

  it("encodes path segments in getLink", async () => {
    await getLink("tok", "proj1", "my/path&special");
    const url = mockFetch.mock.calls[0][0] as string;
    expect(url).toContain("by-path/my%2Fpath%26special");
    expect(url).toContain("project_id=proj1");
  });

  it("rejects empty, . and .. paths in getLink before any request", async () => {
    for (const path of ["", ".", ".."])
      await expect(getLink("tok", "p1", path)).rejects.toThrow("Invalid ID");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("encodes projectId in updateLink", async () => {
    await updateLink("tok", "p&1", 42, { name: "updated" });
    expect(mockFetch.mock.calls[0][0]).toContain("project_id=p%261");
  });

  it("uses the heavy timeout for the legacy analytics routes", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    for (const fn of [
      () => getAnalyticsOverview("tok", "p1", {}),
      () => getLinkAnalytics("tok", "p1", { path: "/x" }),
      () => getTopLinks("tok", "p1", {}),
    ]) {
      spy.mockClear();
      await fn();
      expect(spy).toHaveBeenCalledWith(HEAVY_TIMEOUT_MS);
    }
    spy.mockRestore();
  });

  it("encodes across all endpoints that take projectId", async () => {
    const calls: Array<[string, () => Promise<unknown>]> = [
      ["searchLinks", () => searchLinks("tok", "p=1", {})],
      ["getAnalyticsOverview", () => getAnalyticsOverview("tok", "p&2", {})],
      ["getLinkAnalytics", () => getLinkAnalytics("tok", "p/3", { path: "/x" })],
      ["getTopLinks", () => getTopLinks("tok", "p 4", {})],
      ["configureRedirects", () => configureRedirects("tok", "p+5", {})],
      ["archiveLink", () => archiveLink("tok", "p%9", 1)],
      ["createCampaign", () => createCampaign("tok", "p&6", "Test")],
      ["searchCampaigns", () => searchCampaigns("tok", "p=7", {})],
      ["archiveCampaign", () => archiveCampaign("tok", "p/8", 1)],
    ];

    for (const [name, fn] of calls) {
      mockFetch.mockClear();
      await fn();
      const url = mockFetch.mock.calls[0][0] as string;
      expect(url, `${name} should encode project_id`).not.toMatch(/project_id=p[&/+ =]/);
    }
  });

  it("encodes instanceId in configureSdk", async () => {
    await configureSdk("tok", "i&6", {});
    expect(mockFetch.mock.calls[0][0]).toContain("instance_id=i%266");
  });

  it("archiveLink sends DELETE with link ID in path", async () => {
    await archiveLink("tok", "proj1", 55);
    const [url, opts] = mockFetch.mock.calls[0];
    expect(opts.method).toBe("DELETE");
    expect(url).toContain("/links/55?");
    expect(JSON.parse(opts.body)).toEqual({ confirm: true });
    expect(url).toContain("project_id=proj1");
  });

  it("archiveCampaign sends DELETE with campaign ID in path", async () => {
    await archiveCampaign("tok", "proj1", 42);
    const [url, opts] = mockFetch.mock.calls[0];
    expect(opts.method).toBe("DELETE");
    expect(url).toContain("/campaigns/42?");
    expect(JSON.parse(opts.body)).toEqual({ confirm: true });
    expect(url).toContain("project_id=proj1");
  });

  it("createCampaign sends POST with name in body", async () => {
    await createCampaign("tok", "proj1", "My Campaign");
    const [url, opts] = mockFetch.mock.calls[0];
    expect(opts.method).toBe("POST");
    expect(url).toContain("/campaigns?project_id=proj1");
    expect(opts.body).toBe(JSON.stringify({ name: "My Campaign" }));
  });

  it("searchCampaigns sends POST with params in body", async () => {
    await searchCampaigns("tok", "proj1", { term: "sale", page: 2 });
    const [url, opts] = mockFetch.mock.calls[0];
    expect(opts.method).toBe("POST");
    expect(url).toContain("/campaigns/search?project_id=proj1");
    expect(JSON.parse(opts.body as string)).toEqual({ term: "sale", page: 2 });
  });

  it("createLink passes campaign_id in body when provided", async () => {
    await createLink("tok", "proj1", { name: "CL", campaign_id: 7 });
    const opts = mockFetch.mock.calls[0][1];
    const body = JSON.parse(opts.body as string);
    expect(body.campaign_id).toBe(7);
  });

  it("updateLink passes campaign_id in body when provided", async () => {
    await updateLink("tok", "proj1", 99, { campaign_id: 7 });
    const opts = mockFetch.mock.calls[0][1];
    const body = JSON.parse(opts.body as string);
    expect(body.campaign_id).toBe(7);
  });
});

function jsonResponseWithHeaders(data: unknown, status: number, headers: Record<string, string>) {
  return { ...jsonResponse(data, status), headers: { get: (k: string) => headers[k] ?? null } };
}

describe("error handling", () => {
  it("turns a rate limit into a retry message with the wait time", async () => {
    mockFetch.mockResolvedValue(
      jsonResponseWithHeaders(
        { error: "Rate limit exceeded; retry in 12s", error_code: "rate_limited", retry_after: 12 },
        429,
        { "Retry-After": "12" },
      ),
    );
    const err = await getStatus("t").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(429);
    expect(err.code).toBe("rate_limited");
    expect(err.retryAfter).toBe(12);
    expect(err.message).toBe("Grovs rate limit reached. Try again in 12 seconds.");
  });

  it("tells the user how to get write access on write_scope_required", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse(
        {
          error: "This connection is read-only. Reconnect Grovs and tick Allow changes.",
          error_code: "write_scope_required",
        },
        403,
      ),
    );
    const err = await projectPost("t", "p1", "dashboards", {}).catch((e) => e);
    expect(err.status).toBe(403);
    expect(err.code).toBe("write_scope_required");
    expect(err.message).toBe(
      "This connection is read-only. To get write access, revoke the app under Account → Connected Apps, then reconnect and tick Allow changes.",
    );
  });

  it("keeps the backend message and code for other errors", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse(
        {
          error: "Too many segment queries are running; retry shortly.",
          error_code: "segment_busy",
        },
        429,
      ),
    );
    const err = await projectPost("t", "p1", "segments/estimate", {}).catch((e) => e);
    expect(err.code).toBe("segment_busy");
    expect(err.message).toBe("Too many segment queries are running; retry shortly.");
  });

  it("turns the bare no_north_star code into a friendly message", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ error: "no_north_star" }, 404));
    const err = await projectPost("t", "p1", "analytics/paths", {}).catch((e) => e);
    expect(err.code).toBe("no_north_star");
    expect(err.message).toBe(
      "No north star is set — set one with set_north_star or in the dashboard.",
    );
  });

  it("explains a JSON route-not-found 404 on a project route as an unavailable feature", async () => {
    // CE server with Accept: application/json: the API-only app answers an unrouted EE path this way.
    mockFetch.mockResolvedValue(jsonResponse({ status: 404, error: "Not Found" }, 404));
    const err = await projectPost("t", "p1", "segments/list", {}).catch((e) => e);
    expect(err.message).toContain("not available on this Grovs server");
  });

  it("explains a bare 404 with no JSON body as an unavailable feature", async () => {
    // A proxy or HTML error page in front of the server.
    mockFetch.mockResolvedValue({
      ok: false,
      status: 404,
      statusText: "Not Found",
      json: () => Promise.reject(new SyntaxError("Unexpected end of input")),
    });
    const err = await projectPost("t", "p1", "segments/list", {}).catch((e) => e);
    expect(err.message).toContain("not available on this Grovs server");
  });

  it("keeps a specific 404 message", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ error: "Segment not found" }, 404));
    const err = await projectPost("t", "p1", "segments/estimate", {}).catch((e) => e);
    expect(err.message).toBe("Segment not found");
  });
});

describe("projectPost", () => {
  it("posts JSON to the project route", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ ok: true }));
    await projectPost("tok", "ab/c", "analytics/query", { metric: "views" });
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("https://api.test.com/api/v1/mcp/projects/ab%2Fc/analytics/query");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ metric: "views" });
  });

  it("sends an empty object when there is no body", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ ok: true }));
    await projectPost("tok", "p1", "dashboards/list");
    expect(mockFetch.mock.calls[0][1].body).toBe("{}");
  });

  it("exposes a heavy timeout above the 90s backend proxy limit", () => {
    expect(HEAVY_TIMEOUT_MS).toBeGreaterThan(90_000);
  });
});

describe("write errors", () => {
  it("asks for approval on confirmation_required", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({ error: "Set confirm", error_code: "confirmation_required" }, 400),
    );
    const err = await projectRequest("t", "DELETE", "p1", "funnels/f1").catch((e) => e);
    expect(err.code).toBe("confirmation_required");
    expect(err.message).toContain("call again with confirm: true");
  });

  it("explains the messaging quota pause", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({ error: "Messaging is paused", error_code: "quota_exceeded" }, 403),
    );
    const err = await projectPost("t", "p1", "push_campaigns/c1/send").catch((e) => e);
    expect(err.message).toContain("over its free MAU quota");
  });

  it("shows the backend message on a 409 and on field_not_allowed", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ error: "Campaign has already been sent" }, 409));
    expect((await projectPost("t", "p1", "x").catch((e) => e)).message).toBe(
      "Campaign has already been sent",
    );
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        { error: "email is not available through MCP", error_code: "field_not_allowed" },
        400,
      ),
    );
    const err = await projectPost("t", "p1", "x").catch((e) => e);
    expect(err.message).toBe("email is not available through MCP");
    expect(err.code).toBe("field_not_allowed");
  });
});

describe("projectRequest / instanceRequest", () => {
  it("uses the given verb with a JSON body", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ ok: true }));
    await projectRequest("t", "PATCH", "p1", "funnels/f1", { name: "x" });
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("https://api.test.com/api/v1/mcp/projects/p1/funnels/f1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ name: "x" });
  });

  it("targets the instance root and subpaths", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ ok: true }));
    await instanceRequest("t", "PUT", "i/1", "", { name: "n" });
    await instanceRequest("t", "POST", "i1", "members");
    expect(mockFetch.mock.calls[0][0]).toBe("https://api.test.com/api/v1/mcp/instances/i%2F1");
    expect(mockFetch.mock.calls[0][1].method).toBe("PUT");
    expect(mockFetch.mock.calls[1][0]).toBe("https://api.test.com/api/v1/mcp/instances/i1/members");
  });

  it("keeps a plain 404 on instance and CE project routes", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ error: "Not Found" }, 404));
    expect((await instanceRequest("t", "POST", "i1", "members").catch((e) => e)).message).toBe(
      "Not Found",
    );
    expect((await projectPost("t", "p1", "dashboards/list").catch((e) => e)).message).toBe(
      "Not Found",
    );
  });

  it("refuses dot path segments before fetching", async () => {
    for (const [id, sub] of [
      ["..", "funnels"],
      ["p1", "funnels/.."],
      ["p1", "funnels/"],
    ]) {
      const err = await projectRequest("t", "DELETE", id, sub).catch((e) => e);
      expect(err.message).toBe("Invalid ID in request path");
    }
    expect((await instanceRequest("t", "DELETE", ".", "").catch((e) => e)).message).toBe(
      "Invalid ID in request path",
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("treats 204 as an empty success", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 204,
      json: () => Promise.reject(new SyntaxError("no body")),
    });
    expect(await projectRequest("t", "DELETE", "p1", "funnels/f1")).toEqual({});
  });

  it("handles a null JSON error body", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      statusText: "Internal Server Error",
      json: () => Promise.resolve(null),
    });
    const err = await projectPost("t", "p1", "dashboards/list").catch((e) => e);
    expect(err.message).toBe("Internal Server Error");
  });
});
