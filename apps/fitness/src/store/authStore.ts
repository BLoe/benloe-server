import { create } from 'zustand';
import { api } from '../services/api';
import type { User } from '../services/api';

interface AuthState {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  error: string | null;
  checkAuth: () => Promise<void>;
  logout: () => Promise<void>;
}

const AUTH_URL = 'https://auth.benloe.com';

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isLoading: true,
  isAuthenticated: false,
  error: null,

  checkAuth: async () => {
    try {
      set({ isLoading: true, error: null });
      const { user } = await api.auth.me();
      set({ user, isAuthenticated: true, isLoading: false });
    } catch (error) {
      set({ user: null, isAuthenticated: false, isLoading: false });
      // Redirect to auth
      const returnUrl = encodeURIComponent(window.location.href);
      window.location.href = `${AUTH_URL}?redirect=${returnUrl}`;
    }
  },

  // artanis has no GET /logout page: the session ends with a credentialed
  // POST to its API, then the browser goes to the sign-in page.
  logout: async () => {
    try {
      await fetch(`${AUTH_URL}/api/auth/logout`, { method: 'POST', credentials: 'include' });
    } catch {
      // Still leave: the sign-in page shows whether a session survived.
    }
    set({ user: null, isAuthenticated: false });
    window.location.href = `${AUTH_URL}/?redirect=${encodeURIComponent(window.location.origin)}`;
  },
}));
