/**
 * useCacheDirectory - 资源缓存目录管理 Hook + 全局缓存管理器
 * 
 * 功能：
 * - 分类存储：AI/远程下载按 MIME 分 images/、videos/、audio/；用户从本机或剪贴板导入的统一写入 local/
 * - manifest 索引：Tauri 下 SQLite 权威（manifest.sqlite）；JSON 仅降级/迁移
 * - 从本地缓存读取资源的能力
 * - history/history.json 历史记录元数据同步（独立子目录，不裸放缓存根）
 * 
 * 【Tauri / Mac 打包】在 Tauri 环境下使用系统目录选择 + 路径持久化，避免浏览器
 * showDirectoryPicker 不支持导致的「需重新授权」和「不支持文件夹选择」问题。
 *
 * 导出：
 * - localCacheManager：全局单例，可在非 React 代码中使用（assetStore、stateInitializers 等）
 * - useCacheDirectory：React Hook，提供 UI 绑定的状态管理
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open as dialogOpen } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile, writeTextFile, mkdir, remove, exists } from '@tauri-apps/plugin-fs';
import { assetStore } from '../utils/assetStore';
import { getWorkbenchDirectory, workbenchAssetUrl } from '../utils/workbenchFs';
import { getLocalDateString } from '../utils/helpers';
import type { ManifestFile, ManifestAsset, HistoryItem, ChatSession } from '../types';
import type { SavedSkillItem } from '../config/savedSkills';
import { CACHE_DIRECTORY_READY_EVENT } from '../utils/nodeCustomization';
import {
    acquireLocalObjectUrl,
    clearLocalObjectUrls,
    getBorrowedLocalObjectUrl,
    invalidateLocalObjectUrl,
    isManagedLocalObjectUrl,
    peekLocalObjectUrl,
    type LocalObjectUrlLease,
} from '../utils/localObjectUrlRegistry';
import type { ModelListDisplayFileV1 } from '../utils/modelListDisplay';
import {
    getDefaultMediaHostingStorage,
    mergeMediaHostingStorageLayers,
    normalizeMediaHostingStorage,
    type MediaHostingStorageV2,
} from '../utils/mediaHostingOss';
import { yieldToMain } from '../utils/yieldToMain';
import { batchedPathExists } from '../utils/batchedPathExists';
import {
    ensureManifestSqlite,
    manifestSqliteApplyManifest,
    manifestSqliteDeleteIds,
    manifestSqliteLoadManifest,
    manifestSqliteSetMeta,
    manifestSqliteUpsertAssets,
    migrateManifestJsonToSqliteIfNeeded,
    resetManifestSqliteClientState,
    sanitizeManifestRemoteUrl,
} from '../utils/manifestSqlite';
import { resetOssIndexSqliteClientState } from '../utils/ossIndexSqlite';
import { resetHistorySqliteClientState } from '../utils/historySqlite';
import { hydrateGlobalOssUploadDedupFromSqlite } from '../utils/globalOssUploadDedup';
import { hydrateMaterialBackupOssIndexFromSqlite } from '../utils/materialLibraryBackupOssIndex';
import { hydrateMaterialGlobalOssIndexFromSqlite } from '../utils/materialLibraryGlobalOssIndex';
import { setCurrentLocalCacheRoot, isTauriAssetUrlUnderCurrentCacheRoot, isLocalPathUnderCurrentCacheRoot } from '../utils/canvasStorageMode';
import {
    beginStorageTransaction,
    decideCacheDirectoryChange,
    endStorageTransaction,
    getUnavailableCacheLocation,
    isStorageTransactionActive,
    messageForCacheDirError,
    normalizeCachePath,
    rustProbeCacheWritable,
    rustValidateCacheDirectory,
    setUnavailableCacheLocation,
    validateCacheDirectoryPath,
} from '../utils/cacheStorageGuard';
import { tUi } from '../i18n/uiLanguage';
import { flushCacheDirectoryState, PENDING_CACHE_SWITCH_KEY } from '../utils/cacheDirectorySwitch';


export function hasOtherManifestFileReferences(
    assets: Record<string, ManifestAsset>,
    assetId: string,
    fileName: string,
): boolean {
    const normalizedPath = fileName.replace(/\\/g, '/');
    return Object.entries(assets).some(
        ([id, asset]) => id !== assetId && asset.fileName.replace(/\\/g, '/') === normalizedPath,
    );
}

function dispatchCacheDirectoryReady(): void {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(CACHE_DIRECTORY_READY_EVENT));
    }
    // OSS 索引：LS→SQL 迁移 + 内存 hydrate（不阻塞目录就绪）
    void Promise.all([
        hydrateGlobalOssUploadDedupFromSqlite(),
        hydrateMaterialGlobalOssIndexFromSqlite(),
        hydrateMaterialBackupOssIndexFromSqlite(),
    ]).catch(() => {});
}

/** 资源缓存根目录下与画布 Skill 库同步的子目录与文件名（与历史「Prompt words」约定一致） */
const PROMPT_WORDS_DIR_NAME = 'Prompt words';
const PROMPT_WORDS_SKILLS_FILE = 'saved_skills.json';
const MATERIAL_CATEGORY_DIR_NAME = 'Material Category Management';
const MATERIAL_CATEGORY_STATE_FILE = 'material_category_state.json';
const MATERIAL_LIBRARY_SIDEBAR_STATE_FILE = 'material_library_sidebar_state.json';
/** 资源库索引文件（与 localStorage 镜像；大体积 data URL 不入库） */
export const AI_ROLE_LIBRARY_FILE = 'ai_role_library.json';

const isTauriEnv = typeof window !== 'undefined' && '__TAURI__' in window;

/** 独立 Tauri 或 Electron 壳：用绝对路径 + invoke/dialog，不用浏览器 Directory Picker */
export function detectDesktopPathCacheEnv(input?: {
    hasWindow?: boolean;
    tauri?: boolean;
    tauriInternals?: boolean;
    electronShell?: boolean;
    sidecar?: boolean;
}): boolean {
    if (input) {
        if (input.hasWindow === false) return false;
        return input.tauri === true ||
            (input.tauriInternals === true && (input.electronShell === true || input.sidecar === true));
    }
    if (typeof window === 'undefined') return false;
    if (isTauriEnv) return true;
    const w = window as unknown as {
        __LINGO_ELECTRON_NATIVE_SHELL__?: unknown;
        __TAURI_INTERNALS__?: unknown;
        __LINGO_SIDECAR__?: unknown;
    };
    return Boolean(w.__TAURI_INTERNALS__ && (w.__LINGO_ELECTRON_NATIVE_SHELL__ || w.__LINGO_SIDECAR__));
}

function isDesktopPathCacheEnv(): boolean {
    return detectDesktopPathCacheEnv();
}

/** 路径拼接（Tauri 下跨平台：Mac / Windows 均可用） */
function joinPath(base: string, ...parts: string[]): string {
    const normalized = base.replace(/\\/g, '/').replace(/\/+$/, '');
    return [normalized, ...parts].join('/').replace(/\/+/g, '/');
}

function isAbsoluteDesktopPath(raw: string): boolean {
    const trimmed = raw.trim();
    if (!trimmed) return false;
    if (/^[A-Za-z]:[\\/]/.test(trimmed)) return true;
    if (trimmed.startsWith('\\\\')) return true;
    return trimmed.startsWith('/');
}

/** 浏览器 DirectoryPicker 可能只存文件夹短名；Electron/Tauri 写盘需绝对路径 */
async function resolveDesktopCachePath(raw: string): Promise<string> {
    const trimmed = raw.trim();
    if (!trimmed || isAbsoluteDesktopPath(trimmed)) return trimmed;
    if (!isDesktopPathCacheEnv()) return trimmed;
    try {
        const { documentDir, join } = await import('@tauri-apps/api/path');
        const doc = await documentDir();
        return await join(doc, trimmed.replace(/^[\\/]+/, ''));
    } catch (e) {
        console.warn('[CacheDirectory] resolveDesktopCachePath failed:', e);
        return trimmed;
    }
}

/** 基于完整 assetId 生成短哈希，避免文件名截断导致不同资源撞名 */
function hashStringForFileId(input: string): string {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < input.length; i++) {
        h ^= input.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(36);
}

// ==================== IndexedDB 持久化目录句柄 ====================

const IDB_NAME = 'qiaodoumayi_cache_dir';
const IDB_STORE = 'handles';
const IDB_KEY = 'cacheDirectoryHandle';

/** 浏览器 File System Access：标准 DOM lib 没有把 permission 方法挂在 DirectoryHandle 上 */
type FsDirectoryHandleWithPermission = FileSystemDirectoryHandle & {
    queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
    requestPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
};

/**
 * 将 FileSystemDirectoryHandle 存入 IndexedDB（浏览器支持序列化 handle）
 */
async function saveHandleToIDB(handle: FileSystemDirectoryHandle): Promise<void> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(IDB_NAME, 1);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
                db.createObjectStore(IDB_STORE);
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).put(handle, IDB_KEY);
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => { db.close(); reject(tx.error); };
        };
        request.onerror = () => reject(request.error);
    });
}

/**
 * 从 IndexedDB 读取持久化的 FileSystemDirectoryHandle
 */
async function loadHandleFromIDB(): Promise<FileSystemDirectoryHandle | null> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(IDB_NAME, 1);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
                db.createObjectStore(IDB_STORE);
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction(IDB_STORE, 'readonly');
            const getReq = tx.objectStore(IDB_STORE).get(IDB_KEY);
            getReq.onsuccess = () => {
                db.close();
                resolve(getReq.result || null);
            };
            getReq.onerror = () => { db.close(); reject(getReq.error); };
        };
        request.onerror = () => reject(request.error);
    });
}

/**
 * 清除 IndexedDB 中保存的目录句柄
 */
async function removeHandleFromIDB(): Promise<void> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(IDB_NAME, 1);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
                db.createObjectStore(IDB_STORE);
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).delete(IDB_KEY);
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => { db.close(); reject(tx.error); };
        };
        request.onerror = () => reject(request.error);
    });
}

// ==================== 全局缓存管理器（单例） ====================

class LocalCacheManager {
    private directoryHandle: FileSystemDirectoryHandle | null = null;
    /** Tauri 环境下持久化的缓存目录路径（刷新后仍有效，无需重新授权） */
    private directoryPathTauri: string | null = null;
    private manifest: ManifestFile | null = null;
    private manifestDirty = false;
    private manifestWriteTimer: ReturnType<typeof setTimeout> | null = null;
    private manifestWriteSequence = Promise.resolve();
    private processingQueue = new Set<string>();
    /** 同 ID 并发保存等待表：用 Promise 替代 16ms 轮询。 */
    private processingPromises = new Map<string, Promise<boolean>>();
    private _restorePromise: Promise<boolean> | null = null;
    private _listenerUnsubscribe: (() => void) | null = null;
    /** pruneMissingManifestAssets 节流：保存路径上避免每次都对 manifest 做全量 IPC.exists */
    private _lastPrunedAt = 0;
    /** 同一进程内并发调用合流：避免重复全盘扫描 */
    private _prunePromise: Promise<number> | null = null;
    /** 大图写盘/哈希会占用大量内存带宽；低并发比 8 路突发更能保证画布帧率。 */
    private batchWriteConcurrency = 2;
    private pendingAssets = new Map<string, { assetId: string; blob: Blob; mimeType: string; remoteUrl?: string; cacheSubdir?: string }>();
    private pendingAssetFlushTimer: ReturnType<typeof setTimeout> | null = null;
    private pendingAssetFlushPromise: Promise<void> | null = null;
    /** Phase1：磁盘素材 convertFileSrc URL 缓存（非 blob:，不进 object URL registry） */
    private convertFileSrcByAssetId = new Map<string, string>();
    /** convertFileSrc 对应的最近一次磁盘存在性检查时间（TTL 内命中缓存不再 exists IPC） */
    private convertSrcExistsAt = new Map<string, number>();
    /** 不可变缩略图/素材存在性缓存 TTL 拉长至 10 分钟；删除/覆盖/加载失败均会主动失效。 */
    private static readonly CONVERT_SRC_EXISTS_TTL_MS = 10 * 60_000;
    private static readonly CONVERT_SRC_URL_CACHE_MAX = 2048;
    /** 上次已登记到 asset protocol scope 的缓存根，用于切换时 forbid 旧目录 */
    private lastAssetProtocolRoot: string | null = null;
    private lastAssetProtocolInputRoot: string | null = null;
    private assetProtocolScopePromise: Promise<void> | null = null;
    private assetProtocolScopePendingKey: string | null = null;
    /** manifest 增量写入脏集合：SQLite flush 只 upsert/delete 变更，避免每次全量快照 IPC */
    private manifestDirtyAssetIds = new Set<string>();
    private manifestDeletedAssetIds = new Set<string>();
    /** 自上次全量对齐以来累计的墓碑数：超过阈值时做一次快照对齐，裁剪 SQLite 墓碑表 */
    private incrementalDeleteBudget = 0;
    /** 去重索引：remoteUrl / contentHash → assetIds（随 manifest 增删维护，避免每次保存 O(N) 全表扫描） */
    private urlIndex = new Map<string, Set<string>>();
    private hashIndex = new Map<string, Set<string>>();
    /** remoteUrl 的 pathname → assetIds：预签名 URL 每次 query 不同，按路径找同一对象 */
    private pathIndex = new Map<string, Set<string>>();
    /** 规范化相对路径 -> assetIds：O(1) 判断共享引用与清理缺失文件，替代全表扫描。 */
    private filePathIndex = new Map<string, Set<string>>();
    private deletedAssetIdSet = new Set<string>();
    private assetIndexKeys = new Map<string, { urlKey?: string; hashKey?: string; pathKey?: string; fileKey?: string }>();

    private objectUrlKey(assetId: string): string {
        return `local-asset:${assetId}`;
    }

    isManagedBlobUrl(url: string): boolean {
        return isManagedLocalObjectUrl(url);
    }

    clearBlobUrlCache(): void {
        clearLocalObjectUrls({ force: true });
        this.convertFileSrcByAssetId.clear();
        this.convertSrcExistsAt.clear();
    }

    /** convertFileSrc URL 缓存 LRU 上限：长会话大量素材时避免 Map 无限增长 */
    private capConvertSrcCache(): void {
        while (this.convertFileSrcByAssetId.size > LocalCacheManager.CONVERT_SRC_URL_CACHE_MAX) {
            const oldest = this.convertFileSrcByAssetId.keys().next().value as string | undefined;
            if (!oldest) break;
            this.convertFileSrcByAssetId.delete(oldest);
            this.convertSrcExistsAt.delete(oldest);
        }
    }

    /** 使某 asset 的 convertFileSrc 缓存与存在性时间戳同时失效 */
    invalidateConvertFileSrcCache(assetId: string): void {
        const id = String(assetId || '').trim();
        if (!id) return;
        this.convertFileSrcByAssetId.delete(id);
        this.convertSrcExistsAt.delete(id);
    }

    /** @deprecated 内部别名，请用 invalidateConvertFileSrcCache */
    private invalidateConvertSrcCache(assetId: string): void {
        this.invalidateConvertFileSrcCache(assetId);
    }

    getCachedAssetUrlSync(assetId: string): string | null {
        const id = String(assetId || '').trim();
        if (!id) return null;
        const fileName = this.manifest?.assets[id]?.fileName;
        if (fileName && this.directoryHandle && this.directoryHandle === getWorkbenchDirectory()) {
            return workbenchAssetUrl(fileName);
        }
        const convertHit = this.convertFileSrcByAssetId.get(id);
        if (convertHit) return convertHit;
        return peekLocalObjectUrl(this.objectUrlKey(id));
    }

    /** 丢弃该资产的托管 object URL（用于外部误 revoke 后强制重建） */
    invalidateAssetObjectUrl(assetId: string): void {
        const id = String(assetId || '').trim();
        if (!id) return;
        invalidateLocalObjectUrl(this.objectUrlKey(id));
    }

