import { AudioClip, AudioSource, director, Node, sys } from 'cc';
import { LifecycleGuard } from './LifecycleGuard';

export interface AudioKitOptions {
    /** Storage namespace so different games on the same web origin do not collide. */
    storagePrefix?: string;
    defaultBgmVolume?: number;
    defaultSfxVolume?: number;
    /** Minimum ms between identical SFX triggers to prevent audio clipping. */
    sfxThrottleMs?: number;
}

/**
 * Unified BGM / SFX controller with:
 * - Automatic pause/resume on app background & rewarded ads (via LifecycleGuard)
 * - Persistent mute/volume settings in localStorage
 * - Web / iOS Safari first-gesture audio unlock hook
 * - Per-clip SFX throttle to prevent rapid-tap distortion
 */
export class AudioKit {
    private static _initialized = false;
    private static _hostNode: Node | null = null;
    private static _bgmSource: AudioSource | null = null;
    private static _sfxSource: AudioSource | null = null;

    private static _prefix = 'northend_audio';
    private static _bgmMuted = false;
    private static _sfxMuted = false;
    private static _bgmVolume = 0.65;
    private static _sfxVolume = 0.9;
    private static _sfxThrottleMs = 40;
    private static _pausedByLifecycle = false;
    private static _wasPlayingBgm = false;
    private static _lastSfxTime = new Map<string, number>();

    public static get bgmMuted(): boolean {
        return AudioKit._bgmMuted;
    }

    public static get sfxMuted(): boolean {
        return AudioKit._sfxMuted;
    }

    public static init(opts: AudioKitOptions = {}): void {
        if (AudioKit._initialized) return;
        AudioKit._initialized = true;

        AudioKit._prefix = opts.storagePrefix || 'northend_audio';
        AudioKit._bgmVolume = opts.defaultBgmVolume ?? 0.65;
        AudioKit._sfxVolume = opts.defaultSfxVolume ?? 0.9;
        AudioKit._sfxThrottleMs = opts.sfxThrottleMs ?? 40;

        AudioKit._bgmMuted = sys.localStorage.getItem(`${AudioKit._prefix}_bgm_muted`) === '1';
        AudioKit._sfxMuted = sys.localStorage.getItem(`${AudioKit._prefix}_sfx_muted`) === '1';

        LifecycleGuard.subscribe({
            onPause: () => AudioKit.handleLifecyclePause(),
            onResume: () => AudioKit.handleLifecycleResume(),
        });

        AudioKit.installWebUnlock();
    }

    public static playBgm(clip: AudioClip | null, loop = true): void {
        AudioKit.init();
        if (!clip) return;
        const src = AudioKit.ensureBgmSource();
        if (!src) return;

        if (src.clip === clip && src.playing) {
            return;
        }
        src.stop();
        src.clip = clip;
        src.loop = loop;
        src.volume = AudioKit._bgmMuted ? 0 : AudioKit._bgmVolume;
        AudioKit._wasPlayingBgm = true;

        if (!AudioKit._bgmMuted && !AudioKit._pausedByLifecycle) {
            src.play();
        }
    }

    public static stopBgm(): void {
        AudioKit._wasPlayingBgm = false;
        AudioKit._bgmSource?.stop();
    }

    public static playSfx(clip: AudioClip | null, volumeScale = 1): void {
        AudioKit.init();
        if (!clip || AudioKit._sfxMuted || AudioKit._pausedByLifecycle) return;

        const now = Date.now();
        const key = clip.uuid || clip.name;
        const prev = AudioKit._lastSfxTime.get(key) ?? 0;
        if (now - prev < AudioKit._sfxThrottleMs) return;
        AudioKit._lastSfxTime.set(key, now);

        const src = AudioKit.ensureSfxSource();
        if (!src) return;
        src.playOneShot(clip, Math.max(0, Math.min(1, AudioKit._sfxVolume * volumeScale)));
    }

    public static setBgmMuted(muted: boolean): void {
        AudioKit.init();
        AudioKit._bgmMuted = muted;
        sys.localStorage.setItem(`${AudioKit._prefix}_bgm_muted`, muted ? '1' : '0');
        if (!AudioKit._bgmSource) return;

        if (muted) {
            AudioKit._bgmSource.pause();
        } else if (AudioKit._wasPlayingBgm && !AudioKit._pausedByLifecycle) {
            AudioKit._bgmSource.volume = AudioKit._bgmVolume;
            AudioKit._bgmSource.play();
        }
    }

    public static setSfxMuted(muted: boolean): void {
        AudioKit.init();
        AudioKit._sfxMuted = muted;
        sys.localStorage.setItem(`${AudioKit._prefix}_sfx_muted`, muted ? '1' : '0');
    }

    public static toggleBgm(): boolean {
        AudioKit.setBgmMuted(!AudioKit._bgmMuted);
        return !AudioKit._bgmMuted;
    }

    public static toggleSfx(): boolean {
        AudioKit.setSfxMuted(!AudioKit._sfxMuted);
        return !AudioKit._sfxMuted;
    }

    private static ensureHost(): Node | null {
        if (AudioKit._hostNode && AudioKit._hostNode.isValid) {
            return AudioKit._hostNode;
        }
        const scene = director.getScene();
        if (!scene) return null;

        const node = new Node('__NorthendAudioKit__');
        scene.addChild(node);
        director.addPersistRootNode(node);
        AudioKit._hostNode = node;
        return node;
    }

    private static ensureBgmSource(): AudioSource | null {
        if (AudioKit._bgmSource && AudioKit._bgmSource.isValid) {
            return AudioKit._bgmSource;
        }
        const host = AudioKit.ensureHost();
        if (!host) return null;
        AudioKit._bgmSource = host.addComponent(AudioSource);
        return AudioKit._bgmSource;
    }

    private static ensureSfxSource(): AudioSource | null {
        if (AudioKit._sfxSource && AudioKit._sfxSource.isValid) {
            return AudioKit._sfxSource;
        }
        const host = AudioKit.ensureHost();
        if (!host) return null;
        AudioKit._sfxSource = host.addComponent(AudioSource);
        return AudioKit._sfxSource;
    }

    private static handleLifecyclePause(): void {
        AudioKit._pausedByLifecycle = true;
        if (AudioKit._bgmSource && AudioKit._bgmSource.playing) {
            AudioKit._wasPlayingBgm = true;
            AudioKit._bgmSource.pause();
        }
    }

    private static handleLifecycleResume(): void {
        AudioKit._pausedByLifecycle = false;
        if (AudioKit._bgmSource && AudioKit._wasPlayingBgm && !AudioKit._bgmMuted) {
            AudioKit._bgmSource.volume = AudioKit._bgmVolume;
            AudioKit._bgmSource.play();
        }
    }

    private static installWebUnlock(): void {
        if (typeof window === 'undefined' || !sys.isBrowser) return;
        const unlock = () => {
            if (AudioKit._bgmSource && AudioKit._wasPlayingBgm && !AudioKit._bgmMuted && !AudioKit._pausedByLifecycle && !AudioKit._bgmSource.playing) {
                AudioKit._bgmSource.play();
            }
            window.removeEventListener('pointerdown', unlock, true);
            window.removeEventListener('touchstart', unlock, true);
        };
        window.addEventListener('pointerdown', unlock, true);
        window.addEventListener('touchstart', unlock, true);
    }
}
