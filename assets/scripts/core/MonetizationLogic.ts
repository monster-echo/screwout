/**
 * Pure TypeScript monetization, privacy routing, backoff, feedback, and telemetry helpers.
 * Zero 'cc' imports so Node (`--experimental-strip-types`) unit tests can import directly.
 */

export const PRIVACY_POLICY_URL = 'https://screw-out-sweet-jam.rwecho.workers.dev/privacy';

export const PRELOAD_BACKOFF_SCHEDULE_SECONDS: readonly number[] = [2, 5, 15, 30];
export const MAX_PRELOAD_RETRIES = PRELOAD_BACKOFF_SCHEDULE_SECONDS.length;

export type RewardedAdLoadState = 'idle' | 'loading' | 'ready' | 'retrying' | 'unavailable';

export type RewardedAdFailureReason =
    | 'completed'
    | 'dismissed'
    | 'busy'
    | 'loading'
    | 'consent_required'
    | 'not_ready'
    | 'unavailable'
    | 'present_failed'
    | 'timeout'
    | 'error';

export type PrivacyActionType = 'privacy_policy' | 'ad_privacy';

export interface NativeBridgeDetail {
    placement?: string;
    reason?: string;
    code?: number;
    message?: string;
    attempt?: number;
    delaySec?: number;
    status?: string;
    privacyRequired?: boolean;
    canRequestAds?: boolean;
    willRetry?: boolean;
    raw?: string;
}

export interface TelemetryContext {
    platform: string;
    level: number;
    theme: string;
    appVersion?: string;
}

export interface PrivacyActionDeps {
    isNative: boolean;
    os?: string;
    isSupported?: boolean;
    openUrl?: (url: string) => void;
    openPrivacyPolicy?: (url?: string) => void;
    showNativePrivacyOptions?: () => boolean | void;
    showPrivacyOptions?: () => boolean | void;
    onError?: (reason: string, err?: unknown) => void;
    logError?: (reason: string, err?: unknown) => void;
    onTrack?: (event: string, params?: Record<string, string | number | boolean>) => void;
}

export interface PrivacyActionResult {
    handled: boolean;
    routedTo: 'url' | 'ump' | 'none';
    reason?: string;
}

const PLACEHOLDER_DEVICE_ID_PATTERNS: RegExp[] = [
    /^<.*>$/,
    /^your[_-]?/i,
    /^test[_-]?device[_-]?id$/i,
    /^placeholder$/i,
    /^replace[_-]?me$/i,
    /^example/i,
    /^todo$/i,
    /^none$/i,
    /^null$/i,
    /^undefined$/i,
];

function isSupportedNativeOs(os: string): boolean {
    return os === 'iOS' || os === 'Android';
}

/**
 * Ad Privacy button (Google UMP) is shown ONLY on native iOS/Android
 * when native UMP reports privacyOptionsRequirementStatus == REQUIRED.
 */
export function shouldShowAdPrivacyButton(
    isNative: boolean,
    os: string,
    isPrivacyRequiredFn: () => boolean,
): boolean {
    if (!isNative || !isSupportedNativeOs(os)) {
        return false;
    }
    try {
        return isPrivacyRequiredFn() === true;
    } catch {
        return false;
    }
}

/**
 * Single-responsibility privacy routing:
 *  - 'privacy_policy' unconditionally opens PRIVACY_POLICY_URL via openUrl().
 *  - 'ad_privacy' invokes Google UMP privacy options ONLY; never falls back to openUrl().
 */
export function resolvePrivacyAction(
    action: PrivacyActionType,
    deps: PrivacyActionDeps,
): PrivacyActionResult {
    if (action === 'privacy_policy') {
        deps.onTrack?.('open_privacy_policy');
        const openFn = deps.openUrl ?? deps.openPrivacyPolicy;
        openFn?.(PRIVACY_POLICY_URL);
        return { handled: true, routedTo: 'url' };
    }

    deps.onTrack?.('admob_privacy_options');
    const platformSupported = deps.os !== undefined
        ? isSupportedNativeOs(deps.os)
        : (deps.isSupported ?? deps.isNative);
    const reportError = (reason: string, err?: unknown) => {
        deps.onError?.(reason, err);
        deps.logError?.(reason, err);
    };

    if (!deps.isNative || !platformSupported) {
        deps.onTrack?.('admob_privacy_options_failed', { reason: 'unsupported_platform' });
        reportError('unsupported_platform');
        return { handled: false, routedTo: 'none', reason: 'unsupported_platform' };
    }

    const showFn = deps.showNativePrivacyOptions ?? deps.showPrivacyOptions;
    if (!showFn) {
        deps.onTrack?.('admob_privacy_options_failed', { reason: 'unavailable' });
        reportError('unavailable');
        return { handled: false, routedTo: 'none', reason: 'unavailable' };
    }

    try {
        const ok = showFn();
        if (ok === false) {
            deps.onTrack?.('admob_privacy_options_failed', { reason: 'unavailable' });
            reportError('unavailable');
            return { handled: false, routedTo: 'none', reason: 'unavailable' };
        }
        return { handled: true, routedTo: 'ump' };
    } catch (err) {
        deps.onTrack?.('admob_privacy_options_failed', {
            reason: 'bridge_error',
            message: err instanceof Error ? err.message : String(err),
        });
        reportError('bridge_error', err);
        return { handled: false, routedTo: 'none', reason: 'bridge_error' };
    }
}