    /**
     * 将用户选定的缓存根目录登记到 Tauri asset protocol scope（convertFileSrc 可读）。
     * 切换目录时 forbid 旧根，避免旧路径残留可访问。
     */
    async registerAssetProtocolScope(cacheRoot?: string | null, force = false): Promise<void> {
        if (!isDesktopPathCacheEnv()) return;
        const root = String(cacheRoot ?? this.directoryPathTauri ?? '').trim();
        if (!root) return;
        const normKey = root.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '').toLowerCase();
        if (!force && this.lastAssetProtocolRoot && (this.lastAssetProtocolInputRoot === normKey)) {
            return;
        }
        if (!force && this.assetProtocolScopePromise && this.assetProtocolScopePendingKey === normKey) {
            return this.assetProtocolScopePromise;
        }
        const task = (async () => {
            try {
                const { invoke } = await import('@tauri-apps/api/core');
                const resolved = await invoke<string>('register_local_cache_asset_scope', {
                    args: {
                        cacheRoot: root,
                        previousCacheRoot: this.lastAssetProtocolRoot || undefined,
                    },
                });
                this.lastAssetProtocolRoot = String(resolved || root).trim() || root;
                this.lastAssetProtocolInputRoot = normKey;
                setCurrentLocalCacheRoot(this.lastAssetProtocolRoot);
            } catch (e) {
                console.warn('[LocalCacheManager] registerAssetProtocolScope failed:', e);
            }
        })();
        this.assetProtocolScopePromise = task;
        this.assetProtocolScopePendingKey = normKey;
        try {
            await task;
        } finally {
            if (this.assetProtocolScopePromise === task) {
                this.assetProtocolScopePromise = null;
                this.assetProtocolScopePendingKey = null;
            }
        }
    }

    /**
     * 将磁盘绝对路径转为 WebView 可加载的 asset URL；失败返回 null。
     */
    async convertAbsolutePathToSrc(absolutePath: string): Promise<string | null> {
        const abs = String(absolutePath || '').trim();
        if (!abs || !isDesktopPathCacheEnv()) return null;
        if (!isLocalPathUnderCurrentCacheRoot(abs)) return null;
        try {
            const { convertFileSrc } = await import('@tauri-apps/api/core');
            // Windows 反斜杠在 asset protocol 上易 500；统一正斜杠再转换
            const normalized = abs.replace(/\\/g, '/');
            const src = convertFileSrc(normalized);
            return src || null;
        } catch (e) {
            console.warn('[LocalCacheManager] convertFileSrc failed:', abs, e);
            return null;
        }
    }

    /**
     * 优先用 convertFileSrc 展示已落盘素材；不创建 blob: URL。
     */
    async getConvertFileSrcForAsset(assetId: string): Promise<string | null> {
        const id = String(assetId || '').trim();
        if (!id) return null;
        const localName = this.manifest?.assets[id]?.fileName;
        if (localName && this.directoryHandle && this.directoryHandle === getWorkbenchDirectory()) {
            return workbenchAssetUrl(localName);
        }
        if (!this.directoryPathTauri || !this.manifest?.assets[id]?.fileName) {
            this.invalidateConvertSrcCache(id);
            return null;
        }
        // TTL 内命中缓存：跳过每次 exists IPC（热路径：画布缩略图/历史列表逐项解析）。
        // 30s 窗口内外部删文件会短暂返回旧 URL，由组件 onError 重解析兜底；换名/删除路径会主动清缓存。
        const cached = this.convertFileSrcByAssetId.get(id);
        if (cached && Date.now() - (this.convertSrcExistsAt.get(id) ?? 0) < LocalCacheManager.CONVERT_SRC_EXISTS_TTL_MS) {
            if (isTauriAssetUrlUnderCurrentCacheRoot(cached)) return cached;
            this.invalidateConvertSrcCache(id);
        }
        // Phase2：tauri.conf 静态 scope 为空，依赖运行时登记用户缓存根
        if (!this.lastAssetProtocolRoot) {
            await this.registerAssetProtocolScope(this.directoryPathTauri);
        }
        const abs = joinPath(this.directoryPathTauri, this.manifest.assets[id].fileName);
        try {
            // 同一时刻多个缩略图的检查合并成一次 IPC
            if (!(await batchedPathExists(abs))) {
                this.invalidateConvertSrcCache(id);
                return null;
            }
        } catch {
            this.invalidateConvertSrcCache(id);
            return null;
        }
        // 始终按当前 manifest 绝对路径生成，避免换名落盘后仍返回旧 URL → asset.localhost 500
        const src = await this.convertAbsolutePathToSrc(abs);
        if (src) {
            this.convertFileSrcByAssetId.set(id, src);
            this.convertSrcExistsAt.set(id, Date.now());
            this.capConvertSrcCache();
        } else {
            this.invalidateConvertSrcCache(id);
        }
        return src;
    }

    /**
     * 登记已存在于磁盘的素材：只更新 manifest / convertFileSrc 缓存，不接收 Blob、不 writeFile。
     * 用于 Rust `download_url_to_local_asset` 直写落盘后的前端登记。
     */
    async registerExistingAsset(
        meta: {
            assetId: string;
            relativePath: string;
            mimeType: string;
            size: number;
            remoteUrl?: string;
            absolutePath?: string;
            contentHash?: string;
        },
        options?: { skipFlush?: boolean },
    ): Promise<boolean> {
        if (!this.manifest) return false;
        if (!this.directoryHandle && !this.directoryPathTauri) return false;

        const assetId = String(meta.assetId || '').trim();
        const relativePath = String(meta.relativePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!assetId || !relativePath) return false;
        if (relativePath.includes('..') || /^[A-Za-z]:/.test(relativePath) || relativePath.startsWith('/')) {
            console.warn('[LocalCacheManager] registerExistingAsset rejected unsafe path:', relativePath);
            return false;
        }

        invalidateLocalObjectUrl(this.objectUrlKey(assetId));
        this.invalidateConvertSrcCache(assetId);

        this.restoreManifestAsset(assetId, {
            fileName: relativePath,
            mimeType: meta.mimeType || 'application/octet-stream',
            size: Math.max(0, Number(meta.size) || 0),
            cachedAt: Date.now(),
            remoteUrl: meta.remoteUrl || undefined,
            contentHash: meta.contentHash || undefined,
        });
        if (options?.skipFlush) {
            this.scheduleManifestWrite();
        }

        const abs =
            String(meta.absolutePath || '').trim() ||
            (this.directoryPathTauri ? joinPath(this.directoryPathTauri, relativePath) : '');
        if (abs) {
            const src = await this.convertAbsolutePathToSrc(abs);
            if (src) {
                this.convertFileSrcByAssetId.set(assetId, src);
                this.convertSrcExistsAt.set(assetId, Date.now());
                this.capConvertSrcCache();
            }
        }

        // 缩略图：延后读盘一次生成（不写 IDB 原图）；失败不影响主展示
        const mime = meta.mimeType || '';
        const isThumbId =
            assetId.startsWith('preview_') ||
            assetId.startsWith('thumb_') ||
            assetId.endsWith('_thumbnail');
        if (!isThumbId && mime.startsWith('image/') && (meta.size || 0) > 50 * 1024) {
            void this._scheduleThumbnailsAfterRegister(assetId).catch(() => {});
        }

        console.log(
            `[LocalCacheManager] ✅ Registered existing asset ${assetId} -> ${relativePath} (${((meta.size || 0) / 1024).toFixed(1)} KB)`,
        );
        if (!options?.skipFlush) {
            await this.flushManifest();
        }
        return true;
    }

    /**
     * 打开引用式项目：旧 cacheDir 下的文件拷入当前缓存根并登记 manifest。
     * 当前目录已有该 asset 且文件在盘上则跳过。
     */
    async adoptAbsoluteFilesIntoCache(
        items: Array<{ assetId: string; absolutePath: string }>,
        savedCacheDir?: string,
    ): Promise<number> {
        const currentDir = String(this.directoryPathTauri || '').trim();
        if (!currentDir || !this.manifest || items.length === 0) return 0;

        const currentNorm = currentDir.replace(/\\/g, '/').replace(/\/+$/, '');
        const savedNorm = String(savedCacheDir || '').replace(/\\/g, '/').replace(/\/+$/, '');
        const copies: Array<{ src: string; dest: string; assetId: string; relativePath: string; mimeType: string }> = [];
        const registerOnly: Array<{ assetId: string; relativePath: string; absolutePath: string; mimeType: string }> = [];

        const relativeFromAbs = (abs: string): string | null => {
            const a = abs.replace(/\\/g, '/');
            const tryRoot = (root: string): string | null => {
                if (!root) return null;
                if (a.toLowerCase().startsWith(root.toLowerCase() + '/')) {
                    const rel = a.slice(root.length).replace(/^\/+/, '');
                    if (!rel || rel.includes('..')) return null;
                    return rel;
                }
                return null;
            };
            return (
                tryRoot(savedNorm) ||
                tryRoot(currentNorm) ||
                (a.match(/\/((?:images|videos|audio|local|thumbnails|other)\/[^/]+)$/i)?.[1] ?? null)
            );
        };

        const mimeFromPath = (p: string): string => {
            if (/\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(p)) return 'video/mp4';
            if (/\.(mp3|wav|m4a|aac)(\?|#|$)/i.test(p)) return 'audio/mpeg';
            if (/\.png(\?|#|$)/i.test(p)) return 'image/png';
            if (/\.webp(\?|#|$)/i.test(p)) return 'image/webp';
            if (/\.gif(\?|#|$)/i.test(p)) return 'image/gif';
            if (/\.jpe?g(\?|#|$)/i.test(p)) return 'image/jpeg';
            return 'application/octet-stream';
        };

        for (const item of items) {
            const assetId = String(item.assetId || '').trim();
            const abs = String(item.absolutePath || '').trim();
            if (!assetId || !abs) continue;

            const existingRel = this.manifest.assets[assetId]?.fileName;
            if (existingRel) {
                try {
                    if (await exists(joinPath(currentDir, existingRel))) continue;
                } catch {
                    /* 盘上缺失则尝试从旧路径回收 */
                }
            }

            let srcExists = false;
            try {
                srcExists = await exists(abs);
            } catch {
                srcExists = false;
            }
            if (!srcExists) continue;

            const mime = mimeFromPath(abs);
            const relativePath =
                relativeFromAbs(abs) ||
                `${mime.startsWith('video/') ? 'videos' : mime.startsWith('audio/') ? 'audio' : 'images'}/${abs.replace(/\\/g, '/').split('/').pop() || `${assetId}.bin`}`;
            if (relativePath.includes('..')) continue;

            const dest = joinPath(currentDir, relativePath);
            const destNorm = dest.replace(/\\/g, '/').toLowerCase();
            const srcNorm = abs.replace(/\\/g, '/').toLowerCase();
            const destMime = mimeFromPath(relativePath);
            if (destNorm === srcNorm) {
                registerOnly.push({ assetId, relativePath, absolutePath: dest, mimeType: destMime });
                continue;
            }
            copies.push({ src: abs, dest, assetId, relativePath, mimeType: destMime });
        }

        let adopted = 0;
        if (copies.length > 0) {
            const COPY_BATCH = 40;
            for (let i = 0; i < copies.length; i += COPY_BATCH) {
                const slice = copies.slice(i, i + COPY_BATCH);
                try {
                    await invoke<{ succeeded: number; failures: string[] }>('copy_local_files_batch', {
                        items: slice.map((c) => ({ src: c.src, dest: c.dest })),
                    });
                } catch (e) {
                    console.warn('[LocalCacheManager] adoptAbsoluteFilesIntoCache copy failed:', e);
                    continue;
                }
                for (const c of slice) {
                    try {
                        if (!(await exists(c.dest))) continue;
                    } catch {
                        continue;
                    }
                    const ok = await this.registerExistingAsset(
                        {
                            assetId: c.assetId,
                            relativePath: c.relativePath,
                            mimeType: c.mimeType,
                            size: 0,
                            absolutePath: c.dest,
                        },
                        { skipFlush: true },
                    );
                    if (ok) adopted += 1;
                }
            }
        }
        for (const r of registerOnly) {
            const ok = await this.registerExistingAsset(
                {
                    assetId: r.assetId,
                    relativePath: r.relativePath,
                    mimeType: r.mimeType,
                    size: 0,
                    absolutePath: r.absolutePath,
                },
                { skipFlush: true },
            );
            if (ok) adopted += 1;
        }
        if (adopted > 0) {
            await this.flushManifest();
        }
        return adopted;
    }

    private async _scheduleThumbnailsAfterRegister(assetId: string): Promise<void> {
        try {
            // Rust 已写 preview_{id}.jpg 时禁止再读整张原图进 JS 做 WebP「升级」（会删旧路径 → 500）
            if (this.hasThumbnail(assetId, 'preview')) return;
            const { persistHistoryListThumbnailFromLocalAsset } = await import(
                '../utils/globalOssMaterial'
            );
            await persistHistoryListThumbnailFromLocalAsset(assetId);
        } catch {
            /* ignore */
        }
    }

    /**
     * 设置目录句柄（用户选择目录后调用，仅浏览器）
     */
    async setDirectoryHandle(handle: FileSystemDirectoryHandle | null): Promise<void> {
        this.directoryHandle = handle;
        this.directoryPathTauri = null; // 浏览器模式下清空 Tauri 路径
        setCurrentLocalCacheRoot(null);
        // 【修复】切换目录后重置各 SQLite 客户端，避免 history 等继续读写旧目录 DB
        resetHistorySqliteClientState();
        // 旧目录的待写 Blob 不得串入新目录：切换前清空挂起的批量写入
        this.clearPendingAssetQueue();
        if (handle) {
            // Workbench recreates its host-backed handle at every launch. Only native
            // File System Access handles can be structured-cloned into IndexedDB.
            if (handle !== getWorkbenchDirectory()) {
                try {
                    await saveHandleToIDB(handle);
                } catch (e) {
                    console.warn('[LocalCacheManager] Failed to persist handle to IDB:', e);
                }
            }
            await this.loadManifest();
            // 【关键】注册全局资源监听器，确保新资源自动缓存到本地
            this._registerAssetListener();
            this._scheduleSyncSavedSkillsToPromptWords();
            this._schedulePushScreenwritingFromLocalStorage();
            this._schedulePushChatFromLocalStorage();
            this._scheduleSyncMediaHostingOssConfig();
            this._scheduleMigrateLocalStorageToDisk();
            dispatchCacheDirectoryReady();
        } else {
            this.manifest = null;
            this.clearIndexes();
            this.manifestDirtyAssetIds.clear();
            this.manifestDeletedAssetIds.clear();
            this._unregisterAssetListener();
        }
    }

    /**
     * 【Tauri】设置缓存目录路径（Mac/Windows 打包后路径持久化，刷新不需重新授权）
     */
    async setDirectoryPathTauri(path: string | null): Promise<void> {
        let resolved = path;
        if (resolved) {
            resolved = await resolveDesktopCachePath(resolved);
        }
        if (resolved === this.directoryPathTauri && this.manifest !== null) {
            return;
        }
        if (normalizeCachePath(resolved || '') !== normalizeCachePath(this.directoryPathTauri || '')) {
            cacheWritableProbePath = '';
        }
        this.directoryPathTauri = resolved;
        setCurrentLocalCacheRoot(resolved);
        this.directoryHandle = null;
        this.convertFileSrcByAssetId.clear();
        this.convertSrcExistsAt.clear();
        // 旧目录的待写 Blob 不得串入新目录：切换前清空挂起的批量写入
        this.clearPendingAssetQueue();
        resetManifestSqliteClientState();
        resetOssIndexSqliteClientState();
        resetHistorySqliteClientState();
        if (path) {
            await this.registerAssetProtocolScope(resolved);
            await this.loadManifest();
            this._registerAssetListener();
            console.log('[LocalCacheManager] Tauri cache path set:', path);
            this._scheduleSyncSavedSkillsToPromptWords();
            this._schedulePushScreenwritingFromLocalStorage();
            this._schedulePushChatFromLocalStorage();
            this._scheduleSyncMediaHostingOssConfig();
            this._scheduleMigrateLocalStorageToDisk();
            dispatchCacheDirectoryReady();
        } else {
            this.manifest = null;
            this.clearIndexes();
            this.manifestDirtyAssetIds.clear();
            this.manifestDeletedAssetIds.clear();
            this._unregisterAssetListener();
        }
    }

    /**
     * 获取当前 Tauri 缓存目录路径（仅 Tauri 模式有值）
     */
    getDirectoryPathTauri(): string | null {
        return this.directoryPathTauri;
    }

    /**
     * 获取当前目录句柄
     */
    getDirectoryHandle(): FileSystemDirectoryHandle | null {
        return this.directoryHandle;
    }

    /**
     * 检查本地缓存是否可用
     */
    isAvailable(): boolean {
        return this.directoryHandle !== null || this.directoryPathTauri !== null;
    }

    /**
     * 【修复】从 IndexedDB 恢复持久化的目录句柄
     * 优先用 queryPermission（不需要用户交互），再尝试 requestPermission
     */
    async restoreFromIDB(): Promise<boolean> {
        if (this.directoryHandle) return true;

        try {
            const savedHandle = await loadHandleFromIDB();
            if (!savedHandle) {
                console.log('[LocalCacheManager] No saved directory handle found in IDB');
                return false;
            }

            const handle = savedHandle as FsDirectoryHandleWithPermission;

            // 第一步：用 queryPermission 检查现有权限（不需要用户交互）
            let permission: PermissionState = 'prompt';
            try {
                if (handle.queryPermission) {
                    permission = await handle.queryPermission({ mode: 'readwrite' });
                    console.log('[LocalCacheManager] queryPermission result:', permission);
                }
            } catch {
                console.warn('[LocalCacheManager] queryPermission not supported, trying requestPermission directly');
            }

            // 第二步：如果不是 granted，尝试 requestPermission（可能需要用户交互）
            if (permission !== 'granted') {
                try {
                    if (!handle.requestPermission) return false;
                    permission = await handle.requestPermission({ mode: 'readwrite' });
                    console.log('[LocalCacheManager] requestPermission result:', permission);
                } catch (e) {
                    console.warn('[LocalCacheManager] requestPermission failed (likely no user gesture):', e);
                    return false;
                }
            }

            if (permission === 'granted') {
                this.directoryHandle = savedHandle;
                await this.loadManifest();
                this._registerAssetListener();
                console.log(`[LocalCacheManager] ✅ Directory restored from IDB: ${savedHandle.name}, ${Object.keys(this.manifest?.assets || {}).length} assets in manifest`);
                dispatchCacheDirectoryReady();
                return true;
            } else {
                console.warn('[LocalCacheManager] Permission not granted:', permission);
                return false;
            }
        } catch (error) {
            console.warn('[LocalCacheManager] Failed to restore from IDB:', error);
            return false;
        }
    }

    /**
     * 确保缓存根可读：
     * - Tauri / Electron：恢复持久化目录、manifest 与 asset protocol scope；
     * - 浏览器：恢复 IndexedDB DirectoryHandle。
     *
     * 读路径也必须走桌面恢复。否则打包版在内存回收后的二次解析中，
     * 可能先生成 asset.localhost URL、后登记 scope，首次 onError 后长期黑块。
     */
    ensureRestored(): Promise<boolean> {
        if (isDesktopPathCacheEnv()) {
            if (this.directoryPathTauri && this.manifest) {
                if (!this.lastAssetProtocolRoot) {
                    return this.registerAssetProtocolScope(this.directoryPathTauri).then(
                        () => true,
                        () => false,
                    );
                }
                return Promise.resolve(true);
            }
            if (!this._restorePromise) {
                this._restorePromise = ensureCacheRootReadyForWrite().then((result) => {
                    if (!result) {
                        // 失败时立即清除，允许下次读盘或用户交互重试
                        this._restorePromise = null;
                    }
                    return result;
                });
            }
            return this._restorePromise;
        }
        if (this.directoryHandle) return Promise.resolve(true);
        if (!this._restorePromise) {
            this._restorePromise = this.restoreFromIDB().then(result => {
                if (!result) {
                    // 失败时立即清除，允许下次调用时重试
                    this._restorePromise = null;
                }
                return result;
            });
        }
        return this._restorePromise;
    }

    /**
     * 获取内存中的 manifest
     */
    getManifest(): ManifestFile | null {
        return this.manifest;
    }

    /**
     * 确保 manifest 已从磁盘加载（弹窗打开时刷新统计用）
     * 已加载则直接返回：启动迁移 / 历史自愈 / 打开项目等路径对同一份 manifest
     * 重复调用时，不再整表重读快照（大 manifest 下省一次全量 IPC + JSON.parse）。
     */
    async ensureManifestLoaded(): Promise<void> {
        if (this.manifest) return;
        if (this.directoryPathTauri || this.directoryHandle) {
            await this.loadManifest();
        }
    }

    /**
     * 检查某个 asset 是否在本地缓存中
     */
    hasAsset(assetId: string): boolean {
        return !!this.manifest?.assets[assetId];
    }

    async getAssetSourcePath(assetId: string): Promise<string | null> {
        if (!this.directoryPathTauri || !this.manifest?.assets[assetId]?.fileName) return null;
        return joinPath(this.directoryPathTauri, this.manifest.assets[assetId].fileName);
    }

    /**
     * 仅从 manifest 读取元数据（不读磁盘上的二进制文件），供下载命名等场景使用
     */
    getAssetManifestMeta(assetId: string): Pick<ManifestAsset, 'fileName' | 'mimeType' | 'size'> | null {
        if (!this.manifest?.assets[assetId]) return null;
        const e = this.manifest.assets[assetId];
        return { fileName: e.fileName, mimeType: e.mimeType, size: e.size };
    }

    // ===== 子目录管理 =====

    /**
     * 根据 MIME 类型获取分类子目录名
     */
    private getSubdirectoryName(mimeType: string): string {
        const mime = String(mimeType || '');
        if (mime.startsWith('image/')) return 'images';
        if (mime.startsWith('video/')) return 'videos';
        if (mime.startsWith('audio/')) return 'audio';
        return 'other';
    }

    /**
     * 获取或创建子目录
     */
    private async getSubdirectory(name: string): Promise<FileSystemDirectoryHandle | null> {
        if (!this.directoryHandle) return null;
        try {
            return await this.directoryHandle.getDirectoryHandle(name, { create: true });
        } catch (error) {
            console.error(`[LocalCacheManager] Failed to get/create subdirectory '${name}':`, error);
            return null;
        }
    }

    /**
     * 根据 MIME 类型确定文件扩展名
     */
    private getExtension(mimeType: string): string {
        const mime = String(mimeType || '');
        if (getWorkbenchDirectory()) {
            const formats: Record<string, string> = {
                'model/gltf-binary':'glb', 'audio/x-wav':'wav', 'audio/wave':'wav', 'audio/mpeg':'mp3', 'audio/x-m4a':'m4a',
                'audio/mp4':'m4a', 'video/quicktime':'mov', 'video/x-m4v':'m4v', 'video/x-matroska':'mkv',
            };
            const preferred = formats[mime.toLowerCase().split(';')[0]];
            if (preferred) return preferred;
        }
        if (mime.startsWith('image/')) {
            const ext = mime.split('/')[1] || 'png';
            return ext === 'jpeg' ? 'jpg' : ext;
        }
        if (mime.startsWith('video/')) return mime.split('/')[1] || 'mp4';
        if (mime.startsWith('audio/')) return mime.split('/')[1] || 'mp3';
        return 'bin';
    }

    /**
     * manifest 记录的相对路径（或绝对路径）对应文件是否仍在磁盘上。
     * remoteUrl / 内容指纹去重复用前必须校验，否则会指向已删文件（Tauri read 报 os error 2）。
     */
    private async isManifestFilePresentOnDisk(fileName: string): Promise<boolean> {
        const fn = fileName.replace(/\\/g, '/');
        try {
            if (this.directoryPathTauri) {
                const looksAbs = /^[A-Za-z]:\//.test(fn) || fn.startsWith('/');
                const full = looksAbs ? fn : joinPath(this.directoryPathTauri, fn);
                return await batchedPathExists(full);
            }
            if (this.directoryHandle) {
                const parts = fn.split('/').filter(Boolean);
                if (parts.length >= 2) {
                    const subdirName = parts[0]!;
                    const rest = parts.slice(1).join('/');
                    const subdir = await this.directoryHandle.getDirectoryHandle(subdirName, { create: false });
                    await subdir.getFileHandle(rest, { create: false });
                    return true;
                }
            }
        } catch {
            return false;
        }
        return false;
    }

    private hasOtherIndexedFileReferences(assetId: string, fileName: string): boolean {
        const key = fileName.replace(/\\/g, '/');
        const set = this.filePathIndex.get(key);
        if (!set || set.size === 0) return false;
        if (set.size > 1) return true;
        return !set.has(assetId);
    }

    /** 启动后仅凭字符串拼接预填 preview_* / thumb_* 的 convertFileSrc，供轻壳/远景首帧零 IPC 秒出图。 */
    private warmPreviewConvertFileSrcs(): void {
        if (!this.directoryPathTauri || !this.manifest?.assets) return;
        const root = this.directoryPathTauri;
        void import('@tauri-apps/api/core')
            .then(({ convertFileSrc }) => {
                if (this.directoryPathTauri !== root || !this.manifest?.assets) return;
                let filled = 0;
                for (const [id, asset] of Object.entries(this.manifest.assets)) {
                    if (filled >= LocalCacheManager.CONVERT_SRC_URL_CACHE_MAX) break;
                    if (!id.startsWith('preview_') && !id.startsWith('thumb_') && !id.endsWith('_thumbnail')) continue;
                    if (!asset?.fileName || this.convertFileSrcByAssetId.has(id)) continue;
                    const abs = joinPath(root, asset.fileName).replace(/\\/g, '/');
                    if (!isLocalPathUnderCurrentCacheRoot(abs)) continue;
                    const src = convertFileSrc(abs);
                    if (src) {
                        this.convertFileSrcByAssetId.set(id, src);
                        filled += 1;
                    }
                }
            })
            .catch(() => {});
    }

    /**
     * 覆盖写成功后清理旧路径文件（跨天/换子目录/换扩展名时），避免孤儿文件累积。
     * 仅当新路径不同、且无其他 assetId 引用旧路径时才删除；删除失败不阻断主流程。
     */
    private async removeStaleAssetFileIfUnreferenced(
        assetId: string,
        staleEntry: ManifestAsset | undefined,
        newRelativePath?: string,
    ): Promise<void> {
        const oldPath = staleEntry?.fileName;
        if (!oldPath || !newRelativePath || oldPath === newRelativePath || !this.manifest) return;
        if (this.hasOtherIndexedFileReferences(assetId, oldPath)) return;
        try {
            if (!(await this.isManifestFilePresentOnDisk(oldPath))) return;
            if (this.directoryPathTauri) {
                await remove(joinPath(this.directoryPathTauri, oldPath));
            } else if (this.directoryHandle) {
                const parts = oldPath.split('/');
                if (parts.length >= 2) {
                    const subdirName = parts[0]!;
                    const subdir = await this.directoryHandle.getDirectoryHandle(subdirName, { create: false });
                    await subdir.removeEntry(parts.slice(1).join('/'));
                }
            }
        } catch (err) {
            if (!this.isFileNotFoundError(err)) {
                console.warn('[LocalCacheManager] Failed to remove stale asset file on overwrite:', oldPath, err);
            }
        }
    }

    private restoreManifestAsset(assetId: string, asset: ManifestAsset): void {
        if (!this.manifest) return;
        // 写入侧净化：data:/blob: 内联载荷不得作为 remoteUrl 进 manifest（防 base64 撑爆 SQLite/快照）
        if (asset?.remoteUrl && sanitizeManifestRemoteUrl(asset.remoteUrl) === undefined) {
            asset = { ...asset, remoteUrl: undefined };
        }
        this.manifest.assets[assetId] = asset;
        if (this.deletedAssetIdSet.delete(assetId) && this.manifest.deletedAssetIds?.length) {
            this.manifest.deletedAssetIds = this.manifest.deletedAssetIds.filter((id) => id !== assetId);
        }
        // 增量 SQLite 写入：只 upsert 变更条目
        this.manifestDirtyAssetIds.add(assetId);
        this.manifestDeletedAssetIds.delete(assetId);
        this.manifestDirty = true;
        this.indexAsset(assetId, asset);
    }

    private deleteManifestAsset(assetId: string): void {
        if (!this.manifest) return;
        delete this.manifest.assets[assetId];
        if (!this.deletedAssetIdSet.has(assetId)) {
            this.deletedAssetIdSet.add(assetId);
            if (!this.manifest.deletedAssetIds) this.manifest.deletedAssetIds = [];
            this.manifest.deletedAssetIds.push(assetId);
            // 超过 5500 条才批量裁剪一次，避免每次删除都 new Set(5000) + Array.from()
            if (this.manifest.deletedAssetIds.length > 5500) {
                this.manifest.deletedAssetIds = this.manifest.deletedAssetIds.slice(-5000);
                this.deletedAssetIdSet = new Set(this.manifest.deletedAssetIds);
            }
        }
        // 增量 SQLite 写入：只 tombstone/delete 变更条目
        this.manifestDirtyAssetIds.delete(assetId);
        this.manifestDeletedAssetIds.add(assetId);
        this.manifestDirty = true;
        this.unindexAsset(assetId);
    }

    // ===== 去重索引（remoteUrl / contentHash → assetIds）=====

    private indexAsset(assetId: string, asset: ManifestAsset): void {
        if (!asset) return;
        const prev = this.assetIndexKeys.get(assetId);
        if (prev) {
            if (prev.urlKey !== undefined) this.urlIndex.get(prev.urlKey)?.delete(assetId);
            if (prev.hashKey !== undefined) this.hashIndex.get(prev.hashKey)?.delete(assetId);
            if (prev.pathKey !== undefined) this.pathIndex.get(prev.pathKey)?.delete(assetId);
            if (prev.fileKey !== undefined) this.filePathIndex.get(prev.fileKey)?.delete(assetId);
        }
        let urlKey: string | undefined;
        let pathKey: string | undefined;
        if (typeof asset.remoteUrl === 'string' && asset.remoteUrl.trim()) {
            urlKey = asset.remoteUrl;
            let s = this.urlIndex.get(urlKey);
            if (!s) {
                s = new Set();
                this.urlIndex.set(urlKey, s);
            }
            s.add(assetId);
            try {
                pathKey = new URL(urlKey).pathname || undefined;
            } catch { /* 非绝对 URL 不进路径索引 */ }
            if (pathKey) {
                let p = this.pathIndex.get(pathKey);
                if (!p) {
                    p = new Set();
                    this.pathIndex.set(pathKey, p);
                }
                p.add(assetId);
            }
        }
        let hashKey: string | undefined;
        if (typeof asset.contentHash === 'string' && asset.contentHash.trim()) {
            hashKey = asset.contentHash;
            let s = this.hashIndex.get(hashKey);
            if (!s) {
                s = new Set();
                this.hashIndex.set(hashKey, s);
            }
            s.add(assetId);
        }
        let fileKey: string | undefined;
        if (typeof asset.fileName === 'string' && asset.fileName.trim()) {
            fileKey = asset.fileName.replace(/\\/g, '/');
            let f = this.filePathIndex.get(fileKey);
            if (!f) {
                f = new Set();
                this.filePathIndex.set(fileKey, f);
            }
            f.add(assetId);
        }
        this.assetIndexKeys.set(assetId, { urlKey, hashKey, pathKey, fileKey });
    }

    private unindexAsset(assetId: string): void {
        const prev = this.assetIndexKeys.get(assetId);
        if (prev) {
            if (prev.urlKey !== undefined) this.urlIndex.get(prev.urlKey)?.delete(assetId);
            if (prev.hashKey !== undefined) this.hashIndex.get(prev.hashKey)?.delete(assetId);
            if (prev.pathKey !== undefined) this.pathIndex.get(prev.pathKey)?.delete(assetId);
            if (prev.fileKey !== undefined) this.filePathIndex.get(prev.fileKey)?.delete(assetId);
        }
        this.assetIndexKeys.delete(assetId);
    }

    private clearIndexes(): void {
        this.urlIndex.clear();
        this.hashIndex.clear();
        this.pathIndex.clear();
        this.filePathIndex.clear();
        this.assetIndexKeys.clear();
    }

    private rebuildIndexes(): void {
        this.clearIndexes();
        this.deletedAssetIdSet = new Set(this.manifest?.deletedAssetIds || []);
        if (!this.manifest) return;
        for (const [id, a] of Object.entries(this.manifest.assets)) {
            if (a) this.indexAsset(id, a);
        }
        this.warmPreviewConvertFileSrcs();
    }

    /** 按 remoteUrl 精确查找 assetId（替代 O(N) 全表扫描） */
    findAssetIdsByRemoteUrl(remoteUrl: string): string[] {
        const key = String(remoteUrl || '').trim();
        if (!key) return [];
        return Array.from(this.urlIndex.get(key) ?? []);
    }

    /** 按 remoteUrl 的 pathname 查找 assetId（替代逐条 new URL 的 O(N) 扫描） */
    findAssetIdsByRemotePathname(pathname: string): string[] {
        if (!pathname) return [];
        return Array.from(this.pathIndex.get(pathname) ?? []);
    }

    /** 按 contentHash 精确查找 assetId（替代 O(N) 全表扫描） */
    findAssetIdsByContentHash(contentHash: string): string[] {
        const key = String(contentHash || '').trim();
        if (!key) return [];
        return Array.from(this.hashIndex.get(key) ?? []);
    }

    /**
     * 磁盘上已无该文件时，移除 manifest 中所有仍指向该路径的条目，避免后续去重复用幽灵路径。
     */
    private purgeManifestEntriesForMissingFile(fileName: string): void {
        if (!this.manifest) return;
        const norm = fileName.replace(/\\/g, '/');
        const ids = Array.from(this.filePathIndex.get(norm) ?? []);
        let removed = false;
        for (const id of ids) {
            if (this.manifest.assets[id]) {
                this.deleteManifestAsset(id);
                removed = true;
            }
        }
        if (removed) {
            this.scheduleManifestWrite();
            // 正常自愈（例如用户手动删过 local/ 下文件），用 debug 避免控制台误报成「错误」
            console.debug(`[LocalCacheManager] Purged manifest entries for missing file: ${norm}`);
        }
    }

    /**
     * 计算完整 Blob SHA-256，避免头尾相同但中间不同的大文件被错误去重。
     * digest 由 WebCrypto 在后台线程执行；主线程成本主要是 arrayBuffer() 整块拷贝，
     * 所以调用方可传入已读出的字节，与写盘共用同一份。
     */
    private async computeBlobFingerprint(blob: Blob, bytes?: ArrayBuffer): Promise<string> {
        if (typeof crypto === 'undefined' || !crypto.subtle) return '';
        const hashBuffer = await crypto.subtle.digest('SHA-256', bytes ?? await blob.arrayBuffer());
        return Array.from(new Uint8Array(hashBuffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
    }

    // ===== Manifest 管理 =====

    private parseManifestText(text: string): ManifestFile | null {
        try {
            const parsed = JSON.parse(text) as ManifestFile;
            if (!parsed || typeof parsed !== 'object' || !parsed.assets || typeof parsed.assets !== 'object') return null;
            parsed.revision = Number(parsed.revision || 0);
            // JSON 降级/迁移路径同样净化：data:/blob: 内联载荷不进内存 manifest（防写回 SQLite 时重新污染）
            if (parsed.assets) {
                for (const a of Object.values(parsed.assets)) {
                    const ru = a && typeof a.remoteUrl === 'string' ? a.remoteUrl.trim() : '';
                    if (ru && (/^data:/i.test(ru) || /^blob:/i.test(ru))) {
                        a.remoteUrl = undefined;
                    }
                }
            }
            return parsed;
        } catch {
            return null;
        }
    }

    private async loadTauriManifestCandidate(path: string): Promise<ManifestFile | null> {
        try {
            const data = await readFile(path);
            const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
            return this.parseManifestText(text);
        } catch {
            return null;
        }
    }

    private async loadFsmManifestCandidate(fileName: string): Promise<ManifestFile | null> {
        if (!this.directoryHandle) return null;
        try {
            const fileHandle = await this.directoryHandle.getFileHandle(fileName, { create: false });
            const file = await fileHandle.getFile();
            return this.parseManifestText(await file.text());
        } catch {
            return null;
        }
    }

    private async writeFsmManifestBackup(): Promise<void> {
        if (!this.directoryHandle) return;
        try {
            const source = await this.directoryHandle.getFileHandle('manifest.json', { create: false });
            const file = await source.getFile();
            const text = await file.text();
            const backup = await this.directoryHandle.getFileHandle('manifest.json.bak', { create: true });
            const writable = await backup.createWritable();
            await writable.write(text);
            await writable.close();
        } catch {
            /* no existing manifest to back up */
        }
    }

    /** 从本地目录加载 manifest（Tauri：SQLite 优先，JSON 迁移/双写）；损坏时优先恢复备份。 */
    private async loadManifest(): Promise<void> {
        // 重新载入前清空增量脏集合，避免与上一次会话残留混写
        this.manifestDirtyAssetIds.clear();
        this.manifestDeletedAssetIds.clear();
        this.incrementalDeleteBudget = 0;
        this.manifestDirty = false;
        if (this.directoryPathTauri) {
            const cacheRoot = this.directoryPathTauri;
            resetManifestSqliteClientState();
            const path = joinPath(cacheRoot, 'manifest.json');
            const loadJson = async (): Promise<ManifestFile | null> => {
                let json = await this.loadTauriManifestCandidate(path);
                if (!json) {
                    json = await this.loadTauriManifestCandidate(`${path}.bak`);
                }
                return json;
            };

            try {
                await ensureManifestSqlite(cacheRoot);
                await migrateManifestJsonToSqliteIfNeeded(loadJson, cacheRoot);
                const fromSql = await manifestSqliteLoadManifest(cacheRoot);
                if (fromSql && Object.keys(fromSql.assets || {}).length > 0) {
                    // 读取侧自愈：剥离历史遗留的 data:/blob: 内联 remoteUrl 并回写 SQLite，
                    // 否则大 payload 每次启动仍会被 Rust 全量读出过 IPC（曾把 SQLite 撑到 68MB）
                    const touched = this.stripInlineRemoteUrls(fromSql.assets);
                    this.manifest = fromSql;
                    this.rebuildIndexes();
                    if (touched.length > 0) {
                        console.log(
                            `[LocalCacheManager] 已剥离 ${touched.length} 条内联 data:/blob: remoteUrl 并回写清理 manifest`,
                        );
                        for (const id of touched) this.manifestDirtyAssetIds.add(id);
                        this.manifestDirty = true;
                        await this.flushManifest().catch(() => {});
                    }
                    console.log(
                        `[LocalCacheManager] Manifest loaded from SQLite: ${Object.keys(this.manifest.assets).length} assets`,
                    );
                    return;
                }
            } catch (e) {
                console.warn('[LocalCacheManager] manifest SQLite load failed:', e);
            }

            this.manifest = await this.loadTauriManifestCandidate(path);
            this.rebuildIndexes();
            if (!this.manifest) {
                this.manifest = await this.loadTauriManifestCandidate(`${path}.bak`);
                this.rebuildIndexes();
                if (this.manifest) {
                    // 从 .bak 恢复：增量 flush 的脏集合为空，需先做一次全量同步把恢复内容写回 SQLite
                    this.manifestDirty = true;
                    await manifestSqliteApplyManifest(this.manifest, cacheRoot).catch(() => {});
                    await this.flushManifest();
                    return;
                }
            }
            if (!this.manifest) {
                this.manifest = {
                    version: '1.0',
                    revision: 0,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                    assets: {},
                };
            } else {
                console.log(
                    `[LocalCacheManager] Manifest loaded from JSON: ${Object.keys(this.manifest.assets).length} assets`,
                );
                void manifestSqliteApplyManifest(this.manifest, cacheRoot).catch(() => {});
            }
            return;
        }
        if (!this.directoryHandle) return;

        this.manifest = await this.loadFsmManifestCandidate('manifest.json');
        this.rebuildIndexes();
        if (!this.manifest) {
            this.manifest = await this.loadFsmManifestCandidate('manifest.json.bak');
            this.rebuildIndexes();
            if (this.manifest) {
                console.warn('[LocalCacheManager] Recovered manifest from manifest.json.bak');
                this.manifestDirty = true;
                await this.flushManifest();
            }
        }
        if (!this.manifest) {
            this.manifest = {
                version: '1.0',
                revision: 0,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                assets: {},
            };
            console.log('[LocalCacheManager] Created new manifest');
        } else {
            console.log(`[LocalCacheManager] Manifest loaded: ${Object.keys(this.manifest.assets).length} assets`);
        }
    }

    /**
     * 剥离资产里 data:/blob: 形式的 remoteUrl（内联载荷，不应持久化），
     * 返回被清理的 assetId 列表，供调用方标脏回写实现「读取侧自愈」。
     */
    private stripInlineRemoteUrls(assets: Record<string, ManifestAsset>): string[] {
        const touched: string[] = [];
        for (const [id, a] of Object.entries(assets)) {
            const ru = a && typeof a.remoteUrl === 'string' ? a.remoteUrl.trim() : '';
            if (ru && (/^data:/i.test(ru) || /^blob:/i.test(ru))) {
                a.remoteUrl = undefined;
                touched.push(id);
            }
        }
        return touched;
    }

    /**
     * 将 manifest 写入本地目录（防抖，合并频繁写入）
     * 优化：改为 300ms 防抖以加快本地缓存保存速度
     */
    private scheduleManifestWrite(): void {
        this.manifestDirty = true;
        if (this.manifestWriteTimer) clearTimeout(this.manifestWriteTimer);
        this.manifestWriteTimer = setTimeout(() => {
            void this.flushManifest({ respectCanvasInteraction: true });
        }, 300);
    }

    /**
     * 立即写入 manifest（用于导出前确保数据一致性）
     * Tauri：SQLite 权威，热路径不再整表写 manifest.json；SQL 失败才降级 JSON。
     * 拖动画布期间推迟 flush，避免整表 snapshot IPC 卡住主线程。
     * `force: true`：保存/退出路径跳过交互让位，必须落盘。
     */
    async flushManifest(options?: { respectCanvasInteraction?: boolean; force?: boolean }): Promise<void> {
        if (!this.manifest || !this.manifestDirty) return;
        if (options?.respectCanvasInteraction && !options?.force) {
            try {
                const { isCanvasViewInteracting, isCanvasGenerationBurst } = await import(
                    '../utils/canvasDragState'
                );
                if (isCanvasViewInteracting() || isCanvasGenerationBurst()) {
                    if (this.manifestWriteTimer) clearTimeout(this.manifestWriteTimer);
                    this.manifestWriteTimer = setTimeout(() => {
                        void this.flushManifest({ respectCanvasInteraction: true });
                    }, 400);
                    return;
                }
            } catch {
                /* ignore */
            }
        }
        if (this.manifestWriteTimer) {
            clearTimeout(this.manifestWriteTimer);
            this.manifestWriteTimer = null;
        }
        this.manifest.updatedAt = new Date().toISOString();
            this.manifest.revision = Number(this.manifest.revision || 0) + 1;
            const write = async () => {
                if (this.directoryPathTauri) {
                    const cacheRoot = this.directoryPathTauri;
                    const snapshotDirtyIds = Array.from(this.manifestDirtyAssetIds);
                    const snapshotDeletedIds = Array.from(this.manifestDeletedAssetIds);
                    try {
                        const sqliteReady = await ensureManifestSqlite(cacheRoot);
                        if (!sqliteReady) {
                            throw new Error('manifest sqlite unavailable');
                        }
                        this.incrementalDeleteBudget += snapshotDeletedIds.length;
                        if (this.incrementalDeleteBudget >= 1500) {
                            // 周期性全量对齐：裁剪 SQLite 墓碑表（manifest_deleted_ids），
                            // 避免增量 delete 让墓碑无限累积；快照写入同时覆盖 meta。
                            await manifestSqliteApplyManifest(this.manifest!, cacheRoot);
                            this.incrementalDeleteBudget = 0;
                        } else {
                            // 增量写入：只 upsert 变更、tombstone 删除，避免每次全量快照 IPC（大 manifest 下省 O(N) JSON）
                            const upsertIds = snapshotDirtyIds.filter(
                                (id) => this.manifest?.assets[id],
                            );
                            const CHUNK = 500;
                            for (let i = 0; i < upsertIds.length; i += CHUNK) {
                                const rows = upsertIds.slice(i, i + CHUNK).map((id) => ({
                                    id,
                                    asset: this.manifest!.assets[id]!,
                                }));
                                if (rows.length) await manifestSqliteUpsertAssets(rows, cacheRoot);
                            }
                            if (snapshotDeletedIds.length) {
                                await manifestSqliteDeleteIds(snapshotDeletedIds, cacheRoot);
                            }
                            // 同步 meta（revision / updatedAt 与内存一致；非关键路径，失败忽略）
                            await manifestSqliteSetMeta(
                                'revision',
                                String(Number(this.manifest?.revision || 0)),
                                cacheRoot,
                            ).catch(() => {});
                            await manifestSqliteSetMeta(
                                'updated_at',
                                this.manifest?.updatedAt || new Date().toISOString(),
                                cacheRoot,
                            ).catch(() => {});
                        }
                        // 仅清除本次快照已提交的脏 ID，避免清空异步写盘窗口内新产生的脏条目
                        for (const id of snapshotDirtyIds) this.manifestDirtyAssetIds.delete(id);
                        for (const id of snapshotDeletedIds) this.manifestDeletedAssetIds.delete(id);
                        return;
                    } catch (e) {
                        console.warn(
                            '[LocalCacheManager] manifest SQLite flush failed, fallback JSON:',
                            e,
                        );
                    }
                    // 降级：原子写 JSON（兼容旧工具 / 库损坏）—— 仅此时才 stringify
                    const body = JSON.stringify(this.manifest);
                    const path = joinPath(cacheRoot, 'manifest.json');
                    const mergedBody = await invoke<string>('write_local_manifest_atomic', {
                        path,
                        body,
                    });
                    const merged = JSON.parse(mergedBody) as ManifestFile;
                    this.manifest = merged;
                    this.rebuildIndexes();
                    for (const id of snapshotDirtyIds) this.manifestDirtyAssetIds.delete(id);
                    for (const id of snapshotDeletedIds) this.manifestDeletedAssetIds.delete(id);
                    this.incrementalDeleteBudget = 0;
                    try {
                        await manifestSqliteApplyManifest(merged, cacheRoot);
                    } catch {
                        /* ignore secondary */
                    }
                    return;
                }
                if (!this.directoryHandle) return;
                const body = JSON.stringify(this.manifest);
                await this.writeFsmManifestBackup();
                const fileHandle = await this.directoryHandle.getFileHandle('manifest.json', { create: true });
                const writable = await fileHandle.createWritable();
                await writable.write(body);
                await writable.close();
            };
            const runWrite = async () => {
                const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & {
                    locks?: { request: <T>(name: string, callback: () => Promise<T>) => Promise<T> };
                }).locks : undefined;
                if (locks) return locks.request('qiaodoumayi-local-cache-manifest', write);
                return write();
            };
            this.manifestWriteSequence = this.manifestWriteSequence.then(runWrite, runWrite);
            await this.manifestWriteSequence;
            const hasRemainingDirty =
                this.manifestDirtyAssetIds.size > 0 || this.manifestDeletedAssetIds.size > 0;
            this.manifestDirty = hasRemainingDirty;
            if (hasRemainingDirty) {
                this.scheduleManifestWrite();
            }
            console.log('[LocalCacheManager] Manifest flushed');
    }

    // ===== 资源写入 =====

    /**
     * 批量保存资源到本地缓存（并发写入，加快速度）
     */
    async saveAssetsBatch(
        assets: Array<{ assetId: string; blob: Blob; mimeType: string; remoteUrl?: string; subdirOverride?: string }>,
        concurrency: number = this.batchWriteConcurrency
    ): Promise<{ success: number; failed: number }> {
        let success = 0;
        let failed = 0;

        for (let i = 0; i < assets.length; i += concurrency) {
            const batch = assets.slice(i, i + concurrency);
            const results = await Promise.all(
                batch.map(a => 
                    this.saveAsset(a.assetId, a.blob, a.mimeType, a.remoteUrl, a.subdirOverride)
                        .then(ok => ok ? 1 : 0)
                        .catch(() => 0)
                )
            );
            success += results.reduce((sum, r) => sum + r, 0);
            failed += batch.length - results.reduce((sum, r) => sum + r, 0);
        }

        return { success, failed };
    }

    /**
     * 保存资源到本地缓存（分类存储 + 更新 manifest）
     * @param subdirOverride 可选，覆盖默认子目录（如 'thumbnails' 用于缩略图）
     */
    async saveAsset(
        assetId: string,
        blob: Blob,
        mimeType: string,
        remoteUrl?: string,
        subdirOverride?: string,
        options?: { forceReplace?: boolean },
    ): Promise<boolean> {
        if (!this.manifest) return false;
        if (!this.directoryHandle && !this.directoryPathTauri) return false;

        // 并发同 id 保存：用 Promise 链精确等待在飞写入完成，替代 16ms 轮询。
        const inflight = this.processingPromises.get(assetId);
        if (inflight) {
            await inflight.catch(() => {});
        }

        const staleEntry = this.manifest.assets[assetId];
        // 单次保存最多读一次字节、算一次完整 SHA-256；4K 图重复 arrayBuffer 会造成明显内存带宽尖峰。
        // Tauri 下写盘交给 Rust 并顺带返回哈希，只有写盘前就必须比对时才在 JS 侧计算。
        let fingerprintForWrite: string | undefined;
        let bytesPromise: Promise<ArrayBuffer> | null = null;
        const readBytes = () => (bytesPromise ??= blob.arrayBuffer());
        const fingerprintNow = async (): Promise<string> => {
            if (fingerprintForWrite) return fingerprintForWrite;
            const fingerprint = await this.computeBlobFingerprint(blob, await readBytes()).catch(() => '');
            fingerprintForWrite = fingerprint || undefined;
            return fingerprint;
        };
        if (staleEntry?.fileName && !options?.forceReplace) {
            const onDisk = await this.isManifestFilePresentOnDisk(staleEntry.fileName);
            if (onDisk) {
                // 尺寸或类型不同必然不是同一内容，不必整块读出算哈希
                if (
                    staleEntry.size === blob.size &&
                    staleEntry.mimeType === mimeType &&
                    staleEntry.contentHash
                ) {
                    const fingerprint = await fingerprintNow();
                    if (fingerprint && staleEntry.contentHash === fingerprint) return true;
                }
            } else {
                this.deleteManifestAsset(assetId);
                this.scheduleManifestWrite();
            }
        }

        if (staleEntry?.fileName && (options?.forceReplace || staleEntry.size !== blob.size || staleEntry.mimeType !== mimeType)) {
            invalidateLocalObjectUrl(this.objectUrlKey(assetId));
        }

        // 1. 仅对真实远程 URL 做 remoteUrl 去重（避免 file://autosave-local、file://canvas-import/ 等占位串误把多素材合并成一条）
        if (!options?.forceReplace && remoteUrl && (remoteUrl.startsWith('http://') || remoteUrl.startsWith('https://'))) {
            // 只有存在同尺寸、带哈希的候选时才需要算指纹（尺寸不同必然不是同一内容）
            const remoteCandidates = this.findAssetIdsByRemoteUrl(remoteUrl).filter((candId) => {
                if (candId === assetId) return false;
                const cand = this.manifest!.assets[candId];
                return Boolean(cand?.contentHash && cand.size === blob.size);
            });
            const fingerprintForRemote = remoteCandidates.length > 0 ? await fingerprintNow() : '';
            let existingEntry: [string, ManifestAsset] | null = null;
            for (const candId of remoteCandidates) {
                const cand = this.manifest.assets[candId];
                if (fingerprintForRemote && cand?.contentHash === fingerprintForRemote) {
                    existingEntry = [candId, cand];
                    break;
                }
            }
            if (existingEntry) {
                const [, entry] = existingEntry;
                if (await this.isManifestFilePresentOnDisk(entry.fileName)) {
                    this.restoreManifestAsset(assetId, {
                        ...entry,
                        cachedAt: Date.now(),
                        remoteUrl,
                    });
                    this.scheduleManifestWrite();
                    console.log(
                        `[LocalCacheManager] ♻️ Reuse (remoteUrl) asset ${assetId} -> ${entry.fileName}`
                    );
                    // 复用重指后，旧路径若已无引用则清理，避免孤儿文件累积
                    void this.removeStaleAssetFileIfUnreferenced(assetId, staleEntry, entry.fileName);
                    return true;
                }
                this.purgeManifestEntriesForMissingFile(entry.fileName);
            }
        }

        // 2. 内容去重：计算 blob 指纹，若已有同尺寸同指纹的文件则复用（解决同一图多 assetId 重复保存）
        //    用户导入目录 local/ 时，只与已有 local/ 下文件去重，避免与 AI 生成的 images/ 等同内容文件错误复用
        const shouldCheckContentDedup = remoteUrl && (remoteUrl.startsWith('http://') || remoteUrl.startsWith('https://'));
        try {
            if (shouldCheckContentDedup) {
                fingerprintForWrite = (await fingerprintNow()) || undefined;
                if (!fingerprintForWrite) throw new Error('fingerprint unavailable');
                let existingByContent: [string, ManifestAsset] | null = null;
                for (const candId of this.findAssetIdsByContentHash(fingerprintForWrite)) {
                    const a = this.manifest.assets[candId];
                    if (!a || a.size !== blob.size || a.contentHash !== fingerprintForWrite || a.mimeType !== mimeType) continue;
                    if (subdirOverride === 'local') {
                        const norm = a.fileName.replace(/\\/g, '/');
                        if (!norm.startsWith('local/')) continue;
                    }
                    existingByContent = [candId, a];
                    break;
                }
                if (existingByContent) {
                    const [, entry] = existingByContent;
                    if (await this.isManifestFilePresentOnDisk(entry.fileName)) {
                        this.restoreManifestAsset(assetId, {
                            ...entry,
                            cachedAt: Date.now(),
                            remoteUrl: remoteUrl || undefined,
                            contentHash: fingerprintForWrite,
                        });
                        this.scheduleManifestWrite();
                        console.log(
                            `[LocalCacheManager] ♻️ Reuse (content) asset ${assetId} -> ${entry.fileName} (${(blob.size / 1024).toFixed(1)} KB)`
                        );
                        // 复用重指后，旧路径若已无引用则清理，避免孤儿文件累积
                        void this.removeStaleAssetFileIfUnreferenced(assetId, staleEntry, entry.fileName);
                        return true;
                    }
                    this.purgeManifestEntriesForMissingFile(entry.fileName);
                }
            }
        } catch (e) {
            console.warn('[LocalCacheManager] Fingerprint compute failed, skip content dedup:', e);
        }

        this.processingQueue.add(assetId);
        let releaseProcessing!: () => void;
        const processingToken = new Promise<boolean>((resolve) => {
            releaseProcessing = () => resolve(true);
        });
        this.processingPromises.set(assetId, processingToken);

        try {
            const fingerprint = shouldCheckContentDedup ? await fingerprintNow() : '';
            const subdirName = subdirOverride ?? this.getSubdirectoryName(mimeType);
            const extension = this.getExtension(mimeType);
            const timestamp = getLocalDateString().replace(/-/g, '');
            const idHash = hashStringForFileId(assetId).slice(0, 8);
            // assetId 末尾若仍带 .png/.jpg，先去掉再截取，避免 safeShortId 变成 1150_png 再拼 .jpg
            const idForShort = assetId.replace(/\.[a-z0-9]{1,8}$/i, '');
            const shortId = idForShort.length > 16
                ? `${idForShort.substring(0, 8)}_${idHash}_${idForShort.slice(-8)}`
                : `${idForShort.substring(0, 16)}_${idHash}`;
            const safeShortId = shortId.replace(/[^a-zA-Z0-9_-]/g, '_');
            const localFileName = `${timestamp}_${safeShortId}.${extension}`;
            const relativePath = `${subdirName}/${localFileName}`;

            if (this.directoryPathTauri) {
                const subdirPath = joinPath(this.directoryPathTauri, subdirName);
                const filePath = joinPath(this.directoryPathTauri, relativePath);
                await mkdir(subdirPath, { recursive: true });
                // 与上面的指纹计算共用同一份字节，避免同一次保存再整块拷贝一次
                const buf = await readBytes();
                await writeFile(filePath, new Uint8Array(buf));
                // 新文件写入成功后，再清理旧路径（避免写失败时误删旧文件）
                await this.removeStaleAssetFileIfUnreferenced(assetId, staleEntry, relativePath);
                this.invalidateConvertSrcCache(assetId);
                this.restoreManifestAsset(assetId, {
                    fileName: relativePath,
                    mimeType,
                    size: blob.size,
                    cachedAt: Date.now(),
                    remoteUrl: remoteUrl || undefined,
                    contentHash: fingerprint || undefined,
                });
                this.scheduleManifestWrite();
                console.log(`[LocalCacheManager] ✅ Saved (Tauri): ${relativePath} (${(blob.size / 1024).toFixed(1)} KB)`);
                return true;
            }

            const subdir = await this.getSubdirectory(subdirName);
            if (!subdir) return false;

            const fileHandle = await subdir.getFileHandle(localFileName, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(blob);
            await writable.close();

            // 新文件写入成功后，再清理旧路径（避免写失败时误删旧文件）
            await this.removeStaleAssetFileIfUnreferenced(assetId, staleEntry, relativePath);
            this.invalidateConvertSrcCache(assetId);
            this.restoreManifestAsset(assetId, {
                fileName: relativePath,
                mimeType,
                size: blob.size,
                cachedAt: Date.now(),
                remoteUrl: remoteUrl || undefined,
                contentHash: fingerprint || undefined,
            });
            this.scheduleManifestWrite();

            console.log(`[LocalCacheManager] ✅ Saved: ${relativePath} (${(blob.size / 1024).toFixed(1)} KB)`);
            return true;
        } catch (error) {
            console.error(`[LocalCacheManager] ❌ Failed to save asset ${assetId}:`, error);
            return false;
        } finally {
            this.processingQueue.delete(assetId);
            if (this.processingPromises.get(assetId) === processingToken) {
                this.processingPromises.delete(assetId);
            }
            releaseProcessing();
        }
    }

    // ===== 缩略图缓存（回传显示用，减少 IDB 依赖） =====

    /** data URL 转 Blob */
    private dataUrlToBlob(dataUrl: string): Blob | null {
        try {
            const [header, base64] = dataUrl.split(',');
            const mimeMatch = header?.match(/data:([^;]+)/);
            const mime = mimeMatch?.[1] || 'image/jpeg';
            const binary = atob(base64 || '');
            const arr = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) arr[i] = binary.charCodeAt(i);
            return new Blob([arr], { type: mime });
        } catch {
            return null;
        }
    }

    private async getImageBlobDimensions(blob: Blob): Promise<{ width: number; height: number }> {
        if (!blob.type.startsWith('image/')) return { width: 0, height: 0 };
        const url = URL.createObjectURL(blob);
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                URL.revokeObjectURL(url);
                resolve({ width: img.naturalWidth, height: img.naturalHeight });
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                resolve({ width: 0, height: 0 });
            };
            img.src = url;
        });
    }

    private async isPreviewThumbnailBlobCurrent(blob: Blob): Promise<boolean> {
        const dims = await this.getImageBlobDimensions(blob);
        if (dims.width <= 0 || dims.height <= 0) return true;
        const edge = Math.max(dims.width, dims.height);
        // 仅拒绝「过大」preview（原图误当缩略图）。自由裁切小块可 <128，不得 delete → asset.localhost 500。
        return edge <= 528;
    }

    /**
     * 保存缩略图到本地缓存（供预览显示，减少 IDB 依赖）
     * @param contentId 内容 ID（content_ref 的 id）
     * @param dataUrl 缩略图 data URL
     * @param size 'thumb'=128px | 'preview'=512px
     * @param subdirOverride 默认 thumbnails/；用户导入素材的小图预览可写入 local/ 与拖入原图同目录归类
     */
    async saveThumbnail(contentId: string, dataUrl: string, size: 'thumb' | 'preview', subdirOverride: string = 'thumbnails'): Promise<boolean> {
        if (!this.isAvailable() || !this.manifest) return false;
        const assetId = `${size}_${contentId}`;
        const blob = this.dataUrlToBlob(dataUrl);
        if (!blob) return false;
        if (this.hasAsset(assetId)) {
            const meta = this.getAssetManifestMeta(assetId);
            const onDisk = meta?.fileName
                ? await this.isManifestFilePresentOnDisk(meta.fileName).catch(() => false)
                : false;
            if (size === 'preview') {
                // 已有可用 preview（Rust jpg / 旧 webp 皆可）时禁止「升级成 WebP」删盘重写。
                // 回传瞬间节点已绑 convertFileSrc(旧路径)；removeAsset + 换日期文件名 → asset.localhost 500 裂图。
                if (onDisk) {
                    try {
                        const existing = await this.readAsset(assetId);
                        if (existing?.blob && (await this.isPreviewThumbnailBlobCurrent(existing.blob))) {
                            return true;
                        }
                        if (existing?.blob && !(await this.isPreviewThumbnailBlobCurrent(existing.blob))) {
                            await this.removeAsset(assetId);
                        } else {
                            // 读盘失败但 manifest 指向存在文件：宁可保留，勿删后换名
                            return true;
                        }
                    } catch {
                        return true;
                    }
                } else {
                    this.deleteManifestAsset(assetId);
                    this.scheduleManifestWrite();
                }
            } else {
                const incomingWebp = blob.type === 'image/webp' || dataUrl.includes('image/webp');
                const existingWebp =
                    meta?.mimeType === 'image/webp' || /\.webp$/i.test(meta?.fileName || '');
                // thumb：已有可用文件则保留；仅当确认丢失时才重写
                if (onDisk && (!incomingWebp || existingWebp)) return true;
                if (onDisk && incomingWebp && !existingWebp) {
                    // 明确 WebP 升级 thumb 时才覆盖（列表小图，极少绑死旧 URL）
                    await this.removeAsset(assetId);
                } else if (!onDisk) {
                    this.deleteManifestAsset(assetId);
                    this.scheduleManifestWrite();
                }
            }
        }
        const ok = await this.saveAsset(assetId, blob, blob.type || 'image/jpeg', undefined, subdirOverride);
        if (ok) console.log(`[LocalCacheManager] 缩略图已保存到 ${subdirOverride}/: ${assetId} (${(blob.size / 1024).toFixed(1)} KB)`);
        return ok;
    }

    /**
     * 检查缩略图是否在本地缓存
     */
    hasThumbnail(contentId: string, size: 'thumb' | 'preview'): boolean {
        return this.hasAsset(`${size}_${contentId}`);
    }

    /**
     * 从本地缓存读取缩略图。
     * Tauri 磁盘缩略图：convertFileSrc；否则回退 data URL（旧逻辑）。
     */
    async readThumbnail(contentId: string, size: 'thumb' | 'preview'): Promise<string | null> {
        const assetId = `${size}_${contentId}`;
        const convertSrc = await this.getConvertFileSrcForAsset(assetId);
        if (convertSrc) {
            // 本地缓存：直接返回 convertFileSrc，禁止为「尺寸过期检测」再 readAsset 把 preview 读进 JS 堆
            try {
                const { isCanvasLocalCacheMode } = await import('../utils/canvasStorageMode');
                if (isCanvasLocalCacheMode()) return convertSrc;
            } catch {
                /* fall through to legacy freshness check */
            }
            if (size === 'preview') {
                // 尺寸过期检测仍需偶发读盘；失败则仍返回 convertFileSrc（可显示）
                try {
                    const result = await this.readAsset(assetId);
                    if (result?.blob && !(await this.isPreviewThumbnailBlobCurrent(result.blob))) {
                        await this.removeAsset(assetId);
                        this.invalidateConvertSrcCache(assetId);
                        return null;
                    }
                } catch {
                    /* keep convertSrc */
                }
            }
            return convertSrc;
        }
        return getBorrowedLocalObjectUrl(this.objectUrlKey(assetId), async () => {
            const row = await this.readAsset(assetId);
            if (!row) return null;
            if (size === 'preview' && !(await this.isPreviewThumbnailBlobCurrent(row.blob))) {
                await this.removeAsset(assetId);
                return null;
            }
            return row.blob;
        });
    }

    // ===== 资源读取 =====

    private isFileNotFoundError(error: unknown): boolean {
        const msg = String((error as Error)?.message || error || '');
        return /os error 2|ENOENT|No such file|not found|找不到指定的文件/i.test(msg);
    }

    /**
     * 保存/同步前扫描 manifest，移除磁盘上已不存在的条目，避免读盘时刷 os error 2 警告。
     *
     * 性能注意：本方法过去会被保存路径在每次 saveProject 串行触发，对包含数千条记录的 manifest
     * 会逐条 IPC（Tauri exists）— 是「本地缓存模式下导出卡顿」的主要来源之一。
     * 现在的策略：
     * 1. 同一进程内默认 5 分钟节流一次，传 `force: true` 可强制；
     * 2. 并发触发会合流到同一个 Promise；
     * 3. 文件存在性校验改为 chunk 并发（默认 32），不再串行 await。
     *
     * @param options.force 跳过节流（启动自检 / 用户手动触发用）
     * @param options.concurrency 并发探针数，默认 32
     * @param options.minIntervalMs 节流间隔，默认 5 分钟
     * @returns 被清理的唯一文件路径数
     */
    async pruneMissingManifestAssets(options?: {
        force?: boolean;
        concurrency?: number;
        minIntervalMs?: number;
    }): Promise<number> {
        if (!this.manifest?.assets) return 0;

        const force = !!options?.force;
        const concurrency = Math.max(1, options?.concurrency ?? 32);
        const minIntervalMs = options?.minIntervalMs ?? 5 * 60 * 1000;

        // 节流：保存路径上的高频调用直接返回，依赖 readAsset/saveAsset 的懒清理兜底
        const now = Date.now();
        if (!force && now - this._lastPrunedAt < minIntervalMs) {
            return 0;
        }
        // 并发合流
        if (this._prunePromise) return this._prunePromise;

        const task = (async (): Promise<number> => {
            // 收集去重后的路径列表（manifest 多个条目可能共享同一文件 — 比如远端去重）
            const uniquePaths = new Map<string, string>(); // norm -> originalFileName
            for (const entry of Object.values(this.manifest!.assets)) {
                if (!entry?.fileName) continue;
                const norm = entry.fileName.replace(/\\/g, '/');
                if (!uniquePaths.has(norm)) uniquePaths.set(norm, entry.fileName);
            }

            const paths = Array.from(uniquePaths.values());
            const missing: string[] = [];

            // 并发探针：chunk by concurrency
            for (let i = 0; i < paths.length; i += concurrency) {
                const chunk = paths.slice(i, i + concurrency);
                const results = await Promise.all(
                    chunk.map(async (fn) => ({
                        fn,
                        present: await this.isManifestFilePresentOnDisk(fn),
                    })),
                );
                for (const r of results) {
                    if (!r.present) missing.push(r.fn);
                }
            }

            for (const fn of missing) {
                this.purgeManifestEntriesForMissingFile(fn);
            }
            if (missing.length > 0) {
                console.debug(
                    `[LocalCacheManager] Pruned ${missing.length} missing file path(s) from manifest (force=${force}, total=${paths.length})`,
                );
                await this.flushManifest();
            }
            this._lastPrunedAt = Date.now();
            return missing.length;
        })();

        this._prunePromise = task;
        try {
            return await task;
        } finally {
            this._prunePromise = null;
        }
    }

    /**
     * 从本地缓存读取资源 Blob
     * @param options.allowVideoBlob 本地缓存下读整段视频默认禁止（会双份顶 JS 堆）；仅导出/显式 API 传 true
     */
    async readAsset(
        assetId: string,
        options?: { allowVideoBlob?: boolean },
    ): Promise<{ blob: Blob; mimeType: string } | null> {
        if (!this.manifest) return null;
        const entry = this.manifest.assets[assetId];
        if (!entry?.fileName) return null;

        // 本地缓存视频：禁止默认整文件进堆（展示走 convertFileSrc / ffmpeg preview）
        const looksVideo =
            Boolean(entry.mimeType?.startsWith('video/')) ||
            /\.(mp4|webm|mov|m4v)(\?|$)/i.test(entry.fileName) ||
            /(?:^|\/)videos\//i.test(entry.fileName.replace(/\\/g, '/'));
        if (looksVideo && options?.allowVideoBlob !== true) {
            try {
                const { isCanvasLocalCacheMode } = await import('../utils/canvasStorageMode');
                if (isCanvasLocalCacheMode()) {
                    console.warn(
                        `[LocalCacheManager] 本地缓存禁止 readAsset 整段视频进 JS 堆: ${assetId}`,
                    );
                    return null;
                }
            } catch {
                /* ignore gate failures */
            }
        }

        // 不前置 exists IPC：readFile/getFileHandle 失败即等价于文件不存在，下方 catch 统一清理 manifest。
        // 相比「exists + readFile」双 IPC 少一次磁盘探测，读路径更轻。
        if (this.directoryPathTauri) {
            try {
                const filePath = joinPath(this.directoryPathTauri, entry.fileName);
                const data = await readFile(filePath);
                // 已是 Uint8Array 时不要再 new 一份；Blob 仍会接管这块字节。
                const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
                const blob = new Blob([bytes], { type: entry.mimeType });
                return { blob, mimeType: entry.mimeType };
            } catch (error) {
                if (!this.isFileNotFoundError(error)) {
                    console.warn(`[LocalCacheManager] Failed to read asset ${assetId} from cache (Tauri):`, error);
                }
                this.purgeManifestEntriesForMissingFile(entry.fileName);
                return null;
            }
        }

        if (!this.directoryHandle) return null;

        try {
            // 解析相对路径：subdirName/fileName
            const parts = entry.fileName.split('/');
            if (parts.length !== 2) {
                console.warn(`[LocalCacheManager] Invalid fileName in manifest: ${entry.fileName}`);
                return null;
            }

            const [subdirName, fileName] = parts;
            const subdir = await this.directoryHandle.getDirectoryHandle(subdirName, { create: false });
            const fileHandle = await subdir.getFileHandle(fileName, { create: false });
            const file = await fileHandle.getFile();
            // File 本身就是 Blob，再 arrayBuffer 会把整文件复制进 JS 堆。
            return { blob: file, mimeType: entry.mimeType || file.type || 'application/octet-stream' };
        } catch (error) {
            if (!this.isFileNotFoundError(error)) {
                console.warn(`[LocalCacheManager] Failed to read asset ${assetId} from cache:`, error);
            }
            this.purgeManifestEntriesForMissingFile(entry.fileName);
            return null;
        }
    }

    /**
     * 从本地缓存读取资源并返回可展示 URL。
     * Tauri：优先 convertFileSrc（不进 blob registry）；否则回退 Blob object URL（旧 IDB / 浏览器）。
     */
    async readAssetAsUrl(assetId: string): Promise<string | null> {
        const id = String(assetId || '').trim();
        if (!id) return null;
        const convertSrc = await this.getConvertFileSrcForAsset(id);
        if (convertSrc) return convertSrc;
        return getBorrowedLocalObjectUrl(this.objectUrlKey(id), async () => {
            const result = await this.readAsset(id);
            return result?.blob || null;
        });
    }

    async acquireAssetUrl(assetId: string): Promise<LocalObjectUrlLease | null> {
        const id = String(assetId || '').trim();
        if (!id) return null;
        const convertSrc = await this.getConvertFileSrcForAsset(id);
        if (convertSrc) {
            return {
                url: convertSrc,
                managed: true,
                release() {
                    /* convertFileSrc 无需 revoke */
                },
            };
        }
        return acquireLocalObjectUrl(this.objectUrlKey(id), async () => {
            const result = await this.readAsset(id);
            return result?.blob || null;
        });
    }

    /**
     * 批量检查哪些 assetId 存在于本地缓存
     */
    getCachedAssetIds(): string[] {
        if (!this.manifest) return [];
        return Object.keys(this.manifest.assets);
    }

    /**
     * 从本地缓存删除指定资源（原图/视频/音频 + 对应缩略图）
     * 用于生成历史删除时同步清理本地缓存文件
     */
    async removeAsset(assetId: string): Promise<boolean> {
        if (!this.manifest?.assets[assetId]) return true;
        const entry = this.manifest.assets[assetId];
        const relativePath = entry.fileName;
        const hasOtherReferences = this.hasOtherIndexedFileReferences(assetId, relativePath);

        invalidateLocalObjectUrl(this.objectUrlKey(assetId));
        this.invalidateConvertSrcCache(assetId);
        if (hasOtherReferences) {
            this.deleteManifestAsset(assetId);
            this.scheduleManifestWrite();
            return true;
        }

        try {
            const onDisk = await this.isManifestFilePresentOnDisk(relativePath);
            if (onDisk) {
                if (this.directoryPathTauri) {
                    const filePath = joinPath(this.directoryPathTauri, relativePath);
                    await remove(filePath);
                } else if (this.directoryHandle) {
                    const parts = relativePath.split('/');
                    if (parts.length >= 2) {
                        const [subdirName, fileName] = [parts[0], parts.slice(1).join('/')];
                        const subdir = await this.directoryHandle!.getDirectoryHandle(subdirName, {
                            create: false,
                        });
                        await subdir.removeEntry(fileName);
                    }
                }
            } else {
                // manifest 仍指向已删/未落盘的文件，静默清理条目即可
                this.purgeManifestEntriesForMissingFile(relativePath);
            }
        } catch (error) {
            if (!this.isFileNotFoundError(error)) {
                console.warn('[LocalCacheManager] Failed to remove asset file:', assetId, error);
            }
        }

        this.deleteManifestAsset(assetId);
        this.scheduleManifestWrite();
        return true;
    }

    /**
     * 批量从本地缓存删除资源
     */
    async removeAssets(assetIds: string[]): Promise<number> {
        let count = 0;
        for (const id of assetIds) {
            const ok = await this.removeAsset(id);
            if (ok) count++;
        }
        return count;
    }

    // ===== 历史记录同步（{cacheRoot}/history/）=====

    private static readonly HISTORY_DIR = 'history';
    private static readonly HISTORY_JSON = 'history.json';

    private historyJsonPathTauri(): string {
        return joinPath(this.directoryPathTauri!, LocalCacheManager.HISTORY_DIR, LocalCacheManager.HISTORY_JSON);
    }

    private legacyHistoryJsonPathTauri(): string {
        return joinPath(this.directoryPathTauri!, LocalCacheManager.HISTORY_JSON);
    }

    /** 旧版裸放在缓存根的 history.json → history/history.json（一次性） */
    private async migrateLegacyHistoryJsonTauri(): Promise<void> {
        if (!this.directoryPathTauri) return;
        try {
            const nested = this.historyJsonPathTauri();
            const bare = this.legacyHistoryJsonPathTauri();
            if (await exists(nested)) return;
            if (!(await exists(bare))) return;
            await mkdir(joinPath(this.directoryPathTauri, LocalCacheManager.HISTORY_DIR), { recursive: true });
            const data = await readFile(bare);
            const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
            await writeTextFile(nested, text);
            try {
                await remove(bare);
            } catch {
                // 保留旧文件也无妨，下次以 nested 为准
            }
            console.log('[LocalCacheManager] migrated history.json → history/');
        } catch (e) {
            console.warn('[LocalCacheManager] migrate legacy history.json skipped:', e);
        }
    }

    /**
     * 将历史记录元数据同步到 {cacheRoot}/history/history.json
     */
    async syncHistory(history: HistoryItem[]): Promise<void> {
        if (this.directoryPathTauri) {
            try {
                await mkdir(joinPath(this.directoryPathTauri, LocalCacheManager.HISTORY_DIR), { recursive: true });
                const path = this.historyJsonPathTauri();
                await writeTextFile(path, JSON.stringify(history, null, 2));
                console.log('[LocalCacheManager] History synced (Tauri):', history.length);
            } catch (error) {
                console.error('[LocalCacheManager] Failed to sync history (Tauri):', error);
            }
            return;
        }
        if (!this.directoryHandle) return;

        try {
            const historyDir = await this.directoryHandle.getDirectoryHandle(LocalCacheManager.HISTORY_DIR, {
                create: true,
            });
            const fileHandle = await historyDir.getFileHandle(LocalCacheManager.HISTORY_JSON, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(JSON.stringify(history, null, 2));
            await writable.close();
            console.log(`[LocalCacheManager] History synced: ${history.length} items`);
        } catch (error) {
            console.error('[LocalCacheManager] Failed to sync history:', error);
        }
    }

    /**
     * 从 {cacheRoot}/history/history.json 加载（兼容旧版根目录 history.json）
     */
    async loadHistory(): Promise<HistoryItem[] | null> {
        if (this.directoryPathTauri) {
            try {
                await this.migrateLegacyHistoryJsonTauri();
                const path = this.historyJsonPathTauri();
                if (!(await exists(path))) {
                    const legacy = this.legacyHistoryJsonPathTauri();
                    if (!(await exists(legacy))) return null;
                    const data = await readFile(legacy);
                    const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
                    return JSON.parse(text) as HistoryItem[];
                }
                const data = await readFile(path);
                const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
                return JSON.parse(text) as HistoryItem[];
            } catch {
                return null;
            }
        }
        if (!this.directoryHandle) return null;

        try {
            const historyDir = await this.directoryHandle.getDirectoryHandle(LocalCacheManager.HISTORY_DIR, {
                create: false,
            });
            const fileHandle = await historyDir.getFileHandle(LocalCacheManager.HISTORY_JSON, { create: false });
            const file = await fileHandle.getFile();
            const text = await file.text();
            return JSON.parse(text) as HistoryItem[];
        } catch {
            // 兼容旧版：缓存根 history.json
            try {
                const fileHandle = await this.directoryHandle.getFileHandle(LocalCacheManager.HISTORY_JSON, {
                    create: false,
                });
                const file = await fileHandle.getFile();
                const text = await file.text();
                return JSON.parse(text) as HistoryItem[];
            } catch {
                return null;
            }
        }
    }

    // ===== 浏览器 localStorage 大 key 磁盘镜像（{cacheRoot}/localStorage/*.json）=====

    private static readonly DISK_LS_DIR = 'localStorage';

    private diskLocalStorageFileName(key: string): string {
        const safe = String(key).replace(/[^a-zA-Z0-9._-]/g, '_');
        return `${safe}.json`;
    }

    private diskLocalStorageKeyFromFileName(fileName: string): string {
        return fileName.endsWith('.json') ? fileName.slice(0, -5) : fileName;
    }

    async readDiskLocalStorageEntry(key: string): Promise<string | null> {
        if (!this.isAvailable()) return null;
        const fileName = this.diskLocalStorageFileName(key);
        try {
            if (this.directoryPathTauri) {
                const path = joinPath(this.directoryPathTauri, LocalCacheManager.DISK_LS_DIR, fileName);
                const data = await readFile(path);
                return typeof data === 'string' ? data : new TextDecoder().decode(data);
            }
            if (!this.directoryHandle) return null;
            const dir = await this.directoryHandle.getDirectoryHandle(LocalCacheManager.DISK_LS_DIR, {
                create: false,
            });
            const fileHandle = await dir.getFileHandle(fileName, { create: false });
            const file = await fileHandle.getFile();
            return await file.text();
        } catch {
            return null;
        }
    }

    async writeDiskLocalStorageEntry(key: string, value: string): Promise<void> {
        if (!this.isAvailable()) return;
        const fileName = this.diskLocalStorageFileName(key);
        const payload = value ?? '';
        try {
            if (this.directoryPathTauri) {
                const dirPath = joinPath(this.directoryPathTauri, LocalCacheManager.DISK_LS_DIR);
                await mkdir(dirPath, { recursive: true });
                const path = joinPath(dirPath, fileName);
                await writeTextFile(path, payload);
                return;
            }
            if (!this.directoryHandle) return;
            const dir = await this.directoryHandle.getDirectoryHandle(LocalCacheManager.DISK_LS_DIR, {
                create: true,
            });
            const fileHandle = await dir.getFileHandle(fileName, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(payload);
            await writable.close();
        } catch (error) {
            console.error('[LocalCacheManager] writeDiskLocalStorageEntry failed:', key, error);
            throw error;
        }
    }

    async removeDiskLocalStorageEntry(key: string): Promise<void> {
        if (!this.isAvailable()) return;
        const fileName = this.diskLocalStorageFileName(key);
        try {
            if (this.directoryPathTauri) {
                const path = joinPath(this.directoryPathTauri, LocalCacheManager.DISK_LS_DIR, fileName);
                if (await exists(path)) await remove(path);
                return;
            }
            if (!this.directoryHandle) return;
            const dir = await this.directoryHandle.getDirectoryHandle(LocalCacheManager.DISK_LS_DIR, {
                create: false,
            });
            await dir.removeEntry(fileName);
        } catch {
            /* 文件不存在时忽略 */
        }
    }

    async listDiskLocalStorageKeys(): Promise<string[]> {
        if (!this.isAvailable()) return [];
        try {
            if (this.directoryPathTauri) {
                const dirPath = joinPath(this.directoryPathTauri, LocalCacheManager.DISK_LS_DIR);
                if (!(await exists(dirPath))) return [];
                const { readDir } = await import('@tauri-apps/plugin-fs');
                const entries = await readDir(dirPath);
                return entries
                    .filter((e) => e.isFile && e.name?.endsWith('.json'))
                    .map((e) => this.diskLocalStorageKeyFromFileName(e.name!));
            }
            if (!this.directoryHandle) return [];
            const dir = await this.directoryHandle.getDirectoryHandle(LocalCacheManager.DISK_LS_DIR, {
                create: false,
            });
            const keys: string[] = [];
            for await (const [name, handle] of (dir as FileSystemDirectoryHandle & {
                entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
            }).entries()) {
                if (handle.kind === 'file' && name.endsWith('.json')) {
                    keys.push(this.diskLocalStorageKeyFromFileName(name));
                }
            }
            return keys;
        } catch {
            return [];
        }
    }

    private _scheduleMigrateLocalStorageToDisk(): void {
        void import('../utils/cacheDirLocalStorage')
            .then((m) => {
                if (typeof m.migrateAndHydrateDiskLocalStorage === 'function') {
                    return m.migrateAndHydrateDiskLocalStorage();
                }
            })
            .catch(() => {});
    }

    // ===== Chat sessions 同步 =====

    /**
     * 将聊天会话持久化到本地缓存目录的 `Chat/chat_sessions.json`
     * - 用于让导出/回读优先走本地缓存目录
     * - 与 manifest 资源缓存解耦：这里只存对话内容（文本 + 附件元信息）
     */
    async saveChatSessions(chatSessions: ChatSession[]): Promise<boolean> {
        if (!this.isAvailable()) return false;

        const CHAT_DIR_NAME = 'Chat';
        const CHAT_FILE_NAME = 'chat_sessions.json';
        const payload = JSON.stringify(chatSessions ?? [], null, 2);

        try {
            if (this.directoryPathTauri) {
                const dirPath = joinPath(this.directoryPathTauri, CHAT_DIR_NAME);
                await mkdir(dirPath, { recursive: true });
                const path = joinPath(this.directoryPathTauri, CHAT_DIR_NAME, CHAT_FILE_NAME);
                await writeTextFile(path, payload);
                return true;
            }

            if (!this.directoryHandle) return false;
            const chatDir = await this.directoryHandle.getDirectoryHandle(CHAT_DIR_NAME, { create: true });
            const fileHandle = await chatDir.getFileHandle(CHAT_FILE_NAME, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(payload);
            await writable.close();
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save chat sessions:', error);
            return false;
        }
    }

    /**
     * 从本地缓存目录加载 `Chat/chat_sessions.json`
     */
    async loadChatSessions(): Promise<ChatSession[] | null> {
        if (!this.isAvailable()) return null;

        const CHAT_DIR_NAME = 'Chat';
        const CHAT_FILE_NAME = 'chat_sessions.json';
        const CHAT_LS_KEY = 'qiaodoumayi_chat_sessions';

        try {
            const fromDiskLs = await this.readDiskLocalStorageEntry(CHAT_LS_KEY);
            if (fromDiskLs) {
                const parsed = JSON.parse(fromDiskLs);
                if (Array.isArray(parsed)) return parsed as ChatSession[];
            }
        } catch {
            /* 回退 Chat/chat_sessions.json */
        }

        try {
            if (this.directoryPathTauri) {
                const path = joinPath(this.directoryPathTauri, CHAT_DIR_NAME, CHAT_FILE_NAME);
                const data = await readFile(path);
                const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
                const parsed = JSON.parse(text);
                return Array.isArray(parsed) ? (parsed as ChatSession[]) : null;
            }

            if (!this.directoryHandle) return null;
            const chatDir = await this.directoryHandle.getDirectoryHandle(CHAT_DIR_NAME, { create: false });
            const fileHandle = await chatDir.getFileHandle(CHAT_FILE_NAME, { create: false });
            const file = await fileHandle.getFile();
            const text = await file.text();
            const parsed = JSON.parse(text);
            return Array.isArray(parsed) ? (parsed as ChatSession[]) : null;
        } catch {
            return null;
        }
    }

    // ===== 剧本创作 Screenwriting/（大纲、分集、镜头、提取结果、自定义风格等）=====

    private static readonly SCREENWRITING_DIR = 'Screenwriting';
    private static readonly SCREENWRITING_STATE_FILE = 'screenwriting_state.json';
    /** 画布「简洁创建菜单」常用节点配置（资源缓存根目录） */
    private static readonly NODE_CUSTOMIZATION_FILE_JSON = 'Node customization.json';
    private static readonly NODE_CUSTOMIZATION_FILE_PLAIN = 'Node customization';
    /** 收缩态 + 号溢出菜单项顺序（资源缓存根目录） */
    private static readonly TOOLBAR_OVERFLOW_ORDER_FILE_JSON = 'Toolbar overflow order.json';
    private static readonly TOOLBAR_OVERFLOW_ORDER_FILE_PLAIN = 'Toolbar overflow order';
    private static readonly TOOLBAR_SIDEBAR_PINS_FILE_JSON = 'Toolbar sidebar pins.json';
    private static readonly TOOLBAR_SIDEBAR_PINS_FILE_PLAIN = 'Toolbar sidebar pins';
    /** 节点「…工具」菜单项顺序（资源缓存根目录） */
    private static readonly NODE_TOOLS_ORDER_FILE_JSON = 'Node tools order.json';
    private static readonly NODE_TOOLS_ORDER_FILE_PLAIN = 'Node tools order';
    private static readonly PROJECT_MEMORY_FILES_DIR = 'Memory';
    private static readonly MODEL_LIST_DISPLAY_DIR = 'Model list display';
    private static readonly MODEL_LIST_DISPLAY_FILE = 'model_list_display.json';

    /**
     * 写入 `Screenwriting/screenwriting_state.json`（与 localStorage 镜像，version 1）
     */
    async saveScreenwritingState(state: unknown): Promise<boolean> {
        if (!this.isAvailable()) return false;

        const payload = JSON.stringify(state ?? {}, null, 2);

        try {
            if (this.directoryPathTauri) {
                const dirPath = joinPath(this.directoryPathTauri, LocalCacheManager.SCREENWRITING_DIR);
                await mkdir(dirPath, { recursive: true });
                const path = joinPath(dirPath, LocalCacheManager.SCREENWRITING_STATE_FILE);
                await writeTextFile(path, payload);
                console.log('[LocalCacheManager] Screenwriting state synced (Tauri)');
                return true;
            }

            if (!this.directoryHandle) return false;
            const dir = await this.directoryHandle.getDirectoryHandle(LocalCacheManager.SCREENWRITING_DIR, { create: true });
            const fileHandle = await dir.getFileHandle(LocalCacheManager.SCREENWRITING_STATE_FILE, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(payload);
            await writable.close();
            console.log('[LocalCacheManager] Screenwriting state synced');
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save Screenwriting state:', error);
            return false;
        }
    }

    /** 读取 `Screenwriting/screenwriting_state.json` */
    async loadScreenwritingState(): Promise<unknown | null> {
        if (!this.isAvailable()) return null;

        try {
            if (this.directoryPathTauri) {
                const path = joinPath(
                    this.directoryPathTauri,
                    LocalCacheManager.SCREENWRITING_DIR,
                    LocalCacheManager.SCREENWRITING_STATE_FILE
                );
                const data = await readFile(path);
                const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
                return JSON.parse(text);
            }

            if (!this.directoryHandle) return null;
            const dir = await this.directoryHandle.getDirectoryHandle(LocalCacheManager.SCREENWRITING_DIR, { create: false });
            const fileHandle = await dir.getFileHandle(LocalCacheManager.SCREENWRITING_STATE_FILE, { create: false });
            const file = await fileHandle.getFile();
            const text = await file.text();
            return JSON.parse(text);
        } catch {
            return null;
        }
    }

    private _schedulePushScreenwritingFromLocalStorage(): void {
        void import('./scriptWriterCacheSync')
            .then((m) => {
                if (typeof m.pushScreenwritingLocalToCacheDirectory === 'function') {
                    return m.pushScreenwritingLocalToCacheDirectory();
                }
            })
            .catch(() => {});
    }

    private _schedulePushChatFromLocalStorage(): void {
        void import('./chatLocalCacheSync')
            .then((m) => {
                if (typeof m.pushChatSessionsFromLocalStorageToCache === 'function') {
                    return m.pushChatSessionsFromLocalStorageToCache();
                }
            })
            .catch(() => {});
    }

    private _scheduleSyncMediaHostingOssConfig(): void {
        void import('./alibabaCloudOssCacheSync')
            .then((m) => {
                if (typeof m.syncMediaHostingOssWithCacheDirectory === 'function') {
                    return m.syncMediaHostingOssWithCacheDirectory();
                }
            })
            .then(() =>
                import('../utils/mediaHostingOss').then(({ MEDIA_HOSTING_OSS_CONFIG_CHANGED_EVENT }) => {
                    window.dispatchEvent(new CustomEvent(MEDIA_HOSTING_OSS_CONFIG_CHANGED_EVENT));
                })
            )
            .catch(() => {});
    }

    // ===== 阿里云 OSS 配置 ↔ 资源缓存 Alibaba Cloud OSS/ =====

    private static readonly ALIBABA_CLOUD_OSS_DIR = 'Alibaba Cloud OSS';
    private static readonly ALIBABA_CLOUD_OSS_CONFIG_FILE = 'alibaba-cloud-oss-config.json';

    /**
     * 写入 `Alibaba Cloud OSS/alibaba-cloud-oss-config.json`（与 localStorage 镜像，v2 分 profile）
     */
    async saveAliyunOssConfig(cfg: MediaHostingStorageV2): Promise<boolean> {
        if (!this.isAvailable()) return false;

        const normalized = mergeMediaHostingStorageLayers(getDefaultMediaHostingStorage(), cfg);
        const payload = JSON.stringify(
            {
                ...normalized,
                updatedAt: new Date().toISOString(),
            },
            null,
            2
        );

        try {
            if (this.directoryPathTauri) {
                const dirPath = joinPath(this.directoryPathTauri, LocalCacheManager.ALIBABA_CLOUD_OSS_DIR);
                await mkdir(dirPath, { recursive: true });
                const path = joinPath(dirPath, LocalCacheManager.ALIBABA_CLOUD_OSS_CONFIG_FILE);
                await writeTextFile(path, payload);
                return true;
            }

            if (!this.directoryHandle) return false;
            const dir = await this.directoryHandle.getDirectoryHandle(LocalCacheManager.ALIBABA_CLOUD_OSS_DIR, {
                create: true,
            });
            const fileHandle = await dir.getFileHandle(LocalCacheManager.ALIBABA_CLOUD_OSS_CONFIG_FILE, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(payload);
            await writable.close();
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save Alibaba Cloud OSS config:', error);
            return false;
        }
    }

    /** 读取 `Alibaba Cloud OSS/alibaba-cloud-oss-config.json`（兼容 v1 扁平格式，自动迁移为 v2） */
    async loadAliyunOssConfig(): Promise<MediaHostingStorageV2 | null> {
        if (!this.isAvailable()) return null;

        try {
            let text: string | null = null;
            if (this.directoryPathTauri) {
                const path = joinPath(
                    this.directoryPathTauri,
                    LocalCacheManager.ALIBABA_CLOUD_OSS_DIR,
                    LocalCacheManager.ALIBABA_CLOUD_OSS_CONFIG_FILE
                );
                const data = await readFile(path);
                text = typeof data === 'string' ? data : new TextDecoder().decode(data);
            } else if (this.directoryHandle) {
                const dir = await this.directoryHandle.getDirectoryHandle(LocalCacheManager.ALIBABA_CLOUD_OSS_DIR, {
                    create: false,
                });
                const fileHandle = await dir.getFileHandle(LocalCacheManager.ALIBABA_CLOUD_OSS_CONFIG_FILE, {
                    create: false,
                });
                const file = await fileHandle.getFile();
                text = await file.text();
            }
            if (!text) return null;
            const parsed = JSON.parse(text) as unknown;
            return normalizeMediaHostingStorage(parsed);
        } catch {
            return null;
        }
    }

    // ===== 画布 Skill 库 ↔ 资源缓存「Prompt words」目录 =====

    /**
     * 将当前 Skill 列表完整写入 `Prompt words/saved_skills.json`（与 localStorage 镜像一致，增删改后由 savedSkills 触发）
     */
    async syncPromptWordsSavedSkills(skills: SavedSkillItem[]): Promise<boolean> {
        if (!this.isAvailable()) return false;

        const payload = JSON.stringify(Array.isArray(skills) ? skills : [], null, 2);

        try {
            if (this.directoryPathTauri) {
                const dirPath = joinPath(this.directoryPathTauri, PROMPT_WORDS_DIR_NAME);
                await mkdir(dirPath, { recursive: true });
                const path = joinPath(dirPath, PROMPT_WORDS_SKILLS_FILE);
                await writeTextFile(path, payload);
                console.log('[LocalCacheManager] Prompt words skills synced (Tauri):', skills.length);
                return true;
            }

            if (!this.directoryHandle) return false;
            const promptDir = await this.directoryHandle.getDirectoryHandle(PROMPT_WORDS_DIR_NAME, { create: true });
            const fileHandle = await promptDir.getFileHandle(PROMPT_WORDS_SKILLS_FILE, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(payload);
            await writable.close();
            console.log('[LocalCacheManager] Prompt words skills synced:', skills.length);
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to sync Prompt words skills:', error);
            return false;
        }
    }

    /** 缓存根就绪后把内存中的 Skill 推到磁盘（避免动态 import 环：由 savedSkills 提供实现） */
    private _scheduleSyncSavedSkillsToPromptWords(): void {
        void import('../config/savedSkills')
            .then((m) => {
                if (typeof m.syncSavedSkillsToPromptWordsDir === 'function') {
                    return m.syncSavedSkillsToPromptWordsDir();
                }
            })
            .catch(() => {});
    }

    // ===== 批量素材分类记忆（Material Category Management）=====
    async saveMaterialCategoryState(state: unknown): Promise<boolean> {
        if (!this.isAvailable()) return false;
        const payload = JSON.stringify(state ?? {}, null, 2);
        try {
            if (this.directoryPathTauri) {
                const dirPath = joinPath(this.directoryPathTauri, MATERIAL_CATEGORY_DIR_NAME);
                await mkdir(dirPath, { recursive: true });
                const path = joinPath(dirPath, MATERIAL_CATEGORY_STATE_FILE);
                await writeTextFile(path, payload);
                return true;
            }
            if (!this.directoryHandle) return false;
            const dir = await this.directoryHandle.getDirectoryHandle(MATERIAL_CATEGORY_DIR_NAME, { create: true });
            const fileHandle = await dir.getFileHandle(MATERIAL_CATEGORY_STATE_FILE, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(payload);
            await writable.close();
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save material category state:', error);
            return false;
        }
    }

    async loadMaterialCategoryState(): Promise<unknown | null> {
        if (!this.isAvailable()) return null;
        try {
            if (this.directoryPathTauri) {
                const path = joinPath(this.directoryPathTauri, MATERIAL_CATEGORY_DIR_NAME, MATERIAL_CATEGORY_STATE_FILE);
                const bytes = await readFile(path);
                const text = new TextDecoder().decode(bytes);
                return JSON.parse(text);
            }
            if (!this.directoryHandle) return null;
            const dir = await this.directoryHandle.getDirectoryHandle(MATERIAL_CATEGORY_DIR_NAME, { create: false });
            const fileHandle = await dir.getFileHandle(MATERIAL_CATEGORY_STATE_FILE, { create: false });
            const file = await fileHandle.getFile();
            const text = await file.text();
            return JSON.parse(text);
        } catch {
            return null;
        }
    }

    async saveMaterialLibrarySidebarState(state: unknown): Promise<boolean> {
        if (!this.isAvailable()) return false;
        const payload = JSON.stringify(state ?? {}, null, 2);
        try {
            if (this.directoryPathTauri) {
                const dirPath = joinPath(this.directoryPathTauri, MATERIAL_CATEGORY_DIR_NAME);
                await mkdir(dirPath, { recursive: true });
                const path = joinPath(dirPath, MATERIAL_LIBRARY_SIDEBAR_STATE_FILE);
                await writeTextFile(path, payload);
                return true;
            }
            if (!this.directoryHandle) return false;
            const dir = await this.directoryHandle.getDirectoryHandle(MATERIAL_CATEGORY_DIR_NAME, { create: true });
            const fileHandle = await dir.getFileHandle(MATERIAL_LIBRARY_SIDEBAR_STATE_FILE, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(payload);
            await writable.close();
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save material library sidebar state:', error);
            return false;
        }
    }

    async loadMaterialLibrarySidebarState(): Promise<unknown | null> {
        if (!this.isAvailable()) return null;
        try {
            if (this.directoryPathTauri) {
                const path = joinPath(this.directoryPathTauri, MATERIAL_CATEGORY_DIR_NAME, MATERIAL_LIBRARY_SIDEBAR_STATE_FILE);
                const bytes = await readFile(path);
                const text = new TextDecoder().decode(bytes);
                return JSON.parse(text);
            }
            if (!this.directoryHandle) return null;
            const dir = await this.directoryHandle.getDirectoryHandle(MATERIAL_CATEGORY_DIR_NAME, { create: false });
            const fileHandle = await dir.getFileHandle(MATERIAL_LIBRARY_SIDEBAR_STATE_FILE, { create: false });
            const file = await fileHandle.getFile();
            const text = await file.text();
            return JSON.parse(text);
        } catch {
            return null;
        }
    }

    /** 读写 `Material Category Management/ai_role_library.json`（资源库） */
    async saveAiRoleLibrary(jsonText: string): Promise<boolean> {
        if (!this.isAvailable()) return false;
        try {
            if (this.directoryPathTauri) {
                const dirPath = joinPath(this.directoryPathTauri, MATERIAL_CATEGORY_DIR_NAME);
                await mkdir(dirPath, { recursive: true });
                const path = joinPath(dirPath, AI_ROLE_LIBRARY_FILE);
                await writeTextFile(path, jsonText);
                return true;
            }
            if (!this.directoryHandle) return false;
            const dir = await this.directoryHandle.getDirectoryHandle(MATERIAL_CATEGORY_DIR_NAME, { create: true });
            const fileHandle = await dir.getFileHandle(AI_ROLE_LIBRARY_FILE, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(jsonText);
            await writable.close();
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save ai_role_library:', error);
            return false;
        }
    }

    async loadAiRoleLibraryData(): Promise<unknown | null> {
        if (!this.isAvailable()) return null;
        try {
            if (this.directoryPathTauri) {
                const path = joinPath(this.directoryPathTauri, MATERIAL_CATEGORY_DIR_NAME, AI_ROLE_LIBRARY_FILE);
                const bytes = await readFile(path);
                const text = new TextDecoder().decode(bytes);
                return JSON.parse(text) as unknown;
            }
            if (!this.directoryHandle) return null;
            const dir = await this.directoryHandle.getDirectoryHandle(MATERIAL_CATEGORY_DIR_NAME, { create: false });
            const fileHandle = await dir.getFileHandle(AI_ROLE_LIBRARY_FILE, { create: false });
            const file = await fileHandle.getFile();
            const text = await file.text();
            return JSON.parse(text) as unknown;
        } catch {
            return null;
        }
    }

    // ===== 画布：简洁创建菜单「常用节点」Node customization.json（缓存根目录） =====

    /**
     * 写入资源缓存根目录 `Node customization.json`（与 localStorage 镜像见 `nodeCustomization.ts`）
     */
    async saveNodeCustomization(payload: { version: 1; commonNodeTypeIds: string[]; updatedAt?: string }): Promise<boolean> {
        if (!this.isAvailable()) return false;
        const text = JSON.stringify(payload, null, 2);
        try {
            if (this.directoryPathTauri) {
                const path = joinPath(this.directoryPathTauri, LocalCacheManager.NODE_CUSTOMIZATION_FILE_JSON);
                await writeTextFile(path, text);
                return true;
            }
            if (!this.directoryHandle) return false;
            const fileHandle = await this.directoryHandle.getFileHandle(
                LocalCacheManager.NODE_CUSTOMIZATION_FILE_JSON,
                { create: true }
            );
            const writable = await fileHandle.createWritable();
            await writable.write(text);
            await writable.close();
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save node customization:', error);
            return false;
        }
    }

    /**
     * 读取 `Node customization.json`；若无则尝试无扩展名 `Node customization`
     */
    async loadNodeCustomization(): Promise<{ version: 1; commonNodeTypeIds: string[] } | null> {
        if (!this.isAvailable()) return null;

        const tryRead = async (fileName: string): Promise<string | null> => {
            try {
                if (this.directoryPathTauri) {
                    const path = joinPath(this.directoryPathTauri, fileName);
                    const data = await readFile(path);
                    return typeof data === 'string' ? data : new TextDecoder().decode(data);
                }
                if (!this.directoryHandle) return null;
                const fileHandle = await this.directoryHandle.getFileHandle(fileName, { create: false });
                const file = await fileHandle.getFile();
                return await file.text();
            } catch {
                return null;
            }
        };

        for (const name of [LocalCacheManager.NODE_CUSTOMIZATION_FILE_JSON, LocalCacheManager.NODE_CUSTOMIZATION_FILE_PLAIN]) {
            const t = await tryRead(name);
            if (!t) continue;
            try {
                const p = JSON.parse(t) as { version?: number; commonNodeTypeIds?: unknown };
                if (p && Array.isArray(p.commonNodeTypeIds) && p.commonNodeTypeIds.every((x) => typeof x === 'string')) {
                    return { version: 1, commonNodeTypeIds: p.commonNodeTypeIds as string[] };
                }
            } catch {
                /* try next */
            }
        }
        return null;
    }

    // ===== 收缩态 + 号溢出菜单顺序 Toolbar overflow order.json（缓存根目录） =====

    async saveToolbarOverflowOrder(payload: { version: 1; itemKeys: string[]; updatedAt?: string }): Promise<boolean> {
        if (!this.isAvailable()) return false;
        const text = JSON.stringify(payload, null, 2);
        try {
            if (this.directoryPathTauri) {
                const path = joinPath(this.directoryPathTauri, LocalCacheManager.TOOLBAR_OVERFLOW_ORDER_FILE_JSON);
                await writeTextFile(path, text);
                return true;
            }
            if (!this.directoryHandle) return false;
            const fileHandle = await this.directoryHandle.getFileHandle(
                LocalCacheManager.TOOLBAR_OVERFLOW_ORDER_FILE_JSON,
                { create: true },
            );
            const writable = await fileHandle.createWritable();
            await writable.write(text);
            await writable.close();
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save toolbar overflow order:', error);
            return false;
        }
    }

    async loadToolbarOverflowOrder(): Promise<{ version: 1; itemKeys: string[] } | null> {
        if (!this.isAvailable()) return null;

        const tryRead = async (fileName: string): Promise<string | null> => {
            try {
                if (this.directoryPathTauri) {
                    const path = joinPath(this.directoryPathTauri, fileName);
                    const data = await readFile(path);
                    return typeof data === 'string' ? data : new TextDecoder().decode(data);
                }
                if (!this.directoryHandle) return null;
                const fileHandle = await this.directoryHandle.getFileHandle(fileName, { create: false });
                const file = await fileHandle.getFile();
                return await file.text();
            } catch {
                return null;
            }
        };

        for (const name of [
            LocalCacheManager.TOOLBAR_OVERFLOW_ORDER_FILE_JSON,
            LocalCacheManager.TOOLBAR_OVERFLOW_ORDER_FILE_PLAIN,
        ]) {
            const t = await tryRead(name);
            if (!t) continue;
            try {
                const p = JSON.parse(t) as { version?: number; itemKeys?: unknown };
                if (p && Array.isArray(p.itemKeys) && p.itemKeys.every((x) => typeof x === 'string')) {
                    return { version: 1, itemKeys: p.itemKeys as string[] };
                }
            } catch {
                /* try next */
            }
        }
        return null;
    }

    // ===== 节点「…工具」菜单顺序 Node tools order.json（缓存根目录） =====

    async saveNodeToolsOrder(payload: { version: 1; itemKeys: string[]; updatedAt?: string }): Promise<boolean> {
        if (!this.isAvailable()) return false;
        const text = JSON.stringify(payload, null, 2);
        try {
            if (this.directoryPathTauri) {
                const path = joinPath(this.directoryPathTauri, LocalCacheManager.NODE_TOOLS_ORDER_FILE_JSON);
                await writeTextFile(path, text);
                return true;
            }
            if (!this.directoryHandle) return false;
            const fileHandle = await this.directoryHandle.getFileHandle(
                LocalCacheManager.NODE_TOOLS_ORDER_FILE_JSON,
                { create: true },
            );
            const writable = await fileHandle.createWritable();
            await writable.write(text);
            await writable.close();
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save node tools order:', error);
            return false;
        }
    }

    async loadNodeToolsOrder(): Promise<{ version: 1; itemKeys: string[] } | null> {
        if (!this.isAvailable()) return null;

        const tryRead = async (fileName: string): Promise<string | null> => {
            try {
                if (this.directoryPathTauri) {
                    const path = joinPath(this.directoryPathTauri, fileName);
                    const data = await readFile(path);
                    return typeof data === 'string' ? data : new TextDecoder().decode(data);
                }
                if (!this.directoryHandle) return null;
                const fileHandle = await this.directoryHandle.getFileHandle(fileName, { create: false });
                const file = await fileHandle.getFile();
                return await file.text();
            } catch {
                return null;
            }
        };

        for (const name of [
            LocalCacheManager.NODE_TOOLS_ORDER_FILE_JSON,
            LocalCacheManager.NODE_TOOLS_ORDER_FILE_PLAIN,
        ]) {
            const t = await tryRead(name);
            if (!t) continue;
            try {
                const p = JSON.parse(t) as { version?: number; itemKeys?: unknown };
                if (p && Array.isArray(p.itemKeys) && p.itemKeys.every((x) => typeof x === 'string')) {
                    return { version: 1, itemKeys: p.itemKeys as string[] };
                }
            } catch {
                /* try next */
            }
        }
        return null;
    }

    async saveToolbarSidebarPins(payload: { version: 1; pinnedKeys: string[]; updatedAt?: string }): Promise<boolean> {
        if (!this.isAvailable()) return false;
        const text = JSON.stringify(payload, null, 2);
        try {
            if (this.directoryPathTauri) {
                const path = joinPath(this.directoryPathTauri, LocalCacheManager.TOOLBAR_SIDEBAR_PINS_FILE_JSON);
                await writeTextFile(path, text);
                return true;
            }
            if (!this.directoryHandle) return false;
            const fileHandle = await this.directoryHandle.getFileHandle(
                LocalCacheManager.TOOLBAR_SIDEBAR_PINS_FILE_JSON,
                { create: true },
            );
            const writable = await fileHandle.createWritable();
            await writable.write(text);
            await writable.close();
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save toolbar sidebar pins:', error);
            return false;
        }
    }

    async loadToolbarSidebarPins(): Promise<{ version: 1; pinnedKeys: string[] } | null> {
        if (!this.isAvailable()) return null;
        const tryRead = async (fileName: string): Promise<string | null> => {
            try {
                if (this.directoryPathTauri) {
                    const path = joinPath(this.directoryPathTauri, fileName);
                    const data = await readFile(path);
                    return typeof data === 'string' ? data : new TextDecoder().decode(data);
                }
                if (!this.directoryHandle) return null;
                const fileHandle = await this.directoryHandle.getFileHandle(fileName, { create: false });
                const file = await fileHandle.getFile();
                return await file.text();
            } catch {
                return null;
            }
        };
        for (const name of [
            LocalCacheManager.TOOLBAR_SIDEBAR_PINS_FILE_JSON,
            LocalCacheManager.TOOLBAR_SIDEBAR_PINS_FILE_PLAIN,
        ]) {
            const raw = await tryRead(name);
            if (!raw) continue;
            try {
                const parsed = JSON.parse(raw) as { version?: number; pinnedKeys?: unknown };
                if (parsed && Array.isArray(parsed.pinnedKeys) && parsed.pinnedKeys.every((item) => typeof item === 'string')) {
                    return { version: 1, pinnedKeys: parsed.pinnedKeys as string[] };
                }
            } catch {
                /* try next */
            }
        }
        return null;
    }

    async saveProjectMemoryMarkdownFiles(files: { name: string; markdown: string }[]): Promise<boolean> {
        if (!this.isAvailable()) return false;
        const ready = files.filter((file) => file.markdown.trim());
        if (ready.length === 0) return true;
        try {
            if (this.directoryPathTauri) {
                const dirPath = joinPath(this.directoryPathTauri, LocalCacheManager.PROJECT_MEMORY_FILES_DIR);
                await mkdir(dirPath, { recursive: true });
                for (const file of ready) {
                    await writeTextFile(joinPath(dirPath, file.name), file.markdown);
                }
                return true;
            }
            if (!this.directoryHandle) return false;
            const dirHandle = await this.directoryHandle.getDirectoryHandle(
                LocalCacheManager.PROJECT_MEMORY_FILES_DIR,
                { create: true },
            );
            for (const file of ready) {
                const fileHandle = await dirHandle.getFileHandle(file.name, { create: true });
                const writable = await fileHandle.createWritable();
                await writable.write(file.markdown);
                await writable.close();
            }
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save project memory files:', error);
            return false;
        }
    }

    async readProjectMemoryMarkdownFile(name: string): Promise<string | null> {
        if (!this.isAvailable()) return null;
        try {
            if (this.directoryPathTauri) {
                const filePath = joinPath(this.directoryPathTauri, LocalCacheManager.PROJECT_MEMORY_FILES_DIR, name);
                if (!(await exists(filePath))) return null;
                const bytes = await readFile(filePath);
                return new TextDecoder().decode(bytes);
            }
            if (!this.directoryHandle) return null;
            const dirHandle = await this.directoryHandle.getDirectoryHandle(
                LocalCacheManager.PROJECT_MEMORY_FILES_DIR,
                { create: false },
            );
            const fileHandle = await dirHandle.getFileHandle(name, { create: false });
            const file = await fileHandle.getFile();
            return await file.text();
        } catch {
            return null;
        }
    }

    // ===== 模型列表显示/隐藏 Model list display/ =====

    /** 写入 `Model list display/model_list_display.json` */
    async saveModelListDisplay(payload: ModelListDisplayFileV1): Promise<boolean> {
        if (!this.isAvailable()) return false;
        const text = JSON.stringify(payload, null, 2);
        try {
            if (this.directoryPathTauri) {
                const dirPath = joinPath(this.directoryPathTauri, LocalCacheManager.MODEL_LIST_DISPLAY_DIR);
                await mkdir(dirPath, { recursive: true });
                const path = joinPath(dirPath, LocalCacheManager.MODEL_LIST_DISPLAY_FILE);
                await writeTextFile(path, text);
                return true;
            }
            if (!this.directoryHandle) return false;
            const dir = await this.directoryHandle.getDirectoryHandle(
                LocalCacheManager.MODEL_LIST_DISPLAY_DIR,
                { create: true },
            );
            const fileHandle = await dir.getFileHandle(LocalCacheManager.MODEL_LIST_DISPLAY_FILE, {
                create: true,
            });
            const writable = await fileHandle.createWritable();
            await writable.write(text);
            await writable.close();
            return true;
        } catch (error) {
            console.error('[LocalCacheManager] Failed to save model list display:', error);
            return false;
        }
    }

    /** 读取 `Model list display/model_list_display.json` */
    async loadModelListDisplay(): Promise<ModelListDisplayFileV1 | null> {
        if (!this.isAvailable()) return null;

        const tryParse = (text: string): ModelListDisplayFileV1 | null => {
            try {
                const p = JSON.parse(text) as {
                    version?: number;
                    hiddenModelIds?: unknown;
                    showHiddenModelsInGenNodes?: unknown;
                    hideFalModelsInGenNodes?: unknown;
                    hideOfficialChannelModels?: unknown;
                    hideJimengCliModels?: unknown;
                    selectedGenModelChannel?: unknown;
                    selectedChatModelChannel?: unknown;
                    selectedAudioModelChannel?: unknown;
                    updatedAt?: unknown;
                };
                if (p && Array.isArray(p.hiddenModelIds) && p.hiddenModelIds.every((x) => typeof x === 'string')) {
                    return {
                        version: 1,
                        hiddenModelIds: p.hiddenModelIds as string[],
                        showHiddenModelsInGenNodes: p.showHiddenModelsInGenNodes === true,
                        hideFalModelsInGenNodes: p.hideFalModelsInGenNodes === true,
                        hideOfficialChannelModels: p.hideOfficialChannelModels === true,
                        hideJimengCliModels: p.hideJimengCliModels === true,
                        selectedGenModelChannel:
                            p.selectedGenModelChannel === 'fal'
                            || p.selectedGenModelChannel === 'official'
                            || p.selectedGenModelChannel === 'jimengCli'
                            || p.selectedGenModelChannel === 'platform'
                                ? p.selectedGenModelChannel
                                : 'platform',
                        selectedChatModelChannel:
                            p.selectedChatModelChannel === 'codex'
                            || p.selectedChatModelChannel === 'official'
                            || p.selectedChatModelChannel === 'platform'
                                ? p.selectedChatModelChannel
                                : 'platform',
                        selectedAudioModelChannel:
                            p.selectedAudioModelChannel === 'fal'
                            || p.selectedAudioModelChannel === 'official'
                            || p.selectedAudioModelChannel === 'jimengCli'
                            || p.selectedAudioModelChannel === 'platform'
                                ? p.selectedAudioModelChannel
                                : 'platform',
                        updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : undefined,
                    };
                }
            } catch {
                /* ignore */
            }
            return null;
        };

        try {
            if (this.directoryPathTauri) {
                const path = joinPath(
                    this.directoryPathTauri,
                    LocalCacheManager.MODEL_LIST_DISPLAY_DIR,
                    LocalCacheManager.MODEL_LIST_DISPLAY_FILE,
                );
                const data = await readFile(path);
                const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
                return tryParse(text);
            }
            if (!this.directoryHandle) return null;
            const dir = await this.directoryHandle.getDirectoryHandle(
                LocalCacheManager.MODEL_LIST_DISPLAY_DIR,
                { create: false },
            );
            const fileHandle = await dir.getFileHandle(LocalCacheManager.MODEL_LIST_DISPLAY_FILE, {
                create: false,
            });
            const file = await fileHandle.getFile();
            return tryParse(await file.text());
        } catch {
            return null;
        }
    }

    // ===== 全局资源监听器（独立于 React 组件生命周期） =====

    /**
     * 【新增】注册 assetStore 监听器，新增资源时自动缓存到本地目录
     * 注意：此方法在 setDirectoryHandle 和 restoreFromIDB 成功后自动调用，
     * 不再依赖 React hook 的 useEffect，所以关闭 StorageManageModal 也不会影响缓存
     */
    private _registerAssetListener(): void {
        if (this._listenerUnsubscribe) return;

        this._listenerUnsubscribe = assetStore.addListener((assetId, record) => {
            if (this.processingQueue.has(assetId)) return;
            // 同一任务短时间内多次回填时只保留最新版，避免重复哈希、写盘和缩略图。
            this.pendingAssets.set(assetId, {
                assetId,
                blob: record.blob,
                mimeType: record.mimeType,
                remoteUrl: record.remoteUrl,
                cacheSubdir: record.cacheSubdir,
            });
            if (this.pendingAssetFlushTimer) clearTimeout(this.pendingAssetFlushTimer);
            this.pendingAssetFlushTimer = setTimeout(() => {
                this.pendingAssetFlushTimer = null;
                void this.flushPendingAssets({ respectCanvasInteraction: true });
            }, 180);
        });
        assetStore.setLocalCacheMirrorListenerActive(true);
    }

    private async waitForCanvasIdle(maxWaitMs = 20_000): Promise<void> {
        if (typeof window === 'undefined') return;
        const { isCanvasViewInteracting } = await import('../utils/canvasDragState');
        const started = Date.now();
        while (isCanvasViewInteracting() && Date.now() - started < maxWaitMs) {
            await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
        }
    }

    /** 清空挂起的批量写队列（切换目录 / 禁用缓存时调用，防止旧目录数据串写） */
    private clearPendingAssetQueue(): void {
        this.pendingAssets.clear();
        if (this.pendingAssetFlushTimer) {
            clearTimeout(this.pendingAssetFlushTimer);
            this.pendingAssetFlushTimer = null;
        }
    }

    async flushPendingAssets(options?: { respectCanvasInteraction?: boolean; force?: boolean }): Promise<void> {
        if (this.pendingAssetFlushTimer) {
            clearTimeout(this.pendingAssetFlushTimer);
            this.pendingAssetFlushTimer = null;
        }
        if (this.pendingAssetFlushPromise) return this.pendingAssetFlushPromise;
        if (this.pendingAssets.size === 0) return;

        const task = (async () => {
            while (this.pendingAssets.size > 0) {
                if (options?.respectCanvasInteraction && !options?.force) await this.waitForCanvasIdle();
                const batch = Array.from(this.pendingAssets.values()).slice(0, this.batchWriteConcurrency);
                for (const asset of batch) {
                    if (this.pendingAssets.get(asset.assetId) === asset) {
                        this.pendingAssets.delete(asset.assetId);
                    }
                }
                await Promise.all(batch.map(async (asset) => {
                    const saved = await this.saveAsset(
                        asset.assetId,
                        asset.blob,
                        asset.mimeType,
                        asset.remoteUrl,
                        asset.cacheSubdir,
                    );
                    if (!saved) return;
                    const isLocalImport = asset.cacheSubdir === 'local' || asset.assetId.startsWith('local_');
                    const isThumbnail = asset.assetId.startsWith('preview_') || asset.assetId.startsWith('thumb_') || asset.assetId.endsWith('_thumbnail');
                    if (!isThumbnail && !isLocalImport && String(asset.mimeType || '').startsWith('image/') && asset.blob.size > 50 * 1024) {
                        await this._saveThumbnailsForAsset(asset.assetId, asset.blob).catch(() => {});
                    }
                }));
                // 每批后主动让出渲染帧，避免大量缓存命中/写入连续占满主线程。
                await yieldToMain();
            }
        })().finally(() => {
            this.pendingAssetFlushPromise = null;
        });
        this.pendingAssetFlushPromise = task;
        return task;
    }

    /** 为 assetStore 的图片生成缩略图并保存到 thumbnails/（原图仍在 images/ 或 local/，由 saveAsset 决定） */
    private async _saveThumbnailsForAsset(assetId: string, blob: Blob): Promise<void> {
        if (!blob.type.startsWith('image/')) return;
        // 已有 Rust/磁盘 preview：绝不再为列表 WebP 升级读原图重写（删 jpg → asset.localhost 500）
        if (this.hasThumbnail(assetId, 'preview')) return;
        // persistHistoryListThumbnailLocal 统一负责本地单并发 + 交互暂停。
        // 不再为每个 asset 建 2.2s 重试 timer，避免批量 API 回图后计时器同时唤醒。
        const { persistHistoryListThumbnailLocal, isLocalListPreviewWebp } = await import(
            '../utils/globalOssMaterial'
        );
        if (await isLocalListPreviewWebp(assetId)) return;
        await persistHistoryListThumbnailLocal(assetId, blob);
    }

    /**
     * 注销全局资源监听器
     */
    private _unregisterAssetListener(): void {
        if (this._listenerUnsubscribe) {
            console.log('[LocalCacheManager] Unregistering global asset listener');
            this._listenerUnsubscribe();
            this._listenerUnsubscribe = null;
        }
    }

    // ===== 统计 & 清理 =====

    /** 仅在存储管理确认文件已删除后，移除对应的位置索引与显示缓存。 */
    async forgetDeletedStorageFiles(paths: string[]): Promise<void> {
        const removed = new Set(paths.map(path => path.replace(/\\/g, '/')));
        for (const [id, entry] of Object.entries(this.manifest?.assets || {})) {
            if (!removed.has(entry.fileName.replace(/\\/g, '/'))) continue;
            invalidateLocalObjectUrl(this.objectUrlKey(id));
            this.invalidateConvertSrcCache(id);
            this.deleteManifestAsset(id);
        }
        await this.flushManifest();
    }

    /** 仅清理可重建的派生缓存（thumbnails/）；不触碰 local/、images/、videos/、audio/ 与原图。 */
    async clearDerivedDiskCache(): Promise<{ removedAssets: number; freedBytes: number }> {
        if (!this.manifest || (!this.directoryHandle && !this.directoryPathTauri)) {
            return { removedAssets: 0, freedBytes: 0 };
        }

        const derivedPrefix = 'thumbnails/';
        const assetIds: string[] = [];
        let freedBytes = 0;
        for (const [assetId, entry] of Object.entries(this.manifest.assets)) {
            const normalized = entry.fileName.replace(/\\/g, '/');
            if (normalized.startsWith(derivedPrefix)) {
                assetIds.push(assetId);
                freedBytes += entry.size || 0;
            }
        }

        await this.removeAssets(assetIds);

        try {
            if (this.directoryPathTauri) {
                const dir = joinPath(this.directoryPathTauri, 'thumbnails');
                if (await exists(dir)) {
                    await remove(dir, { recursive: true });
                }
                await mkdir(dir, { recursive: true });
            } else if (this.directoryHandle) {
                try {
                    const dir = await this.directoryHandle.getDirectoryHandle('thumbnails', { create: false });
                    for await (const [name] of (dir as FileSystemDirectoryHandle & {
                        entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
                    }).entries()) {
                        await dir.removeEntry(name, { recursive: true });
                    }
                } catch {
                    /* thumbnails/ 可能不存在 */
                }
            }
        } catch (error) {
            console.warn('[LocalCacheManager] Failed to clear derived disk cache directory:', error);
        }

        await this.flushManifest();
        return { removedAssets: assetIds.length, freedBytes };
    }

    /**
     * 获取缓存统计信息（仅基于内存 manifest；不再做磁盘扫描以减轻性能开销）
     */
    getStats(): { count: number; totalSize: number; formattedSize: string } {
        if (!this.manifest) return { count: 0, totalSize: 0, formattedSize: '0 B' };

        const fileMap = new Map<string, ManifestAsset>();
        Object.values(this.manifest.assets).forEach((a) => {
            if (!fileMap.has(a.fileName)) {
                fileMap.set(a.fileName, a);
            }
        });
        const uniqueAssets = Array.from(fileMap.values());
        const totalSize = uniqueAssets.reduce((sum, a) => sum + a.size, 0);
        return {
            count: uniqueAssets.length,
            totalSize,
            formattedSize: this.formatBytes(totalSize),
        };
    }

    private formatBytes(bytes: number): string {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
    }

    /**
     * 重置管理器（用户主动禁用缓存时调用）
     */
    reset(): void {
        this._unregisterAssetListener();
        this.clearBlobUrlCache();
        this.clearPendingAssetQueue();
        this.directoryHandle = null;
        this.directoryPathTauri = null;
        setCurrentLocalCacheRoot(null);
        this.manifest = null;
        this.clearIndexes();
        this.manifestDirtyAssetIds.clear();
        this.manifestDeletedAssetIds.clear();
        this.incrementalDeleteBudget = 0;
        this.manifestDirty = false;
        this._restorePromise = null;
        if (this.manifestWriteTimer) {
            clearTimeout(this.manifestWriteTimer);
            this.manifestWriteTimer = null;
        }
        // 同时清除 IndexedDB 中的句柄（仅浏览器）
        removeHandleFromIDB().catch(() => {});
    }
}

/** 全局单例：可在非 React 代码中直接导入使用 */
export const localCacheManager = new LocalCacheManager();

export async function saveAiRoleLibrary(jsonText: string): Promise<boolean> {
    return localCacheManager.saveAiRoleLibrary(jsonText);
}

export async function loadAiRoleLibraryData(): Promise<unknown | null> {
    return localCacheManager.loadAiRoleLibraryData();
}

/**
 * 在将素材写入本地缓存目录前调用（如 assetStore、拖入画布持久化）。
 * - Tauri：若已启用缓存但首帧尚未 apply 路径（模块里 rAF 尚未跑），此处 await setDirectoryPathTauri，
 *   避免拖入时 manifest 仍为 null，saveAsset 直接 return 导致文件不进 local/。
 * - 浏览器：等价于 ensureRestored，尽量拿到已授权句柄。
 *
 * 配置解析做了模块级缓存：按原始 localStorage 字符串做 key，外部写入后自动失效，
 * 避免每个 asset 落盘都重复 getItem + JSON.parse（saveAsset 热路径）。
 */
let cachedCacheDirRaw: string | null | undefined;
let cachedCacheDirParsed: { enabled?: boolean; directoryPath?: string } | null = null;

function readCacheDirConfig(): { enabled?: boolean; directoryPath?: string } | null {
    try {
        const raw = localStorage.getItem('qiaodoumayi_cache_directory_config');
        if (raw === cachedCacheDirRaw) return cachedCacheDirParsed;
        cachedCacheDirRaw = raw;
        cachedCacheDirParsed = raw
            ? (JSON.parse(raw) as { enabled?: boolean; directoryPath?: string })
            : null;
        return cachedCacheDirParsed;
    } catch {
        cachedCacheDirRaw = null;
        cachedCacheDirParsed = null;
        return null;
    }
}

/** 同一路径探测成功后不再每次落盘都写探测文件。换目录或探测失败会清掉。 */
let cacheWritableProbePath = '';

export async function ensureCacheRootReadyForWrite(): Promise<boolean> {
    try {
        const parsed = readCacheDirConfig();
        if (!parsed?.enabled || !parsed.directoryPath) {
            return localCacheManager.isAvailable();
        }
        if (isDesktopPathCacheEnv()) {
            const resolved = await resolveDesktopCachePath(parsed.directoryPath);
            try {
                if (!(await exists(resolved))) {
                    cacheWritableProbePath = '';
                    setUnavailableCacheLocation(resolved);
                    return false;
                }
            } catch {
                cacheWritableProbePath = '';
                setUnavailableCacheLocation(resolved);
                return false;
            }
            const probeKey = normalizeCachePath(resolved);
            let probedOk = cacheWritableProbePath === probeKey;
            if (!probedOk) {
                const writable = await rustProbeCacheWritable(resolved);
                if (writable === false) {
                    cacheWritableProbePath = '';
                    setUnavailableCacheLocation(resolved);
                    return false;
                }
                probedOk = writable === true;
            }
            await localCacheManager.setDirectoryPathTauri(parsed.directoryPath);
            if (probedOk) cacheWritableProbePath = probeKey;
            setUnavailableCacheLocation(null);
            return localCacheManager.isAvailable();
        }
        return await localCacheManager.ensureRestored();
    } catch {
        return localCacheManager.isAvailable();
    }
}

/**
 * 供「在资源管理器中打开」使用：Tauri 下 localStorage 里可能只有文件夹短名（与浏览器共用配置时），
 * Rust 侧按相对路径解析会落到进程当前目录或错误位置；此处统一解析为绝对路径（相对名默认拼到用户「文档」目录下）。
 */
export async function getResolvedCacheRootAbsolutePath(): Promise<string | null> {
    const raw = localCacheManager.getDirectoryPathTauri()?.trim();
    if (!raw) return null;

    const isWinDriveAbs = /^[A-Za-z]:[\\/]/.test(raw);
    const isUnc = raw.startsWith('\\\\');
    const isUnixAbs = /^\/[^/]/.test(raw);

    if (isWinDriveAbs || isUnc) {
        return raw.replace(/\//g, '\\');
    }
    if (isUnixAbs) {
        return raw;
    }

    if (isDesktopPathCacheEnv()) {
        try {
            const { documentDir, join } = await import('@tauri-apps/api/path');
            const doc = await documentDir();
            const cleaned = raw.replace(/^[\\/]+/, '');
            return await join(doc, cleaned);
        } catch (e) {
            console.warn('[CacheDirectory] getResolvedCacheRootAbsolutePath failed:', e);
            return raw;
        }
    }

    return raw;
}

/**
 * 【修复】模块加载时自动尝试恢复目录句柄（浏览器）或 Tauri 路径（桌面）
 * - 浏览器：先尝试静默恢复 handle，失败则等用户交互后重试
 * - Tauri：延迟到首帧渲染后再加载 manifest，避免阻塞画布首次绘制
 */
(() => {
    if (getWorkbenchDirectory()) return;
    try {
        const saved = localStorage.getItem('qiaodoumayi_cache_directory_config');
        if (saved) {
            const parsed = JSON.parse(saved);
            if (parsed.enabled && parsed.directoryPath) {
                if (isDesktopPathCacheEnv()) {
                    // 生产包首屏通常更“忙”，requestIdleCallback 可能很晚才触发，导致缩略图早期走慢路径。
                    // 这里改为：首帧绘制后立刻恢复缓存路径（仍是异步，不阻塞首屏渲染）。
                    const run = () => {
                        ensureCacheRootReadyForWrite().then((ok) => {
                            if (ok) {
                                console.log('[LocalCacheManager] ✅ Tauri cache path restored from config');
                            }
                        });
                    };
                    if (typeof requestAnimationFrame !== 'undefined') {
                        requestAnimationFrame(() => setTimeout(run, 0));
                    } else {
                        setTimeout(run, 0);
                    }
                    return;
                }
                console.log('[LocalCacheManager] Auto-restoring directory handle on module load...');
                ensureCacheRootReadyForWrite().then(ok => {
                    if (ok) {
                        console.log('[LocalCacheManager] ✅ Auto-restore successful (silent)');
                    } else {
                        // 静默恢复失败（可能需要用户交互才能获取权限）
                        // 注册一次性 click 监听器，在用户首次点击时重试
                        console.log('[LocalCacheManager] ⏳ Silent restore failed, will retry on first user interaction');
                        const retryOnUserGesture = () => {
                            document.removeEventListener('click', retryOnUserGesture, true);
                            document.removeEventListener('keydown', retryOnUserGesture, true);
                            document.removeEventListener('pointerdown', retryOnUserGesture, true);
                            // 小延迟确保浏览器识别为用户手势上下文
                            setTimeout(() => {
                                ensureCacheRootReadyForWrite().then((ok2) => {
                                    if (ok2) {
                                        console.log('[LocalCacheManager] ✅ Restored after user interaction');
                                    } else {
                                        console.warn('[LocalCacheManager] ⚠️ Restore failed even after user interaction');
                                    }
                                });
                            }, 50);
                        };
                        document.addEventListener('click', retryOnUserGesture, { once: true, capture: true });
                        document.addEventListener('keydown', retryOnUserGesture, { once: true, capture: true });
                        document.addEventListener('pointerdown', retryOnUserGesture, { once: true, capture: true });
                    }
                });
            }
        }
    } catch {
        // 静默忽略
    }
})();


// ==================== React Hook ====================

interface CacheDirectoryConfig {
    enabled: boolean;
    directoryHandle: FileSystemDirectoryHandle | null;
    directoryPath: string;
}

export const useCacheDirectory = () => {
    const [config, setConfig] = useState<CacheDirectoryConfig>(() => {
        const workspace = getWorkbenchDirectory();
        if (workspace) return { enabled:true, directoryHandle:workspace, directoryPath:workspace.name };
        try {
            const saved = localStorage.getItem('qiaodoumayi_cache_directory_config');
            if (saved) {
                const parsed = JSON.parse(saved);
                return {
                    enabled: parsed.enabled || false,
                    directoryHandle: null,
                    directoryPath: parsed.directoryPath || '',
                };
            }
        } catch (e) {
            console.error('[CacheDirectory] Failed to load config:', e);
        }
        return { enabled: false, directoryHandle: null, directoryPath: '' };
    });

    const directoryHandleRef = useRef<FileSystemDirectoryHandle | null>(config.directoryHandle);

    // 保存配置到 localStorage
    const saveConfig = useCallback((newConfig: Partial<CacheDirectoryConfig>) => {
        setConfig(prev => {
            const updated = { ...prev, ...newConfig };

            if (newConfig.directoryHandle !== undefined) {
                directoryHandleRef.current = newConfig.directoryHandle;
            }

            try {
                localStorage.setItem('qiaodoumayi_cache_directory_config', JSON.stringify({
                    enabled: updated.enabled,
                    directoryPath: updated.directoryPath,
                }));
            } catch (e) {
                console.error('[CacheDirectory] Failed to save config:', e);
            }
            return updated;
        });
    }, []);

    // 【修复】页面加载时从 IndexedDB 自动恢复目录句柄（浏览器），或确保 Tauri 路径已应用
    useEffect(() => {
        if (!config.enabled || !config.directoryPath) return;
        if (isDesktopPathCacheEnv()) {
            if (localCacheManager.getDirectoryPathTauri() === config.directoryPath) return;
            localCacheManager.setDirectoryPathTauri(config.directoryPath);
            return;
        }
        if (directoryHandleRef.current) return;
        let cancelled = false;
        (async () => {
            console.log('[CacheDirectory] Hook: waiting for directory handle restore...');
            const restored = await localCacheManager.ensureRestored();
            if (cancelled) return;

            if (restored) {
                const handle = localCacheManager.getDirectoryHandle();
                directoryHandleRef.current = handle;
                setConfig(prev => ({ ...prev, directoryHandle: handle }));
                console.log('[CacheDirectory] ✅ Hook: directory handle synced');
            } else {
                console.warn('[CacheDirectory] ⚠️ Could not restore directory handle. Showing re-auth prompt.');
            }
        })();
        return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []); // 只在首次挂载时执行

    // 选择缓存目录
    const selectDirectory = useCallback(async () => {
        if (getWorkbenchDirectory()) return true;
        if (isDesktopPathCacheEnv()) {
            try {
                if (isStorageTransactionActive()) {
                    alert(tUi(messageForCacheDirError('migration_in_progress')));
                    return false;
                }
                try {
                    const { taskRuntimeStore } = await import('../stores/taskRuntimeStore');
                    if (taskRuntimeStore.hasActiveGeneratingTasks()) {
                        alert(tUi(messageForCacheDirError('generation_in_progress')));
                        return false;
                    }
                } catch {
                    /* ignore */
                }
                const selected = await dialogOpen({
                    directory: true,
                    multiple: false,
                    title: getUnavailableCacheLocation() ? '连接此文件夹' : '选择资源缓存目录',
                });
                if (selected && typeof selected === 'string') {
                    const current = localCacheManager.getDirectoryPathTauri();
                    const localCheck = validateCacheDirectoryPath(selected, current);
                    if (!localCheck.ok) {
                        alert(tUi(messageForCacheDirError(localCheck.error)));
                        return false;
                    }
                    const inspect = await rustValidateCacheDirectory(selected, current);
                    if (!inspect.ok) {
                        alert(tUi(messageForCacheDirError(inspect.error || 'invalid_path')));
                        return false;
                    }
                    let currentExists = false;
                    if (current) {
                        try {
                            currentExists = await exists(current);
                        } catch {
                            currentExists = false;
                        }
                    }
                    const decision = decideCacheDirectoryChange(current, selected, inspect, currentExists);
                    if ('error' in decision) {
                        alert(tUi(messageForCacheDirError(decision.error)));
                        return false;
                    }
                    if (current && !window.confirm(tUi("将保存当前内容并刷新界面，切换到所选目录。对话、项目和历史记录各自保留在原目录，不会复制或合并；切回原目录即可查看。继续？"))) return false;
                    if (!beginStorageTransaction('switch')) {
                        alert(tUi(messageForCacheDirError('migration_in_progress')));
                        return false;
                    }
                    try {
                        if (current) {
                            const { studioActivitySnapshot } = await import('../app/studioShell/studioActivity');
                            const activity = studioActivitySnapshot();
                            if (activity.chat.size || activity.skill.size || activity.canvas.size) {
                                throw new Error(tUi("请等待对话和生成任务完成后再更换缓存目录。"));
                            }
                            await flushCacheDirectoryState();
                            const saveProject = (window as unknown as { __qdmEmergencySave?: (reason: string) => Promise<string | null> }).__qdmEmergencySave;
                            if (saveProject && !(await saveProject('cache-directory-switch'))) {
                                throw new Error(tUi("当前项目保存失败，未切换缓存目录。"));
                            }
                            await localCacheManager.flushPendingAssets({ force: true });
                            await localCacheManager.flushManifest({ force: true });
                            const { flushDiskLocalStorage } = await import('../utils/cacheDirLocalStorage');
                            await flushDiskLocalStorage();
                            // Do not change the live root: pagehide saves must still go to the old directory.
                            localStorage.setItem(PENDING_CACHE_SWITCH_KEY, JSON.stringify({ source: current, target: selected }));
                            window.location.reload();
                            return true;
                        }
                        await localCacheManager.setDirectoryPathTauri(selected);
                        directoryHandleRef.current = null;
                        saveConfig({
                            directoryHandle: null,
                            directoryPath: selected,
                            enabled: true,
                        });
                        setUnavailableCacheLocation(null);
                        console.log('[CacheDirectory] Tauri cache directory selected:', selected, decision.mode);
                        return true;
                    } finally {
                        endStorageTransaction();
                    }
                }
                return false;
            } catch (error) {
                if ((error as Error).name === 'AbortError') return false;
                console.error('[CacheDirectory] Tauri directory selection failed:', error);
                const raw = error instanceof Error ? error.message : String(error);
                alert(tUi("选择目录失败：{0}", (messageForCacheDirError(raw) !== raw ? messageForCacheDirError(raw) : raw)));
                return false;
            }
        }
        if ('showDirectoryPicker' in window) {
            try {
                const handle = await (window as Window & {
                    showDirectoryPicker: () => Promise<FileSystemDirectoryHandle>;
                }).showDirectoryPicker();

                directoryHandleRef.current = handle;

                // 同步到全局管理器
                await localCacheManager.setDirectoryHandle(handle);

                saveConfig({
                    directoryHandle: handle,
                    directoryPath: handle.name || '已选择文件夹',
                    enabled: true,
                });
                console.log('[CacheDirectory] Directory selected:', handle.name);
                return true;
            } catch (error) {
                if ((error as Error).name === 'AbortError') {
                    return false;
                }
                console.error('[CacheDirectory] Directory selection failed:', error);
                alert(tUi("选择文件夹失败：{0}", (error instanceof Error ? error.message : String(error))));
                return false;
            }
        } else {
            alert(tUi("您的浏览器不支持文件夹选择功能。请使用 Chrome、Edge 或 Opera 浏览器。"));
            return false;
        }
    }, [saveConfig]);

    // 保存单个资源到缓存目录（供手动调用）
    const saveAssetToDirectory = useCallback(async (assetId: string, blob: Blob, mimeType: string, remoteUrl?: string, cacheSubdir?: string) => {
        if (!config.enabled || !localCacheManager.isAvailable()) return;
        await localCacheManager.saveAsset(assetId, blob, mimeType, remoteUrl, cacheSubdir);
    }, [config.enabled]);

    // 【已移至 LocalCacheManager._registerAssetListener()】
    // 资源监听器现在由全局单例管理，不再依赖 React hook 的生命周期
    // 关闭 StorageManageModal 后监听器仍然活跃，确保新生成的资源自动缓存

    // 启用/禁用缓存目录
    const setEnabled = useCallback((enabled: boolean) => {
        if (getWorkbenchDirectory()) return;
        if (enabled) {
            const hasHandle = !!directoryHandleRef.current;
            const hasTauriPath = isDesktopPathCacheEnv() && config.directoryPath;
            if (!hasHandle && !hasTauriPath) {
                alert(tUi("请先选择缓存目录"));
                return;
            }
            if (hasTauriPath) localCacheManager.setDirectoryPathTauri(config.directoryPath);
        }
        if (!enabled) {
            directoryHandleRef.current = null;
            void localCacheManager.flushPendingAssets()
                .then(() => localCacheManager.flushManifest())
                .finally(() => localCacheManager.reset());
        }
        saveConfig({ enabled });
    }, [saveConfig, config.directoryPath]);

    // 手动保存指定资源
    const manualSaveAsset = useCallback(async (assetId: string) => {
        try {
            const record = await assetStore.getAssetRecord(assetId);
            if (record && record.blob) {
                await saveAssetToDirectory(
                    assetId,
                    record.blob,
                    record.mimeType || record.blob.type,
                    record.remoteUrl,
                    record.cacheSubdir
                );
                return true;
            }
            return false;
        } catch (error) {
            console.error('[CacheDirectory] Manual save failed:', error);
            return false;
        }
    }, [saveAssetToDirectory]);

    // 同步历史记录到本地缓存
    const syncHistory = useCallback(async (history: HistoryItem[]) => {
        if (!config.enabled || !localCacheManager.isAvailable()) return;
        await localCacheManager.syncHistory(history);
    }, [config.enabled]);

    // 【简化】不再对外暴露 getStats，画布/存储弹窗不再计算缓存数量与大小
    return {
        config,
        selectDirectory,
        setEnabled,
        saveAssetToDirectory,
        manualSaveAsset,
        syncHistory,
        /** 全局管理器引用（只读） */
        manager: localCacheManager,
    };
};
