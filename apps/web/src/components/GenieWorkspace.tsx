"use client";

import type { DietType } from "@twiggy/shared";
import { useCallback, useEffect, useState } from "react";
import type {
  CartView,
  ChatMessage,
  OrderConfirmationView,
  OrderView,
  ToolTrace,
  UserProfile
} from "@/types/genie";
import { CartPanel } from "./CartPanel";
import { OrdersPanel } from "./OrdersPanel";
import { ProfilePanel } from "./ProfilePanel";

interface ConversationSession {
  id: string;
  title: string;
  messages: ChatMessage[];
  recentRestaurants?: Array<{ id: string; name: string }>;
}

interface GenieWorkspaceProps {
  token: string;
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => void;
}

const SAMPLE_PROMPTS = [
  "Find good vegetarian restaurants in Pune.",
  "I want Jain food under ₹500.",
  "Show me my cart.",
  "Preview my order."
];

export function GenieWorkspace({
  token,
  user,
  onUserUpdated,
  onLogout
}: GenieWorkspaceProps) {
  const [sessions, setSessions] = useState<ConversationSession[]>([
    {
      id: "default",
      title: "New Order Chat",
      messages: [
        {
          id: "welcome",
          role: "assistant",
          content: `Hi ${user.name}! I'm Twiggy Genie. I can search restaurants in ${user.city} (${user.diet}${user.allergens.length > 0 ? `, avoiding ${user.allergens.join(", ")}` : ""}), check menus, manage your cart, and preview orders before placing them.`
        }
      ]
    }
  ]);
  const [activeSessionId, setActiveSessionId] = useState("default");
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const [rightTab, setRightTab] = useState<"cart" | "orders" | "profile">("cart");
  const [cart, setCart] = useState<CartView | null>(null);
  const [confirmation, setConfirmation] = useState<OrderConfirmationView | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [panelLoading, setPanelLoading] = useState(false);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0]!;

  const fetchCart = useCallback(async () => {
    const res = await fetch("/api/commerce/cart", {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (res.ok) {
      const data = (await res.json()) as { cart: CartView };
      setCart(data.cart);
    }
  }, [token]);

  const fetchOrders = useCallback(async () => {
    const res = await fetch("/api/commerce/orders", {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (res.ok) {
      const data = (await res.json()) as { orders: OrderView[] };
      setOrders(data.orders);
    }
  }, [token]);

  useEffect(() => {
    void fetchCart();
    void fetchOrders();
  }, [fetchCart, fetchOrders]);

  function updateSessionMessages(sessionId: string, updater: (prev: ChatMessage[]) => ChatMessage[]) {
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, messages: updater(s.messages) } : s))
    );
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || streaming) return;

    setChatError(null);
    setInput("");
    setStreaming(true);

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      content: trimmed
    };
    const assistantMsgId = `a_${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      traces: []
    };

    const historyForApi = [...activeSession.messages, userMsg]
      .filter((m) => m.id !== "welcome")
      .map((m) => ({ role: m.role, content: m.content }));

    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? {
              ...s,
              title: s.title === "New Order Chat" ? trimmed.slice(0, 32) : s.title,
              messages: [...s.messages, userMsg, assistantMsg]
            }
          : s
      )
    );

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          messages: historyForApi,
          userProfile: {
            diet: user.diet,
            allergens: user.allergens,
            city: user.city,
            defaultBudget: user.defaultBudget
          },
          recentRestaurants: activeSession.recentRestaurants ?? []
        })
      });

      if (!res.ok || !res.body) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(errBody.error?.message ?? `Chat request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const rawEvent of events) {
          const lines = rawEvent.split("\n");
          const eventLine = lines.find((l) => l.startsWith("event: "));
          const dataLine = lines.find((l) => l.startsWith("data: "));
          if (!eventLine || !dataLine) continue;

          const eventName = eventLine.slice("event: ".length).trim();
          const payload = JSON.parse(dataLine.slice("data: ".length)) as Record<string, unknown>;

          if (eventName === "token") {
            const delta = String(payload.text ?? "");
            updateSessionMessages(activeSession.id, (msgs) =>
              msgs.map((m) =>
                m.id === assistantMsgId ? { ...m, content: m.content + delta } : m
              )
            );
          } else if (eventName === "tool_start") {
            const trace: ToolTrace = {
              id: String(payload.id),
              name: String(payload.name),
              status: "running",
              argsSummary: String(payload.argsSummary ?? "{}")
            };
            updateSessionMessages(activeSession.id, (msgs) =>
              msgs.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, traces: [...(m.traces ?? []), trace] }
                  : m
              )
            );
          } else if (eventName === "tool_result") {
            const id = String(payload.id);
            const status = payload.status === "error" ? "error" : "completed";
            const resultSummary = String(payload.summary ?? "");
            updateSessionMessages(activeSession.id, (msgs) =>
              msgs.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      traces: (m.traces ?? []).map((t) =>
                        t.id === id ? { ...t, status, resultSummary } : t
                      )
                    }
                  : m
              )
            );
          } else if (eventName === "restaurants_displayed") {
            const restaurants = (payload.restaurants ?? []) as Array<{ id: string; name: string }>;
            setSessions((prev) =>
              prev.map((s) =>
                s.id === activeSession.id ? { ...s, recentRestaurants: restaurants } : s
              )
            );
          } else if (eventName === "cart_updated") {
            if (payload.cart) {
              setCart(payload.cart as CartView);
              setConfirmation(null);
            } else {
              void fetchCart();
            }
          } else if (eventName === "confirmation_required") {
            setConfirmation(payload as unknown as OrderConfirmationView);
          } else if (eventName === "order_placed") {
            setConfirmation(null);
            void fetchCart();
            void fetchOrders();
            setRightTab("orders");
          } else if (eventName === "error") {
            setChatError(String(payload.message ?? "Assistant error"));
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reach Genie assistant";
      setChatError(msg);
      updateSessionMessages(activeSession.id, (msgs) =>
        msgs.map((m) =>
          m.id === assistantMsgId && !m.content
            ? { ...m, content: `Unable to process request: ${msg}` }
            : m
        )
      );
    } finally {
      setStreaming(false);
    }
  }

  function handleNewChat() {
    const id = `chat_${Date.now()}`;
    setSessions((prev) => [
      {
        id,
        title: "New Order Chat",
        messages: [
          {
            id: "welcome",
            role: "assistant",
            content: `Started a fresh conversation for ${user.city} (${user.diet}). What would you like to order?`
          }
        ]
      },
      ...prev
    ]);
    setActiveSessionId(id);
  }

  async function handleUpdateQuantity(itemId: string, quantity: number) {
    setPanelLoading(true);
    try {
      const res = await fetch(`/api/commerce/cart/items/${itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ quantity })
      });
      if (res.ok) {
        const data = (await res.json()) as { cart: CartView };
        setCart(data.cart);
        setConfirmation(null);
      }
    } finally {
      setPanelLoading(false);
    }
  }

  async function handleRemoveItem(itemId: string) {
    setPanelLoading(true);
    try {
      const res = await fetch(`/api/commerce/cart/items/${itemId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = (await res.json()) as { cart: CartView };
        setCart(data.cart);
        setConfirmation(null);
      }
    } finally {
      setPanelLoading(false);
    }
  }

  async function handleClearCart() {
    setPanelLoading(true);
    try {
      const res = await fetch("/api/commerce/cart", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = (await res.json()) as { cart: CartView };
        setCart(data.cart);
        setConfirmation(null);
      }
    } finally {
      setPanelLoading(false);
    }
  }

  async function handlePreviewOrder() {
    setPanelLoading(true);
    setChatError(null);
    try {
      const res = await fetch("/api/commerce/orders/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({})
      });
      const data = (await res.json()) as OrderConfirmationView & { error?: { message?: string } };
      if (!res.ok) {
        throw new Error(data.error?.message ?? "Preview rejected");
      }
      setConfirmation(data);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Failed to preview order");
    } finally {
      setPanelLoading(false);
    }
  }

  async function handleConfirmPlaceOrder(confirmationId: string, highValueConfirmed: boolean) {
    setPanelLoading(true);
    setChatError(null);
    try {
      const res = await fetch("/api/commerce/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ confirmationId, highValueConfirmed })
      });
      const data = (await res.json()) as { order?: OrderView; error?: { message?: string } };
      if (!res.ok || !data.order) {
        throw new Error(data.error?.message ?? "Order placement failed");
      }
      setConfirmation(null);
      await Promise.all([fetchCart(), fetchOrders()]);
      setRightTab("orders");
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Failed to place order");
    } finally {
      setPanelLoading(false);
    }
  }

  async function handleAdvanceOrder(orderId: string) {
    setPanelLoading(true);
    try {
      await fetch(`/api/commerce/orders/${orderId}/advance`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      });
      await fetchOrders();
    } finally {
      setPanelLoading(false);
    }
  }

  async function handleCancelOrder(orderId: string) {
    setPanelLoading(true);
    try {
      await fetch(`/api/commerce/orders/${orderId}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ reason: "Cancelled by user in Genie UI" })
      });
      await fetchOrders();
    } finally {
      setPanelLoading(false);
    }
  }

  async function handleSaveProfile(updates: {
    city: string;
    diet: DietType;
    allergens: string[];
    defaultBudget: number | null;
  }) {
    const res = await fetch("/api/commerce/users/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(updates)
    });
    if (res.ok) {
      const data = (await res.json()) as { user: UserProfile };
      onUserUpdated(data.user);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
          <strong style={{ fontSize: "1.05rem" }}>Twiggy Genie</strong>
          <span className="badge badge-veg">{user.diet}</span>
          <span className="badge">{user.city}</span>
          {user.allergens.length > 0 && (
            <span className="badge badge-danger">No {user.allergens.join(", ")}</span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>{user.name}</span>
          <button type="button" className="btn btn-secondary" onClick={onLogout}>
            Sign Out
          </button>
        </div>
      </header>

      <div className="workspace-grid">
        <aside className="sidebar-left card" style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
          <button type="button" className="btn btn-primary" onClick={handleNewChat}>
            + New Chat
          </button>
          <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--text-muted)", marginTop: "0.25rem" }}>
            CONVERSATIONS
          </div>
          <div style={{ display: "grid", gap: "0.35rem", overflowY: "auto" }}>
            {sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveSessionId(s.id)}
                className={`btn ${s.id === activeSession.id ? "btn-primary" : "btn-secondary"}`}
                style={{
                  justifyContent: "flex-start",
                  fontSize: "0.82rem",
                  textOverflow: "ellipsis",
                  overflow: "hidden",
                  whiteSpace: "nowrap"
                }}
              >
                {s.title}
              </button>
            ))}
          </div>
        </aside>

        <section
          className="card"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.75rem",
            minHeight: 520,
            overflow: "hidden"
          }}
        >
          <div style={{ flex: 1, overflowY: "auto", display: "grid", gap: "0.75rem", alignContent: "start" }}>
            {activeSession.messages.map((msg) => (
              <div
                key={msg.id}
                style={{
                  justifySelf: msg.role === "user" ? "end" : "start",
                  maxWidth: "85%",
                  background: msg.role === "user" ? "var(--accent)" : "var(--surface-muted)",
                  color: msg.role === "user" ? "#fff" : "var(--text)",
                  padding: "0.7rem 0.9rem",
                  borderRadius: 12
                }}
              >
                {msg.traces && msg.traces.length > 0 && (
                  <div style={{ display: "grid", gap: "0.35rem", marginBottom: "0.5rem" }}>
                    {msg.traces.map((trace) => (
                      <div
                        key={trace.id}
                        style={{
                          fontSize: "0.76rem",
                          padding: "0.35rem 0.55rem",
                          borderRadius: 8,
                          background: "#ffffff",
                          border: "1px solid var(--border)",
                          color: "var(--text)"
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
                          <strong>{trace.name}</strong>
                          <span
                            className={`badge ${
                              trace.status === "completed"
                                ? "badge-veg"
                                : trace.status === "error"
                                  ? "badge-danger"
                                  : "badge-accent"
                            }`}
                          >
                            {trace.status === "running"
                              ? "Running"
                              : trace.status === "completed"
                                ? "Completed"
                                : "Error"}
                          </span>
                        </div>
                        <div style={{ color: "var(--text-muted)", marginTop: "0.15rem" }}>
                          Input: <code>{trace.argsSummary}</code>
                        </div>
                        {trace.resultSummary && (
                          <div style={{ marginTop: "0.15rem" }}>{trace.resultSummary}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div style={{ whiteSpace: "pre-wrap", fontSize: "0.92rem" }}>
                  {msg.content || (streaming ? "Thinking..." : "")}
                </div>
              </div>
            ))}
          </div>

          {chatError && (
            <div
              role="alert"
              style={{
                padding: "0.5rem 0.75rem",
                borderRadius: 8,
                background: "var(--danger-soft)",
                color: "var(--danger)",
                fontSize: "0.84rem"
              }}
            >
              {chatError}
            </div>
          )}

          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            {SAMPLE_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="btn btn-secondary"
                style={{ fontSize: "0.76rem", padding: "0.3rem 0.6rem" }}
                onClick={() => void sendMessage(prompt)}
                disabled={streaming}
              >
                {prompt}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            style={{ display: "flex", gap: "0.5rem" }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Genie for restaurants, menus, cart edits, or order tracking..."
              disabled={streaming}
              style={{
                flex: 1,
                padding: "0.65rem 0.85rem",
                borderRadius: 8,
                border: "1px solid var(--border)"
              }}
            />
            <button type="submit" className="btn btn-primary" disabled={streaming || !input.trim()}>
              {streaming ? "Working..." : "Send"}
            </button>
          </form>
        </section>

        <aside style={{ display: "grid", gap: "0.75rem", alignContent: "start" }}>
          <div style={{ display: "flex", gap: "0.4rem" }}>
            {(["cart", "orders", "profile"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                className={`btn ${rightTab === tab ? "btn-primary" : "btn-secondary"}`}
                style={{ flex: 1, fontSize: "0.82rem", padding: "0.45rem" }}
                onClick={() => setRightTab(tab)}
              >
                {tab === "cart"
                  ? `Cart (${cart?.items.length ?? 0})`
                  : tab === "orders"
                    ? `Orders (${orders.length})`
                    : "Profile"}
              </button>
            ))}
          </div>

          {rightTab === "cart" && (
            <CartPanel
              cart={cart}
              confirmation={confirmation}
              loading={panelLoading}
              onUpdateQuantity={handleUpdateQuantity}
              onRemoveItem={handleRemoveItem}
              onClearCart={handleClearCart}
              onPreviewOrder={handlePreviewOrder}
              onConfirmPlaceOrder={handleConfirmPlaceOrder}
            />
          )}

          {rightTab === "orders" && (
            <OrdersPanel
              orders={orders}
              loading={panelLoading}
              onRefresh={fetchOrders}
              onAdvanceOrder={handleAdvanceOrder}
              onCancelOrder={handleCancelOrder}
            />
          )}

          {rightTab === "profile" && (
            <ProfilePanel user={user} onSave={handleSaveProfile} />
          )}
        </aside>
      </div>
    </div>
  );
}
