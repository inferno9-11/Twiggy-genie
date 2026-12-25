"use client";

import { SUPPORTED_CITIES, SUPPORTED_DIETS, type DietType } from "@twiggy/shared";
import { useState } from "react";
import type { UserProfile } from "@/types/genie";

interface AuthScreenProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "signup" | "eval">("login");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState<string>("Pune");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergensText, setAllergensText] = useState("");
  const [budget, setBudget] = useState("500");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const allergens = allergensText
        .split(",")
        .map((a) => a.trim().toLowerCase())
        .filter(Boolean);

      if (mode === "eval") {
        const res = await fetch("/api/commerce/eval/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            diet,
            allergens,
            city,
            ...(budget ? { budget: Number(budget) } : {})
          })
        });
        const data = (await res.json()) as { token?: string; error?: { message?: string } };
        if (!res.ok || !data.token) {
          throw new Error(data.error?.message ?? "Failed to create evaluation session");
        }
        const meRes = await fetch("/api/commerce/users/me", {
          headers: { Authorization: `Bearer ${data.token}` }
        });
        const meData = (await meRes.json()) as { user: UserProfile };
        onAuthenticated(data.token, meData.user);
        return;
      }

      const endpoint = mode === "login" ? "/api/commerce/auth/login" : "/api/commerce/auth/signup";
      const payload =
        mode === "login"
          ? { email, password }
          : {
              name,
              email,
              password,
              address,
              city,
              diet,
              allergens,
              ...(budget ? { defaultBudget: Number(budget) } : {})
            };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = (await res.json()) as {
        token?: string;
        user?: UserProfile;
        error?: { message?: string };
      };
      if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error?.message ?? "Authentication failed");
      }
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "1.5rem"
      }}
    >
      <section className="card" style={{ width: "100%", maxWidth: 460 }}>
        <div style={{ marginBottom: "1rem" }}>
          <span className="badge badge-accent">Twiggy Genie AI</span>
          <h1 style={{ margin: "0.5rem 0 0.25rem", fontSize: "1.5rem" }}>
            Dietary-Safe Food Assistant
          </h1>
          <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.9rem" }}>
            Connected to Remote MCP tools with strict allergen, budget, and confirmation guardrails.
          </p>
        </div>

        <div style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem" }}>
          {(["login", "signup", "eval"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setMode(tab);
                setError(null);
              }}
              className={`btn ${mode === tab ? "btn-primary" : "btn-secondary"}`}
              style={{ flex: 1, fontSize: "0.82rem", padding: "0.45rem 0.5rem" }}
            >
              {tab === "login" ? "Sign In" : tab === "signup" ? "Sign Up" : "Quick Eval"}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} style={{ display: "grid", gap: "0.75rem" }}>
          {mode === "signup" && (
            <>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.85rem" }}>
                Name
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Asha Kulkarni"
                  style={{ padding: "0.5rem", borderRadius: 8, border: "1px solid var(--border)" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.85rem" }}>
                Delivery Address
                <input
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="FC Road, Pune"
                  style={{ padding: "0.5rem", borderRadius: 8, border: "1px solid var(--border)" }}
                />
              </label>
            </>
          )}

          {mode !== "eval" && (
            <>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.85rem" }}>
                Email
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  style={{ padding: "0.5rem", borderRadius: 8, border: "1px solid var(--border)" }}
                />
              </label>
              <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.85rem" }}>
                Password
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  style={{ padding: "0.5rem", borderRadius: 8, border: "1px solid var(--border)" }}
                />
              </label>
            </>
          )}

          {mode !== "login" && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.85rem" }}>
                  City
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    style={{
                      padding: "0.5rem",
                      borderRadius: 8,
                      border: "1px solid var(--border)",
                      background: "#fff"
                    }}
                  >
                    {SUPPORTED_CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.85rem" }}>
                  Diet
                  <select
                    value={diet}
                    onChange={(e) => setDiet(e.target.value as DietType)}
                    style={{
                      padding: "0.5rem",
                      borderRadius: 8,
                      border: "1px solid var(--border)",
                      background: "#fff"
                    }}
                  >
                    {SUPPORTED_DIETS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.85rem" }}>
                  Allergens (comma-separated)
                  <input
                    value={allergensText}
                    onChange={(e) => setAllergensText(e.target.value)}
                    placeholder="peanut, shellfish"
                    style={{ padding: "0.5rem", borderRadius: 8, border: "1px solid var(--border)" }}
                  />
                </label>
                <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.85rem" }}>
                  Default Budget (₹)
                  <input
                    type="number"
                    min={1}
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    placeholder="500"
                    style={{ padding: "0.5rem", borderRadius: 8, border: "1px solid var(--border)" }}
                  />
                </label>
              </div>
            </>
          )}

          {error && (
            <div
              role="alert"
              style={{
                padding: "0.6rem 0.75rem",
                borderRadius: 8,
                background: "var(--danger-soft)",
                color: "var(--danger)",
                fontSize: "0.85rem"
              }}
            >
              {error}
            </div>
          )}

          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading
              ? "Connecting..."
              : mode === "login"
                ? "Sign In"
                : mode === "signup"
                  ? "Create Account"
                  : "Start Isolated Eval Session"}
          </button>
        </form>
      </section>
    </main>
  );
}
