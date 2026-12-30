import { localCacheManager } from '../hooks/useCacheDirectory';
import { getWorkbenchDirectory, workbenchMediaKind } from './workbenchFs';
import type { HistoryItem } from '../types';
import type { CanvasNode } from '../types';
import { normalizeRetiredCanvasNode } from './retiredCanvasNodes';
import { STORAGE_KEYS } from '../config/nodeDefaults';
import { contentStore } from './contentStore';
import { isGlobalOssUploadEnabled } from './mediaHostingOss';
import { readLocalOriginalAssetAsUrl } from './historyLocalAssetResolve';
import { REF_IMG_ASSET_PREFIX } from './connectedReferenceStripUtils';
import { getInputImageDisplayUrl } from './globalOssMaterial';
import { readLocalStorageCached } from './localStorageShortCache';

export type EditLayerLike = { name?: string; content?: string };

const EDIT_COMPOSITE_SUFFIX = '_edit_composite';
const EDIT_COMPOSITE_PROMPTS = new Set(['合并图层', '改图合成']);

function classifyInputImageContentUrl(url: string): 'image' | 'video' | 'audio' | null {
    const u = String(url || '').trim();
    if (!u) return null;
    const stored = workbenchMediaKind(u);
    if (stored) return stored;
    if (u.startsWith('data:image/')) return 'image';
    if (u.startsWith('data:video/')) return 'video';
    if (u.startsWith('data:audio/')) return 'audio';
    const lower = u.toLowerCase();
    if (lower.includes('.mp3') || lower.includes('.wav') || lower.includes('.ogg') || lower.includes('.m4a')) {
        return 'audio';
    }
    if (lower.includes('.mp4') || lower.includes('.webm') || lower.includes('.mov') || /\/videos\//i.test(u)) {
        return 'video';
    }
    if (/\/images\//i.test(u) || /\/thumbnails\//i.test(u)) return 'image';
    if (/\.(jpg|jpeg|png|webp|gif|bmp|avif)(\?|#|$)/i.test(u.split('?')[0].toLowerCase())) return 'image';
    return null;
}

export function getEditImageCommittedLocalAssetId(nodeId: string): string {
    return `${nodeId}${EDIT_COMPOSITE_SUFFIX}`;
}

/**
 * 【性能优化】localStorage 同步反序列化缓存：
 *  - GenImageVideoNodeInline / hasInputImageEditComposite / resolveCompositeAssetId 等会在每次 render
 *    同步调用 findLatestEditCompositeHistoryItemSync，进而触发 localStorage.getItem + JSON.parse。
 *    画布拖动松手时整树 commit，N 个节点同步走 N 次几 MB 的反序列化 → 单帧 800ms+。
 *  - 缓存键用原始字符串引用比较（O(1)）：HISTORY 没变就复用上次解析结果与节点查找结果。
 *  - HISTORY 变化时 raw 引用变 → 缓存自动失效，无需手动 invalidation。
 */
let cachedHistoryRaw: string | null = null;
let cachedHistoryList: HistoryItem[] = [];
let cachedHistoryNodeLookup: Map<string, HistoryItem | null> | null = null;

/** 会话回收：释放常驻的 localStorage 反序列化缓存（历史 JSON 全文 + 解析列表 + 节点查找索引）。
 *  长会话内这些缓存会钉住整份历史（含巨型字符串），且不随 clearGlobalOssMaterialMemoryCaches 清理。 */
export function clearEditImageHistorySyncCache(): void {
    cachedHistoryRaw = null;
    cachedHistoryList = [];
    cachedHistoryNodeLookup = null;
}

/** 内存审计：改图历史同步反序列化缓存体积 */
export function getEditImageHistorySyncCacheAudit(): { cachedHistoryRawBytes: number; listItems: number } {
    return {
        cachedHistoryRawBytes: cachedHistoryRaw ? cachedHistoryRaw.length * 2 : 0,
        listItems: cachedHistoryList.length,
    };
}

function loadHistoryListSync(): HistoryItem[] {
    try {
        const raw = readLocalStorageCached(STORAGE_KEYS.HISTORY);
        if (!raw) {
            if (cachedHistoryRaw !== null) {
                cachedHistoryRaw = null;
                cachedHistoryList = [];
                cachedHistoryNodeLookup = null;
            }
            return cachedHistoryList;
        }
        if (raw === cachedHistoryRaw) return cachedHistoryList;
        const parsed = JSON.parse(raw) as HistoryItem[];
        cachedHistoryRaw = raw;
        cachedHistoryList = Array.isArray(parsed) ? parsed : [];
        cachedHistoryNodeLookup = null;
        return cachedHistoryList;
    } catch {
        return cachedHistoryList;
    }
}

/** 同步读取该输入节点最新一条改图/合并图层历史（localStorage） */
export function findLatestEditCompositeHistoryItemSync(nodeId: string): HistoryItem | null {
    const list = loadHistoryListSync();
    if (cachedHistoryNodeLookup && cachedHistoryNodeLookup.has(nodeId)) {
        return cachedHistoryNodeLookup.get(nodeId) ?? null;
    }
    let found: HistoryItem | null = null;
    for (const h of list) {
        if (h.sourceNodeId !== nodeId) continue;
        if (h.status && h.status !== 'completed') continue;
        const prompt = (h.prompt || '').trim();
        if (EDIT_COMPOSITE_PROMPTS.has(prompt) || prompt.includes('改图')) {
            found = h;
            break;
        }
    }
    if (!cachedHistoryNodeLookup) cachedHistoryNodeLookup = new Map();
    cachedHistoryNodeLookup.set(nodeId, found);
    return found;
}

/** 供堆内存深度探测 */
export function getEditHistoryLookupProbe(): { size: number } {
    return { size: cachedHistoryNodeLookup?.size ?? 0 };
}

export function hasInputImageEditComposite(node: {
    id: string;
    type?: string;
    settings?: Record<string, unknown> | null;
}): boolean {
    if (node.type !== 'input-image') return false;
    const st = node.settings || {};
    if (typeof st.editImageCommittedPreview === 'string' && st.editImageCommittedPreview.trim()) return true;
    if (typeof st.editImageCommittedLocalAssetId === 'string' && st.editImageCommittedLocalAssetId.trim()) {
        return true;
    }
    if (typeof st.editImageCommittedOssRemote === 'string' && st.editImageCommittedOssRemote.trim()) {
        return true;
    }
    const layers = ((st.editImageLayers as EditLayerLike[] | undefined) || []).filter((l) => l?.content);
    if (layers.some((l) => l.name === '合并图层')) return true;
    return Boolean(findLatestEditCompositeHistoryItemSync(node.id));
}

function resolveCompositeAssetId(node: {
    id: string;
    settings?: Record<string, unknown> | null;
}): string {
    const st = node.settings || {};
    const fromSettings =
        typeof st.editImageCommittedLocalAssetId === 'string'
            ? st.editImageCommittedLocalAssetId.trim()
            : '';
    if (fromSettings) return fromSettings;
    const hist = findLatestEditCompositeHistoryItemSync(node.id);
    const histAsset = String((hist as HistoryItem & { _assetId?: string })?._assetId || hist?.id || '').trim();
    if (histAsset) return histAsset;
    return getEditImageCommittedLocalAssetId(node.id);
}

export function resolveInputImageAssetIdForDownstream(node: {
    id: string;
    type?: string;
    settings?: Record<string, unknown> | null;
    _contentAssetId?: string;
}): string | undefined {
    const st = node.settings || {};
    if (node.type === 'input-image' && hasInputImageEditComposite(node)) {
        return resolveCompositeAssetId(node);
    }
    const assetId =
        (typeof st._localCacheAssetId === 'string' && st._localCacheAssetId.trim()) ||
        (typeof st._assetId === 'string' && st._assetId.trim()) ||
        (typeof st._contentAssetId === 'string' && st._contentAssetId.trim()) ||
        (typeof node._contentAssetId === 'string' && node._contentAssetId.trim()) ||
        '';
    return assetId || undefined;
}

/** 写入本地缓存 assetId 时同步 _localCacheAssetId，供删除本地文件与 blob 恢复 */
export function mergeInputImageLocalCacheAssetSettings(
    settings: Record<string, unknown> | undefined,
    assetId: string,
): Record<string, unknown> {
    const id = String(assetId || '').trim();
    if (!id) return { ...(settings || {}) };
    return {
        ...(settings || {}),
        _assetId: id,
        _localCacheAssetId: id,
        _contentAssetId: id,
    };
}

/**
 * 换图/拖入图片后清理 stale video 元数据，避免参考条误判为视频。
 * OSS 视频节点 content 常为封面（thumbnails/），真正可播地址在 _ossRemoteUrl —— 勿因此降成 image。
 */
export function sanitizeInputImageSettingsForImageContent(
    settings: Record<string, unknown> | undefined,
    contentOrUrl?: string,
): Record<string, unknown> {
    const next = { ...(settings || {}) };
    const url = String(contentOrUrl || '').trim();
    const urlType = url ? classifyInputImageContentUrl(url) : null;
    if (urlType === 'video') return next;
    if (urlType === 'audio' || next.mediaType === 'audio') return next;
    // 无 URL 特征但明确是视频节点：保留 video（如 blob mp4）
    if (!urlType && next.mediaType === 'video') return next;

    const ossRemote = String(next._ossRemoteUrl || '').trim();
    const remoteLooksVideo =
        !!ossRemote &&
        (/\.(mp4|webm|ogg|mov|m4v|mkv|avi)(\?|#|$)/i.test(ossRemote) ||
            /\/videos\//i.test(ossRemote) ||
            ossRemote.startsWith('data:video'));
    const hasVideoPosterMeta =
        Boolean(String(next.videoPosterUrl || '').trim()) ||
        Boolean(String(next.seedanceLibraryVideoAssetId || '').trim()) ||
        Boolean(String(next.seedanceVideoAssetUrl || '').trim());
    // content 是封面图，但远程/元数据仍指向视频：保持 mediaType=video
    if (next.mediaType === 'video' && (remoteLooksVideo || hasVideoPosterMeta)) {
        return next;
    }

    if (next.mediaType === 'video') {
        next.mediaType = 'image';
    }
    if (next.seedanceVideoAssetUrl) {
        delete next.seedanceVideoAssetUrl;
    }
    return next;
}

/** 写入 assetId 时同步本地缓存字段，并在确认为图片内容时清理 video 残留 */
export function patchInputImageAssetSettings(
    settings: Record<string, unknown> | undefined,
    assetId: string,
    contentOrUrl?: string,
): Record<string, unknown> {
    const merged = mergeInputImageLocalCacheAssetSettings(settings, assetId);
    return sanitizeInputImageSettingsForImageContent(merged, contentOrUrl);
}

/** 项目打开：补 _localCacheAssetId + 清理 input-image 上 stale video 元数据 */
export function migrateInputImageNodeOnProjectOpen(node: CanvasNode): CanvasNode {
    if (node.type !== 'input-image') return node;
    const st = (node.settings || {}) as Record<string, unknown>;
    const content = typeof node.content === 'string' ? node.content.trim() : '';
    // Old audio drops could be autosaved before the deferred cache write assigned their ID.
    // Recover only a matching entry from this installation's indexed media.
    if (getWorkbenchDirectory() && (!content || content.startsWith('blob:') || workbenchMediaKind(content))) {
        const legacy = 'local_' + node.id;
        const assetId = String(st._localCacheAssetId || st._assetId || st._contentAssetId || node._contentAssetId || legacy);
        const url = localCacheManager.getCachedAssetUrlSync(assetId);
        const type = workbenchMediaKind(url);
        if (url && type && (!st.mediaType || st.mediaType === type)) {
            const settings = mergeInputImageLocalCacheAssetSettings(st, assetId);
            settings.mediaType = type;
            settings._localPreviewAssetId = assetId;
            settings._blobUrl = '';
            return { ...node, content: url, _contentAssetId: assetId, settings };
        }
    }
    const display = content || getInputImageDisplayUrl(node);

    const base =
        !String(st._localCacheAssetId || '').trim() &&
        String(st._assetId || st._contentAssetId || (node as { _contentAssetId?: string })._contentAssetId || '').trim()
            ? mergeInputImageLocalCacheAssetSettings(
                  st,
                  String(
                      st._assetId ||
                          st._contentAssetId ||
                          (node as { _contentAssetId?: string })._contentAssetId,
                  ).trim(),
              )
            : { ...st };
    const nextSettings = sanitizeInputImageSettingsForImageContent(base, display);

    if (JSON.stringify(nextSettings) === JSON.stringify(st)) return node;
    return { ...node, settings: nextSettings };
}

export function migrateCanvasNodesOnProjectOpen(nodes: CanvasNode[]): CanvasNode[] {
    // 旧 MCP 连线曾把文本 content 镜像进参考图；仅清理能与文本节点核对的正文。
    const textContents = new Set(nodes
        .filter(n => n.type === 'text-node' && typeof n.content === 'string')
        .map(n => n.content!.trim())
        .filter(value => value && !/^(?:https?:|blob:|data:|file:|asset:|local-asset:|@asset:|canvas-node:)/i.test(value)));
    let changed = false;
    const next = nodes.map((n) => {
        let migrated = migrateInputImageNodeOnProjectOpen(normalizeRetiredCanvasNode(n));
        if (textContents.size && (migrated.type === 'gen-image' || migrated.type === 'gen-video')) {
            for (const key of ['referenceImages', 'inputImageOrder'] as const) {
                const refs = migrated.settings?.[key];
                if (!Array.isArray(refs)) continue;
                const cleaned = refs.filter(ref => typeof ref !== 'string' || !textContents.has(ref.trim()));
                if (cleaned.length !== refs.length) {
                    migrated = { ...migrated, settings: { ...migrated.settings, [key]: cleaned } };
                }
            }
        }
        if (migrated !== n) changed = true;
        return migrated;
    });
    return changed ? next : nodes;
}

function pickUrlFromHistoryItem(hist: HistoryItem): string | null {
    for (const raw of [hist.url, hist.originalUrl, (hist as HistoryItem & { _ossRemoteUrl?: string })._ossRemoteUrl]) {
        const u = String(raw || '').trim();
        if (!u) continue;
        if (u.startsWith('blob:') || u.startsWith('data:image/')) return u;
        if (/^https?:\/\//i.test(u)) return u;
        if (contentStore.isContentRef(u)) return u;
    }
    return null;
}

/** 有改图合成时，解析下游应使用的 URL；无合成返回 null */
export function pickInputImageEditCompositeUrlForDownstream(node: {
    id: string;
    type?: string;
    settings?: Record<string, unknown> | null;
}): string | null {
    if (node.type !== 'input-image' || !hasInputImageEditComposite(node)) return null;
    const st = node.settings || {};
    const ossRemote =
        typeof st.editImageCommittedOssRemote === 'string' ? st.editImageCommittedOssRemote.trim() : '';
    if (ossRemote) return ossRemote;

    const hist = findLatestEditCompositeHistoryItemSync(node.id);
    const histUrl = hist ? pickUrlFromHistoryItem(hist) : null;
    if (histUrl) return histUrl;

    const compositeAssetId = resolveCompositeAssetId(node);
    if (!isGlobalOssUploadEnabled()) {
        return `${REF_IMG_ASSET_PREFIX}${compositeAssetId}`;
    }

    if (hist) {
        const histRef = String(hist.url || hist.originalUrl || '').trim();
        if (contentStore.isContentRef(histRef)) return histRef;
    }

    const committedPreview =
        typeof st.editImageCommittedPreview === 'string' ? st.editImageCommittedPreview.trim() : '';
    if (committedPreview) return committedPreview;

    const layers = ((st.editImageLayers as EditLayerLike[] | undefined) || []).filter((l) => l?.content);
    const merged = layers.find((l) => l.name === '合并图层');
    if (merged?.content) return merged.content.trim();

    return `${REF_IMG_ASSET_PREFIX}${compositeAssetId}`;
}

/** 精确读取 images/ 下合成资产（不走 preview 误匹配） */
export async function readExactLocalCacheAssetAsUrl(assetId: string): Promise<string | null> {
    return readLocalOriginalAssetAsUrl(assetId);
}

/** 灯箱 / 画布：从节点 settings 解析改图合成展示 URL */
export async function resolveInputImageEditLightboxFromNodeSettings(
    settings: Record<string, unknown> | null | undefined,
    nodeId: string,
    editImageCommittedPreview?: string,
    editImageCommittedLocalAssetId?: string,
): Promise<string | null> {
    const st = settings || {};
    const ossRemote =
        typeof st.editImageCommittedOssRemote === 'string' ? st.editImageCommittedOssRemote.trim() : '';
    if (ossRemote) return ossRemote;

    const localId =
        (typeof editImageCommittedLocalAssetId === 'string' && editImageCommittedLocalAssetId.trim()) ||
        (typeof st.editImageCommittedLocalAssetId === 'string'
            ? String(st.editImageCommittedLocalAssetId).trim()
            : '') ||
        getEditImageCommittedLocalAssetId(nodeId);

    const fromDisk = await readExactLocalCacheAssetAsUrl(localId);
    if (fromDisk) return fromDisk;

    const hist = findLatestEditCompositeHistoryItemSync(nodeId);
    if (hist) {
        const histAsset = String((hist as HistoryItem & { _assetId?: string })._assetId || hist.id || '').trim();
        if (histAsset) {
            const fromHistDisk = await readExactLocalCacheAssetAsUrl(histAsset);
            if (fromHistDisk) return fromHistDisk;
        }
        const histUrl = pickUrlFromHistoryItem(hist);
        if (histUrl) {
            if (contentStore.isContentRef(histUrl)) {
                try {
                    await contentStore.init();
                    const resolved = await contentStore.get(contentStore.extractId(histUrl));
                    if (resolved) return resolved;
                } catch {
                    /* ignore */
                }
            } else {
                return histUrl;
            }
        }
    }

    const preview =
        (typeof editImageCommittedPreview === 'string' && editImageCommittedPreview.trim()) ||
        (typeof st.editImageCommittedPreview === 'string' ? st.editImageCommittedPreview.trim() : '');
    if (preview) {
        if (contentStore.isContentRef(preview)) {
            try {
                await contentStore.init();
                const resolved = await contentStore.get(contentStore.extractId(preview));
                if (resolved) return resolved;
            } catch {
                /* ignore */
            }
        } else {
            return preview;
        }
    }

    const layers = ((st.editImageLayers as EditLayerLike[] | undefined) || []).filter((l) => l?.content);
    const merged = layers.find((l) => l.name === '合并图层');
    if (merged?.content) {
        const layerContent = merged.content.trim();
        if (contentStore.isContentRef(layerContent)) {
            try {
                await contentStore.init();
                const resolved = await contentStore.get(contentStore.extractId(layerContent));
                if (resolved) return resolved;
            } catch {
                /* ignore */
            }
        } else {
            return layerContent;
        }
    }

    return null;
}
