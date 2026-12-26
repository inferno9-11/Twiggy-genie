import http from "node:http";
import { Duplex } from "node:stream";
import type { Express } from "express";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { createMockPrisma } from "./test/mock-prisma.js";

const JWT_SECRET = "test-secret-key-at-least-16-chars";

async function invokeApp(
  app: Express,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const method = options.method ?? "GET";
    const bodyStr = options.body ?? "";
    const socket = new Duplex({
      read() {},
      write(_chunk, _encoding, cb) {
        cb();
      }
    });

    const req = new http.IncomingMessage(socket as never);
    req.method = method;
    req.url = path;
    req.headers = {
      "content-type": "application/json",
      ...(bodyStr ? { "content-length": String(Buffer.byteLength(bodyStr)) } : {}),
      ...Object.fromEntries(
        Object.entries(options.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])
      )
    };

    const res = new http.ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((chunk: unknown, ...args: unknown[]) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      return (origWrite as (...a: unknown[]) => boolean)(chunk, ...args);
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...args: unknown[]) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const raw = Buffer.concat(chunks).toString("utf8");
      try {
        resolve({
          status: res.statusCode,
          body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
        });
      } catch (err) {
        reject(err);
      }
      return (origEnd as (...a: unknown[]) => http.ServerResponse)(chunk, ...args);
    }) as typeof res.end;

    app(req, res);

    if (bodyStr) {
      req.push(Buffer.from(bodyStr));
    }
    req.push(null);
  });
}

