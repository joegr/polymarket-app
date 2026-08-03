"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { PublicUser } from "@/lib/types";

interface Ctx {
  users: PublicUser[];
  current: PublicUser | null;
  balance: number;
  setCurrentId: (id: string) => void;
  refresh: () => Promise<void>;
  // Identity header attached to every mutating request. A real deployment
  // replaces this with a session cookie or bearer token; the server treats it
  // as the single place an actor is asserted (see lib/auth.ts).
  actorHeaders: () => Record<string, string>;
}

const UserContext = createContext<Ctx>({
  users: [],
  current: null,
  balance: 0,
  setCurrentId: () => {},
  refresh: async () => {},
  actorHeaders: () => ({}),
});

export function UserProvider({ children }: { children: React.ReactNode }) {
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [currentId, setCurrentIdState] = useState<string>("u_demo");
  const [balance, setBalance] = useState(0);

  const loadUsers = useCallback(async () => {
    const res = await fetch("/api/users", { cache: "no-store" });
    if (res.ok) setUsers(await res.json());
  }, []);

  // The public user list deliberately omits balances, so the wallet figure for
  // the *current* identity comes from the per-user endpoint instead.
  const loadBalance = useCallback(async (id: string) => {
    const res = await fetch(`/api/me?userId=${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!res.ok) return setBalance(0);
    const data = await res.json();
    setBalance(data?.summary?.balance ?? 0);
  }, []);

  const refresh = useCallback(async () => {
    await Promise.all([loadUsers(), loadBalance(currentId)]);
  }, [loadUsers, loadBalance, currentId]);

  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem("predixion_user") : null;
    if (saved) setCurrentIdState(saved);
    loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    loadBalance(currentId);
  }, [currentId, loadBalance]);

  const setCurrentId = useCallback((id: string) => {
    setCurrentIdState(id);
    if (typeof window !== "undefined") localStorage.setItem("predixion_user", id);
  }, []);

  const current = users.find((u) => u.id === currentId) || null;

  const value = useMemo<Ctx>(
    () => ({
      users,
      current,
      balance,
      setCurrentId,
      refresh,
      actorHeaders: (): Record<string, string> =>
        current ? { "x-predixion-actor": current.id } : {},
    }),
    [users, current, balance, setCurrentId, refresh]
  );

  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
}

export const useUser = () => useContext(UserContext);
