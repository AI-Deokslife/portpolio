import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, type Me } from "./api";

interface AuthState {
  me: Me | null;
  schoolYear: number | null;
  multiClass: boolean;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [schoolYear, setSchoolYear] = useState<number | null>(null);
  const [multiClass, setMultiClass] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const r = await api.get<{ user: Me | null; schoolYear: number; multiClass: boolean }>("/api/auth/me");
      setMe(r.user);
      setSchoolYear(r.schoolYear);
      setMultiClass(r.multiClass);
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await api.post("/api/auth/logout").catch(() => {});
    setMe(null);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return <AuthContext.Provider value={{ me, schoolYear, multiClass, loading, refresh, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("AuthProvider가 필요합니다");
  return ctx;
}

export const isStaffRole = (me: Me | null) => me?.role === "teacher" || me?.role === "admin";
