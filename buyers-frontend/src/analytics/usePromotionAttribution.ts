import { useCallback, useEffect, useRef, useState } from "react";
import {
  getAccessTokenClaims,
  isSupportSession,
  SUPPORT_SESSION_CHANGED,
} from "@alphatrade/shared/auth";
import type { User } from "@alphatrade/shared";
import {
  deletePromotionObservation,
  getPromotionConsent,
  isPromotionConsent,
  isPromotionConsentRead,
  isPromotionConsentEpoch,
  isPromotionIntent,
  isPromotionObservationIntent,
  preparePromotionConsent,
  preparePromotionObservation,
  recordPromotionObservation,
  setPromotionConsent,
  type PromotionConsent,
  type PromotionConsentRead,
} from "@/api/promotionAttribution";
import {
  clearPromotionAttempt,
  clearPromotionAttempts,
  getPromotionAttempt,
  getPendingPromotion,
  promotionAgeMs,
  promotionIntentExpired,
  promotionWindowMs,
  refreshPromotionAttempt,
  setPendingPromotion,
  subscribePendingPromotion,
} from "./promotionLink";

function principal(): string | null {
  if (isSupportSession()) return null;
  const claims = getAccessTokenClaims();
  return typeof claims.sub === "string" &&
    claims.sub &&
    typeof claims.session_id === "string" &&
    claims.session_id
    ? JSON.stringify([claims.sub, claims.session_id])
    : null;
}

function isConflict(cause: unknown): boolean {
  return (
    cause instanceof ExpiredPromotionProof ||
    Boolean(cause && typeof cause === "object" && "status" in cause && cause.status === 409)
  );
}

class ExpiredPromotionProof extends Error {}

type ConsentSnapshot = {
  read: PromotionConsentRead;
  expiresAt: number;
  monotonicDeadline?: number;
};

