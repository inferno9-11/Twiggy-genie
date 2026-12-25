import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CommerceClient } from "../commerce-client.js";
import { errorToolResult, jsonToolResult } from "./helpers.js";

export function registerCommerceTools(server: McpServer, client: CommerceClient): void {
  server.tool(
    "add_to_cart",
    "Add a dish to the authenticated user's cart. Enforces restaurant availability, diet, allergen, budget, and single-restaurant rules.",
    {
      dish_id: z.string().trim().min(1).describe("Dish ID (e.g., D0001)"),
      quantity: z.number().int().min(1).max(50).describe("Quantity to add (integer 1-50)")
    },
    async (args) => {
      try {
        const data = await client.request<{ cart: unknown }>("/api/cart/items", {
          method: "POST",
          body: { dishId: args.dish_id, quantity: args.quantity }
        });
        return jsonToolResult(data.cart);
      } catch (error) {
        return errorToolResult(error);
      }
    }
  );

  server.tool(
    "view_cart",
    "View the authenticated user's current cart with restaurant info, items, unit prices, subtotal, delivery fee, and total.",
    {},
    async () => {
      try {
        const data = await client.request<{ cart: unknown }>("/api/cart");
        return jsonToolResult(data.cart);
      } catch (error) {
        return errorToolResult(error);
      }
    }
  );

  server.tool(
    "preview_order",
    "Revalidate the cart, check diet/allergens/budget/availability, and generate a short-lived single-use confirmation ID. Does NOT place the order.",
    {
      delivery_address: z.string().trim().min(1).optional().describe("Optional delivery address override")
    },
    async (args) => {
      try {
        const data = await client.request<Record<string, unknown>>("/api/orders/preview", {
          method: "POST",
          body: args.delivery_address ? { deliveryAddress: args.delivery_address } : {}
        });
        return jsonToolResult(data);
      } catch (error) {
        return errorToolResult(error);
      }
    }
  );

  server.tool(
    "place_order",
    "Place an order using a valid confirmation_id from preview_order. Orders exceeding ₹2,000 require highValueConfirmed=true.",
    {
      confirmation_id: z.string().trim().min(1).describe("Mandatory confirmation ID returned by preview_order"),
      highValueConfirmed: z
        .boolean()
        .optional()
        .describe("Required as true when order total exceeds ₹2,000"),
      delivery_address: z.string().trim().min(1).optional().describe("Optional delivery address override")
    },
    async (args) => {
      try {
        const data = await client.request<{ order: unknown }>("/api/orders", {
          method: "POST",
          body: {
            confirmationId: args.confirmation_id,
            ...(args.highValueConfirmed !== undefined
              ? { highValueConfirmed: args.highValueConfirmed }
              : {}),
            ...(args.delivery_address ? { deliveryAddress: args.delivery_address } : {})
          }
        });
        return jsonToolResult(data.order);
      } catch (error) {
        return errorToolResult(error);
      }
    }
  );

  server.tool(
    "track_order",
    "Track an order belonging to the authenticated user, returning status, restaurant, items, total, and timeline.",
    {
      order_id: z.string().trim().min(1).describe("Order ID to track")
    },
    async (args) => {
      try {
        const encodedId = encodeURIComponent(args.order_id);
        const [detail, tracking] = await Promise.all([
          client.request<{
            order: {
              id: string;
              status: string;
              restaurant: unknown;
              items: unknown[];
              total: number;
              deliveryAddress: string;
            };
          }>(`/api/orders/${encodedId}`),
          client.request<Record<string, unknown>>(`/api/orders/${encodedId}/track`)
        ]);

        return jsonToolResult({
          orderId: detail.order.id,
          status: detail.order.status,
          restaurant: detail.order.restaurant,
          items: detail.order.items,
          total: detail.order.total,
          deliveryAddress: detail.order.deliveryAddress,
          tracking
        });
      } catch (error) {
        return errorToolResult(error);
      }
    }
  );

  server.tool(
    "cancel_order",
    "Cancel an eligible order belonging to the authenticated user (permitted only in PLACED or ACCEPTED states).",
    {
      order_id: z.string().trim().min(1).describe("Order ID to cancel"),
      reason: z.string().trim().min(1).max(200).optional().describe("Optional cancellation reason")
    },
    async (args) => {
      try {
        const data = await client.request<Record<string, unknown>>(
          `/api/orders/${encodeURIComponent(args.order_id)}/cancel`,
          {
            method: "POST",
            body: args.reason ? { reason: args.reason } : {}
          }
        );
        return jsonToolResult(data);
      } catch (error) {
        return errorToolResult(error);
      }
    }
  );
}
