"use client";

import { SUPPORTED_CITIES, SUPPORTED_DIETS, type DietType } from "@twiggy/shared";
import { useState } from "react";
import type { UserProfile } from "@/types/genie";

interface ProfilePanelProps {
  user: UserProfile;
  onSave: (updates: {
    city: string;
    diet: DietType;
    allergens: string[];
    defaultBudget: number | null;
  }) => Promise<void>;
}

export function ProfilePanel({ user, onSave }: ProfilePanelProps) {
  const [city, setCity] = useState(user.city);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergensText, setAllergensText] = useState(user.allergens.join(", "));
  const [budget, setBudget] = useState(user.defaultBudget ? String(user.defaultBudget) : "");
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      await onSave({
        city,
        diet,
        allergens: allergensText
          .split(",")
          .map((a) => a.trim().toLowerCase())
          .filter(Boolean),
        defaultBudget: budget ? Number(budget) : null
      });
      setSavedMsg("Preferences saved");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card" style={{ display: "grid", gap: "0.65rem" }}>
      <h2 style={{ margin: 0, fontSize: "1rem" }}>Dietary &amp; Delivery Profile</h2>

      <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
        City
        <select
          value={city}
          onChange={(e) => setCity(e.target.value)}
          style={{ padding: "0.45rem", borderRadius: 8, border: "1px solid var(--border)", background: "#fff" }}
        >
          {SUPPORTED_CITIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>

      <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
        Diet
        <select
          value={diet}
          onChange={(e) => setDiet(e.target.value as DietType)}
          style={{ padding: "0.45rem", borderRadius: 8, border: "1px solid var(--border)", background: "#fff" }}
        >
          {SUPPORTED_DIETS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </label>

      <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
        Allergens
        <input
          value={allergensText}
          onChange={(e) => setAllergensText(e.target.value)}
          placeholder="peanut, shellfish"
          style={{ padding: "0.45rem", borderRadius: 8, border: "1px solid var(--border)" }}
        />
      </label>

      <label style={{ display: "grid", gap: "0.2rem", fontSize: "0.82rem" }}>
        Default Budget (₹)
        <input
          type="number"
          min={1}
          value={budget}
          onChange={(e) => setBudget(e.target.value)}
          placeholder="No limit"
          style={{ padding: "0.45rem", borderRadius: 8, border: "1px solid var(--border)" }}
        />
      </label>

      <button type="submit" className="btn btn-primary" disabled={saving}>
        {saving ? "Saving..." : "Save Preferences"}
      </button>

      {savedMsg && (
        <span style={{ fontSize: "0.8rem", color: "var(--success)", fontWeight: 600 }}>
          {savedMsg}
        </span>
      )}
    </form>
  );
}