function monotonicNow(): number | undefined {
  const value = typeof performance === "undefined" ? undefined : performance.now();
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function snapshotExpired(snapshot: ConsentSnapshot): boolean {
  const now = monotonicNow();
  return (
    Date.now() >= snapshot.expiresAt ||
    (now !== undefined &&
      snapshot.monotonicDeadline !== undefined &&
      now >= snapshot.monotonicDeadline)
  );
}

function sameConsentState(left: PromotionConsent, right: PromotionConsent): boolean {
  return (
    left.consented === right.consented &&
    left.consent_epoch?.toLowerCase() === right.consent_epoch?.toLowerCase() &&
    left.withdrawal_version?.toLowerCase() === right.withdrawal_version?.toLowerCase()
  );
}

async function readConsentSnapshot(signal?: AbortSignal): Promise<ConsentSnapshot> {
  const startedAt = Date.now();
  const startedMonotonic = monotonicNow();
  const read = await getPromotionConsent(signal);
  if (!isPromotionConsentRead(read)) throw new Error("INVALID_CONSENT_RESPONSE");
  const lifetime = read.state_proof_expires_in * 1000;
  const snapshot = {
    read,
    expiresAt: startedAt + lifetime,
    monotonicDeadline: startedMonotonic === undefined ? undefined : startedMonotonic + lifetime,
  };
  if (snapshotExpired(snapshot)) throw new ExpiredPromotionProof();
  return snapshot;
}

export function usePromotionAttribution(user: User | null, authReady = true) {
  const [pending, setPending] = useState(getPendingPromotion);
  const pendingRef = useRef(pending);
  const [checked, setChecked] = useState(() => Boolean(getPendingPromotion()?.attempt));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [choiceConflict, setChoiceConflict] = useState(false);
  const [consentState, setConsentState] = useState<PromotionConsent | null>(null);
  const [confirmedWithdrawalVersion, setConfirmedWithdrawalVersion] = useState<string | null>(null);
  const consented = consentState?.consented ?? null;
  const withdrawalConfirmed =
    consented === false &&
    confirmedWithdrawalVersion !== null &&
    consentState?.withdrawal_version?.toLowerCase() === confirmedWithdrawalVersion;
  const [consentError, setConsentError] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const identity =
    user?.role === "buyer" &&
    ["active", "profile_required", "pending", "pending_approval", "email_unverified"].includes(
      user.status,
    )
      ? principal()
      : null;
  const previousIdentity = useRef<string | null>(null);
  const identityChanged =
    previousIdentity.current !== null && previousIdentity.current !== identity;
  const identityRef = useRef(identity);
  const consentReadVersion = useRef(0);
  const consentSnapshot = useRef<ConsentSnapshot | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  identityRef.current = identity;
  const attempted = Boolean(pending?.attempt);
  const needsWithdrawal = Boolean(pending?.attempt?.needsWithdrawal);
  const cleanupStarted = Boolean(pending?.attempt?.cleanupStarted);
  const grantUncertain = Boolean(pending?.attempt?.grantUncertain);
  const conflict = choiceConflict || Boolean(pending?.attempt?.conflict);

  const refreshConsent = useCallback(() => {
    consentSnapshot.current = null;
    consentReadVersion.current += 1;
    setConfirmedWithdrawalVersion(null);
    setConsentState(null);
    setReadAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    mounted.current = true;
    const syncPending = () => {
      const current = getPendingPromotion();
      if (current !== pendingRef.current && !current?.attempt) {
        setChecked(false);
        setError(false);
        setChoiceConflict(false);
      }
      pendingRef.current = current;
      setPending(current);
    };
    const unsubscribe = subscribePendingPromotion(syncPending);
    syncPending();
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, []);

  const clearPending = useCallback(() => {
    const attempt = getPendingPromotion()?.attempt;
    if (attempt) clearPromotionAttempt(attempt);
    setPendingPromotion(null);
    setChecked(false);
    setError(false);
    setChoiceConflict(false);
  }, []);

  useEffect(() => {
    const previous = previousIdentity.current;
    const current = getPendingPromotion();
    if (
      (previous && previous !== identity) ||
      isSupportSession() ||
      (authReady && !identity) ||
      (current?.attempt && current.attempt.owner !== identity)
    ) {
      // Never carry a recovery token across an account, session or support boundary.
      clearPromotionAttempts();
      if (current?.attempt || previous || isSupportSession()) setPendingPromotion(null);
      setChecked(false);
      setError(false);
      setConfirmedWithdrawalVersion(null);
    }
    previousIdentity.current = identity;
    const remembered = identity ? getPromotionAttempt(identity) : null;
    if (remembered && getPendingPromotion()?.attempt !== remembered.attempt) {
      setPendingPromotion(remembered);
      setChecked(true);
    }
  }, [identity, authReady]);

  useEffect(() => {
    const onSupport = () => {
      clearPromotionAttempts();
      setPendingPromotion(null);
      setChecked(false);
      setError(false);
      setConfirmedWithdrawalVersion(null);
    };
    window.addEventListener(SUPPORT_SESSION_CHANGED, onSupport);
    return () => window.removeEventListener(SUPPORT_SESSION_CHANGED, onSupport);
  }, []);

  useEffect(() => {
    setConsentState(null);
    consentSnapshot.current = null;
    setConsentError(false);
    if (!identity) return;
    const controller = new AbortController();
    const version = ++consentReadVersion.current;
    const isCurrentRead = () =>
      !controller.signal.aborted &&
      version === consentReadVersion.current &&
      identityRef.current === identity &&
      principal() === identity;
    void readConsentSnapshot(controller.signal)
      .then((snapshot) => {
        if (isCurrentRead()) {
          const result = snapshot.read;
          const current = getPendingPromotion();
          const attempt = current?.attempt;
          if (
            attempt?.owner === identity &&
            attempt.consentConfirmed &&
            isPromotionConsentEpoch(attempt.consentEpoch) &&
            (!result.consented ||
              result.consent_epoch?.toLowerCase() !== attempt.consentEpoch?.toLowerCase())
          ) {
            clearPromotionAttempt(attempt);
            setPendingPromotion(null);
            setChecked(false);
            setError(false);
          }
          if (snapshotExpired(snapshot)) throw new ExpiredPromotionProof();
          const displayed = {
            ...result,
            consent_epoch: result.consent_epoch?.toLowerCase() ?? null,
            withdrawal_version: result.withdrawal_version?.toLowerCase() ?? null,
          };
          consentSnapshot.current = { ...snapshot, read: displayed };
          setConsentState(displayed);
        }
      })
      .catch(() => {
        if (
          !controller.signal.aborted &&
          version === consentReadVersion.current &&
          identityRef.current === identity
        )
          setConsentError(true);
      });
    return () => controller.abort();
  }, [identity, readAttempt]);

  useEffect(() => {
    if (!identity) return;
    const refresh = () => {
      const attempt = getPendingPromotion()?.attempt;
      if (attempt?.intentToken && promotionIntentExpired(attempt)) {
        attempt.intentToken = undefined;
        attempt.conflict = true;
        refreshPromotionAttempt(attempt);
      }
      refreshConsent();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel("atc:buyer:promotion-consent-changed");
        channel.onmessage = refresh;
        channelRef.current = channel;
      }
    } catch {
      // Focus and visibility still provide a best-effort refresh.
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
      if (channelRef.current === channel) channelRef.current = null;
      channel?.close();
    };
  }, [identity, refreshConsent]);

  useEffect(() => {
    const attempt = pending?.attempt;
    if (!attempt?.intentToken || !attempt.intentExpiresAt) return;
    const expire = () => {
      if (promotionIntentExpired(attempt)) {
        attempt.intentToken = undefined;
        attempt.conflict = true;
        refreshPromotionAttempt(attempt);
        refreshConsent();
      }
    };
    expire();
    const timer = window.setTimeout(expire, Math.max(0, attempt.intentExpiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [pending, refreshConsent]);

  const stillCurrent = (expected: string) =>
    mounted.current && identityRef.current === expected && principal() === expected;

  async function confirm(): Promise<boolean> {
    let current = getPendingPromotion();
    if (
      !identity ||
      previousIdentity.current !== identity ||
      !checked ||
      consentState === null ||
      inFlight.current ||
      current?.attempt?.inFlight ||
      current?.attempt?.cleanupStarted ||
      current?.attempt?.grantUncertain ||
      current?.attempt?.conflict ||
      choiceConflict ||
      (current?.attempt && current.attempt.owner !== identity) ||
      !stillCurrent(identity)
    )
      return false;
    if (!current) {
      setPending(null);
      setError(true);
      return false;
    }
    if (current.attempt?.intentToken && promotionIntentExpired(current.attempt)) {
      current.attempt.intentToken = undefined;
      current.attempt.conflict = true;
      refreshPromotionAttempt(current.attempt);
      setChoiceConflict(true);
      setError(true);
      refreshConsent();
      return false;
    }
    const displayedSnapshot = consentSnapshot.current;
    if (
      !displayedSnapshot ||
      displayedSnapshot.read !== consentState ||
      snapshotExpired(displayedSnapshot)
    ) {
      if (current.attempt) {
        current.attempt.conflict = true;
        refreshPromotionAttempt(current.attempt);
      }
      setChoiceConflict(true);
      setError(true);
      refreshConsent();
      return false;
    }
    if (promotionAgeMs(current) >= promotionWindowMs) {
      if (current.attempt) {
        current.attempt.intentToken = undefined;
        current.attempt.conflict = true;
        refreshPromotionAttempt(current.attempt);
      }
      setChoiceConflict(true);
      setError(true);
      refreshConsent();
      return false;
    }
    const attempt = current.attempt ?? {
      owner: identity,
      needsWithdrawal: false,
      consentConfirmed: consentState.consented,
      consentEpoch: consentState.consent_epoch,
      grantUncertain: false,
      inFlight: false,
      cleanupStarted: false,
    };
    if (
      attempt.consentConfirmed &&
      (!isPromotionConsentEpoch(attempt.consentEpoch) ||
        !consentState.consented ||
        consentState.consent_epoch?.toLowerCase() !== attempt.consentEpoch.toLowerCase())
    ) {
      setError(true);
      return false;
    }
    current = { ...current, attempt };
    attempt.inFlight = true;
    setPendingPromotion(current);
    inFlight.current = true;
    const operationVersion = ++consentReadVersion.current;
    setBusy(true);
    setError(false);
    setChoiceConflict(false);
    setConfirmedWithdrawalVersion(null);
    let grantConfirmed = false;
    try {
      if (!attempt.consentConfirmed) {
        let confirmed: PromotionConsent | null = null;
        let grantSent = false;
        try {
          if (!stillCurrent(identity) || getPendingPromotion()?.attempt !== attempt)
            throw new Error("CONSENT_SESSION_CHANGED");
          if (consentReadVersion.current !== operationVersion) throw new ExpiredPromotionProof();
          if (consentSnapshot.current !== displayedSnapshot || snapshotExpired(displayedSnapshot))
            throw new ExpiredPromotionProof();
          const preparedAt = Date.now();
          const preparedMonotonic = monotonicNow();
          const intent = await preparePromotionConsent(true, displayedSnapshot.read);
          if (
            isPromotionIntent(intent) &&
            (Date.now() >= preparedAt + intent.expires_in * 1000 ||
              (preparedMonotonic !== undefined &&
                (monotonicNow() ?? preparedMonotonic) >=
                  preparedMonotonic + intent.expires_in * 1000))
          )
            throw new ExpiredPromotionProof();
          if (
            !isPromotionIntent(intent) ||
            !stillCurrent(identity) ||
            getPendingPromotion()?.attempt !== attempt
          )
            throw new Error("CONSENT_INTENT_NOT_USABLE");
          if (promotionAgeMs(current) >= promotionWindowMs) throw new ExpiredPromotionProof();
          if (
            consentReadVersion.current !== operationVersion ||
            consentSnapshot.current !== displayedSnapshot ||
            snapshotExpired(displayedSnapshot)
          )
            throw new ExpiredPromotionProof();
          grantSent = true;
          attempt.needsWithdrawal = true;
          refreshPromotionAttempt(attempt);
          consentSnapshot.current = null;
          const consent = await setPromotionConsent(true, intent.intent_token);
          if (isPromotionConsent(consent) && consent.consented) confirmed = consent;
        } catch (cause) {
          if (isConflict(cause)) {
            attempt.conflict = true;
            attempt.needsWithdrawal = false;
          }
          throw cause;
        } finally {
          // A lost grant response cannot be reported as a completed withdrawal.
          attempt.grantUncertain = grantSent && confirmed === null && !attempt.conflict;
        }
        if (!confirmed) throw new Error("CONSENT_NOT_CONFIRMED");
        attempt.consentConfirmed = true;
        grantConfirmed = true;
        attempt.consentEpoch = confirmed.consent_epoch!.toLowerCase();
        refreshPromotionAttempt(attempt);
        if (!stillCurrent(identity) || getPendingPromotion()?.attempt !== attempt)
          throw new Error("CONSENT_SESSION_CHANGED");
        if (consentReadVersion.current !== operationVersion) {
          attempt.conflict = true;
          refreshPromotionAttempt(attempt);
          throw new ExpiredPromotionProof();
        }
        setConsentState({ ...confirmed, consent_epoch: attempt.consentEpoch });
        try {
          channelRef.current?.postMessage("changed");
        } catch {
          // The next focus or explicit read still checks the current consent state.
        }
      }
      if (!stillCurrent(identity) || getPendingPromotion()?.attempt !== attempt)
        throw new Error("CONSENT_SESSION_CHANGED");
      if (consentReadVersion.current !== operationVersion) throw new ExpiredPromotionProof();
      if (!isPromotionConsentEpoch(attempt.consentEpoch)) throw new Error("CONSENT_EPOCH_REQUIRED");
      const ageMs = promotionAgeMs(current);
      if (ageMs >= promotionWindowMs) throw new ExpiredPromotionProof();
      if (!current.observationId) {
        const startedAt = Date.now();
        const startedMonotonic = typeof performance === "undefined" ? undefined : performance.now();
        const intentAgeMs = promotionAgeMs(current);
        if (intentAgeMs >= promotionWindowMs) throw new ExpiredPromotionProof();
        const intent = await preparePromotionObservation(
          current.revisionId,
          intentAgeMs,
          attempt.consentEpoch,
        );
        if (
          !isPromotionObservationIntent(intent) ||
          !stillCurrent(identity) ||
          getPendingPromotion()?.attempt !== attempt
        )
          throw new Error("OBSERVATION_INTENT_NOT_USABLE");
        if (consentReadVersion.current !== operationVersion) throw new ExpiredPromotionProof();
        attempt.intentToken = intent.intent_token;
        attempt.intentExpiresAt = startedAt + intent.expires_in * 1000;
        attempt.intentDeadlineMonotonic =
          startedMonotonic === undefined ? undefined : startedMonotonic + intent.expires_in * 1000;
        attempt.intentAgeMs = intentAgeMs;
        current = { ...current, observationId: intent.observation_id };
        setPendingPromotion(current);
      }
      if (promotionIntentExpired(attempt)) {
        attempt.intentToken = undefined;
        attempt.conflict = true;
        refreshPromotionAttempt(attempt);
        throw new ExpiredPromotionProof();
      }
      const finalAgeMs = promotionAgeMs(current);
      if (finalAgeMs >= promotionWindowMs) throw new ExpiredPromotionProof();
      if (
        !Number.isSafeInteger(attempt.intentAgeMs) ||
        attempt.intentAgeMs! < 0 ||
        attempt.intentAgeMs! >= promotionWindowMs
      )
        throw new Error("OBSERVATION_AGE_REQUIRED");
      if (!stillCurrent(identity) || getPendingPromotion()?.attempt !== attempt)
        throw new Error("CONSENT_SESSION_CHANGED");
      if (consentReadVersion.current !== operationVersion || promotionIntentExpired(attempt))
        throw new ExpiredPromotionProof();
      if (promotionAgeMs(current) >= promotionWindowMs) throw new ExpiredPromotionProof();
      const result = await recordPromotionObservation(
        current.revisionId,
        current.observationId!,
        attempt.intentAgeMs!,
        attempt.consentEpoch,
        attempt.intentToken!,
      );
      if (
        !stillCurrent(identity) ||
        getPendingPromotion()?.attempt !== attempt ||
        result?.accepted !== true
      )
        throw new Error("OBSERVATION_NOT_ACCEPTED");
      clearPending();
      return true;
    } catch (cause) {
      const currentAttempt = stillCurrent(identity) && getPendingPromotion()?.attempt === attempt;
      if (isConflict(cause)) {
        attempt.conflict = true;
        refreshPromotionAttempt(attempt);
        if (currentAttempt) refreshConsent();
      } else if (attempt.grantUncertain && currentAttempt) {
        // A fresh read lets a later, explicit withdrawal fence the old grant.
        refreshConsent();
      }
      if (currentAttempt) setError(true);
      return false;
    } finally {
      inFlight.current = false;
      attempt.inFlight = false;
      refreshPromotionAttempt(attempt);
      if (
        grantConfirmed &&
        stillCurrent(identity) &&
        consentReadVersion.current === operationVersion
      )
        refreshConsent();
      if (mounted.current) setBusy(false);
    }
  }

  async function withdraw(): Promise<boolean> {
    if (
      !identity ||
      previousIdentity.current !== identity ||
      inFlight.current ||
      pending?.attempt?.inFlight ||
      !stillCurrent(identity)
    )
      return false;
    setConfirmedWithdrawalVersion(null);
    const pendingAtStart = getPendingPromotion();
    const attempt = pendingAtStart?.attempt;
    if (attempt && attempt.owner !== identity) return false;
    if (attempt?.intentToken && promotionIntentExpired(attempt)) {
      attempt.intentToken = undefined;
      attempt.conflict = true;
      refreshPromotionAttempt(attempt);
    }
    const visibleConsent = consentState;
    const displayedSnapshot = consentSnapshot.current;
    if (
      !visibleConsent ||
      !displayedSnapshot ||
      displayedSnapshot.read !== visibleConsent ||
      snapshotExpired(displayedSnapshot)
    ) {
      if (attempt) {
        attempt.conflict = true;
        refreshPromotionAttempt(attempt);
      }
      setChoiceConflict(true);
      setError(true);
      refreshConsent();
      return false;
    }
    if (attempt && pendingAtStart?.observationId) {
      attempt.cleanupStarted = true;
      refreshPromotionAttempt(attempt);
    }
    inFlight.current = true;
    if (attempt) {
      attempt.inFlight = true;
      refreshPromotionAttempt(attempt);
    }
    setBusy(true);
    setError(false);
    setChoiceConflict(false);
    const operationVersion = ++consentReadVersion.current;
    try {
      const snapshot = await readConsentSnapshot();
      const latest = snapshot.read;
      if (!stillCurrent(identity)) throw new Error("CONSENT_SESSION_CHANGED");
      if (
        consentReadVersion.current !== operationVersion ||
        consentSnapshot.current !== displayedSnapshot ||
        snapshotExpired(displayedSnapshot) ||
        !sameConsentState(latest, visibleConsent)
      )
        throw new ExpiredPromotionProof();
      if (
        attempt &&
        !attempt.grantUncertain &&
        (!isPromotionConsentEpoch(attempt.consentEpoch) ||
          !latest.consented ||
          latest.consent_epoch?.toLowerCase() !== attempt.consentEpoch.toLowerCase())
      )
        throw new ExpiredPromotionProof();
      const preparedAt = Date.now();
      const preparedMonotonic = monotonicNow();
      const intent = await preparePromotionConsent(false, snapshot.read);
      if (
        isPromotionIntent(intent) &&
        (Date.now() >= preparedAt + intent.expires_in * 1000 ||
          (preparedMonotonic !== undefined &&
            (monotonicNow() ?? preparedMonotonic) >= preparedMonotonic + intent.expires_in * 1000))
      )
        throw new ExpiredPromotionProof();
      if (!isPromotionIntent(intent) || !stillCurrent(identity))
        throw new Error("CONSENT_INTENT_NOT_USABLE");
      if (
        consentReadVersion.current !== operationVersion ||
        consentSnapshot.current !== displayedSnapshot ||
        snapshotExpired(displayedSnapshot)
      )
        throw new ExpiredPromotionProof();
      consentSnapshot.current = null;
      const result = await setPromotionConsent(false, intent.intent_token);
      if (
        !stillCurrent(identity) ||
        !isPromotionConsent(result) ||
        result.consented !== false ||
        !isPromotionConsentEpoch(result.withdrawal_version)
      )
        throw new Error("WITHDRAWAL_NOT_CONFIRMED");
      if (consentReadVersion.current !== operationVersion) throw new ExpiredPromotionProof();
      setConsentState(result);
      try {
        channelRef.current?.postMessage("changed");
      } catch {
        // The next focus or explicit read still checks the current consent state.
      }
      if (attempt) clearPromotionAttempt(attempt);
      if (
        getPendingPromotion() === pendingAtStart ||
        (attempt && getPendingPromotion()?.attempt === attempt)
      )
        clearPending();
      refreshConsent();
      setConfirmedWithdrawalVersion(result.withdrawal_version.toLowerCase());
      return true;
    } catch (cause) {
      if (isConflict(cause)) {
        if (stillCurrent(identity)) {
          setChoiceConflict(true);
          refreshConsent();
        }
      } else if (stillCurrent(identity) && !consentSnapshot.current) {
        refreshConsent();
      }
      if (stillCurrent(identity)) setError(true);
      return false;
    } finally {
      inFlight.current = false;
      if (attempt) {
        attempt.inFlight = false;
        refreshPromotionAttempt(attempt);
      }
      if (mounted.current) setBusy(false);
    }
  }

  async function dismiss(): Promise<boolean> {
    const current = getPendingPromotion();
    const attempt = current?.attempt;
    if (
      !identity ||
      previousIdentity.current !== identity ||
      inFlight.current ||
      attempt?.inFlight ||
      (attempt && attempt.owner !== identity) ||
      !stillCurrent(identity)
    )
      return false;
    if (attempt?.intentToken && promotionIntentExpired(attempt)) {
      attempt.intentToken = undefined;
      attempt.conflict = true;
      refreshPromotionAttempt(attempt);
    }
    if (attempt?.needsWithdrawal) return withdraw();
    if (attempt && current.observationId) {
      if (!isPromotionConsentEpoch(attempt.consentEpoch)) {
        setError(true);
        return false;
      }
      // A lost delete response may mean removal succeeded; never re-post this UUID.
      attempt.cleanupStarted = true;
      attempt.inFlight = true;
      inFlight.current = true;
      refreshPromotionAttempt(attempt);
      setBusy(true);
      setError(false);
      try {
        await deletePromotionObservation(current.observationId, attempt.consentEpoch);
        if (!stillCurrent(identity) || getPendingPromotion()?.attempt !== attempt)
          throw new Error("CLEANUP_NOT_CONFIRMED");
        clearPending();
        return true;
      } catch {
        if (stillCurrent(identity) && getPendingPromotion()?.attempt === attempt) setError(true);
        return false;
      } finally {
        inFlight.current = false;
        attempt.inFlight = false;
        refreshPromotionAttempt(attempt);
        if (mounted.current) setBusy(false);
      }
    }
    clearPending();
    return true;
  }

  return {
    available:
      Boolean(identity) &&
      !identityChanged &&
      (!pending?.attempt || pending.attempt.owner === identity),
    pending,
    checked,
    setChecked,
    attempted,
    needsWithdrawal,
    busy: busy || Boolean(pending?.attempt?.inFlight),
    cleanupStarted,
    grantUncertain,
    conflict,
    error,
    consented,
    referralEpoch:
      authReady &&
      identity &&
      !identityChanged &&
      consented &&
      !consentError &&
      !busy &&
      !pending?.attempt &&
      !conflict
        ? consentState?.consent_epoch
        : null,
    withdrawalConfirmed,
    consentError,
    retryConsent: () => setReadAttempt((value) => value + 1),
    requireResolution: () => setError(true),
    confirm,
    withdraw,
    dismiss,
  };
}

export type PromotionAttribution = ReturnType<typeof usePromotionAttribution>;
