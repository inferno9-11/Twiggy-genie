"use client";

import { useState } from "react";
import type { CartView, OrderConfirmationView } from "@/types/genie";

interface CartPanelProps {
  cart: CartView | null;
  confirmation: OrderConfirmationView | null;
  loading: boolean;
  onUpdateQuantity: (itemId: string, quantity: number) => Promise<void>;
  onRemoveItem: (itemId: string) => Promise<void>;
  onClearCart: () => Promise<void>;
  onPreviewOrder: () => Promise<void>;
  onConfirmPlaceOrder: (confirmationId: string, highValueConfirmed: boolean) => Promise<void>;
}

export function CartPanel({
  cart,
  confirmation,
  loading,
  onUpdateQuantity,
  onRemoveItem,
  onClearCart,
  onPreviewOrder,
  onConfirmPlaceOrder
}: CartPanelProps) {
  const [highValueChecked, setHighValueChecked] = useState(false);

  if (!cart || cart.items.length === 0) {
    return (
      <section className="card" aria-label="Live Cart">
        <h2 style={{ margin: "0 0 0.5rem", fontSize: "1rem" }}>Your Cart</h2>
        <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.88rem" }}>
          Your cart is empty. Ask Genie to search restaurants or add dishes.
        </p>
      </section>
    );
  }

  return (
    <section className="card" aria-label="Live Cart" style={{ display: "grid", gap: "0.75rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1rem" }}>Your Cart</h2>
          {cart.restaurantName && (
            <div style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
              From <strong>{cart.restaurantName}</strong>
            </div>
          )}
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ padding: "0.3rem 0.6rem", fontSize: "0.78rem" }}
          onClick={() => void onClearCart()}
          disabled={loading}
        >
          Clear
        </button>
      </div>

      <div style={{ display: "grid", gap: "0.5rem" }}>
        {cart.items.map((item) => (
          <div
            key={item.id}
            style={{
              display: "grid",
              gridTemplateColumns: "1fr auto",
              gap: "0.4rem",
              paddingBottom: "0.5rem",
              borderBottom: "1px solid var(--border)"
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: "0.88rem" }}>{item.name}</div>
              <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                ₹{item.unitPrice.toFixed(2)} × {item.quantity} = ₹{item.lineTotal.toFixed(2)}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "0.2rem 0.45rem", fontSize: "0.78rem" }}
                onClick={() =>
                  item.quantity > 1
                    ? void onUpdateQuantity(item.id, item.quantity - 1)
                    : void onRemoveItem(item.id)
                }
                disabled={loading}
                aria-label={`Decrease ${item.name} quantity`}
              >
                -
              </button>
              <span style={{ minWidth: 20, textAlign: "center", fontSize: "0.85rem" }}>
                {item.quantity}
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "0.2rem 0.45rem", fontSize: "0.78rem" }}
                onClick={() => void onUpdateQuantity(item.id, item.quantity + 1)}
                disabled={loading}
                aria-label={`Increase ${item.name} quantity`}
              >
                +
              </button>
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: "grid", gap: "0.25rem", fontSize: "0.86rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          <span style={{ color: "var(--text-muted)" }}>Subtotal</span>
          <span>₹{cart.subtotal.toFixed(2)}</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          <span style={{ color: "var(--text-muted)" }}>Delivery Fee</span>
          <span>₹{cart.deliveryFee.toFixed(2)}</span>
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontWeight: 700,
            fontSize: "0.95rem",
            paddingTop: "0.25rem",
            borderTop: "1px solid var(--border)"
          }}
        >
          <span>Total</span>
          <span>₹{cart.total.toFixed(2)}</span>
        </div>
      </div>

      {!confirmation ? (
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void onPreviewOrder()}
          disabled={loading}
        >
          Preview Order
        </button>
      ) : (
        <div
          style={{
            padding: "0.75rem",
            borderRadius: 8,
            background: "var(--accent-soft)",
            border: "1px solid #fed7aa",
            display: "grid",
            gap: "0.5rem"
          }}
        >
          <div style={{ fontWeight: 700, fontSize: "0.88rem" }}>
            Order Preview Ready for Approval
          </div>
          <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
            Confirmation ID: <code>{confirmation.confirmationId.slice(0, 14)}…</code>
            <br />
            Deliver to: {confirmation.deliveryAddress}
          </div>

          {confirmation.requiresHighValueConfirmation && (
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "0.4rem",
                fontSize: "0.8rem",
                fontWeight: 600,
                color: "var(--danger)"
              }}
            >
              <input
                type="checkbox"
                checked={highValueChecked}
                onChange={(e) => setHighValueChecked(e.target.checked)}
              />
              <span>
                Order exceeds ₹2,000. I explicitly confirm this high-value order.
              </span>
            </label>
          )}

          <button
            type="button"
            className="btn btn-primary"
            disabled={
              loading ||
              (confirmation.requiresHighValueConfirmation && !highValueChecked)
            }
            onClick={() =>
              void onConfirmPlaceOrder(confirmation.confirmationId, highValueChecked)
            }
          >
            Confirm &amp; Place Order (₹{confirmation.summary.total.toFixed(2)})
          </button>
        </div>
      )}
    </section>
  );
}
