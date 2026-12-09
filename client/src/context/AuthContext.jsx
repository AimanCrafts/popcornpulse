import { createContext, useCallback, useContext, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const { data: user, isLoading } = useQuery({
    queryKey: ['me'],
    queryFn: async () => (await api.get('/auth/me')).data.user,
    staleTime: 60_000,
  });

  const setUser = useCallback(
    (u) => {
      // Anything cached for the previous identity (bookings, watchlist flags…) must be refetched.
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      queryClient.setQueryData(['me'], u);
    },
    [queryClient],
  );

  const login = useCallback(
    async (email, password) => {
      const res = await api.post('/auth/login', { email, password });
      setUser(res.data.user);
      return res.data.user;
    },
    [setUser],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      setUser(null);
    }
  }, [setUser]);

  const value = useMemo(
    () => ({
      user: user ?? null,
      isLoading,
      isStaff: user?.role === 'staff' || user?.role === 'admin',
      isAdmin: user?.role === 'admin',
      login,
      logout,
      setUser,
      refresh: () => queryClient.invalidateQueries({ queryKey: ['me'] }),
    }),
    [user, isLoading, login, logout, setUser, queryClient],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
