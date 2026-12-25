import { CommerceApiError } from "../commerce-client.js";

export function jsonToolResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2)
      }
    ]
  };
}

export function errorToolResult(error: unknown) {
  const payload =
    error instanceof CommerceApiError
      ? { error: { code: error.code, status: error.status, message: error.message } }
      : {
          error: {
            code: "MCP_TOOL_ERROR",
            message: error instanceof Error ? error.message : "Tool execution failed"
          }
        };

  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2)
      }
    ]
  };
}
