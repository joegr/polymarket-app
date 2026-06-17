"use client";
import { createContext, useContext, useEffect, useState } from "react";
import type { User } from "@/lib/types";

interface Ctx {
  users: User[];
  current: User | null;
  setCurrentId: (id: string) => void;
  refresh: () => Promise<void>;
}

const UserContext = createContext<Ctx>({
  users: [],
  current: null,
  setCurrentId: () => {},
  refresh: async () => {},
});

export function UserProvider({ children }: { children: React.ReactNode }) {
  const [users, setUsers] = useState<User[]>([]);
  const [currentId, setCurrentIdState] = useState<string>("u_demo");

  const refresh = async () => {
    const res = await fetch("/api/users", { cache: "no-store" });
    const data = await res.json();
    setUsers(data);
  };

  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem("predixion_user") : null;
    if (saved) setCurrentIdState(saved);
    refresh();
  }, []);

  const setCurrentId = (id: string) => {
    setCurrentIdState(id);
    if (typeof window !== "undefined") localStorage.setItem("predixion_user", id);
  };

  const current = users.find((u) => u.id === currentId) || null;

  return (
    <UserContext.Provider value={{ users, current, setCurrentId, refresh }}>
      {children}
    </UserContext.Provider>
  );
}

export const useUser = () => useContext(UserContext);
