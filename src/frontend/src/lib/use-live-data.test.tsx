import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

import { useLiveData } from "./use-live-data";
import { ApiError } from "./api-client";

/**
 * Live-data loading states (FE-3).
 *
 * The rule this hook encodes is that the UI must never mix demo and live
 * data. In demo mode it must not touch the network at all; in live mode it
 * must report loading, success and failure explicitly so a screen can show
 * the real reason instead of quietly substituting sample numbers.
 */

let liveMode = true;
let accessToken: string | null = "jwt-token";

vi.mock("./api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api-client")>();
  return {
    ...actual,
    get isLiveMode() {
      return liveMode;
    },
  };
});

vi.mock("./session-provider", () => ({
  useSession: () => ({ accessToken }),
}));

beforeEach(() => {
  liveMode = true;
  accessToken = "jwt-token";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("demo mode", () => {
  it("never calls the fetcher", async () => {
    liveMode = false;
    const fetcher = vi.fn();

    const { result } = renderHook(() => useLiveData(fetcher));

    expect(fetcher).not.toHaveBeenCalled();
    expect(result.current.status).toBe("idle");
    expect(result.current.isLive).toBe(false);
  });

  it("reports no error", async () => {
    liveMode = false;

    const { result } = renderHook(() => useLiveData(async () => "payload"));

    expect(result.current.error).toBeNull();
    expect(result.current.data).toBeNull();
  });

  it("does nothing when refresh is called", async () => {
    liveMode = false;
    const fetcher = vi.fn();

    const { result } = renderHook(() => useLiveData(fetcher));
    act(() => result.current.refresh());

    await waitFor(() => {
      expect(fetcher).not.toHaveBeenCalled();
    });
  });
});

describe("live mode", () => {
  it("fetches with the bearer token and reports the payload", async () => {
    const fetcher = vi.fn(async (token: string) => ({ token, value: 42 }));

    const { result } = renderHook(() => useLiveData(fetcher));

    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });
    expect(fetcher).toHaveBeenCalledWith("jwt-token");
    expect(result.current.data).toEqual({ token: "jwt-token", value: 42 });
    expect(result.current.error).toBeNull();
    expect(result.current.isLive).toBe(true);
  });

  it("reports a loading state while the request is in flight", async () => {
    let release: (value: string) => void = () => {};
    const fetcher = vi.fn(() => new Promise<string>((resolve) => { release = resolve; }));

    const { result } = renderHook(() => useLiveData(fetcher));

    await waitFor(() => {
      expect(result.current.status).toBe("loading");
    });

    release("done");
    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });
  });

  it("reports the server's message when the call fails", async () => {
    const fetcher = vi.fn(async () => {
      throw new ApiError(500, "boom", "The inventory service is unavailable.");
    });

    const { result } = renderHook(() => useLiveData(fetcher));

    await waitFor(() => {
      expect(result.current.status).toBe("error");
    });
    expect(result.current.error).toBe("The inventory service is unavailable.");
    expect(result.current.data).toBeNull();
  });

  it("explains an expired session in plain language", async () => {
    const fetcher = vi.fn(async () => {
      throw new ApiError(401, "unauthorized", "Token expired");
    });

    const { result } = renderHook(() => useLiveData(fetcher));

    await waitFor(() => {
      expect(result.current.status).toBe("error");
    });
    expect(result.current.error).toMatch(/session has expired/i);
  });

  it("explains a forbidden response in plain language", async () => {
    const fetcher = vi.fn(async () => {
      throw new ApiError(403, "forbidden", "Not allowed");
    });

    const { result } = renderHook(() => useLiveData(fetcher));

    await waitFor(() => {
      expect(result.current.status).toBe("error");
    });
    expect(result.current.error).toMatch(/role is not permitted/i);
  });

  it("does not surface an unrecognised error as raw text", async () => {
    const fetcher = vi.fn(async () => {
      throw new Error("kaboom with internal details");
    });

    const { result } = renderHook(() => useLiveData(fetcher));

    await waitFor(() => {
      expect(result.current.status).toBe("error");
    });
    expect(result.current.error).not.toContain("kaboom");
  });

  it("does not fetch without a token", async () => {
    accessToken = null;
    const fetcher = vi.fn();

    const { result } = renderHook(() => useLiveData(fetcher));

    await waitFor(() => {
      expect(result.current.status).toBe("idle");
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("re-runs the fetcher when refresh is called", async () => {
    const fetcher = vi.fn(async () => "payload");

    const { result } = renderHook(() => useLiveData(fetcher));

    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });
    expect(fetcher).toHaveBeenCalledTimes(1);

    act(() => result.current.refresh());

    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
  });

  it("ignores a stale response that arrives after a newer one", async () => {
    const resolvers: Array<(value: string) => void> = [];
    const fetcher = vi.fn(
      () => new Promise<string>((resolve) => { resolvers.push(resolve); }),
    );

    const { result } = renderHook(() => useLiveData(fetcher));

    await waitFor(() => {
      expect(resolvers.length).toBe(1);
    });

    act(() => result.current.refresh());

    await waitFor(() => {
      expect(resolvers.length).toBe(2);
    });

    // The second (newer) request settles first, then the first one lands
    // late. The stale value must not overwrite the fresh one.
    await act(async () => {
      resolvers[1]("fresh");
    });
    await waitFor(() => {
      expect(result.current.data).toBe("fresh");
    });

    await act(async () => {
      resolvers[0]("stale");
    });
    await waitFor(() => {
      expect(result.current.data).toBe("fresh");
    });
  });
});
