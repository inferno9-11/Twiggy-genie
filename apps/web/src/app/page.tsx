"use client";

import { useState } from "react";
import { AuthScreen } from "@/components/AuthScreen";
import { GenieWorkspace } from "@/components/GenieWorkspace";
import type { UserProfile } from "@/types/genie";

export default function HomePage() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);

  if (!token || !user) {
    return (
      <AuthScreen
        onAuthenticated={(newToken, newUser) => {
          setToken(newToken);
          setUser(newUser);
        }}
      />
    );
  }

  return (
    <GenieWorkspace
      token={token}
      user={user}
      onUserUpdated={setUser}
      onLogout={() => {
        setToken(null);
        setUser(null);
      }}
    />
  );
}
