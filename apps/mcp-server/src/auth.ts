import jwt from "jsonwebtoken";

export interface AuthenticatedUser {
  userId: string;
  email: string;
  token: string;
}

export class McpAuthError extends Error {
  public readonly statusCode = 401;
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "McpAuthError";
    this.code = code;
  }
}

/**
 * Validates the HTTP Authorization: Bearer <token> header using JWT signature
 * and expiry checks. Never logs the raw bearer token.
 */
export function authenticateBearerHeader(
  authHeader: string | undefined,
  jwtSecret: string
): AuthenticatedUser {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new McpAuthError("UNAUTHORIZED", "Missing or invalid Authorization Bearer header");
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    throw new McpAuthError("UNAUTHORIZED", "Bearer token is empty");
  }

  try {
    const decoded = jwt.verify(token, jwtSecret);
    if (
      typeof decoded === "string" ||
      typeof decoded.sub !== "string" ||
      typeof decoded.email !== "string"
    ) {
      throw new McpAuthError("INVALID_TOKEN", "Invalid authentication token payload");
    }

    return {
      userId: decoded.sub,
      email: decoded.email,
      token
    };
  } catch (error) {
    if (error instanceof McpAuthError) {
      throw error;
    }
    throw new McpAuthError("INVALID_TOKEN", "Invalid or expired authentication token");
  }
}
