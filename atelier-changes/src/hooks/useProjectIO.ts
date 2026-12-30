import { useWorkflowImport } from '../app/projectLifecycle/useWorkflowImport';
/**
 * useProjectIO - 项目保存/加载 Hook
 * 从 App.tsx 抽取的项目IO逻辑
 * 
 * 已删除：IndexedDB 存储优化功能
 * 所有内容现在直接保留在节点数据中，不再进行任何转换或存储到 IndexedDB
 * 
 * 新增：缩略图预生成功能
 * 导入大工程时自动为图片生成缩略图，提升后续浏览性能
 * 
 * 【内存优化】新增：Blob 序列化中间件
 * - 加载时：Base64 → Blob URL（防止 V8 Heap 爆炸）
 * - 保存时：Blob URL → Base64（确保可移植性）
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { CanvasNode, Connection, HistoryItem, ChatSession, Character, KlingSubject, ViewState, NodeGroup, ManifestAsset, GeneratedImageResult } from '../types';
import { generateId, getLocalISOString, getLocalTimestamp, sanitizeSensitiveData, getDisplayProjectName } from '../utils/helpers';
import { mergeCharacterLibrary } from '../utils/characterLibrary';
import { clearContentCache } from './useLazyContent';
import { extractNodeNameFromFileName } from './useFileDropHandler';
import { getNodeTypeName } from '../utils/nodeFactory';
import { thumbnailStore } from '../utils/thumbnailStore';
import { hydrateProjectData, hydrateProjectDataStreaming, serializeProjectData, containsBase64Media, containsBlobUrls, estimateBase64Size } from '../utils/blobSerialization';
import { convertUrlsToDataURLs, countUrls, yieldToMain } from '../utils/urlConverter';
import { createSaveLocalCacheFallback } from '../utils/saveLocalCacheFallback';
import { isGlobalOssUrlOnlyNode, sanitizeNodeForGlobalOssExport } from '../utils/globalOssMaterial';
import { localCacheManager } from './useCacheDirectory';
import { getWorkbenchDirectory, workbenchAssetUrl } from '../utils/workbenchFs';
import { collectLocalCacheAssetIdsFromNode } from '../utils/projectLocalRefPersist';
import { assetStore } from '../utils/assetStore';
import { detectImageSize } from '../utils/imageOptimizer';
import { hydrateImportedProject } from '../app/projectLifecycle/projectImportHydration';
import { createImportObjectUrlSession } from '../app/projectLifecycle/importObjectUrlSession';
import { prepareProjectImport, validateImportedProject, type PreparedProjectImport } from '../app/projectLifecycle/projectImportPreparation';
import { createProjectImportRequests, StaleProjectImport } from '../app/projectLifecycle/projectImportRequest';
import { scheduleImportedProjectCache } from '../app/projectLifecycle/projectImportCache';
import { restoreZipHistoryMediaUrls, restoreZipImportAssets } from '../app/projectLifecycle/restoreZipImportAssets';
import type { GenerationDocumentSession } from '../app/generation/generationDocumentSession';

// 进度回调类型
type ProgressCallback = (progress: number, status: string, type?: 'import' | 'export') => void;

/**
 * 为旧版本节点自动生成名称
 * 当节点没有 nodeName 时，根据可用信息生成合适的名称
 */
function generateNodeNameForLegacyNode(node: CanvasNode, index: number): string {
    // 1. 如果有 videoFileName，使用文件名（去除扩展名）
    if (node.videoFileName) {
        return extractNodeNameFromFileName(node.videoFileName);
    }
    
    // 2. 如果 prompt 中包含文件名信息（通常旧版本会将文件名存在 prompt 中）
    if (node.prompt && typeof node.prompt === 'string') {
        const promptStr = node.prompt.trim();
        // 如果包含文件扩展名，可能是文件名
        if (promptStr.match(/\.(jpg|jpeg|png|gif|webp|bmp|mp4|mov|avi|mkv|webm|mp3|wav|ogg|m4a|aac|flac)$/i)) {
            return extractNodeNameFromFileName(promptStr);
        }
        // 如果 prompt 不是太长且不包含特殊字符，可能是文件名
        if (promptStr.length < 100 && !promptStr.includes(' ') && !promptStr.includes('\n')) {
            return extractNodeNameFromFileName(promptStr);
        }
    }
    
    // 3. 根据节点类型生成默认名称 + 序号
    const typeName = getNodeTypeName(node.type);
    return `${typeName}${index + 1}`;
}

/**
 * 从本地文件恢复节点内容
 */
const restoreLocalFile = async (node: CanvasNode): Promise<string | null> => {
    // 检查节点是否有本地文件路径
    const localFilePath = (node as any)._localFilePath;
    if (!localFilePath || typeof localFilePath !== 'string') {
        return null;
    }

    try {
        // 注意：旧版本不支持从本地文件系统恢复，直接返回null
        console.warn(`[useProjectIO] ⚠️ 不支持从本地文件系统恢复: ${localFilePath}`);
    } catch (error) {
        console.warn(`[useProjectIO] ⚠️ 恢复本地文件失败: ${localFilePath}`, error);
    }
    
    return null;
};

/** IndexedDB 无记录时，从本地素材目录 manifest 读回文件（关闭重开、清空站点数据后仍可用） */
async function tryResolveAssetUrl(assetId: string | undefined | null): Promise<string | null> {
    if (!assetId || typeof assetId !== 'string') return null;
    try {
        const { assetStore } = await import('../utils/assetStore');
        const fromIdb = await assetStore.getAssetUrl(assetId);
        if (fromIdb) return fromIdb;
    } catch {
        /* ignore */
    }
    if (!localCacheManager.isAvailable()) return null;
    try {
        return await localCacheManager.readAssetAsUrl(assetId);
    } catch {
        return null;
    }
}

