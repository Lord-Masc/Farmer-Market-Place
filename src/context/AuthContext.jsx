import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../services/supabase';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  // Guards against an older profile fetch resolving after a newer auth
  // change (logout/login) and overwriting the current profile.
  const profileRequest = useRef(0);

  // Fetch full profile from DB whenever user changes. Callers await it
  // before clearing loading, so role based UI never renders with a stale
  // null profile (farmer briefly linked to the buyer dashboard).
  const fetchProfile = useCallback(async (userId) => {
    const request = ++profileRequest.current;
    if (!userId) { setProfile(null); return; }
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();
    if (request !== profileRequest.current) return;
    if (error) console.error('Error fetching profile:', error.message);
    setProfile(data || null);
  }, []);

  useEffect(() => {
    let active = true;

    const applySession = async (nextSession) => {
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      await fetchProfile(nextSession?.user?.id);
      if (active) setLoading(false);
    };

    // Get active session on mount
    supabase.auth.getSession()
      .then(({ data: { session: initialSession }, error }) => {
        if (error) console.error('Error getting session:', error.message);
        return applySession(initialSession);
      })
      .catch((error) => {
        console.error('Error getting session:', error.message);
        if (active) setLoading(false);
      });

    // Listen for auth state changes (login/logout)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      applySession(nextSession);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [fetchProfile]);

  const value = useMemo(() => ({
    session,
    user,
    profile,
    loading,
    signOut: () => supabase.auth.signOut(),
  }), [session, user, profile, loading]);

  return (
    <AuthContext.Provider value={value}>
      {!loading && children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  return useContext(AuthContext);
};
