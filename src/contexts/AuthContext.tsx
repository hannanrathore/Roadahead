import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  getAuthAvailability,
  mapAuthError,
  signInWithGooglePopup,
  signOutCurrentUser,
  subscribeToAuthState,
  type AuthUser,
} from '../services/firebase/authService';
import {
  syncSignedInUserProfile,
  type UserProfile,
} from '../services/community/userProfileService';

export type AuthStatus = 'disabled' | 'loading' | 'signed_out' | 'signed_in';
export type ProfileSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  profile: UserProfile | null;
  profileStatus: ProfileSyncStatus;
  profileError: string | null;
  isConfigured: boolean;
  disabledReason: string | null;
  isActionPending: boolean;
  error: string | null;
  signInWithGoogle: () => Promise<boolean>;
  signOut: () => Promise<void>;
  retryProfileSync: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: ReactNode;
}

/**
 * Non-blocking, guest-first authentication provider.
 * Always renders children immediately — guest access never waits for Firebase.
 * Firestore profile failures never sign the user out or block local features.
 */
export function AuthProvider({ children }: AuthProviderProps) {
  const initialAvailability = useMemo(() => getAuthAvailability(), []);

  const [status, setStatus] = useState<AuthStatus>(() =>
    initialAvailability.available ? 'loading' : 'disabled'
  );
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileStatus, setProfileStatus] = useState<ProfileSyncStatus>('idle');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [isActionPending, setIsActionPending] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const profileSyncSeqRef = useRef(0);
  const lastSyncedUidRef = useRef<string | null>(null);

  const resetProfileState = useCallback(() => {
    profileSyncSeqRef.current += 1;
    lastSyncedUidRef.current = null;
    setProfile(null);
    setProfileStatus('idle');
    setProfileError(null);
  }, []);

  const runProfileSync = useCallback(async (targetUser: AuthUser, force = false) => {
    if (!force && lastSyncedUidRef.current === targetUser.uid) {
      return;
    }

    lastSyncedUidRef.current = targetUser.uid;
    const seq = ++profileSyncSeqRef.current;
    setProfileStatus('syncing');
    setProfileError(null);

    const outcome = await syncSignedInUserProfile(targetUser);
    if (seq !== profileSyncSeqRef.current) {
      return;
    }

    if (outcome.ok && outcome.profile) {
      setProfile(outcome.profile);
      setProfileStatus('synced');
      setProfileError(null);
    } else {
      setProfile(null);
      setProfileStatus('error');
      setProfileError(
        outcome.errorMessage ??
          'Unable to sync your cloud profile right now. You remain signed in and local features stay active.'
      );
    }
  }, []);

  useEffect(() => {
    if (!initialAvailability.available) {
      return;
    }

    const unsubscribe = subscribeToAuthState(
      (nextUser) => {
        setUser(nextUser);
        setStatus(nextUser ? 'signed_in' : 'signed_out');
        if (nextUser) {
          void runProfileSync(nextUser);
        } else {
          resetProfileState();
        }
      },
      (authError) => {
        setUser(null);
        setStatus('signed_out');
        resetProfileState();
        setError(authError.message);
      }
    );

    return unsubscribe;
  }, [initialAvailability.available, resetProfileState, runProfileSync]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const retryProfileSync = useCallback(async (): Promise<void> => {
    if (!user) {
      return;
    }
    await runProfileSync(user, true);
  }, [runProfileSync, user]);

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    if (!initialAvailability.available) {
      setError(
        initialAvailability.reason ??
          'Google sign-in is not configured in this build. Guest access remains active.'
      );
      return false;
    }

    setError(null);
    setIsActionPending(true);
    try {
      const signedInUser = await signInWithGooglePopup();
      setUser(signedInUser);
      setStatus('signed_in');
      // Run asynchronously without delaying sign-in completion or signing out on failure.
      void runProfileSync(signedInUser, true);
      return true;
    } catch (err) {
      const mapped = mapAuthError(err);
      if (!mapped.cancelled) {
        setError(mapped.message);
      }
      return false;
    } finally {
      setIsActionPending(false);
    }
  }, [initialAvailability.available, initialAvailability.reason, runProfileSync]);

  const signOut = useCallback(async (): Promise<void> => {
    if (!initialAvailability.available) {
      setUser(null);
      resetProfileState();
      setStatus('disabled');
      return;
    }

    setError(null);
    setIsActionPending(true);
    try {
      await signOutCurrentUser();
      setUser(null);
      resetProfileState();
      setStatus('signed_out');
    } catch (err) {
      const mapped = mapAuthError(err);
      setError(mapped.message);
    } finally {
      setIsActionPending(false);
    }
  }, [initialAvailability.available, resetProfileState]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      profile,
      profileStatus,
      profileError,
      isConfigured: initialAvailability.available,
      disabledReason: initialAvailability.reason,
      isActionPending,
      error,
      signInWithGoogle,
      signOut,
      retryProfileSync,
      clearError,
    }),
    [
      status,
      user,
      profile,
      profileStatus,
      profileError,
      initialAvailability.available,
      initialAvailability.reason,
      isActionPending,
      error,
      signInWithGoogle,
      signOut,
      retryProfileSync,
      clearError,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}

