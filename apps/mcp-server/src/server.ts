import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import { authenticateBearerHeader, McpAuthError } from "./auth.js";
import { CommerceClient, type FetchLike } from "./commerce-client.js";

export type ToolRegistrar = (server: McpServer, client: CommerceClient) => void;

export interface McpAppDependencies {
  jwtSecret: string;
  commerceApiUrl: string;
  fetchFn?: FetchLike;
  registerTools?: ToolRegistrar[];
}

export function createMcpApp({
  jwtSecret,
  commerceApiUrl,
  fetchFn,
  registerTools = []
}: McpAppDependencies): Express {
  const app = express();
  const allowedOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean)
    : undefined;
  app.use(cors(allowedOrigins ? { origin: allowedOrigins } : undefined));
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "twiggy-mcp-server", transport: "streamable-http" });
  });

  const handleMcpRequest = async (req: Request, res: Response) => {
    let authUser;
    try {
      authUser = authenticateBearerHeader(req.headers.authorization, jwtSecret);
    } catch (error) {
      const message =
        error instanceof McpAuthError ? error.message : "Authentication required";
      res.status(401).json({
        jsonrpc: "2.0",
        error: { code: -32001, message },
        id: null
      });
      return;
    }

    const client = new CommerceClient(commerceApiUrl, authUser.token, fetchFn);
    const server = new McpServer({
      name: "twiggy-genie-mcp",
      version: "0.1.0"
    });

    for (const register of registerTools) {
      register(server, client);
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    });

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("MCP transport error:", error instanceof Error ? error.message : "Unknown error");
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal MCP server error" },
          id: null
        });
      }
    }
  };

  app.post("/mcp", handleMcpRequest);
  app.get("/mcp", handleMcpRequest);
  app.delete("/mcp", handleMcpRequest);

  return app;
}
