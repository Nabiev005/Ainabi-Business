import { createContext, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Business, Session } from "../types";
import * as authService from "../services/auth.service";
import { AUTH_LOGOUT_EVENT, tokenStore } from "../services/tokenStore";
import { isNetworkError } from "../utils/offline";

/**
 * The last session (who is signed in, the business and its settings — no
 * token) so the till still opens with no internet. Tokens stay in memory and
 * in the httpOnly cookie; once online, the next request refreshes them.
 */
const SESSION_CACHE_KEY = "ainabi_session_cache";

function rememberSession(session: Session | null) {
  try {
    if (session) localStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_CACHE_KEY);
  } catch {
    /* storage blocked: offline start just won't work */
  }
}

function cachedSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

interface AuthContextValue {
  session: Session | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<void>;
  register: (payload: authService.RegisterPayload) => Promise<void>;
  logout: () => Promise<void>;
  /** Sets a new password; the server signs out every other session. */
  changePassword: (payload: { currentPassword?: string; newPassword: string }) => Promise<void>;
  /** Patches session.business in place — e.g. right after Settings saves an
   * update, so other pages (POS's QR payment screen) see it without
   * waiting for the next token refresh. */
  updateSessionBusiness: (business: Business) => void;
  /** Re-reads the session from the server. */
  reloadSession: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<Session | null>(null);
  const setSession = useCallback((next: Session | null | ((prev: Session | null) => Session | null)) => {
    setSessionState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      rememberSession(value);
      return value;
    });
  }, []);
  const [isLoading, setIsLoading] = useState(true);
  const bootstrapped = useRef(false);

  const clearSession = useCallback(() => {
    tokenStore.clear();
    setSession(null);
  }, []);

  useEffect(() => {
    // No token lives in localStorage, so every page load starts by asking
    // the httpOnly refresh cookie (if any) for a fresh access token.
    // Guarded against React StrictMode's double-invoke in dev, which would
    // otherwise fire two concurrent /refresh calls for the same cookie.
    if (bootstrapped.current) return;
    bootstrapped.current = true;

    async function bootstrap() {
      try {
        const result = await authService.refresh();
        tokenStore.setAccessToken(result.accessToken);
        setSession(result.session);
      } catch (error) {
        // No internet: open with the last session; it refreshes once online.
        const cached = isNetworkError(error) ? cachedSession() : null;
        if (cached) setSessionState(cached);
        else clearSession();
      } finally {
        setIsLoading(false);
      }
    }
    bootstrap();

    window.addEventListener(AUTH_LOGOUT_EVENT, clearSession);
    return () => window.removeEventListener(AUTH_LOGOUT_EVENT, clearSession);
  }, [clearSession]);

  const login = useCallback(async (email: string, password: string) => {
    const result = await authService.login({ email, password });
    tokenStore.setAccessToken(result.accessToken);
    setSession(result.session);
  }, []);

  const loginWithGoogle = useCallback(async (idToken: string) => {
    const result = await authService.loginWithGoogle(idToken);
    tokenStore.setAccessToken(result.accessToken);
    setSession(result.session);
  }, []);

  const register = useCallback(async (payload: authService.RegisterPayload) => {
    const result = await authService.register(payload);
    tokenStore.setAccessToken(result.accessToken);
    setSession(result.session);
  }, []);

  const changePassword = useCallback(async (payload: { currentPassword?: string; newPassword: string }) => {
    const result = await authService.changePassword(payload);
    tokenStore.setAccessToken(result.accessToken);
    setSession(result.session);
  }, []);

  const logout = useCallback(async () => {
    clearSession();
    authService.logout().catch(() => undefined);
  }, [clearSession]);

  const updateSessionBusiness = useCallback((business: Business) => {
    setSession((prev) => (prev ? { ...prev, business } : prev));
  }, []);

  /** Re-reads the session (e.g. after the email was confirmed). No-op when signed out. */
  const reloadSession = useCallback(async () => {
    if (!tokenStore.getAccessToken()) return;
    setSession(await authService.fetchSession());
  }, []);

  const value = useMemo(
    () => ({ session, isLoading, login, loginWithGoogle, register, logout, changePassword, updateSessionBusiness, reloadSession }),
    [session, isLoading, login, loginWithGoogle, register, logout, changePassword, updateSessionBusiness, reloadSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
