import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildUpstreamCommerceUrl } from "../../../../lib/commerce-proxy.js";
import { POST } from "./route.js";

describe("buildUpstreamCommerceUrl", () => {
  it("maps both /eval/token and /api/eval/token to /api/eval/token without double /api", () => {
    expect(
      buildUpstreamCommerceUrl("https://api.example.com", ["eval", "token"]).toString()
    ).toBe("https://api.example.com/api/eval/token");

    expect(
      buildUpstreamCommerceUrl("https://api.example.com", ["api", "eval", "token"]).toString()
    ).toBe("https://api.example.com/api/eval/token");

    expect(
      buildUpstreamCommerceUrl("https://api.example.com/api/", ["api", "eval", "token"]).toString()
    ).toBe("https://api.example.com/api/eval/token");
  });

  it("preserves query parameters", () => {
    const params = new URLSearchParams({ city: "Pune", limit: "10" });
    expect(
      buildUpstreamCommerceUrl("https://api.example.com", ["restaurants"], params).toString()
    ).toBe("https://api.example.com/api/restaurants?city=Pune&limit=10");
  });
});

describe("POST /api/commerce/[...path]", () => {
  const originalEnv = process.env.COMMERCE_API_URL;

  afterEach(() => {
    process.env.COMMERCE_API_URL = originalEnv;
    vi.restoreAllMocks();
  });

  it("forwards POST /api/commerce/api/eval/token to upstream /api/eval/token with body", async () => {
    process.env.COMMERCE_API_URL = "https://twiggy-commerce-api.example.com";
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: "jwt-token-123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const payload = JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Pune",
      budget: 500
    });
    const req = new NextRequest("https://twiggy-genie00.vercel.app/api/commerce/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload
    });

    const res = await POST(req, { params: Promise.resolve({ path: ["api", "eval", "token"] }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: "jwt-token-123" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0]!;
    expect(calledUrl).toBe("https://twiggy-commerce-api.example.com/api/eval/token");
    expect((calledInit as RequestInit).method).toBe("POST");
    expect((calledInit as RequestInit).body).toBe(payload);
  });
});