/**
 * Normalizes AdMob testDeviceIdentifiers from arrays, JSON array strings, or CSV strings.
 * Trims, filters empty/whitespace/placeholder values, and deduplicates preserving order.
 */
export function normalizeTestDeviceIdentifiers(raw: unknown): string[] {
    let candidates: unknown[] = [];

    if (Array.isArray(raw)) {
        candidates = raw;
    } else if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) {
                    candidates = parsed;
                } else {
                    candidates = trimmed.split(/[\s,;]+/);
                }
            } catch {
                candidates = trimmed.split(/[\s,;]+/);
            }
        } else {
            candidates = trimmed.split(/[\s,;]+/);
        }
    } else {
        return [];
    }

    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of candidates) {
        if (typeof item !== 'string') continue;
        const val = item.trim();
        if (!val) continue;
        if (PLACEHOLDER_DEVICE_ID_PATTERNS.some((pat) => pat.test(val))) continue;
        if (!seen.has(val)) {
            seen.add(val);
            out.push(val);
        }
    }
    return out;
}

/**
 * Bounded preload retry schedule: [2, 5, 15, 30] seconds for attempts 0..3; null for >= 4.
 */
export function computePreloadBackoffSeconds(attempt: number): number | null {
    if (!Number.isInteger(attempt) || attempt < 0 || attempt >= PRELOAD_BACKOFF_SCHEDULE_SECONDS.length) {
        return null;
    }
    return PRELOAD_BACKOFF_SCHEDULE_SECONDS[attempt];
}

/**
 * Maps rewarded ad outcome/failure reasons to concise, actionable player-facing toast copy.
 * Returns null for 'busy' and 'completed'.
 */
export function getRewardedAdFeedbackMessage(reason?: string): string | null {
    switch (reason) {
        case 'completed':
        case 'busy':
            return null;
        case 'dismissed':
            return 'Watch the full ad to claim your reward.';
        case 'loading':
            return 'Ad is still loading, please try again shortly.';
        case 'consent_required':
            return 'Ad consent is required before watching ads. Check Ad Privacy in Settings.';
        case 'not_ready':
            return 'Ad is getting ready, please try again in a moment.';
        case 'unavailable':
            return 'No ad available right now. Please try again soon.';
        case 'present_failed':
            return 'Could not display the ad right now. Please try again.';
        case 'timeout':
            return 'Ad timed out. Please check your connection and try again.';
        case 'error':
            return 'Ad failed to load. Please try again shortly.';
        default:
            return 'Ad is unavailable right now. Please try again shortly.';
    }
}

function normalizeParsedObject(obj: Record<string, unknown>, raw?: string): NativeBridgeDetail {
    const out: NativeBridgeDetail = {};
    if (typeof obj.placement === 'string' && obj.placement.length > 0) out.placement = obj.placement;
    if (typeof obj.reason === 'string' && obj.reason.length > 0) out.reason = obj.reason;
    if (typeof obj.code === 'number' && Number.isFinite(obj.code)) out.code = obj.code;
    if (typeof obj.message === 'string' && obj.message.length > 0) out.message = obj.message;
    if (typeof obj.attempt === 'number' && Number.isFinite(obj.attempt)) out.attempt = obj.attempt;
    if (typeof obj.delaySec === 'number' && Number.isFinite(obj.delaySec)) out.delaySec = obj.delaySec;
    if (typeof obj.status === 'string' && obj.status.length > 0) out.status = obj.status;
    if (typeof obj.privacyRequired === 'boolean') out.privacyRequired = obj.privacyRequired;
    if (typeof obj.canRequestAds === 'boolean') out.canRequestAds = obj.canRequestAds;
    if (typeof obj.willRetry === 'boolean') out.willRetry = obj.willRetry;
    if (raw !== undefined) out.raw = raw;
    return out;
}

/**
 * Safely parses native bridge JSON payloads (with graceful fallback for legacy plain strings).
 */
export function parseNativeBridgeDetail(detail: unknown): NativeBridgeDetail {
    if (detail === null || detail === undefined) {
        return {};
    }
    if (typeof detail === 'object' && !Array.isArray(detail)) {
        return normalizeParsedObject(detail as Record<string, unknown>);
    }
    if (typeof detail !== 'string') {
        const str = String(detail);
        return str ? { raw: str } : {};
    }
    const trimmed = detail.trim();
    if (!trimmed) {
        return {};
    }
    if (trimmed.startsWith('{')) {
        try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return normalizeParsedObject(parsed as Record<string, unknown>, detail);
            }
        } catch {
            // Fall through to legacy plain-string handling
        }
    }
    return {
        placement: trimmed,
        message: trimmed,
        raw: detail,
    };
}

/**
 * Builds a structured analytics event payload for consistent console/SDK telemetry.
 */
export function buildAnalyticsEvent(
    eventName: string,
    ctx: TelemetryContext,
    params: Record<string, string | number | boolean> = {},
): Record<string, string | number | boolean> {
    const evt: Record<string, string | number | boolean> = {
        event: eventName,
        platform: ctx.platform,
        level: ctx.level,
        theme: ctx.theme,
    };
    if (ctx.appVersion) {
        evt.appVersion = ctx.appVersion;
    }
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) {
            evt[k] = v;
        }
    }
    return evt;
}
