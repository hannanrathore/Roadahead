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
    ? 'text-[var(--ra-forest-text)]'
    : 'text-[var(--ra-ink-subtle)]';

  return (
    <section
      aria-labelledby="account-settings-heading"
      data-testid="account-settings-section"
      className="rounded-2xl border border-[var(--ra-border)] bg-[var(--ra-surface)] p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <UserRound className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0" aria-hidden="true" />
            <h2
              id="account-settings-heading"
              className="text-base font-semibold text-[var(--ra-ink)]"
            >
              Account
            </h2>
            <span aria-hidden="true" className="text-[var(--ra-ink-subtle)]">·</span>
            <span
              data-testid="account-status-badge"
              className={`inline-flex items-center gap-1 text-xs font-medium ${statusBadgeClass}`}
            >
              {isSignedIn && <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
              {isCheckingSession && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              <span>{statusBadgeLabel}</span>
            </span>
          </div>
          <p className="text-xs text-[var(--ra-ink-muted)] max-w-xl">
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
              className="min-h-[40px] px-3.5 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface-soft)] text-xs font-semibold text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] flex items-center gap-1.5 disabled:opacity-60 transition-colors"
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
              className="min-h-[40px] px-3.5 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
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
          className="p-3.5 rounded-xl bg-[var(--ra-sage)]/60 border border-[var(--ra-border-soft)] flex flex-wrap items-center justify-between gap-3"
        >
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-semibold text-[var(--ra-ink)] truncate">
              {user.displayName || 'Google Traveller'}
            </p>
            <p className="text-xs text-[var(--ra-ink-muted)] truncate">
              {user.email || 'Email not provided by Google'}
            </p>
          </div>
          <div className="flex flex-col items-start sm:items-end gap-0.5 text-[11px] font-medium">
            <span className="inline-flex items-center gap-1.5 text-[var(--ra-forest-text)]">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Authenticated via Google</span>
            </span>
            {profileStatus === 'syncing' && (
              <span
                data-testid="profile-sync-loading"
                className="inline-flex items-center gap-1.5 text-[var(--ra-ink-muted)]"
              >
                <Loader2 className="w-3 h-3 animate-spin shrink-0" aria-hidden="true" />
                <span>Syncing cloud profile...</span>
              </span>
            )}
            {profileStatus === 'synced' && (
              <span
                data-testid="profile-sync-success"
                className="inline-flex items-center gap-1.5 text-[var(--ra-forest-text)]"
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
          className="p-3 rounded-xl bg-[var(--ra-amber-soft)] border border-[var(--ra-amber)]/35 flex flex-wrap items-start justify-between gap-2 text-xs text-[var(--ra-ink)]"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[var(--ra-amber)]" aria-hidden="true" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold">Cloud profile sync unavailable</p>
              <p className="break-words text-[var(--ra-ink-muted)]">{profileError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void retryProfileSync()}
            data-testid="profile-sync-retry-btn"
            className="min-h-[34px] px-3 rounded-lg border border-[var(--ra-amber)]/40 bg-[var(--ra-surface)] text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] font-semibold flex items-center gap-1.5 shrink-0"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {isDisabled && disabledReason && (
        <div
          data-testid="account-disabled-notice"
          className="p-3 rounded-xl bg-[var(--ra-sage)]/60 border border-[var(--ra-border-soft)] text-xs text-[var(--ra-ink-muted)] leading-relaxed"
        >
          <p className="font-semibold text-[var(--ra-ink)]">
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
            className="w-6 h-6 rounded-lg flex items-center justify-center text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/40 shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <p className="text-[11px] text-[var(--ra-ink-subtle)]">
        When signed in, only your basic profile (name, email, photo URL, and timestamps) is stored
        privately in Cloud Firestore. Saved stops, routes, settings, and offline regional packs stay
        stored locally on this device.
      </p>
    </section>
  );
}

