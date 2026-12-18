import { sys } from 'cc';

interface StorageEnvelope<T> {
    v: number;
    data: T;
}

export interface StorageSchema<T> {
    /** Unique storage key (include game prefix, e.g. 'claypack_save'). */
    key: string;
    /** Current schema version integer (increment whenever shape changes). */
    version: number;
    /** Factory returning a fresh default state. */
    createDefault: () => T;
    /** Optional migrator from older schema versions to current version. */
    migrate?: (oldData: any, oldVersion: number) => T;
}

/**
 * Versioned, corruption-safe local storage wrapper.
 * Prevents app updates or corrupted JSON from crashing or wiping player progress.
 */
export class StorageKit {
    public static load<T>(schema: StorageSchema<T>): T {
        try {
            const raw = sys.localStorage.getItem(schema.key);
            if (!raw) {
                return schema.createDefault();
            }
            const parsed = JSON.parse(raw);

            // Envelope format { v, data }
            if (parsed && typeof parsed === 'object' && typeof parsed.v === 'number' && 'data' in parsed) {
                const env = parsed as StorageEnvelope<T>;
                if (env.v === schema.version) {
                    return env.data;
                }
                if (schema.migrate) {
                    const migrated = schema.migrate(env.data, env.v);
                    StorageKit.save(schema, migrated);
                    return migrated;
                }
                return { ...schema.createDefault(), ...(env.data as Record<string, unknown>) } as T;
            }

            // Legacy unversioned JSON fallback
            if (schema.migrate) {
                const migrated = schema.migrate(parsed, 0);
                StorageKit.save(schema, migrated);
                return migrated;
            }
            return { ...schema.createDefault(), ...(parsed as Record<string, unknown>) } as T;
        } catch (err) {
            console.warn(`[StorageKit] Corrupted save for '${schema.key}', resetting to default:`, err);
            return schema.createDefault();
        }
    }

    public static save<T>(schema: StorageSchema<T>, data: T): boolean {
        try {
            const env: StorageEnvelope<T> = { v: schema.version, data };
            sys.localStorage.setItem(schema.key, JSON.stringify(env));
            return true;
        } catch (err) {
            console.warn(`[StorageKit] Failed to save '${schema.key}':`, err);
            return false;
        }
    }

    public static clear(key: string): void {
        try {
            sys.localStorage.removeItem(key);
        } catch {
            // ignore
        }
    }
}
