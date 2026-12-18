import { Game, game } from 'cc';

export interface LifecycleListener {
    onPause?: () => void;
    onResume?: () => void;
}

/**
 * Centralized foreground/background & external-overlay (ad) lifecycle guard.
 *
 * Prevents BGM bleed when players switch apps or open rewarded video ads,
 * and gives game timers/systems a single reliable pause/resume hook.
 */
export class LifecycleGuard {
    private static _initialized = false;
    private static _isHidden = false;
    private static _externalOverlayCount = 0;
    private static _listeners = new Set<LifecycleListener>();

    public static get isPaused(): boolean {
        return LifecycleGuard._isHidden || LifecycleGuard._externalOverlayCount > 0;
    }

    public static init(): void {
        if (LifecycleGuard._initialized) return;
        LifecycleGuard._initialized = true;

        game.on(Game.EVENT_HIDE, LifecycleGuard.handleHide);
        game.on(Game.EVENT_SHOW, LifecycleGuard.handleShow);

        // Web fallback for browsers where visibilitychange fires before/without Cocos EVENT_HIDE
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) {
                    LifecycleGuard.handleHide();
                } else {
                    LifecycleGuard.handleShow();
                }
            });
        }
    }

    public static subscribe(listener: LifecycleListener): () => void {
        LifecycleGuard.init();
        LifecycleGuard._listeners.add(listener);
        return () => {
            LifecycleGuard._listeners.delete(listener);
        };
    }

    /**
     * Called by RewardedAdService (or system dialogs) so audio & timers pause cleanly
     * while an ad or native modal is on screen.
     */
    public static setExternalOverlayActive(active: boolean): void {
        const wasPaused = LifecycleGuard.isPaused;
        if (active) {
            LifecycleGuard._externalOverlayCount += 1;
        } else {
            LifecycleGuard._externalOverlayCount = Math.max(0, LifecycleGuard._externalOverlayCount - 1);
        }
        const nowPaused = LifecycleGuard.isPaused;
        if (!wasPaused && nowPaused) {
            LifecycleGuard.emitPause();
        } else if (wasPaused && !nowPaused) {
            LifecycleGuard.emitResume();
        }
    }

    private static handleHide = (): void => {
        if (LifecycleGuard._isHidden) return;
        const wasPaused = LifecycleGuard.isPaused;
        LifecycleGuard._isHidden = true;
        if (!wasPaused) {
            LifecycleGuard.emitPause();
        }
    };

    private static handleShow = (): void => {
        if (!LifecycleGuard._isHidden) return;
        LifecycleGuard._isHidden = false;
        if (!LifecycleGuard.isPaused) {
            LifecycleGuard.emitResume();
        }
    };

    private static emitPause(): void {
        for (const l of LifecycleGuard._listeners) {
            try {
                l.onPause?.();
            } catch (err) {
                console.warn('[LifecycleGuard] onPause error:', err);
            }
        }
    }

    private static emitResume(): void {
        for (const l of LifecycleGuard._listeners) {
            try {
                l.onResume?.();
            } catch (err) {
                console.warn('[LifecycleGuard] onResume error:', err);
            }
        }
    }
}
