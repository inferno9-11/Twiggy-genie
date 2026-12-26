import { describe, expect, it } from "vitest";
import { normalizeMcpServerUrl, RemoteMcpClient, type McpFetchLike } from "./mcp-client.js";

describe("normalizeMcpServerUrl", () => {
  it("appends /mcp when missing and strips trailing slashes", () => {
    expect(normalizeMcpServerUrl("https://twiggy-mcp-server-hq3f.onrender.com")).toBe(
      "https://twiggy-mcp-server-hq3f.onrender.com/mcp"
    );
    expect(normalizeMcpServerUrl("https://twiggy-mcp-server-hq3f.onrender.com/")).toBe(
      "https://twiggy-mcp-server-hq3f.onrender.com/mcp"
    );
    expect(normalizeMcpServerUrl("https://twiggy-mcp-server-hq3f.onrender.com/mcp/")).toBe(
      "https://twiggy-mcp-server-hq3f.onrender.com/mcp"
    );
  });
});

describe("RemoteMcpClient timeouts and failures", () => {
  it("aborts and throws a clear timeout error when MCP connection hangs", async () => {
    const hangingFetch: McpFetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });

    const client = new RemoteMcpClient(
      "https://mcp.example.com",
      "token-123",
      hangingFetch,
      { timeoutMs: 25 }
    );

    await expect(client.initialize()).rejects.toThrow(/timed out after 25ms/);
  });

  it("throws a clear error on non-JSON MCP gateway response", async () => {
    const htmlFetch: McpFetchLike = async () => ({
      ok: false,
      status: 502,
      text: async () => "<html>Bad Gateway</html>"
    });

    const client = new RemoteMcpClient("https://mcp.example.com/mcp", "token-123", htmlFetch);
    await expect(client.initialize()).rejects.toThrow(/status 502/);
  });
});
