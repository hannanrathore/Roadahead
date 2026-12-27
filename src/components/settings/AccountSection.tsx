import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  UserRound,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

export function AccountSection() {
  const {
    status,
    user,
    profileStatus,
    profileError,
    disabledReason,
    isActionPending,
    error,
    signInWithGoogle,
    signOut,
    retryProfileSync,
    clearError,
  } = useAuth();

  const isSignedIn = status === 'signed_in' && Boolean(user);
  const isCheckingSession = status === 'loading';
  const isDisabled = status === 'disabled';

  const statusBadgeLabel = isSignedIn
    ? 'Signed in'
    : isCheckingSession
    ? 'Checking session'
    : 'Guest mode';

  const statusBadgeClass = isSignedIn
    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70'
    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';

  return (
    <section
      aria-labelledby="account-settings-heading"
      data-testid="account-settings-section"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <UserRound className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <h2
              id="account-settings-heading"
              className="text-sm font-bold text-slate-900 dark:text-slate-100"
            >
              Account
            </h2>
            <span
              data-testid="account-status-badge"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${statusBadgeClass}`}
            >
              {isSignedIn && <CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
              {isCheckingSession && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />}
              <span>{statusBadgeLabel}</span>
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl">
            Signing in is optional. Explore, maps, route planning, offline regional packs, saved
            stops, and GPS tracking work completely in guest mode.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isSignedIn ? (
            <button
              type="button"
              onClick={() => void signOut()}
              disabled={isActionPending}
              data-testid="google-sign-out-btn"
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 disabled:opacity-60"
            >
              {isActionPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{isActionPending ? 'Signing out...' : 'Sign out'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              disabled={isDisabled || isCheckingSession || isActionPending}
              data-testid="google-sign-in-btn"
              className="min-h-[40px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {isActionPending || isCheckingSession ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {isActionPending
                  ? 'Signing in...'
                  : isCheckingSession
                  ? 'Loading...'
                  : 'Sign in with Google'}
              </span>
            </button>
          )}
        </div>
      </div>

      {isSignedIn && user && (
        <div
          data-testid="account-user-details"
          className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {user.displayName || 'Google Traveller'}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
              {user.email || 'Email not provided by Google'}
            </p>
          </div>
          <div className="flex flex-col items-start sm:items-end gap-0.5 text-[11px] font-medium">
            <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Authenticated via Google</span>
            </span>
            {profileStatus === 'syncing' && (
              <span
                data-testid="profile-sync-loading"
                className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400"
              >
                <Loader2 className="w-3 h-3 animate-spin shrink-0" aria-hidden="true" />
                <span>Syncing cloud profile...</span>
              </span>
            )}
            {profileStatus === 'synced' && (
              <span
                data-testid="profile-sync-success"
                className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400"
              >
                <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>Cloud profile synced</span>
              </span>
            )}
          </div>
        </div>
      )}

      {isSignedIn && profileStatus === 'error' && profileError && (
        <div
          role="status"
          data-testid="profile-sync-error"
          className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 flex flex-wrap items-start justify-between gap-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold">Cloud profile sync unavailable</p>
              <p className="break-words">{profileError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void retryProfileSync()}
            data-testid="profile-sync-retry-btn"
            className="min-h-[34px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-amber-900/40 font-semibold flex items-center gap-1.5 shrink-0"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {isDisabled && disabledReason && (
        <div
          data-testid="account-disabled-notice"
          className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 text-xs text-slate-600 dark:text-slate-300 leading-relaxed"
        >
          <p className="font-semibold text-slate-800 dark:text-slate-200">
            Guest mode active (Google sign-in not configured in this build)
          </p>
          <p className="mt-0.5">{disabledReason}</p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-testid="account-auth-error"
          className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 flex items-start justify-between gap-2 text-xs text-rose-800 dark:text-rose-200"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="break-words">{error}</span>
          </div>
          <button
            type="button"
            onClick={clearError}
            aria-label="Dismiss account error"
            className="w-6 h-6 rounded-lg flex items-center justify-center text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/40 shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        When signed in, only your basic profile (name, email, photo URL, and timestamps) is stored
        privately in Cloud Firestore. Saved stops, routes, settings, and offline regional packs stay
        stored locally on this device.
      </p>
    </section>
  );
}

