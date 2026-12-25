"use client";

import type { OrderView } from "@/types/genie";

interface OrdersPanelProps {
  orders: OrderView[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onAdvanceOrder: (orderId: string) => Promise<void>;
  onCancelOrder: (orderId: string) => Promise<void>;
}

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;

export function OrdersPanel({
  orders,
  loading,
  onRefresh,
  onAdvanceOrder,
  onCancelOrder
}: OrdersPanelProps) {
  return (
    <section className="card" style={{ display: "grid", gap: "0.75rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h2 style={{ margin: 0, fontSize: "1rem" }}>Your Orders</h2>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ padding: "0.3rem 0.6rem", fontSize: "0.78rem" }}
          onClick={() => void onRefresh()}
          disabled={loading}
        >
          Refresh
        </button>
      </div>

      {orders.length === 0 ? (
        <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--text-muted)" }}>
          No orders placed yet.
        </p>
      ) : (
        <div style={{ display: "grid", gap: "0.75rem" }}>
          {orders.map((order) => {
            const canCancel = order.status === "PLACED" || order.status === "ACCEPTED";
            const canAdvance = order.status !== "DELIVERED" && order.status !== "CANCELLED";
            const stepIndex = STEPS.indexOf(order.status as (typeof STEPS)[number]);

            return (
              <div
                key={order.id}
                style={{
                  padding: "0.75rem",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  display: "grid",
                  gap: "0.45rem"
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: "0.86rem" }}>
                    {order.restaurant?.name ?? order.restaurantId}
                  </strong>
                  <span
                    className={`badge ${
                      order.status === "CANCELLED"
                        ? "badge-danger"
                        : order.status === "DELIVERED"
                          ? "badge-veg"
                          : "badge-accent"
                    }`}
                  >
                    {order.status}
                  </span>
                </div>

                <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                  ID: <code>{order.id}</code> • Total: ₹{order.total.toFixed(2)}
                </div>

                {order.status !== "CANCELLED" && (
                  <div style={{ display: "flex", gap: "0.25rem", flexWrap: "wrap" }}>
                    {STEPS.map((s, idx) => (
                      <span
                        key={s}
                        className={`badge ${idx <= stepIndex ? "badge-veg" : ""}`}
                        style={{ fontSize: "0.68rem" }}
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                )}

                <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.2rem" }}>
                  {canAdvance && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: "0.3rem 0.6rem", fontSize: "0.76rem" }}
                      onClick={() => void onAdvanceOrder(order.id)}
                      disabled={loading}
                    >
                      Simulate Next Step
                    </button>
                  )}
                  {canCancel && (
                    <button
                      type="button"
                      className="btn btn-danger"
                      style={{ padding: "0.3rem 0.6rem", fontSize: "0.76rem" }}
                      onClick={() => void onCancelOrder(order.id)}
                      disabled={loading}
                    >
                      Cancel Order
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