async function reviveNodeMediaFromLocalCache(n: CanvasNode): Promise<void> {
    const sanitized = (await import('../utils/globalOssMaterial')).sanitizeCanvasNodeOnLoad(n);
    Object.assign(n, sanitized);
    if (sanitized.settings) n.settings = sanitized.settings;

    const s = (n.settings || {}) as Record<string, unknown>;
    const content = n.content;
    const contentText = typeof content === 'string' ? content : '';
    if (!contentText || contentText.startsWith('blob:') || contentText.startsWith('content_ref:')) {
        const ids = [
            (n as any)._contentAssetId,
            s._assetId as string | undefined,
            s._contentAssetId as string | undefined,
            n.type === 'gen-image' || n.type === 'gen-video' || n.type === 'input-image' ? n.id : undefined,
        ].filter((x): x is string => typeof x === 'string' && x.length > 0);
        for (const id of ids) {
            const u = await tryResolveAssetUrl(id);
            if (u) {
                n.content = u;
                break;
            }
        }
    }
    const gi = s.generatedImages as Array<GeneratedImageResult & { dataUrl?: string }> | undefined;
    if (gi?.length) {
        let changed = false;
        // 旧导出文件遗留：generatedImages[i] 含完整 dataUrl 但 url/thumbUrl/fullUrl 是死 blob。
        // 用 dataUrl 现场建一个 blob URL 兜底，避免大 base64 直接塞 <img.src> 拖慢灯箱（造成「转圈圈」）。
        const dataUrlToBlobUrl = (dataUrl: unknown): string | null => {
            if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
            try {
                const comma = dataUrl.indexOf(',');
                if (comma <= 0) return null;
                const meta = dataUrl.slice(5, comma);
                const mime = meta.split(';')[0] || 'application/octet-stream';
                const isBase64 = meta.includes(';base64');
                const payload = dataUrl.slice(comma + 1);
                let bytes: Uint8Array;
                if (isBase64) {
                    const bin = atob(payload);
                    bytes = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                } else {
                    bytes = new TextEncoder().encode(decodeURIComponent(payload));
                }
                return URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mime }));
            } catch {
                return null;
            }
        };
        const next = await Promise.all(
            gi.map(async (it) => {
                const full = it.fullUrl || it.url || '';
                const thumb = it.thumbUrl || '';
                const deadFull = !full || full.startsWith('blob:');
                const deadThumb = !thumb || thumb.startsWith('blob:');
                const isVideo = n.type === 'gen-video';
                if (!deadFull && !deadThumb) return it;
                const candidates: string[] = [];
                if (typeof it.assetId === 'string' && it.assetId) candidates.push(it.assetId);
                if (typeof it.id === 'string' && it.id) candidates.push(it.id);
                let resolvedFull: string | null = null;
                let resolvedThumb: string | null = null;
                if (deadFull) {
                    for (const cid of candidates) {
                        const u = await tryResolveAssetUrl(cid);
                        if (u) {
                            resolvedFull = u;
                            break;
                        }
                    }
                    if (!resolvedFull) resolvedFull = dataUrlToBlobUrl(it.dataUrl);
                }
                if (deadThumb || (isVideo && !thumb)) {
                    const { readLocalPreviewThumbnailAsUrl } = await import('../utils/historyLocalAssetResolve');
                    for (const cid of candidates) {
                        const preview = await readLocalPreviewThumbnailAsUrl(cid);
                        if (preview) {
                            resolvedThumb = preview;
                            break;
                        }
                    }
                    if (!resolvedThumb && !isVideo) {
                        resolvedThumb = resolvedFull || dataUrlToBlobUrl(it.dataUrl);
                    } else if (!resolvedThumb && typeof it.dataUrl === 'string' && it.dataUrl.startsWith('data:image')) {
                        resolvedThumb = dataUrlToBlobUrl(it.dataUrl);
                    }
                }
                if (!resolvedFull && !resolvedThumb) return it;
                changed = true;
                return {
                    ...it,
                    fullUrl: deadFull && resolvedFull ? resolvedFull : full,
                    thumbUrl: (deadThumb || (isVideo && !thumb)) && resolvedThumb ? resolvedThumb : thumb,
                    url: typeof it.url === 'string' && it.url.startsWith('blob:') && resolvedFull ? resolvedFull : it.url,
                };
            })
        );
        if (changed) n.settings = { ...s, generatedImages: next };
    }

    // gen-image MJ：优先从合成图 taskId / _contentAssetId 的 WebP 恢复绘画节点预览
    if (n.type === 'gen-image') {
        const stAfterGi = (n.settings || {}) as Record<string, unknown>;
        const gi = (stAfterGi.generatedImages as Array<{ assetId?: string; id?: string }> | undefined) || [];
        const compositeCandidates = [
            String(gi[0]?.assetId || '').trim(),
            String((n as { _contentAssetId?: string })._contentAssetId || '').trim(),
            String(stAfterGi._contentAssetId || '').trim(),
        ].filter(Boolean);
        const mjPreviewIds = Array.isArray(stAfterGi._mjPreviewAssetIds)
            ? (stAfterGi._mjPreviewAssetIds as string[]).map((x) => String(x || '').trim()).filter(Boolean)
            : Array.isArray((n as { _previewMjAssetIds?: string[] })._previewMjAssetIds)
              ? ((n as { _previewMjAssetIds?: string[] })._previewMjAssetIds || [])
                    .map((x) => String(x || '').trim())
                    .filter(Boolean)
              : [];
        const previewIdCandidates = [...new Set([...compositeCandidates, ...mjPreviewIds])];
        if (previewIdCandidates.length > 0) {
            const { readLocalPreviewThumbnailAsUrl } = await import('../utils/historyLocalAssetResolve');
            const { isOssPublicHttpUrl } = await import('../utils/globalOssMaterial');
            let webThumb: string | null = null;
            for (const id of previewIdCandidates) {
                webThumb = await readLocalPreviewThumbnailAsUrl(id);
                if (webThumb) break;
            }
            const content = typeof n.content === 'string' ? n.content.trim() : '';
            const contentIsFullRemote =
                content.startsWith('http') &&
                (/\/images\//i.test(content) ||
                    (!/\/thumbnails\//i.test(content) && !isOssPublicHttpUrl(content)));
            const contentIsDead = !content || content.startsWith('blob:');
            const contentLooksLikeSlice =
                contentIsFullRemote &&
                Array.isArray(stAfterGi._mjAssetIds) &&
                (stAfterGi._mjAssetIds as string[]).length > 1 &&
                mjPreviewIds.length === 0;
            if (webThumb && (contentIsFullRemote || contentIsDead || contentLooksLikeSlice)) {
                n.content = webThumb;
            }

            const mjLists = ['mjImages', 'previewMjImages'] as const;
            let mjSettingsPatch: Record<string, unknown> | null = null;
            for (const key of mjLists) {
                const rawList = stAfterGi[key];
                if (!Array.isArray(rawList) || rawList.length === 0) continue;
                const list = [...(rawList as string[])];
                let listChanged = false;
                for (let i = 0; i < list.length; i++) {
                    const cur = String(list[i] || '').trim();
                    const pid = mjPreviewIds[i];
                    if (!pid) continue;
                    const dead =
                        !cur ||
                        cur.startsWith('blob:') ||
                        (cur.startsWith('http') && /\/images\//i.test(cur));
                    if (!dead) continue;
                    const thumb = await readLocalPreviewThumbnailAsUrl(pid);
                    if (thumb) {
                        list[i] = thumb;
                        listChanged = true;
                    }
                }
                if (listChanged) {
                    mjSettingsPatch = { ...(mjSettingsPatch || stAfterGi), [key]: list };
                }
            }
            if (mjSettingsPatch) {
                n.settings = { ...((n.settings || {}) as Record<string, unknown>), ...mjSettingsPatch };
            }
        }
    }

    // 同步处理 generationVersions[i].generatedImages[j]，否则灯箱在多版本上点击会卡。
    const gvs = s.generationVersions as Array<{ generatedImages?: Array<Record<string, unknown>>; content?: string }> | undefined;
    if (Array.isArray(gvs) && gvs.length > 0) {
        const dataUrlToBlobUrl = (dataUrl: unknown): string | null => {
            if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
            try {
                const comma = dataUrl.indexOf(',');
                if (comma <= 0) return null;
                const meta = dataUrl.slice(5, comma);
                const mime = meta.split(';')[0] || 'application/octet-stream';
                const isBase64 = meta.includes(';base64');
                const payload = dataUrl.slice(comma + 1);
                let bytes: Uint8Array;
                if (isBase64) {
                    const bin = atob(payload);
                    bytes = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                } else {
                    bytes = new TextEncoder().encode(decodeURIComponent(payload));
                }
                return URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mime }));
            } catch {
                return null;
            }
        };
        let gvChanged = false;
        const nextGvs = await Promise.all(
            gvs.map(async (ver) => {
                if (!ver || typeof ver !== 'object') return ver;
                const innerGi = (ver.generatedImages as Array<Record<string, unknown>> | undefined) || [];
                let innerChanged = false;
                const innerNext = await Promise.all(
                    innerGi.map(async (it) => {
                        if (!it || typeof it !== 'object') return it;
                        const fullV = (it.fullUrl as string | undefined) || (it.url as string | undefined) || '';
                        const thumbV = (it.thumbUrl as string | undefined) || '';
                        const deadFull = !fullV || fullV.startsWith('blob:');
                        const deadThumb = !thumbV || thumbV.startsWith('blob:');
                        const verIsVideo = n.type === 'gen-video' || (ver as { mediaType?: string }).mediaType === 'gen-video';
                        if (!deadFull && !deadThumb && !(verIsVideo && !thumbV)) return it;
                        const cands: string[] = [];
                        if (typeof it.assetId === 'string' && it.assetId) cands.push(it.assetId as string);
                        if (typeof it.id === 'string' && it.id) cands.push(it.id as string);
                        let resolvedFull: string | null = null;
                        let resolvedThumb: string | null = null;
                        if (deadFull) {
                            for (const cid of cands) {
                                const u = await tryResolveAssetUrl(cid);
                                if (u) {
                                    resolvedFull = u;
                                    break;
                                }
                            }
                            if (!resolvedFull) resolvedFull = dataUrlToBlobUrl(it.dataUrl);
                        }
                        if (deadThumb || (verIsVideo && !thumbV)) {
                            const { readLocalPreviewThumbnailAsUrl } = await import('../utils/historyLocalAssetResolve');
                            for (const cid of cands) {
                                const preview = await readLocalPreviewThumbnailAsUrl(cid);
                                if (preview) {
                                    resolvedThumb = preview;
                                    break;
                                }
                            }
                            if (!resolvedThumb && !verIsVideo) {
                                resolvedThumb = resolvedFull || dataUrlToBlobUrl(it.dataUrl);
                            } else if (!resolvedThumb && typeof it.dataUrl === 'string' && it.dataUrl.startsWith('data:image')) {
                                resolvedThumb = dataUrlToBlobUrl(it.dataUrl);
                            }
                        }
                        if (!resolvedFull && !resolvedThumb) return it;
                        innerChanged = true;
                        return {
                            ...it,
                            fullUrl: deadFull && resolvedFull ? resolvedFull : fullV,
                            thumbUrl: (deadThumb || (verIsVideo && !thumbV)) && resolvedThumb ? resolvedThumb : thumbV,
                            url: typeof it.url === 'string' && (it.url as string).startsWith('blob:') && resolvedFull ? resolvedFull : it.url,
                        };
                    })
                );
                let nextVer: Record<string, unknown> = ver as unknown as Record<string, unknown>;
                if (innerChanged) {
                    nextVer = { ...nextVer, generatedImages: innerNext };
                    gvChanged = true;
                }
                // version.content 也常常是死 blob，用第一张图兜底
                if (typeof nextVer.content === 'string' && (nextVer.content as string).startsWith('blob:')) {
                    const first = (innerNext[0] as Record<string, unknown> | undefined);
                    const repl = (first?.fullUrl as string | undefined) || (first?.url as string | undefined);
                    if (repl) {
                        nextVer = { ...nextVer, content: repl };
                        gvChanged = true;
                    }
                }
                return nextVer;
            })
        );
        if (gvChanged) n.settings = { ...((n.settings || {}) as Record<string, unknown>), generationVersions: nextGvs };
    }
    const mats = s.seedanceMaterials as Array<{ id: string; url: string; _cacheAssetId?: string }> | undefined;
    if (mats?.length) {
        let changed = false;
        const next = await Promise.all(
            mats.map(async (m) => {
                if (m._cacheAssetId && m.url?.startsWith('blob:')) {
                    const u = await tryResolveAssetUrl(m._cacheAssetId);
                    if (u) {
                        changed = true;
                        return { ...m, url: u };
                    }
                }
                return m;
            })
        );
        if (changed) n.settings = { ...(n.settings || {}), seedanceMaterials: next };
    }
}

async function restoreHistoryMediaFromLocalCache(items: HistoryItem[]): Promise<HistoryItem[]> {
    return Promise.all(
        items.map(async (item) => {
            let next: HistoryItem = { ...item };
            const aid = (item as any)._assetId as string | undefined;
            if (aid && item.url && (item.url.startsWith('blob:') || item.url === '')) {
                const u = await tryResolveAssetUrl(aid);
                if (u) next = { ...next, url: u };
            }
            if (next.mjImages?.length) {
                const mj = [...next.mjImages];
                let ch = false;
                for (let i = 0; i < mj.length; i++) {
                    if (mj[i]?.startsWith('blob:')) {
                        const u = await tryResolveAssetUrl(`${item.id}_mj_${i}`);
                        if (u) {
                            mj[i] = u;
                            ch = true;
                        }
                    }
                }
                if (ch) next = { ...next, mjImages: mj };
            }
            if (next.thumbnailUrl?.startsWith('blob:')) {
                const u = await tryResolveAssetUrl(`${item.id}_thumbnail`);
                if (u) next = { ...next, thumbnailUrl: u };
            }
            return next;
        })
    );
}

/**
 * 处理单个节点 - 已删除 IndexedDB 存储优化，直接返回节点
 */