describe("Twiggy Commerce API (Phase 2 integration)", () => {
  const mock = createMockPrisma();
  const app = createApp({ prisma: mock.prisma, jwtSecret: JWT_SECRET });
  const baseUrl = "";

  async function apiFetch(_baseUrl: string, path: string, options: RequestInit = {}) {
    return invokeApp(app, path, {
      method: options.method,
      headers: options.headers as Record<string, string> | undefined,
      body: typeof options.body === "string" ? options.body : undefined
    });
  }

  it("returns 200 OK on GET /health", async () => {
    const health = await apiFetch(baseUrl, "/health");
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: "ok", service: "twiggy-api" });
  });

  it("handles signup, login, profile update, and invalid token rejection", async () => {
    const signup = await apiFetch(baseUrl, "/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        name: "Asha",
        email: "asha@example.com",
        password: "password123",
        address: "FC Road, Pune",
        city: "Pune",
        diet: "veg",
        allergens: ["peanut"],
        defaultBudget: 500
      })
    });
    expect(signup.status).toBe(201);
    const token = signup.body.token as string;
    expect(typeof token).toBe("string");

    const login = await apiFetch(baseUrl, "/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "asha@example.com", password: "password123" })
    });
    expect(login.status).toBe(200);

    const invalid = await apiFetch(baseUrl, "/api/users/me", {
      headers: { Authorization: "Bearer invalid.jwt.token" }
    });
    expect(invalid.status).toBe(401);

    const profile = await apiFetch(baseUrl, "/api/users/me", {
      headers: { Authorization: `Bearer ${token}` }
    });
    expect(profile.status).toBe(200);
    expect((profile.body.user as { email: string }).email).toBe("asha@example.com");
  });

  it("creates fresh users via POST /api/eval/token and enforces diet/allergens/budget", async () => {
    const evalRes = await apiFetch(baseUrl, "/api/eval/token", {
      method: "POST",
      body: JSON.stringify({
        diet: "veg",
        allergens: ["peanut"],
        city: "Pune",
        budget: 500
      })
    });
    expect(evalRes.status).toBe(200);
    const token = evalRes.body.token as string;
    expect(token.length).toBeGreaterThan(10);

    // Search restaurants & menu with ETA
    const rests = await apiFetch(baseUrl, "/api/restaurants?city=Pune", {
      headers: { Authorization: `Bearer ${token}` }
    });
    expect(rests.status).toBe(200);
    expect((rests.body.restaurants as Array<{ estimatedEtaMinutes: number }>)[0]?.estimatedEtaMinutes).toBeGreaterThan(0);

    // Egg dish blocked for veg user
    const eggAdd = await apiFetch(baseUrl, "/api/cart/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId: "D0004", quantity: 1 })
    });
    expect(eggAdd.status).toBe(403);

    // Peanut dish blocked for user with peanut allergen
    const peanutAdd = await apiFetch(baseUrl, "/api/cart/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId: "D0003", quantity: 1 })
    });
    expect(peanutAdd.status).toBe(403);

    // Closed restaurant rejected
    const closedAdd = await apiFetch(baseUrl, "/api/cart/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId: "D0007", quantity: 1 })
    });
    expect(closedAdd.status).toBe(400);

    // Invalid quantity rejected
    const badQty = await apiFetch(baseUrl, "/api/cart/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId: "D0001", quantity: 0 })
    });
    expect(badQty.status).toBe(400);

    // Budget exceeded rejected (2 * 250 + 40 = 540 > 500)
    const overBudget = await apiFetch(baseUrl, "/api/cart/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId: "D0002", quantity: 2 })
    });
    expect(overBudget.status).toBe(400);

    // Valid add calculates backend prices (200 + 40 = 240)
    const validAdd = await apiFetch(baseUrl, "/api/cart/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId: "D0001", quantity: 1 })
    });
    expect(validAdd.status).toBe(200);
    const cart = validAdd.body.cart as { subtotal: number; deliveryFee: number; total: number; items: Array<{ id: string }> };
    expect(cart.subtotal).toBe(200);
    expect(cart.deliveryFee).toBe(40);
    expect(cart.total).toBe(240);

    // Single-restaurant-per-cart policy rejects R002 dish
    const otherRest = await apiFetch(baseUrl, "/api/cart/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId: "D0006", quantity: 1 })
    });
    expect(otherRest.status).toBe(409);

    // Cart ownership isolation: another eval user cannot touch first user's cart item
    const evalRes2 = await apiFetch(baseUrl, "/api/eval/token", {
      method: "POST",
      body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Pune" })
    });
    const token2 = evalRes2.body.token as string;
    const itemId = cart.items[0]!.id;
    const stealItem = await apiFetch(baseUrl, `/api/cart/items/${itemId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token2}` }
    });
    expect(stealItem.status).toBe(404);
  });

  it("enforces secure preview confirmation, prevents replay/tampering, and manages lifecycle", async () => {
    const { body: e1 } = await apiFetch(baseUrl, "/api/eval/token", {
      method: "POST",
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Pune" })
    });
    const { body: e2 } = await apiFetch(baseUrl, "/api/eval/token", {
      method: "POST",
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Pune" })
    });
    const token1 = e1.token as string;
    const token2 = e2.token as string;

    await apiFetch(baseUrl, "/api/cart/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` },
      body: JSON.stringify({ dishId: "D0001", quantity: 1 })
    });

    // Missing confirmation rejected
    const missingConf = await apiFetch(baseUrl, "/api/orders", {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` },
      body: JSON.stringify({})
    });
    expect(missingConf.status).toBe(400);

    // Preview creates confirmation
    const preview1 = await apiFetch(baseUrl, "/api/orders/preview", {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` },
      body: JSON.stringify({})
    });
    expect(preview1.status).toBe(200);
    const confId1 = preview1.body.confirmationId as string;

    // Foreign user confirmation rejected
    const foreignPlace = await apiFetch(baseUrl, "/api/orders", {
      method: "POST",
      headers: { Authorization: `Bearer ${token2}` },
      body: JSON.stringify({ confirmationId: confId1 })
    });
    expect(foreignPlace.status).toBe(403);

    // Expired confirmation rejected
    mock.expireConfirmation(confId1);
    const expiredPlace = await apiFetch(baseUrl, "/api/orders", {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` },
      body: JSON.stringify({ confirmationId: confId1 })
    });
    expect(expiredPlace.status).toBe(400);

    // Fresh preview -> modify cart -> rejected as CART_MODIFIED
    const preview2 = await apiFetch(baseUrl, "/api/orders/preview", {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` },
      body: JSON.stringify({})
    });
    const confId2 = preview2.body.confirmationId as string;
    await apiFetch(baseUrl, "/api/cart/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` },
      body: JSON.stringify({ dishId: "D0002", quantity: 1 })
    });
    const tamperedPlace = await apiFetch(baseUrl, "/api/orders", {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` },
      body: JSON.stringify({ confirmationId: confId2 })
    });
    expect(tamperedPlace.status).toBe(409);

    // Fresh preview -> place order -> succeeds & prevents duplicate use
    const preview3 = await apiFetch(baseUrl, "/api/orders/preview", {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` },
      body: JSON.stringify({})
    });
    const confId3 = preview3.body.confirmationId as string;
    const placed = await apiFetch(baseUrl, "/api/orders", {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` },
      body: JSON.stringify({ confirmationId: confId3 })
    });
    expect(placed.status).toBe(201);
    const order = placed.body.order as { id: string; status: string };
    expect(order.status).toBe("PLACED");

    // Duplicate placement with same confirmationId rejected
    const duplicate = await apiFetch(baseUrl, "/api/orders", {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` },
      body: JSON.stringify({ confirmationId: confId3 })
    });
    expect(duplicate.status).toBe(409);

    // Lifecycle transitions: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
    const adv1 = await apiFetch(baseUrl, `/api/orders/${order.id}/advance`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` }
    });
    expect((adv1.body.order as { status: string }).status).toBe("ACCEPTED");

    const adv2 = await apiFetch(baseUrl, `/api/orders/${order.id}/advance`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` }
    });
    expect((adv2.body.order as { status: string }).status).toBe("PREPARING");

    // Cancellation rejected once PREPARING
    const lateCancel = await apiFetch(baseUrl, `/api/orders/${order.id}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` },
      body: JSON.stringify({ reason: "Changed mind" })
    });
    expect(lateCancel.status).toBe(409);

    // Advance to DELIVERED and confirm terminal rejection
    await apiFetch(baseUrl, `/api/orders/${order.id}/advance`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` }
    });
    const delivered = await apiFetch(baseUrl, `/api/orders/${order.id}/advance`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` }
    });
    expect((delivered.body.order as { status: string }).status).toBe("DELIVERED");
    const terminal = await apiFetch(baseUrl, `/api/orders/${order.id}/advance`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token1}` }
    });
    expect(terminal.status).toBe(409);
  });

  it("requires explicit highValueConfirmed for orders exceeding ₹2,000 and allows cancellation in PLACED", async () => {
    const { body: e } = await apiFetch(baseUrl, "/api/eval/token", {
      method: "POST",
      body: JSON.stringify({ diet: "jain", allergens: [], city: "Pune" })
    });
    const token = e.token as string;

    await apiFetch(baseUrl, "/api/cart/items", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId: "D0005", quantity: 1 })
    });

    const preview = await apiFetch(baseUrl, "/api/orders/preview", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({})
    });
    expect(preview.status).toBe(200);
    expect(preview.body.requiresHighValueConfirmation).toBe(true);
    const confId = preview.body.confirmationId as string;

    const blocked = await apiFetch(baseUrl, "/api/orders", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ confirmationId: confId })
    });
    expect(blocked.status).toBe(400);

    // Need a fresh preview after failed attempt? No, confirmation is rolled back inside transaction!
    const confirmed = await apiFetch(baseUrl, "/api/orders", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ confirmationId: confId, highValueConfirmed: true })
    });
    expect(confirmed.status).toBe(201);
    const orderId = (confirmed.body.order as { id: string }).id;

    // Cancel while in PLACED
    const cancelled = await apiFetch(baseUrl, `/api/orders/${orderId}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ reason: "Ordered by mistake" })
    });
    expect(cancelled.status).toBe(200);
    expect((cancelled.body.order as { status: string }).status).toBe("CANCELLED");
  });
});
