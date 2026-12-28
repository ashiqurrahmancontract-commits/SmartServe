import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  API_BASE_URLS,
  authApi,
  inventoryApi,
  reportingApi,
} from "./api-client";

/**
 * HTTP client behaviour.
 *
 * The client is the only place the frontend talks to the three .NET services,
 * so the properties pinned here are security-relevant:
 *
 *  - the bearer token is attached to every authenticated call (FE-3);
 *  - a non-2xx response becomes a typed `ApiError` carrying the server's
 *    problem `code` — never a silently-empty result (US-K4);
 *  - a transport failure becomes `ApiError(0, "network_error")` rather than a
 *    fabricated success, so callers can decide explicitly to fall back.
 */

type FetchArgs = [input: string, init?: RequestInit];

function jsonResponse(status: number, body: unknown): Response {
  return new Response(body === undefined ? "" : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("base URLs", () => {
  it("targets the three services on their documented ports", () => {
    expect(API_BASE_URLS.auth).toMatch(/^http:\/\/[^/]+(:5100)?$/);
    expect(API_BASE_URLS.inventory).toMatch(/^http:\/\/[^/]+(:5101)?$/);
    expect(API_BASE_URLS.reporting).toMatch(/^http:\/\/[^/]+(:5102)?$/);
  });
});

describe("login", () => {
  it("posts the credentials and returns the token and user", async () => {
    const payload = {
      token: "jwt-value",
      expiresAt: "2026-10-30T18:00:00Z",
      user: {
        id: "u1",
        name: "Ada Lovelace",
        email: "ada@example.com",
        role: "owner",
        isActive: true,
        mustResetPassword: false,
        lastLoginAt: null,
        grantedPermissions: ["view_dashboard"],
        canViewCosts: true,
      },
    };
    fetchMock.mockResolvedValue(jsonResponse(200, payload));

    const result = await authApi.login("ada@example.com", "secret");

    expect(result.token).toBe("jwt-value");
    expect(result.user.role).toBe("owner");

    const [url, init] = fetchMock.mock.calls[0] as FetchArgs;
    expect(url).toContain("/api/auth/login");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      email: "ada@example.com",
      password: "secret",
    });
  });

  it("does not send an Authorization header on login", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { token: "t" }));

    await authApi.login("a@b.c", "pw");

    const [, init] = fetchMock.mock.calls[0] as FetchArgs;
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it("surfaces a 401 as an unauthorized ApiError with the server message", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(401, { code: "invalid_credentials", message: "Email or password is incorrect." }),
    );

    await expect(authApi.login("a@b.c", "bad")).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      code: "invalid_credentials",
      message: "Email or password is incorrect.",
    });
  });

  it("surfaces a 403 as a forbidden ApiError", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(403, { code: "forbidden", message: "You are not permitted to do that." }),
    );

    await expect(authApi.login("a@b.c", "pw")).rejects.toMatchObject({
      status: 403,
      code: "forbidden",
    });
  });
});

describe("authenticated calls", () => {
  it("attaches the bearer token to the Authorization header", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, []));

    await inventoryApi.ingredients("the-token");

    const [, init] = fetchMock.mock.calls[0] as FetchArgs;
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer the-token");
  });

  it("sends JSON content type", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, []));

    await inventoryApi.ingredients("t");

    const [, init] = fetchMock.mock.calls[0] as FetchArgs;
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  it("never caches a response", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, []));

    await inventoryApi.ingredients("t");

    const [, init] = fetchMock.mock.calls[0] as FetchArgs;
    expect(init?.cache).toBe("no-store");
  });
});

describe("query parameters", () => {
  it("omits undefined, null and empty values", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [], page: 1, pageSize: 50, totalCount: 0, totalPages: 0 }));

    await reportingApi.expiringSoon("t", { locationId: undefined, page: 2 });

    const [url] = fetchMock.mock.calls[0] as FetchArgs;
    expect(url).toContain("page=2");
    expect(url).not.toContain("locationId");
  });

  it("keeps a meaningful value", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [], page: 1, pageSize: 50, totalCount: 0, totalPages: 0 }));

    await reportingApi.expiringSoon("t", { locationId: "loc-1" });

    const [url] = fetchMock.mock.calls[0] as FetchArgs;
    expect(url).toContain("locationId=loc-1");
  });

  it("requires the ingredient id when listing batches", async () => {
    // FR-BATCH-4: the backend lists the batches of ONE ingredient, so the id
    // is part of the contract, not an optional filter.
    fetchMock.mockResolvedValue(jsonResponse(200, []));

    await inventoryApi.batches("t", "ing-9");

    const [url] = fetchMock.mock.calls[0] as FetchArgs;
    expect(url).toContain("ingredientId=ing-9");
  });
});

describe("response handling", () => {
  it("returns undefined for a 204 No Content", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(inventoryApi.acknowledgeAlert("t", "alert-1")).resolves.toBeUndefined();
  });

  it("falls back to the problem title when no message is present", async () => {
    fetchMock.mockResolvedValue(jsonResponse(400, { title: "The request is invalid." }));

    await expect(inventoryApi.ingredients("t")).rejects.toMatchObject({
      status: 400,
      code: "http_error",
      message: "The request is invalid.",
    });
  });

  it("does not throw away a non-JSON error body", async () => {
    fetchMock.mockResolvedValue(
      new Response("Server exploded", { status: 500, headers: { "Content-Type": "text/plain" } }),
    );

    await expect(inventoryApi.ingredients("t")).rejects.toMatchObject({
      status: 500,
      message: "Server exploded",
    });
  });

  it("reports an unreachable service as a network error, not a success", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const error = await inventoryApi.ingredients("t").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(0);
    expect((error as ApiError).code).toBe("network_error");
    expect((error as ApiError).message).toMatch(/unreachable/i);
  });

  it("reports a timeout as an ApiError rather than hanging", async () => {
    fetchMock.mockRejectedValue(new DOMException("aborted", "AbortError"));

    await expect(inventoryApi.ingredients("t")).rejects.toMatchObject({
      status: 0,
      code: "network_error",
      message: "The request timed out.",
    });
  });
});

describe("ApiError helpers", () => {
  it("flags 403 as forbidden and 401 as unauthorized", () => {
    expect(new ApiError(403, "forbidden", "nope").isForbidden).toBe(true);
    expect(new ApiError(403, "forbidden", "nope").isUnauthorized).toBe(false);
    expect(new ApiError(401, "unauthorized", "nope").isUnauthorized).toBe(true);
    expect(new ApiError(500, "boom", "nope").isForbidden).toBe(false);
  });

  it("is a real Error with a stack", () => {
    const error = new ApiError(400, "bad", "nope");
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("nope");
  });
});

describe("write endpoints", () => {
  it("sends the body as JSON on a purchase-order transition", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { id: "po-1" }));

    await inventoryApi.transitionPurchaseOrder("t", "po-1", "approved", "looks fine");

    const [url, init] = fetchMock.mock.calls[0] as FetchArgs;
    expect(url).toContain("/api/purchase-orders/po-1/transition");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      targetStatus: "approved",
      reason: "looks fine",
    });
  });

  it("sends the body as JSON when recording waste", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { movements: [], affectedBatchCount: 0 }));

    await inventoryApi.recordWaste("t", {
      ingredientId: "ing-1",
      quantity: 2,
      uom: "kg",
      reason: "spoilage",
    });

    const [url, init] = fetchMock.mock.calls[0] as FetchArgs;
    expect(url).toContain("/api/movements/waste");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      ingredientId: "ing-1",
      quantity: 2,
      uom: "kg",
      reason: "spoilage",
    });
  });
});