const processNodeForLoad = async (node: CanvasNode, index: number = 0): Promise<CanvasNode> => {
    const { sanitizeCanvasNodeOnLoad } = await import('../utils/globalOssMaterial');
    node = sanitizeCanvasNodeOnLoad(node);

    // 【修复】清除执行触发标志和生成状态，防止加载时自动执行
    const cleanedSettings = node.settings ? { ...node.settings } : {};
    if ('_executeTrigger' in cleanedSettings) {
        delete cleanedSettings._executeTrigger;
    }
    
    const processedNode: CanvasNode = { 
        ...node,
        settings: cleanedSettings, // 使用清理后的 settings
    };
    
    // 【修复】清除 CustomAgentNode 的生成状态
    if (processedNode.type === 'custom-agent') {
        if ('isGenerating' in processedNode) {
            delete (processedNode as any).isGenerating;
        }
        if ('generationProgress' in processedNode) {
            delete (processedNode as any).generationProgress;
        }
    }
    
    // 为旧版本节点自动生成名称（如果没有 nodeName）
    if (!processedNode.nodeName || processedNode.nodeName.trim() === '') {
        processedNode.nodeName = generateNodeNameForLegacyNode(processedNode, index);
        console.log(`[useProjectIO] 为旧版本节点 ${processedNode.id} (${processedNode.type}) 自动生成名称: ${processedNode.nodeName}`);
    }

    // 【新增】优先从 assetStore + 本地素材目录恢复（IndexedDB 与 manifest 双通道）
    const assetId = (node.settings as any)?._assetId;
    if (assetId) {
        const cachedUrl = await tryResolveAssetUrl(assetId);
        if (cachedUrl) {
            processedNode.content = cachedUrl;
            await reviveNodeMediaFromLocalCache(processedNode);
            return processedNode;
        }
    }

    // 【导入】预览节点：从 assetId 恢复 content、previewMjImages、selectedPreviewImage
    const contentAssetId = (node as any)._contentAssetId;
    const previewMjIds = (node as any)._previewMjAssetIds as (string | undefined)[] | undefined;
    const selectedAssetId = (node as any)._selectedImageAssetId;
    if (contentAssetId || previewMjIds?.length || selectedAssetId) {
        try {
            if (
                contentAssetId &&
                (!processedNode.content ||
                    processedNode.content === '' ||
                    (typeof processedNode.content === 'string' && processedNode.content.startsWith('blob:')))
            ) {
                const url = await tryResolveAssetUrl(contentAssetId);
                if (url) processedNode.content = url;
            }
            if (previewMjIds && processedNode.previewMjImages) {
                const restored = [...processedNode.previewMjImages];
                for (let i = 0; i < previewMjIds.length; i++) {
                    const cur = restored[i];
                    if (
                        previewMjIds[i] &&
                        (!cur || cur === '' || (typeof cur === 'string' && cur.startsWith('blob:')))
                    ) {
                        const url = await tryResolveAssetUrl(previewMjIds[i]!);
                        if (url) restored[i] = url;
                    }
                }
                processedNode.previewMjImages = restored;
            }
            if (
                selectedAssetId &&
                (!(processedNode as any).selectedPreviewImage ||
                    (processedNode as any).selectedPreviewImage === '' ||
                    String((processedNode as any).selectedPreviewImage).startsWith('blob:'))
            ) {
                const url = await tryResolveAssetUrl(selectedAssetId);
                if (url) (processedNode as any).selectedPreviewImage = url;
            }
        } catch (e) {
            console.warn('[useProjectIO] 预览节点资源恢复失败:', e);
        }
    }

    // 优先尝试从本地文件恢复
    const localBlobUrl = await restoreLocalFile(node);
    if (localBlobUrl) {
        processedNode.content = localBlobUrl;
        // 保留 _localFilePath 信息
        (processedNode as any)._localFilePath = (node as any)._localFilePath;
        return processedNode;
    }

    await reviveNodeMediaFromLocalCache(processedNode);

    return processedNode;
};


/**
 * 【新增】导出项目为 ZIP 格式（浏览器 + 本地缓存可用时）
 * ZIP 结构: project.json + manifest.json + images/ + videos/ + audio/
 * 缓存的资源以二进制形式打包，无需 Base64 转换，文件更小、速度更快
 * 非缓存内容仍使用 Base64 内嵌，确保可移植性
 */
