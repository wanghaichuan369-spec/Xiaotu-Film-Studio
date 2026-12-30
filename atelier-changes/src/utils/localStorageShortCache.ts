/**
 * localStorage 短生命缓存 + 写入侧自动同步 + 大 key 磁盘卸载
 *
 * 
 *
 * 解决场景：
 *
 *   多个组件 / 工具函数在「同一逻辑批次」里同步读同一个 localStorage 键
 *
 *   （典型：画布拖动松手 → 整树 commit → 138 个节点同时 render → 各自 getItem + JSON.parse
 *
 *   同一份 ~MB 级 HISTORY JSON）。
 *
 *   即使做了 raw-string 引用比较，`localStorage.getItem` 每次都返回**新**字符串对象，
 *
 *   raw 引用比较永远 miss，于是依然每次都 parse。
 *
 * 
 *
 * 思路：
 *
 *   1) 按 key 维护「最近一次实际读到的 raw + 时间戳」；TTL 内复用，跳过真 IO。
 *
 *   2) **同 tab 内写入侧**通过 monkey-patch `localStorage.setItem / removeItem / clear`
 *
 *      自动把缓存同步为最新值（或失效）。这样写后立刻读也命中、且是最新值，
 *
 *      调用方完全不用改。
 *
 *   3) **跨 tab** 由 `storage` 事件驱动同步（极少触发，但保持正确）。
 *
 *   4) 资源缓存目录可用时，大 key 写入 `{cacheRoot}/localStorage/{key}.json`，
 *
 *      浏览器内只留占位符，避免 5MB 配额超限。
 *
 * 
 *
 * 不改任何调用方语义：返回值与 localStorage.getItem 一致（string | null）。
 */

import {
    COLD_DISK_LS_KEYS,
    DISK_LS_MARKER,
    getDiskMirroredValue,
    isDiskBackedKey,
    isDiskLsMarker,
    registerDiskLocalStorageOnCacheReady,
    registerRawLocalStorageOps,
    removeDiskMirroredKey,
    setDiskMirroredValue,
    shouldOffloadToDisk,
} from './cacheDirLocalStorage';

interface ShortCacheEntry {
    value: string | null;
    timestamp: number;
}

const shortCache = new Map<string, ShortCacheEntry>();

/**
 * TTL：1 小时。
 *
 * 因为已经接管了写入侧（patch + storage 事件），缓存被动失效有兜底；TTL 仅作为
 *
 * 「极端意外路径」的保险（比如非 localStorage API 的写入，或 patch 因热更新被替换）。
 *
 * 用大 TTL 把读侧成本压到几乎 0，是这套模块带来的关键收益。
 */
const DEFAULT_TTL_MS = 60 * 60 * 1000;

function nowMs(): number {
    return performance.now();
}

/**
 * 读取 localStorage，TTL 内复用上次结果。
 *
 * @param key localStorage key
 *
 * @param ttlMs 复用窗口（默认 1h；写入侧已接管，TTL 仅作兜底）
 */
export function readLocalStorageCached(key: string, ttlMs: number = DEFAULT_TTL_MS): string | null {
    if (COLD_DISK_LS_KEYS.has(key) && isDiskBackedKey(key)) {
        return null;
    }
    const cached = shortCache.get(key);
    const t = nowMs();
    if (cached && t - cached.timestamp < ttlMs) {
        return cached.value;
    }
    let value: string | null = null;
    try {
        value = localStorage.getItem(key);
    } catch {
        value = null;
    }
    shortCache.set(key, { value, timestamp: t });
    return value;
}

/** 写入侧手动调用：让该 key 下次读取走真 IO（一般不需要——patch 已接管） */
export function invalidateLocalStorageCache(key: string): void {
    shortCache.delete(key);
}

/** 全清（一般不用，留给调试 / 测试） */
export function clearAllLocalStorageCache(): void {
    shortCache.clear();
}

/** 进画布时清掉过期短缓存条目，避免 Map 只增不减 */
export function pruneExpiredLocalStorageShortCache(ttlMs: number = DEFAULT_TTL_MS): number {
    const t = nowMs();
    let removed = 0;
    for (const [key, entry] of shortCache) {
        if (t - entry.timestamp < ttlMs) continue;
        shortCache.delete(key);
        removed += 1;
    }
    return removed;
}