const exportProjectAsZip = async (
    nodes: CanvasNode[],
    history: HistoryItem[],
    connections: Connection[],
    groups: NodeGroup[],
    canvasTextBoxes: any[],
    canvasDoodleStrokes: any[],
    view: ViewState,
    chatSessions: ChatSession[],
    characterLibrary: Character[],
    projectName: string,
    viewportSize: { width: number; height: number } | undefined,
    onProgress?: ProgressCallback,
): Promise<boolean> => {
    try {
        await localCacheManager.flushPendingAssets();
        await localCacheManager.flushManifest();
    } catch {
        /* ignore */
    }
    const manifest = localCacheManager.getManifest();

    // --- 1. 收集项目中引用的缓存资源 ID（含节点、历史、缩略图）---
    const referencedIds = new Set<string>();
    const addId = (id: string | undefined) => {
        if (id && typeof id === 'string') referencedIds.add(id);
    };
    for (const node of nodes) {
        if (isGlobalOssUrlOnlyNode(node)) continue;
        if (getWorkbenchDirectory()) {
            for (const assetId of collectLocalCacheAssetIdsFromNode(node)) {
                if (manifest?.assets[assetId]) addId(assetId);
            }
        }
        addId((node.settings as any)?._assetId);
        addId((node as any)._contentAssetId);
        addId((node as any)._selectedImageAssetId);
        const mjIds = (node as any)._previewMjAssetIds as (string | undefined)[] | undefined;
        if (mjIds) mjIds.forEach(id => addId(id));
    }
    for (const item of history) {
        for (const key of ['_assetId', '_audioAssetId', '_mjOriginalAssetId', '_thumbnailAssetId']) {
            addId((item as any)[key]);
        }
        const mjIds = (item as any)._mjAssetIds as string[] | undefined;
        if (mjIds) mjIds.forEach(id => addId(id));
    }
    // 为每个主资源添加缩略图 ID（preview_xxx），导出时一并打包
    const mainIds = [...referencedIds].filter(id => !id.startsWith('preview_') && !id.startsWith('thumb_'));
    mainIds.forEach(id => referencedIds.add(`preview_${id}`));

    if (referencedIds.size === 0) {
        console.log('[useProjectIO] 没有匹配的缓存资源，回退到 JSON 导出');
        return false;
    }

    const manifestAssetCount = manifest?.assets ? Object.keys(manifest.assets).length : 0;
    if (!manifest || manifestAssetCount === 0) {
        console.log('[useProjectIO] 本地 manifest 为空，ZIP 内资源将主要从 IndexedDB(assetStore) 读取');
    }

    // --- 2. 弹出 .zip 保存对话框 ---
    onProgress?.(2, '请选择保存位置...', 'export');
    const ts = getLocalTimestamp('standard');
    const zipName = `${projectName || '未命名项目'}_${ts}.zip`;
    let writable: FileSystemWritableFileStream | null = null;

    if ('showSaveFilePicker' in window) {
        try {
            const fh = await (window as unknown as {
                showSaveFilePicker: (opts: any) => Promise<FileSystemFileHandle>;
            }).showSaveFilePicker({
                suggestedName: zipName,
                types: [{ description: 'ZIP 项目包', accept: { 'application/zip': ['.zip'] } }],
            });
            writable = await fh.createWritable();
        } catch (err) {
            if ((err as Error).name === 'AbortError') {
                onProgress?.(0, '', 'export');
                return true; // 用户取消
            }
            throw err;
        }
    }

    const JSZip = (await import('jszip')).default;
    const zip = new JSZip();
    const zipAssets: Record<string, ManifestAsset> = {};

    const makeManifestEntry = (assetId: string, blob: Blob): ManifestAsset => {
        const mimeType = blob.type || 'application/octet-stream';
        const subdir = assetId.startsWith('preview_') || assetId.startsWith('thumb_') ? 'thumbnails' : mimeType.startsWith('image/') ? 'images' : mimeType.startsWith('video/') ? 'videos' : mimeType.startsWith('audio/') ? 'audio' : 'other';
        const ext = mimeType.startsWith('image/') ? (mimeType.includes('jpeg') ? 'jpg' : (mimeType.split('/')[1] || 'png')) : mimeType.startsWith('video/') ? 'mp4' : mimeType.startsWith('audio/') ? 'mp3' : 'bin';
        const shortId = assetId.length > 16 ? `${assetId.slice(0, 8)}_${assetId.slice(-8)}` : assetId;
        const safeId = shortId.replace(/[^a-zA-Z0-9_-]/g, '_');
        const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const fileName = `${subdir}/${ts}_${safeId}.${ext}`;
        return { fileName, mimeType, size: blob.size, cachedAt: Date.now() };
    };

    // --- 3. 从本地缓存/assetStore 并行读取资源并添加到 ZIP ---
    onProgress?.(5, '正在读取缓存资源...', 'export');
    let readCount = 0;
    const totalRef = referencedIds.size;
    const refIds = [...referencedIds];
    const ZIP_READ_BATCH = 8;

    for (let i = 0; i < refIds.length; i += ZIP_READ_BATCH) {
        const chunk = refIds.slice(i, i + ZIP_READ_BATCH);
        await Promise.all(chunk.map(async (assetId) => {
            let blob: Blob | null = null;
            let entry: ManifestAsset | undefined = manifest?.assets?.[assetId];

            // An explicit archive export must include videos even after a fresh WebView launch.
            const localResult = await localCacheManager.readAsset(assetId, { allowVideoBlob: true });
            if (localResult) {
                blob = localResult.blob;
                entry = manifest?.assets?.[assetId];
            }
            if (!blob && !assetId.startsWith('preview_') && !assetId.startsWith('thumb_')) {
                const idbBlob = await assetStore.getAssetBlob(assetId);
                if (idbBlob) {
                    blob = idbBlob;
                    entry = makeManifestEntry(assetId, blob);
                }
            }

            if (blob && entry) {
                zip.file(entry.fileName, blob);
                zipAssets[assetId] = entry;
            }
        }));
        readCount = Math.min(i + ZIP_READ_BATCH, totalRef);
        onProgress?.(5 + (readCount / Math.max(1, totalRef)) * 20, `读取缓存资源 ${readCount}/${totalRef}...`, 'export');
    }
    console.log(`[useProjectIO] 📦 ZIP: 已读取 ${Object.keys(zipAssets).length}/${totalRef} 个资源（含缩略图），并行批次=${ZIP_READ_BATCH}`);

    // --- 4. 处理节点和历史记录：缓存资源清除 blob/data URL ---
    onProgress?.(28, '正在处理项目数据...', 'export');

    const exportNodes = nodes.map(node => sanitizeNodeForGlobalOssExport({ ...node }));
    const exportNodesNormalized = exportNodes.map(node => {
        const r = { ...node };
        if (isGlobalOssUrlOnlyNode(node)) return r;
        const id = (node.settings as any)?._assetId;
        if (id && zipAssets[id] && r.content && typeof r.content === 'string') {
            const c = r.content;
            if (c.startsWith('blob:') || c.startsWith('data:') || c.startsWith('http://') || c.startsWith('https://')) {
                r.content = '';
            }
        }
        const contentId = (node as any)._contentAssetId;
        if (contentId && zipAssets[contentId] && r.content && typeof r.content === 'string') {
            const c = r.content;
            if (c.startsWith('blob:') || c.startsWith('data:') || c.startsWith('http://') || c.startsWith('https://')) {
                r.content = '';
            }
        }
        const selId = (node as any)._selectedImageAssetId;
        if (selId && zipAssets[selId] && (r as any).selectedPreviewImage && typeof (r as any).selectedPreviewImage === 'string' &&
            ((r as any).selectedPreviewImage.startsWith('blob:') || (r as any).selectedPreviewImage.startsWith('data:'))) {
            (r as any).selectedPreviewImage = '';
        }
        const mjIds = (node as any)._previewMjAssetIds as (string | undefined)[] | undefined;
        if (mjIds && r.previewMjImages) {
            r.previewMjImages = r.previewMjImages.map((url: string, i: number) =>
                mjIds[i] && zipAssets[mjIds[i]] && url && (url.startsWith('blob:') || url.startsWith('data:')) ? '' : url
            );
        }
        return r;
    });

    const exportHistory = history.map(item => {
        const r = { ...item };
        const id = (item as any)._assetId;
        if (id && zipAssets[id] && r.url && (r.url.startsWith('blob:') || r.url.startsWith('data:'))) r.url = '';
        const mjIds = (item as any)._mjAssetIds as string[] | undefined;
        if (mjIds && r.mjImages) {
            r.mjImages = r.mjImages.map((url, i) =>
                (mjIds[i] && zipAssets[mjIds[i]] && url && (url.startsWith('blob:') || url.startsWith('data:'))) ? '' : url
            );
        }
        for (const [aKey, uKey] of [['_audioAssetId', 'audioUrl'], ['_mjOriginalAssetId', 'mjOriginalUrl'], ['_thumbnailAssetId', 'thumbnailUrl']] as const) {
            const aid = (item as any)[aKey];
            if (aid && zipAssets[aid] && (r as any)[uKey]) (r as any)[uKey] = '';
        }
        return r;
    });

    // --- 5. 对非缓存 URL 执行 Base64 转换 ---
    onProgress?.(32, '正在转换未缓存的资源...', 'export');
    const failedResources: string[] = [];
    const totalUrls =
        countUrls(exportNodesNormalized.filter((n) => !isGlobalOssUrlOnlyNode(n))) +
        countUrls(characterLibrary) +
        countUrls(chatSessions) +
        countUrls(exportHistory);
    const totalItems = { count: totalUrls, current: 0 };

    const nodeOpts = {
        preserveOriginalFields: [
            'content',
            'previewMjImages',
            'previewMjVideos',
            'selectedPreviewImage',
            'selectedPreviewVideo',
            'fullUrl',
            'thumbUrl',
            'url',
            'ossThumbnailUrl',
            '_ossThumbnailUrl',
            'videoPosterUrl',
        ],
        timeoutMs: 30000,
        localCacheFallback: createSaveLocalCacheFallback(),
    };
    const convertedNodes: CanvasNode[] = [];
    const BATCH_SIZE = 3;
    for (let i = 0; i < exportNodesNormalized.length; i += BATCH_SIZE) {
        const batch = exportNodesNormalized.slice(i, i + BATCH_SIZE);
        const result = (await Promise.all(
            batch.map((node) =>
                isGlobalOssUrlOnlyNode(node)
                    ? Promise.resolve(node)
                    : convertUrlsToDataURLs(node, 0, onProgress, totalItems, failedResources, nodeOpts)
            )
        )) as CanvasNode[];
        convertedNodes.push(...result);
        onProgress?.(32 + (i / exportNodesNormalized.length) * 12, `处理节点 ${i + 1}/${exportNodesNormalized.length}...`, 'export');
        await yieldToMain();
    }

    onProgress?.(46, '正在处理角色库...', 'export');
    const convertedCharLib = await convertUrlsToDataURLs(characterLibrary, 0, onProgress, totalItems, failedResources) as Character[];
    onProgress?.(50, '正在处理聊天会话...', 'export');
    const chatOpts = { preserveOriginalFields: ['content', 'url', 'imageUrl', 'files'] };
    const convertedChats = await convertUrlsToDataURLs(chatSessions, 0, onProgress, totalItems, failedResources, chatOpts) as ChatSession[];

    onProgress?.(55, '正在处理历史记录...', 'export');
    const isMacOrWindows = typeof navigator !== 'undefined' && (
        navigator.platform.toLowerCase().includes('mac') || navigator.platform.toLowerCase().includes('win') ||
        navigator.userAgent.toLowerCase().includes('mac') || navigator.userAgent.toLowerCase().includes('win')
    );
    const MAX_HIST = isMacOrWindows ? 500 : 200;
    let historyToSave = exportHistory;
    const { shouldKeepAllHistory } = await import('../utils/historyPersistence');
    if (!shouldKeepAllHistory(exportHistory) && historyToSave.length > MAX_HIST) {
        historyToSave = historyToSave.slice(0, MAX_HIST);
    }
    const histOpts = { preserveOriginalFields: ['mjImages', 'originalUrl', 'mjOriginalUrl', 'url', 'videoPosterUrl', 'localCacheUrl', 'audioUrl'] };
    const convertedHistory = await convertUrlsToDataURLs(historyToSave, 0, onProgress, totalItems, failedResources, histOpts) as HistoryItem[];

    // --- 6. 构建项目 JSON 并打包 ---
    onProgress?.(65, '正在生成项目文件...', 'export');
    const projectData = {
        version: 'V.3.5.1',
        format: 'zip-container',
        projectName,
        nodes: convertedNodes,
        connections,
        groups,
        canvasTextBoxes,
        canvasDoodleStrokes,
        view: { ...view, viewportSize: viewportSize || { width: window.innerWidth, height: window.innerHeight } },
        chatSessions: convertedChats,
        characterLibrary: convertedCharLib,
        history: convertedHistory,
        timestamp: getLocalISOString(),
    };
    const sanitizedData = sanitizeSensitiveData(projectData);

    // A workstation cache URL is local to one installation. Only remove a URL
    // if its binary was included in this ZIP; the importer resolves it by asset ID.
    const archivedUrls = new Set(Object.values(zipAssets)
        .map(entry => workbenchAssetUrl(entry.fileName))
        .filter((url): url is string => Boolean(url)));
    zip.file('project.json', JSON.stringify(sanitizedData, (_key, value) =>
        typeof value === 'string' && archivedUrls.has(value) ? '' : value
    ));
    zip.file('manifest.json', JSON.stringify({
        version: '1.0',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        assets: zipAssets,
    }, null, 2));

    // --- 7. 生成 ZIP ---
    onProgress?.(68, '正在压缩文件...', 'export');
    // 图片/视频已压缩：STORE 比 DEFLATE-6 快得多，客户端 ZIP
    const zipBlob = await zip.generateAsync(
        { type: 'blob', compression: 'STORE' },
        (meta) => { onProgress?.(68 + (meta.percent / 100) * 22, `打包中... ${meta.percent.toFixed(0)}%`, 'export'); }
    );

    // --- 8. 保存 ---
    onProgress?.(92, '正在保存文件...', 'export');
    if (writable) {
        await writable.write(zipBlob);
        await writable.close();
    } else {
        const url = URL.createObjectURL(zipBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = zipName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    if (failedResources.length > 0) {
        console.warn(`[useProjectIO] ⚠️ ZIP 导出有 ${failedResources.length} 个非缓存资源转换失败`);
        onProgress?.(100, '保存完成（ZIP，部分资源未缓存）', 'export');
    } else {
        onProgress?.(100, '保存完成！（ZIP 格式）', 'export');
    }

    if (localCacheManager.isAvailable()) localCacheManager.syncHistory(history).catch(() => {});
    setTimeout(() => {
        onProgress?.(0, '', 'export');
        console.log(`[useProjectIO] ✅ ZIP 导出成功！包含 ${Object.keys(zipAssets).length} 个缓存资源。`);
    }, 500);
    return true;
};


export interface UseProjectIOParams {
    importDocument: { session: GenerationDocumentSession; commit(data: PreparedProjectImport): void };
    projectName: string;
    nodes: CanvasNode[];
    connections: Connection[];
    view: ViewState;
    history: HistoryItem[];
    chatSessions: ChatSession[];
    characterLibrary: Character[];
    klingSubjectLibrary?: KlingSubject[];
    selectedNodeId: string | null;
    selectedNodeIds: Set<string>;
    groups: NodeGroup[]; // 【新增】分组数据
    canvasTextBoxes?: any[]; // 主画布文本批注
    canvasDoodleStrokes?: any[]; // 主画布涂鸦笔迹
    setNodes: React.Dispatch<React.SetStateAction<CanvasNode[]>>;
    setConnections: React.Dispatch<React.SetStateAction<Connection[]>>;
    setCharacterLibrary: React.Dispatch<React.SetStateAction<Character[]>>;
    setKlingSubjectLibrary?: React.Dispatch<React.SetStateAction<KlingSubject[]>>;
    setGroups: React.Dispatch<React.SetStateAction<NodeGroup[]>>; // 【新增】设置分组
    setSelectionContextMenu?: React.Dispatch<React.SetStateAction<{ visible: boolean; x: number; y: number }>>;
    onProgress?: ProgressCallback; // 进度回调
    viewportSize?: { width: number; height: number }; // 窗口大小状态
}

export const useProjectIO = ({
    importDocument,
    projectName,
    nodes,
    connections,
    view,
    history,
    chatSessions,
    characterLibrary,
    klingSubjectLibrary,
    selectedNodeId,
    selectedNodeIds,
    groups,
    canvasTextBoxes = [],
    canvasDoodleStrokes = [],
    setNodes,
    setConnections,
    setCharacterLibrary,
    setKlingSubjectLibrary,
    setGroups,
    setSelectionContextMenu,
    onProgress,
    viewportSize,
}: UseProjectIOParams) => {
    
    const importRequests = useMemo(() => createProjectImportRequests(importDocument.session), [importDocument.session]);
    useEffect(() => () => importRequests.cancel(), [importRequests]);

    const isTauri = typeof window !== 'undefined' && '__TAURI__' in window;
    
    /** App 每次渲染传入的内联 onProgress 引用会变；若放进 effect 依赖会反复 unlisten/listen，IPC 每秒成千上万次拖垮主线程 */
    const onProgressRef = useRef<ProgressCallback | undefined>(undefined);
    onProgressRef.current = onProgress;
    
    // 监听 Tauri 端进度事件，映射到现有 onProgress
    useEffect(() => {
        if (!isTauri) return;
        let off: (() => void) | undefined;
        listen('project-progress', (event) => {
            const payload = event.payload as { phase?: string; percent?: number; message?: string; failures?: string[] };
            const percent = typeof payload.percent === 'number' ? payload.percent : 0;
            const message = payload.message || '';
            onProgressRef.current?.(percent, message, 'export');
        }).then((unlisten) => {
            off = unlisten;
        });
        return () => {
            off?.();
        };
    }, [isTauri]);
    
    const pickTauriContainerPath = useCallback(async (suggestedName: string) => {
        if (!isTauri) return null;
        try {
            const { open } = await import('@tauri-apps/plugin-dialog');
            const selected = await open({
                directory: true,
                multiple: false,
                defaultPath: suggestedName.replace(/\.json$/i, ''),
            });
            if (!selected) return null;
            if (Array.isArray(selected)) {
                return selected[0] ? `${selected[0]}/${suggestedName.replace(/\.json$/i, '')}` : null;
            }
            return `${selected}/${suggestedName.replace(/\.json$/i, '')}`;
        } catch (err) {
            console.error('[useProjectIO] Tauri 目录选择失败:', err);
            return null;
        }
    }, [isTauri]);
    
    const writeViaTauriExport = useCallback(async (jsonStr: string, suggestedName: string) => {
        if (!isTauri) {
            console.log('[useProjectIO] 非 Tauri 环境，跳过容器导出');
            return false;
        }
        console.log('[useProjectIO] 🚀 开始 Tauri 容器导出...');
        onProgress?.(1, '请选择保存目录（容器格式）...', 'export');
        const containerPath = await pickTauriContainerPath(suggestedName);
        if (!containerPath) {
            console.log('[useProjectIO] 用户取消选择目录');
            onProgress?.(0, '', 'export');
            return true; // 用户取消，视为已处理
        }
        console.log('[useProjectIO] 📁 选择的容器路径:', containerPath);
        onProgress?.(10, '正在写入容器格式...', 'export');
        try {
            const result = await invoke('export_project', {
                path: containerPath,
                payloadJson: jsonStr,
                options: {
                    chunk_size: 64 * 1024,
                    hash: true,
                    separate_assets: true, // 启用资源分离
                },
            });
            console.log('[useProjectIO] ✅ 容器导出成功:', result);
            onProgress?.(100, '保存完成！（容器格式）', 'export');
            setTimeout(() => onProgress?.(0, '', 'export'), 500);
            return true;
        } catch (err) {
            console.error('[useProjectIO] ❌ Tauri export 失败:', err);
            console.error('[useProjectIO] 错误详情:', JSON.stringify(err, null, 2));
            onProgress?.(-1, `容器导出失败: ${(err as Error).message || '未知错误'}，将回退到传统格式`, 'export');
            return false; // 回退
        }
    }, [isTauri, onProgress, pickTauriContainerPath]);
    
    // 保存项目 - 优化内存使用，采用流式序列化
    // 【内存优化】集成 Blob 序列化中间件
    const handleSaveProject = useCallback(async () => {
        try {
            // 【新增】保存前内存检查
            const { memoryMonitor } = await import('../utils/memoryMonitor');
            const memoryCheck = memoryMonitor.canSafeSave();
            
            if (!memoryCheck.canSave) {
                console.error('[useProjectIO] 内存不足，无法保存:', memoryCheck.reason);
                onProgress?.(-1, `${memoryCheck.reason}。${memoryCheck.suggestion}`, 'export');
                return;
            }
            
            if (memoryCheck.suggestion) {
                console.warn('[useProjectIO] 内存警告:', memoryCheck.reason, memoryCheck.suggestion);
            }
            
            // 【新增】保存前清理缓存，腾出内存
            await memoryMonitor.cleanupBeforeSave();
            
            // 显示进度
            onProgress?.(0, '正在准备保存...', 'export');
            
            // 【新增】ZIP 导出：浏览器模式 + 本地缓存可用时，优先使用 ZIP 格式（无需 Base64，更快更小）
            if (!isTauri && localCacheManager.isAvailable()) {
                try {
                    const zipSuccess = await exportProjectAsZip(
                        nodes, history, connections, groups, canvasTextBoxes, canvasDoodleStrokes, view,
                        chatSessions, characterLibrary, projectName,
                        viewportSize, onProgress,
                    );
                    if (zipSuccess) return;
                    console.log('[useProjectIO] ZIP 导出未成功，回退到 JSON 格式');
                } catch (err) {
                    console.warn('[useProjectIO] ZIP 导出失败，回退到 JSON:', err);
                }
                onProgress?.(0, '正在准备保存...', 'export');
            }
            
            // 先弹出文件保存对话框，让用户选择保存位置
            const timestamp = getLocalTimestamp('standard');
            const suggestedName = `${projectName || '未命名项目'}_${timestamp}.json`;
            
            let fileHandle: FileSystemFileHandle | null = null;
            let writable: FileSystemWritableFileStream | null = null;
            let useTauriDialog = false;  // 标记是否使用Tauri dialog
            
            // 优先使用 File System Access API
            // 注意：Mac上的WebKit可能不完全支持，需要降级方案
            if ('showSaveFilePicker' in window) {
                try {
                    onProgress?.(1, '请选择保存位置...', 'export');
                    
                    fileHandle = await (window as unknown as { 
                        showSaveFilePicker: (options: { 
                            suggestedName: string; 
                            types: { description: string; accept: Record<string, string[]> }[] 
                        }) => Promise<FileSystemFileHandle> 
                    }).showSaveFilePicker({
                        suggestedName,
                        types: [{ description: 'JSON File', accept: { 'application/json': ['.json'] } }],
                    });
                    
                    writable = await fileHandle.createWritable();
                    onProgress?.(5, '正在准备数据...', 'export');
                } catch (err) {
                    if ((err as Error).name === 'AbortError') {
                        onProgress?.(0, '', 'export');
                        return;
                    }
                    console.error('File System API 打开失败:', err);
                    fileHandle = null;
                    writable = null;
                }
            }
            
            // 【Mac增强】如果File System API失败且在Tauri环境，尝试使用Tauri dialog
            if (!fileHandle && '__TAURI__' in window) {
                try {
                    console.log('[useProjectIO] 尝试使用Tauri dialog API (Mac兼容)');
                    const { save } = await import('@tauri-apps/plugin-dialog');
                    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
                    
                    onProgress?.(1, '请选择保存位置...', 'export');
                    const filePath = await save({
                        defaultPath: suggestedName,
                        filters: [{
                            name: 'JSON',
                            extensions: ['json']
                        }]
                    });
                    
                    if (filePath) {
                        useTauriDialog = true;
                        console.log('[useProjectIO] Tauri dialog 选择路径:', filePath);
                        // 将路径存储起来，后续使用
                        (fileHandle as any) = { tauriPath: filePath };
                        onProgress?.(5, '正在准备数据...', 'export');
                    } else {
                        // 用户取消
                        onProgress?.(0, '', 'export');
                        return;
                    }
                } catch (err) {
                    console.error('[useProjectIO] Tauri dialog 失败:', err);
                    // 继续降级到Blob下载
                }
            }
            
            // 【新增】本地缓存预处理：恢复失效的 blob: URL，确保导出可靠性
            let exportNodes = nodes;
            let exportHistory = history;
            if (localCacheManager.isAvailable()) {
                onProgress?.(7, '正在从本地缓存预加载资源...', 'export');
                await localCacheManager.flushPendingAssets();
        await localCacheManager.flushManifest();

                // 恢复节点中失效的 blob: URL
                const restoredNodes: CanvasNode[] = [];
                for (const node of nodes) {
                    const assetId = (node.settings as any)?._assetId;
                    if (assetId && node.content && typeof node.content === 'string' && node.content.startsWith('blob:')) {
                        try {
                            const testResp = await fetch(node.content, { method: 'HEAD' });
                            if (!testResp.ok) throw new Error('dead');
                            restoredNodes.push(node);
                        } catch {
                            // blob URL 已失效，从本地缓存恢复
                            const cached = await localCacheManager.readAsset(assetId);
                            if (cached) {
                                restoredNodes.push({ ...node, content: URL.createObjectURL(cached.blob) });
                                console.log(`[useProjectIO] ♻️ Restored dead blob URL from cache: ${assetId}`);
                            } else {
                                restoredNodes.push(node);
                            }
                        }
                    } else {
                        restoredNodes.push(node);
                    }
                }
                exportNodes = restoredNodes;

                // 恢复历史记录中失效的 blob: URL
                const restoredHistory: HistoryItem[] = [];
                for (const item of history) {
                    const assetId = (item as any)._assetId as string | undefined;
                    if (assetId && item.url && item.url.startsWith('blob:')) {
                        try {
                            const testResp = await fetch(item.url, { method: 'HEAD' });
                            if (!testResp.ok) throw new Error('dead');
                            restoredHistory.push(item);
                        } catch {
                            const cached = await localCacheManager.readAsset(assetId);
                            if (cached) {
                                restoredHistory.push({ ...item, url: URL.createObjectURL(cached.blob) });
                                console.log(`[useProjectIO] ♻️ Restored history blob URL from cache: ${assetId}`);
                            } else {
                                restoredHistory.push(item);
                            }
                        }
                    } else {
                        restoredHistory.push(item);
                    }
                }
                exportHistory = restoredHistory;
            }

            // 【关键】检查是否需要序列化 - 改为检查所有 URL（包括远程 URL）
            const hasAnyUrls = exportNodes.some(n => 
                typeof n.content === 'string' && 
                (n.content.startsWith('http') || n.content.startsWith('blob:') || n.content.startsWith('data:'))
            ) || exportHistory.some(h => 
                h.url && (h.url.startsWith('http') || h.url.startsWith('blob:'))
            );
            
            if (hasAnyUrls) {
                console.log('[useProjectIO] 检测到 URL，开始转换为 Base64...');
                onProgress?.(10, '正在将所有图片转换为本地数据格式...', 'export');
                
                // 【修复】使用 convertUrlsToDataURLs 转换所有 URL（包括远程 URL）
                // 这样可以确保保存的文件中所有图片都是 Base64 格式，不依赖远程 URL
                
                // 统计需要转换的 URL 数量
                const totalUrls = countUrls(exportNodes) + countUrls(characterLibrary) + countUrls(chatSessions) + countUrls(exportHistory);
                const totalItems = { count: totalUrls, current: 0 };
                
                // 【新增】失败资源追踪
                const failedResources: string[] = [];
                
                // 【内存优化】减小批次大小，从5改为3，降低峰值内存
                const BATCH_SIZE = 3;
                const convertedNodes: CanvasNode[] = [];
                // 【修复】为节点保留原图字段，不进行压缩，确保下载时能获取原图
                const nodeConvertOptions = {
                    preserveOriginalFields: [
                        'content',
                        'previewMjImages',
                        'previewMjVideos',
                        'selectedPreviewImage',
                        'selectedPreviewVideo',
                        '_contentAssetId',
                        '_previewMjAssetIds',
                        '_selectedImageAssetId',
                        'fullUrl',
                        'thumbUrl',
                        'url',
                        'ossThumbnailUrl',
                        '_ossThumbnailUrl',
                        'videoPosterUrl',
                    ],
                    timeoutMs: 30000,
                    localCacheFallback: createSaveLocalCacheFallback(),
                };
                
                for (let i = 0; i < exportNodes.length; i += BATCH_SIZE) {
                    const batch = exportNodes.slice(i, i + BATCH_SIZE);
                    const convertedBatch = await convertUrlsToDataURLs(batch, 0, onProgress, totalItems, failedResources, nodeConvertOptions) as CanvasNode[];
                    convertedNodes.push(...convertedBatch);
                    
                    onProgress?.(10 + (i / exportNodes.length) * 30, `正在处理节点 ${i + 1}/${exportNodes.length}...`, 'export');
                    
                    // 【内存优化】每批处理后让出执行权，允许 GC
                    // 旧实现是 setTimeout(0/50)，钟摆累计可达数秒；改 scheduler.yield/MessageChannel
                    await yieldToMain();
                    if (i % (BATCH_SIZE * 3) === 0 && i > 0) {
                        await yieldToMain();
                    }
                }
                
                onProgress?.(40, '正在处理角色库...', 'export');
                const convertedCharacterLibrary = await convertUrlsToDataURLs(characterLibrary, 0, onProgress, totalItems, failedResources) as Character[];
                await new Promise(resolve => setTimeout(resolve, 0));
                
                onProgress?.(50, '正在处理聊天会话...', 'export');
                // 【修复】为聊天会话保留图片附件的原图，不进行压缩
                const chatConvertOptions = {
                    preserveOriginalFields: ['content', 'url', 'imageUrl', 'files']
                };
                const convertedChatSessions = await convertUrlsToDataURLs(chatSessions, 0, onProgress, totalItems, failedResources, chatConvertOptions) as ChatSession[];
                await new Promise(resolve => setTimeout(resolve, 0));
                
                onProgress?.(60, '正在处理历史记录...', 'export');
                // 限制历史记录数量，避免内存溢出
                // Mac/Windows: 500条，其他: 200条
                const isMacOrWindows = typeof navigator !== 'undefined' && (
                    navigator.platform.toLowerCase().includes('mac') ||
                    navigator.platform.toLowerCase().includes('win') ||
                    navigator.userAgent.toLowerCase().includes('mac') ||
                    navigator.userAgent.toLowerCase().includes('win')
                );
                const MAX_HISTORY_ITEMS = isMacOrWindows ? 500 : 200;
                let historyToSave = exportHistory;
                const { shouldKeepAllHistory } = await import('../utils/historyPersistence');
                if (!shouldKeepAllHistory(exportHistory) && historyToSave.length > MAX_HISTORY_ITEMS) {
                    console.warn(`[useProjectIO] ⚠️ 历史记录过多 (${historyToSave.length})，只保存最新 ${MAX_HISTORY_ITEMS} 条`);
                    historyToSave = historyToSave.slice(0, MAX_HISTORY_ITEMS);
                }
                // 【修复】为历史记录保留原图字段，不进行压缩，确保下载时能获取原图
                // 包含所有可能包含图片/视频/音频原始内容的字段
                const historyConvertOptions = {
                    preserveOriginalFields: [
                        'mjImages',       // MJ 多图数组（需要保留原图）
                        'originalUrl',    // 原始 URL
                        'mjOriginalUrl',  // MJ 原图 URL
                        'url',            // 主要 URL（需要保留原图）
                        'videoPosterUrl', // 视频封面图
                        'localCacheUrl',  // 本地缓存 URL
                        'audioUrl'        // 音频 URL
                    ]
                };
                const convertedHistory = await convertUrlsToDataURLs(historyToSave, 0, onProgress, totalItems, failedResources, historyConvertOptions) as HistoryItem[];
                await new Promise(resolve => setTimeout(resolve, 0));
                
                onProgress?.(70, '正在生成项目文件...', 'export');
                
                // 【优化2】使用流式JSON序列化，避免一次性构建整个JSON字符串
                if (useTauriDialog && fileHandle && (fileHandle as any).tauriPath) {
                    // 【Mac增强】Tauri环境下，先构建完整JSON再写入
                    // （Tauri的writeTextFile不支持流式写入）
                    onProgress?.(70, '正在生成项目文件...', 'export');
                    
                    const projectData = {
                        version: 'V.3.5.1',
                        projectName,
                        nodes: convertedNodes,
                        connections,
                        groups,
                        canvasTextBoxes,
                        canvasDoodleStrokes,
                        view: {
                            ...view,
                            viewportSize: viewportSize || { width: window.innerWidth, height: window.innerHeight }
                        },
                        chatSessions: convertedChatSessions,
                        characterLibrary: convertedCharacterLibrary,
                        history: convertedHistory,
                        timestamp: getLocalISOString()
                    };
                    
                    console.log(`[useProjectIO] 📦 项目包含 ${groups.length} 个分组:`, groups.map(g => `${g.name}(${g.nodeIds.length}个节点)`).join(', '));
                    
                    onProgress?.(85, '正在生成JSON文件...', 'export');
                    const sanitizedData = sanitizeSensitiveData(projectData);
                    
                    // 安全序列化，避免大数据导致 RangeError
                    let jsonStr: string;
                    try {
                        jsonStr = JSON.stringify(sanitizedData, null, 2);
                    } catch (err) {
                        if (err instanceof RangeError && err.message.includes('Invalid string length')) {
                            console.warn('项目数据过大，使用紧凑格式');
                            onProgress?.(87, '数据较大，使用紧凑格式...', 'export');
                            try {
                                jsonStr = JSON.stringify(sanitizedData);
                            } catch (compactErr) {
                                console.error('紧凑格式序列化也失败:', compactErr);
                                throw new Error('项目数据过大，无法序列化。请尝试减少画布内容或历史记录。');
                            }
                        } else {
                            throw err;
                        }
                    }
                    
                    // 优先使用 Tauri 容器导出（不改变前端 JSON 格式）
                    const handledByTauri = await writeViaTauriExport(jsonStr, suggestedName);
                    if (handledByTauri) {
                        return;
                    }
                    
                    // 【Mac增强】支持Tauri dialog写入
                    if (useTauriDialog && fileHandle && (fileHandle as any).tauriPath) {
                        onProgress?.(95, '正在写入文件...', 'export');
                        try {
                            const { writeTextFile } = await import('@tauri-apps/plugin-fs');
                            await writeTextFile((fileHandle as any).tauriPath, jsonStr);
                            console.log('[useProjectIO] Tauri文件写入成功');
                        } catch (err) {
                            console.error('[useProjectIO] Tauri文件写入失败:', err);
                            throw new Error('文件写入失败: ' + (err as Error).message);
                        }
                    } else if (writable && fileHandle) {
                        onProgress?.(95, '正在写入文件...', 'export');
                        await writable.write(jsonStr);
                        await writable.close();
                    } else {
                        // 降级方案：Blob 下载
                        onProgress?.(95, '正在创建下载...', 'export');
                        const blob = new Blob([jsonStr], { type: 'application/json' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = suggestedName;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(url);
                    }
                } else if (writable && fileHandle) {
                    onProgress?.(95, '正在写入文件...', 'export');
                    
                    const projectData = {
                        version: 'V.3.5.1',
                        projectName,
                        nodes: convertedNodes,
                        connections,
                        groups,
                        canvasTextBoxes,
                        canvasDoodleStrokes,
                        view: {
                            ...view,
                            viewportSize: viewportSize || { width: window.innerWidth, height: window.innerHeight }
                        },
                        chatSessions: convertedChatSessions,
                        characterLibrary: convertedCharacterLibrary,
                        history: convertedHistory,
                        timestamp: getLocalISOString()
                    };
                    
                    const sanitizedData = sanitizeSensitiveData(projectData);
                    const jsonStr = JSON.stringify(sanitizedData, null, 2);
                    
                    await writable.write(jsonStr);
                    await writable.close();
                } else {
                    // 降级方案：Blob 下载
                    onProgress?.(95, '正在创建下载...', 'export');
                    
                    const projectData = {
                        version: 'V.3.5.1',
                        projectName,
                        nodes: convertedNodes,
                        connections,
                        groups,
                        canvasTextBoxes,
                        canvasDoodleStrokes,
                        view: {
                            ...view,
                            viewportSize: viewportSize || { width: window.innerWidth, height: window.innerHeight }
                        },
                        chatSessions: convertedChatSessions,
                        characterLibrary: convertedCharacterLibrary,
                        history: convertedHistory,
                        timestamp: getLocalISOString()
                    };
                    
                    const sanitizedData = sanitizeSensitiveData(projectData);
                    const jsonStr = JSON.stringify(sanitizedData, null, 2);
                    
                    const blob = new Blob([jsonStr], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = suggestedName;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                }
                
                // 【新增】生成失败资源报告
                if (failedResources.length > 0) {
                    console.warn(`[useProjectIO] ⚠️ 有 ${failedResources.length} 个资源转换失败，已保留原URL`);
                    console.warn('[useProjectIO] 失败资源列表:', failedResources.slice(0, 10));
                    
                    onProgress?.(100, '保存完成（含部分离线资源，见下载报告）', 'export');
                    setTimeout(() => {
                        onProgress?.(0, '', 'export');
                        console.log('[useProjectIO] ⚠️ 项目保存完成，但有部分资源未能下载（已生成报告）。');
                    }, 500);
                    return;
                }
                
                onProgress?.(100, '保存完成！', 'export');
                // 【新增】导出完成后同步历史记录到本地缓存
                if (localCacheManager.isAvailable()) {
                    localCacheManager.syncHistory(history).catch(() => {});
                }
                setTimeout(() => {
                    onProgress?.(0, '', 'export');
                    console.log('[useProjectIO] ✅ 项目保存成功！所有图片和视频已包含在文件中。');
                }, 500);
                return;
            }
            
            // 如果没有 URL，直接保存（不需要转换）
            console.log('[useProjectIO] 未检测到 URL，直接保存...');
            onProgress?.(85, '正在生成JSON文件...', 'export');
            
            const projectData = {
                version: 'V.3.5.1',
                projectName,
                nodes,
                connections,
                groups,
                canvasTextBoxes,
                canvasDoodleStrokes,
                view: {
                    ...view,
                    viewportSize: viewportSize || { width: window.innerWidth, height: window.innerHeight }
                },
                chatSessions,
                characterLibrary,
                history,
                timestamp: getLocalISOString()
            };
            
            const sanitizedData = sanitizeSensitiveData(projectData);
            
            // 安全序列化，避免大数据导致 RangeError
            let jsonStr: string;
            try {
                jsonStr = JSON.stringify(sanitizedData, null, 2);
            } catch (err) {
                if (err instanceof RangeError && err.message.includes('Invalid string length')) {
                    console.warn('项目数据过大，使用紧凑格式');
                    onProgress?.(87, '数据较大，使用紧凑格式...', 'export');
                    try {
                        jsonStr = JSON.stringify(sanitizedData);
                    } catch (compactErr) {
                        console.error('紧凑格式序列化也失败:', compactErr);
                        throw new Error('项目数据过大，无法序列化。请尝试减少画布内容或历史记录。');
                    }
                } else {
                    throw err;
                }
            }
            
            // 优先使用 Tauri 容器导出
            const handledByTauri = await writeViaTauriExport(jsonStr, suggestedName);
            if (handledByTauri) {
                return;
            }
            
            // 【Mac增强】支持Tauri dialog写入
            if (useTauriDialog && fileHandle && (fileHandle as any).tauriPath) {
                onProgress?.(95, '正在写入文件...', 'export');
                try {
                    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
                    await writeTextFile((fileHandle as any).tauriPath, jsonStr);
                    console.log('[useProjectIO] Tauri文件写入成功');
                } catch (err) {
                    console.error('[useProjectIO] Tauri文件写入失败:', err);
                    throw new Error('文件写入失败: ' + (err as Error).message);
                }
            } else if (writable && fileHandle) {
                onProgress?.(95, '正在写入文件...', 'export');
                await writable.write(jsonStr);
                await writable.close();
            } else {
                // 降级方案：Blob 下载
                onProgress?.(95, '正在创建下载...', 'export');
                const blob = new Blob([jsonStr], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = suggestedName;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            }
            
            onProgress?.(100, '保存完成！', 'export');
            // 【新增】导出完成后同步历史记录到本地缓存
            if (localCacheManager.isAvailable()) {
                localCacheManager.syncHistory(history).catch(() => {});
            }
            setTimeout(() => {
                onProgress?.(0, '', 'export');
                console.log('[useProjectIO] ✅ 项目保存成功！');
            }, 500);
        } catch (error) {
            console.error('保存项目失败:', error);
            onProgress?.(0, '', 'export');
            const errorMsg = '保存项目失败: ' + ((error as Error).message || '未知错误');
            if ((error as Error).message?.includes('memory') || (error as Error).message?.includes('allocation')) {
                console.error('[useProjectIO]', errorMsg + ' - 建议：减少节点数量、关闭其他标签页、或使用性能更好的设备');
            } else {
                console.error('[useProjectIO]', errorMsg);
            }
            onProgress?.(-1, errorMsg, 'export');
        }
    }, [projectName, nodes, connections, view, history, chatSessions, characterLibrary, groups, canvasTextBoxes, canvasDoodleStrokes, onProgress, viewportSize]);

    // 加载项目 - 已删除 IndexedDB 存储优化，内容直接保留在节点中
    const handleLoadProject = useCallback(() => {
        const request = importRequests.begin();
        const report: ProgressCallback = (...args) => {
            if (request.isCurrent()) onProgressRef.current?.(...args);
        };
        const processProjectData = async (projectData: any) => {
            const objectUrls = createImportObjectUrlSession();
            try {
                request.assertCurrent();
                const { shouldKeepAllHistory } = await import('../utils/historyPersistence');
                const desktop = typeof navigator !== 'undefined' && /mac|win/i.test(navigator.platform + navigator.userAgent);
                const prepared = await prepareProjectImport(projectData, {
                    assertCurrent: request.assertCurrent,
                    hydrate: (data) => hydrateImportedProject(data, isTauri, report, objectUrls.create),
                    processNode: processNodeForLoad, restoreHistory: restoreHistoryMediaFromLocalCache,
                    keepAllHistory: shouldKeepAllHistory, historyLimit: desktop ? 500 : 200,
                    yieldMain: () => new Promise(resolve => setTimeout(resolve, 0)), progress: report,
                });
                request.assertCurrent();
                if (prepared.characterLibrary) {
                    await mergeCharacterLibrary(prepared.characterLibrary, setCharacterLibrary, report, request.isCurrent);
                }
                request.assertCurrent();
                report(95, '正在提交项目到画布...', 'import');
                importDocument.commit(prepared);
                objectUrls.adopt();
                request.adoptCommittedDocument();
                report(100, '加载完成！', 'import');
                scheduleImportedProjectCache(prepared, prepared.nodes, request.isCurrent);
            } finally {
                objectUrls.dispose();
            }
        };

        // Tauri 优先：容器或旧 JSON 都通过 import_project
        if (isTauri) {
            (async () => {
                try {
                    const { open } = await import('@tauri-apps/plugin-dialog');
                    
                    // 使用 directory: true 允许选择文件夹
                    // 同时也可以选择 JSON 文件（在某些系统上）
                    const selected = await open({
                        directory: true,
                        multiple: false,
                        title: '选择项目文件夹或项目JSON文件',
                    });
                    
                    if (!selected || !request.isCurrent()) return;
                    
                    let targetPath = Array.isArray(selected) ? selected[0] : (selected as string);
                    
                    console.log('[useProjectIO] 选择的路径:', targetPath);
                    console.log('[useProjectIO] 路径类型:', typeof targetPath);
                    
                    clearContentCache();
                    report?.(2, '正在读取文件...', 'import');
                    
                    const result = await invoke('import_project', {
                        path: targetPath,
                        options: {
                            lazy_assets: false,
                            batch_size: 200,
                            max_memory_mb: 512,
                        },
                    });
                    
                    console.log('[useProjectIO] 导入结果:', result);
                    
                    const projectData = (result as any).project_json;
                    await processProjectData(projectData);
                } catch (error) {
                    if (error instanceof StaleProjectImport || !request.isCurrent()) return;
                    console.error('加载项目失败:', error);
                    report?.(0, '', 'import');
                    const errorMsg = (error as Error).message || '未知错误';
                    let userMessage = '加载项目失败: ';
                    if (errorMsg.includes('JSON 格式错误') || errorMsg.includes('JSON 解析失败')) {
                        userMessage += errorMsg + ' - 可能的原因：文件在保存时被截断、文件编码不正确、或文件不是有效的项目文件';
                    } else if (errorMsg.includes('内存不足') || errorMsg.includes('memory')) {
                        userMessage += errorMsg + ' - 建议：关闭其他应用、重启后重试';
                    } else if (errorMsg.includes('读取数据文件失败') || errorMsg.includes('project.data.json')) {
                        userMessage += errorMsg + ' - 可能的原因：选择的不是有效的项目文件夹，或文件夹结构不正确。请确保选择的是导出的项目文件夹（包含 project.data.json 文件）或项目 JSON 文件';
                    } else if (errorMsg.includes('文件读取失败')) {
                        userMessage += errorMsg + ' - 可能的原因：文件权限问题、文件正在被其他程序使用、或磁盘读取错误';
                    } else if (errorMsg.includes('文件读取失败')) {
                        userMessage += errorMsg + ' - 可能的原因：文件权限问题、文件正在被其他程序使用、或磁盘读取错误';
                    } else {
                        userMessage += errorMsg;
                    }
                    console.error('[useProjectIO]', userMessage);
                    report?.(-1, userMessage, 'import');
                }
            })();
            return;
        }
        
        // 浏览器模式：文件输入（支持 JSON 和 ZIP）
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,.zip';
        input.onchange = async (e) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (!file || !request.isCurrent()) return;
            
            try {
                clearContentCache();
                
                report?.(2, '正在读取文件...', 'import');
                
                const fileSizeMB = file.size / 1024 / 1024;
                console.log(`[useProjectIO] Loading project file: ${fileSizeMB.toFixed(2)} MB`);
                if (fileSizeMB > 100) {
                    console.warn(`[useProjectIO] ⚠️ 文件大小为 ${fileSizeMB.toFixed(1)} MB，加载可能需要较长时间`);
                }
                
                // 【新增】检测 ZIP 文件
                const isZip = file.name.toLowerCase().endsWith('.zip') ||
                    file.type === 'application/zip' ||
                    file.type === 'application/x-zip-compressed';
                
                if (isZip) {
                    // ===== ZIP 导入流程 =====
                    console.log('[useProjectIO] 检测到 ZIP 文件，开始解压...');
                    report?.(5, '正在解压 ZIP 文件...', 'import');
                    
                    const JSZip = (await import('jszip')).default;
                    const zipData = await JSZip.loadAsync(file);
                    
                    // 读取 project.json
                    const projectJsonFile = zipData.file('project.json');
                    if (!projectJsonFile) {
                        throw new Error('ZIP 文件中未找到 project.json，请确认这是有效的项目 ZIP 包');
                    }
                    const projectText = await projectJsonFile.async('string');
                    const projectData = JSON.parse(projectText);
                    request.assertCurrent(); validateImportedProject(projectData);
                    
                    // 读取 manifest.json 并恢复资源到 assetStore + 本地缓存
                    const manifestFile = zipData.file('manifest.json');
                    if (manifestFile) {
                        const manifestText = await manifestFile.async('string');
                        const zipManifest = JSON.parse(manifestText);
                        const assetEntries = Object.entries(zipManifest.assets || {}) as [string, ManifestAsset][];
                        
                        report?.(8, `正在恢复 ${assetEntries.length} 个资源文件...`, 'import');
                        const cacheAvailable = localCacheManager.isAvailable();
                        const restoredCount = await restoreZipImportAssets(
                            assetEntries.map(([assetId, entry]) => ({
                                assetId, fileName: entry.fileName, mimeType: entry.mimeType, remoteUrl: entry.remoteUrl,
                            })),
                            {
                                assertCurrent: request.assertCurrent,
                                isCurrent: request.isCurrent,
                                readFile: async (fileName) => {
                                    const assetFile = zipData.file(fileName);
                                    return assetFile ? assetFile.async('arraybuffer') : undefined;
                                },
                                saveAsset: (assetId, blob, remoteUrl) => assetStore.saveBlobAsset(assetId, blob, remoteUrl),
                                saveCache: cacheAvailable
                                    ? (assetId, blob, mimeType, remoteUrl, subdir) =>
                                        localCacheManager.saveAsset(assetId, blob, mimeType, remoteUrl, subdir)
                                    : undefined,
                                progress: (done, total) => {
                                    report?.(8 + (done / total) * 14, `恢复资源 ${done}/${total}...`, 'import');
                                },
                            },
                        );
                        console.log(`[useProjectIO] ✅ 从 ZIP 恢复了 ${restoredCount}/${assetEntries.length} 个资源`);
                    }
                    
                    // 恢复历史记录中被清除的 URL（通过 _assetId 从 assetStore 读取）
                    if (projectData.history && Array.isArray(projectData.history)) {
                        report?.(23, '正在恢复历史记录 URL...', 'import');
                        await restoreZipHistoryMediaUrls(projectData.history, {
                            assertCurrent: request.assertCurrent,
                            resolve: (assetId) => assetStore.getAssetUrl(assetId),
                        });
                    }
                    
                    // History synchronization belongs to the successful commit's background cache job.
                    
                    report?.(25, '正在加载项目数据...', 'import');
                    await processProjectData(projectData);
                } else {
                    // ===== JSON 导入流程（原有逻辑） =====
                    let text: string;
                    try {
                        text = await file.text();
                    } catch (readError) {
                        throw new Error(`文件读取失败: ${(readError as Error).message}`);
                    }
                    
                    report?.(10, '正在解析项目数据...', 'import');
                    
                    let projectData: any;
                    try {
                        projectData = JSON.parse(text);
                        text = '';
                    } catch (parseError) {
                        console.error('[useProjectIO] JSON parse error:', parseError);
                        const errorMsg = (parseError as Error).message;
                        if (errorMsg.includes('Unexpected token') || errorMsg.includes('JSON')) {
                            throw new Error('JSON 格式错误，文件可能已损坏或不是有效的项目文件');
                        } else if (errorMsg.includes('memory') || errorMsg.includes('allocation')) {
                            throw new Error('文件过大，内存不足。请尝试关闭其他标签页后重试');
                        } else {
                            throw new Error(`JSON 解析失败: ${errorMsg}`);
                        }
                    }
                    
                    await processProjectData(projectData);
                }
            } catch (error) {
                    if (error instanceof StaleProjectImport || !request.isCurrent()) return;
                console.error('加载项目失败:', error);
                report?.(0, '', 'import');
                
                const errorMsg = (error as Error).message || '未知错误';
                let userMessage = '加载项目失败: ';
                
                if (errorMsg.includes('ZIP') || errorMsg.includes('project.json')) {
                    userMessage += errorMsg + ' - 请确认选择的是有效的项目 ZIP 包（需包含 project.json）';
                } else if (errorMsg.includes('JSON 格式错误') || errorMsg.includes('JSON 解析失败')) {
                    userMessage += errorMsg + ' - 可能的原因：文件在保存时被截断、文件编码不正确、或文件不是有效的项目文件';
                } else if (errorMsg.includes('内存不足') || errorMsg.includes('memory')) {
                    userMessage += errorMsg + ' - 建议：关闭其他浏览器标签页、重启浏览器、或使用性能更好的设备';
                } else if (errorMsg.includes('文件读取失败')) {
                    userMessage += errorMsg + ' - 可能的原因：文件权限问题、文件正在被其他程序使用、或磁盘读取错误';
                } else {
                    userMessage += errorMsg;
                }
                
                console.error('[useProjectIO]', userMessage);
                report?.(-1, userMessage, 'import');
            }
        };
        input.click();
    }, [setNodes, setConnections, setCharacterLibrary, setGroups, onProgress, isTauri, importRequests, importDocument]);

    const handleImportWorkflow = useWorkflowImport({ setNodes, setConnections, setCharacterLibrary, setGroups, onProgress, importRequests });

    // 保存选中的工作流
    const handleSaveSelectedWorkflow = useCallback(async () => {
        const nodeIdsToSave = selectedNodeIds.size > 0 
            ? Array.from(selectedNodeIds) 
            : (selectedNodeId ? [selectedNodeId] : []);
        
        if (nodeIdsToSave.length === 0) return;
        
        const nodesToSave = nodes.filter(n => nodeIdsToSave.includes(n.id));
        const connectionsToSave = connections.filter(c => 
            nodeIdsToSave.includes(c.from) && nodeIdsToSave.includes(c.to)
        );
        
        // 【新增】筛选出包含选中节点的分组
        console.log(`[useProjectIO] 当前所有分组:`, groups);
        console.log(`[useProjectIO] 选中的节点ID:`, nodeIdsToSave);
        
        const groupsToSave = groups.filter(group => 
            group.nodeIds.some(nodeId => nodeIdsToSave.includes(nodeId))
        ).map(group => ({
            ...group,
            // 只保留选中的节点ID
            nodeIds: group.nodeIds.filter(nodeId => nodeIdsToSave.includes(nodeId))
        })).filter(group => group.nodeIds.length > 0); // 过滤掉空分组
        
        console.log(`[useProjectIO] 📦 准备导出 ${groupsToSave.length} 个分组:`, groupsToSave.map(g => `${g.name}(${g.nodeIds.length}个节点)`).join(', '));
        console.log(`[useProjectIO] 分组详细数据:`, JSON.stringify(groupsToSave, null, 2));
        
        // 转换节点中的 URL 为 DataURL
        // 【修复】为节点保留原图字段，不进行压缩，确保下载时能获取原图
        console.log('正在转换工作流中的图片和视频为本地数据...');
        const workflowConvertOptions = {
            preserveOriginalFields: ['content', 'previewMjImages', 'previewMjVideos', 'selectedPreviewImage', 'selectedPreviewVideo', '_contentAssetId', '_previewMjAssetIds', '_selectedImageAssetId']
        };
        const convertedNodes = await convertUrlsToDataURLs(nodesToSave, 0, undefined, undefined, undefined, workflowConvertOptions) as CanvasNode[];
        
        const workflowData = {
            type: 'workflow',
            version: '1.0',
            nodes: convertedNodes,
            connections: connectionsToSave,
            groups: groupsToSave, // 【新增】包含分组数据
            exportedAt: getLocalISOString() // 使用本地时间
        };
        
        console.log('[useProjectIO] 📄 工作流数据:', {
            节点数: workflowData.nodes.length,
            连接数: workflowData.connections.length,
            分组数: workflowData.groups.length,
            分组详情: workflowData.groups
        });
        
        // 关闭右键菜单
        setSelectionContextMenu?.({ visible: false, x: 0, y: 0 });
        
        // 生成默认文件名（包含时间戳）
        const now = new Date();
        const timestamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
        const defaultFileName = `工作流_${timestamp}.json`;
        
        // 【修复】清理敏感信息
        const sanitizedWorkflowData = sanitizeSensitiveData(workflowData);
        
        // 检查是否支持File System Access API
        if ('showSaveFilePicker' in window) {
            try {
                const handle = await (window as Window & { showSaveFilePicker: (options?: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker({
                    suggestedName: defaultFileName,
                    types: [{
                        description: 'JSON 工作流文件',
                        accept: { 'application/json': ['.json'] }
                    }]
                });
                
                const writable = await handle.createWritable();
                await writable.write(JSON.stringify(sanitizedWorkflowData, null, 2));
                await writable.close();
                
                console.log('[useProjectIO] ✅ 工作流保存成功！所有图片和视频已包含在文件中。');
            } catch (error: unknown) {
                if ((error as Error).name === 'AbortError') return;
                console.error('保存工作流失败:', error);
                console.error('[useProjectIO] ❌ 保存失败: ' + ((error as Error).message || '未知错误'));
            }
        } else {
            // 降级到传统下载方式
            const blob = new Blob([JSON.stringify(sanitizedWorkflowData, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = defaultFileName;
            a.click();
            URL.revokeObjectURL(url);
            console.log('[useProjectIO] ✅ 工作流保存成功！所有图片和视频已包含在文件中。');
        }
    }, [selectedNodeIds, selectedNodeId, nodes, connections, groups, setSelectionContextMenu]);

    return {
        handleSaveProject,
        handleLoadProject,
        handleImportWorkflow,
        handleSaveSelectedWorkflow,
    };
};