/** 写入侧手动调用：把已知 raw 灌进缓存（一般不需要） */
export function primeLocalStorageCache(key: string, value: string | null): void {
    if (COLD_DISK_LS_KEYS.has(key)) {
        shortCache.delete(key);
        return;
    }
    shortCache.set(key, { value, timestamp: nowMs() });
}

// ---------------------------------------------------------------------------
// 写入侧自动同步：monkey-patch + storage 事件
// ---------------------------------------------------------------------------

declare global {
    // eslint-disable-next-line no-var
    var __qdmy_localStorageShortCache_patched__: boolean | undefined;
}

function installInterceptors(): void {
    if (typeof window === 'undefined') return;
    if ((globalThis as { __qdmy_localStorageShortCache_patched__?: boolean }).__qdmy_localStorageShortCache_patched__) return;

    try {
        const proto = Object.getPrototypeOf(window.localStorage) as Storage;
        const origGetItem = proto.getItem.bind(window.localStorage);
        const origSetItem = proto.setItem.bind(window.localStorage);
        const origRemoveItem = proto.removeItem.bind(window.localStorage);
        const origClear = proto.clear.bind(window.localStorage);

        registerRawLocalStorageOps({
            getItem: origGetItem,
            setItem: origSetItem,
            removeItem: origRemoveItem,
        });

        const nativegetItem=proto.getItem;
        proto.getItem = function patchedGetItem(k: string): string | null {
            if (this!==window.localStorage) return nativegetItem.call(this, k);
            const mirrored = getDiskMirroredValue(k);
            if (mirrored !== undefined) {
                if (!COLD_DISK_LS_KEYS.has(k)) {
                    shortCache.set(k, { value: mirrored, timestamp: nowMs() });
                }
                return mirrored;
            }
            const raw = origGetItem(k);
            if (isDiskLsMarker(raw)) {
                shortCache.set(k, { value: null, timestamp: nowMs() });
                return null;
            }
            if (!COLD_DISK_LS_KEYS.has(k)) {
                shortCache.set(k, { value: raw, timestamp: nowMs() });
            }
            return raw;
        };

        const nativesetItem=proto.setItem;
        proto.setItem = function patchedSetItem(k: string, v: string): void {
            if (this!==window.localStorage) return nativesetItem.call(this, k, v);
            if (shouldOffloadToDisk(k, v)) {
                setDiskMirroredValue(k, v);
                if (COLD_DISK_LS_KEYS.has(k)) {
                    shortCache.delete(k);
                } else {
                    shortCache.set(k, { value: v, timestamp: nowMs() });
                }
                try {
                    origSetItem(k, DISK_LS_MARKER);
                } catch {
                    try {
                        origRemoveItem(k);
                    } catch {
                        /* 浏览器配额已满时仍保留磁盘副本 */
                    }
                }
                return;
            }

            if (isDiskBackedKey(k)) {
                removeDiskMirroredKey(k);
            }

            origSetItem(k, v);
            if (COLD_DISK_LS_KEYS.has(k)) {
                shortCache.delete(k);
            } else {
                shortCache.set(k, { value: v, timestamp: nowMs() });
            }
        };

        const nativeremoveItem=proto.removeItem;
        proto.removeItem = function patchedRemoveItem(k: string): void {
            if (this!==window.localStorage) return nativeremoveItem.call(this, k);
            if (isDiskBackedKey(k)) {
                removeDiskMirroredKey(k);
            }
            origRemoveItem(k);
            shortCache.set(k, { value: null, timestamp: nowMs() });
        };

        const nativeclear=proto.clear;
        proto.clear = function patchedClear(): void {
            if (this!==window.localStorage) return nativeclear.call(this);
            // 仅清浏览器 localStorage；磁盘 localStorage/ 与内存镜像保留，避免误删可恢复数据
            origClear();
            shortCache.clear();
        };

        // 跨 tab 写入：清掉对应 key（极少触发，保持正确性）
        window.addEventListener('storage', (e) => {
            if (e.storageArea !== window.localStorage) return;
            if (e.key == null) {
                shortCache.clear();
                return;
            }
            shortCache.delete(e.key);
        });

        (globalThis as { __qdmy_localStorageShortCache_patched__?: boolean }).__qdmy_localStorageShortCache_patched__ = true;
        registerDiskLocalStorageOnCacheReady();
    } catch (e) {
        // 任何失败都不影响功能，只是缓存失去自动失效，TTL 兜底依然能保证最终一致
        console.warn('[localStorageShortCache] install interceptors failed:', e);
    }
}

installInterceptors();

