import { workbenchMediaKind } from './workbenchFs';
/**
 * 全局 OSS 混合模式：
 * - 原图/下载/API：images/ 保留 PNG/JPG（及视频 mp4）→ 上传七牛/OSS 后仅存 HTTPS URL
 * - 全局素材上传开启时：不写 IndexedDB / 本地 thumbnails（与设置文案一致）
 */

import type { Dispatch, SetStateAction } from 'react';
import { lookupCanvasCardThumb } from './canvasCardThumbBridge';
import type { CanvasNode, GeneratedImageResult, HistoryItem } from '../types';
import { normalizeRetiredCanvasNode } from './retiredCanvasNodes';
import {
    deriveHistoryItemOssUrls,
    isHistoryBackupFolderOssUrl,
    isHistoryOssNotFoundError,
    isHistoryOssPublicUrlKnownMissing,
    markHistoryOssPublicUrlMissing,
    patchHistoryItemOssUrlFields,
} from './historyOssBackup';
import { isSpeechHistoryAudioItem } from './speechAudioStorage';
import { readLocalStorageCached } from './localStorageShortCache';
import { isCanvasViewInteracting, subscribeCanvasViewInteracting } from './canvasDragState';
import { generationResultIoGate } from './generationResultIoGate';
import { runLocalPreviewWork } from './localPreviewWorkQueue';
import { withHistoryRemoteFetchGate } from './historyRemoteFetchGate';
import { coerceCanvasMediaUrl } from './image';
import {
    isGlobalOssUploadEnabled,
    isQiniuPublicHttpUrl,
    loadMediaHostingOssConfig,
    repairQiniuPublicUrl,
    buildMediaHostingOssPublicUrl,
    getMediaHostingProvider,
    uploadFileToGlobalMaterialImagesOss,
    uploadFileToGlobalMaterialThumbnailsOss,
    uploadFileToGlobalMaterialVideosOss,
    uploadFileToGlobalMaterialMusicOss,
    transferRemoteUrlToGlobalMaterialHosting,
    transferRemoteImageUrlToGlobalMaterialQiniuWithThumb,
    uploadBase64DataUrlToGlobalMaterialHosting,
    getOssConfigEpoch,
} from './mediaHostingOss';
import { isPosHostedHttpUrl, refreshPosDisplayUrl } from './posS3';
import {
    addOssStemToIndexes,
    extractOssMaterialLogicalNameKey,
    extractOssMaterialObjectStem,
    lookupGlobalOssRemoteByDisplayUrl,
    lookupGlobalOssDisplayByRemoteUrl,
    lookupGlobalOssRemoteByThumbnailStem,
    rememberGlobalOssUploadForFile,
    tryReuseGlobalOssUploadFromFile,
} from './globalOssUploadDedup';
import { isTauriEnvironment } from './tauriProxy';
import {
    hasInputImageEditComposite,
    pickInputImageEditCompositeUrlForDownstream,
} from './editImageHistoryLocalCache';
import { lookupMaterialBackupOssRemoteByDisplayUrl, getMaterialBackupOssOriginalUrl } from './materialLibraryBackupOssIndex';
import { isCanvasLocalCacheMode, isCanvasOssDisplayMode, isLocalCanvasDisplayUrl, isTauriAssetProtocolUrl, isTauriLocalOriginalImageUrl, isTauriLocalPreviewDisplayUrl } from './canvasStorageMode';
import { isDeadSessionBlobUrl, isTrustedSessionBlobUrl } from './helpers';
import { stripOssImageProcessParams } from './ossThumbLodUrl';
import {
    buildAliyunPngAlphaDisplayUrl,
    shouldEncodeThumbnailAsPng,
    urlLooksLikePng,
} from './pngAlphaPreserve';

export { isGlobalOssUploadEnabled } from './mediaHostingOss';
export { isCanvasLocalCacheMode, isCanvasOssDisplayMode, isLocalCanvasDisplayUrl } from './canvasStorageMode';
export {
    lookupGlobalOssRemoteByDisplayUrl,
    lookupGlobalOssDisplayByRemoteUrl,
} from './globalOssUploadDedup';
export {
    resolveOssPublicUrlForDisplay,
    toLocalDisplayUrlIfOss,
    shouldMapOssUrlForDisplay,
    ossUrlToCacheAssetId,
} from './ossUrlLocalCache';

import {
    OSS_REMOTE_URL_SETTING_KEY,
    OSS_THUMBNAIL_URL_SETTING_KEY,
    OSS_URL_ONLY_MODE_KEY,
    PREVIEW_MJ_OSS_REMOTE_URLS_KEY,
    OSS_UPLOADING_SETTING_KEY,
    CROP_SPLIT_PENDING_SETTING_KEY,
} from './ossNodeSettingsKeys';
export {
    OSS_REMOTE_URL_SETTING_KEY,
    OSS_THUMBNAIL_URL_SETTING_KEY,
    OSS_URL_ONLY_MODE_KEY,
    PREVIEW_MJ_OSS_REMOTE_URLS_KEY,
    OSS_UPLOADING_SETTING_KEY,
    CROP_SPLIT_PENDING_SETTING_KEY,
} from './ossNodeSettingsKeys';

const pendingGlobalOssOriginalByDisplayUrl = new Map<string, Promise<string | null>>();
const PENDING_GLOBAL_OSS_ORIGINAL_LIMIT = 256;

function globalOssDisplayPairKey(url: string | undefined | null): string {
    const raw = String(url || '').trim();
    if (!raw) return '';
    return normalizeOssPublicHttpUrl(raw) || raw;
}

/**
 * 缩略图先上屏时，暂存其正在上传的 images/ 原图 Promise。
 * 双击灯箱可等待同一对 URL 完成，避免上传窗口内回退显示 thumbnails/。
 */
export function registerPendingGlobalOssOriginalByDisplayUrl(
    displayUrl: string,
    remoteUrlPromise: Promise<string>
): void {
    const key = globalOssDisplayPairKey(displayUrl);
    if (!key) return;
    const tracked = remoteUrlPromise
        .then((remoteUrl) => {
            const normalized = normalizeOssPublicHttpUrl(remoteUrl) || String(remoteUrl || '').trim();
            return normalized && !/\/thumbnails\//i.test(normalized) ? normalized : null;
        })
        .catch(() => null);
    pendingGlobalOssOriginalByDisplayUrl.delete(key);
    pendingGlobalOssOriginalByDisplayUrl.set(key, tracked);
    while (pendingGlobalOssOriginalByDisplayUrl.size > PENDING_GLOBAL_OSS_ORIGINAL_LIMIT) {
        const oldest = pendingGlobalOssOriginalByDisplayUrl.keys().next().value as string | undefined;
        if (!oldest) break;
        pendingGlobalOssOriginalByDisplayUrl.delete(oldest);
    }
}

/** 等待已上屏缩略图对应的 OSS 原图；没有在途上传时立即返回 null。 */
export async function waitForPendingGlobalOssOriginalByDisplayUrl(
    displayUrl: string
): Promise<string | null> {
    const key = globalOssDisplayPairKey(displayUrl);
    if (!key) return null;
    const mapped = lookupGlobalOssRemoteByDisplayUrl(key);
    if (mapped && !/\/thumbnails\//i.test(mapped)) {
        return normalizeOssPublicHttpUrl(mapped) || mapped;
    }
    return pendingGlobalOssOriginalByDisplayUrl.get(key) || null;
}

export function isOssPublicHttpUrl(url: string | undefined | null): boolean {
    const u = repairQiniuPublicUrl(String(url || '').trim());
    if (!/^https?:\/\//i.test(u)) return false;
    if (
        /aliyuncs\.com/i.test(u) ||
        /res\.cloudinary\.com/i.test(u) ||
        isQiniuPublicHttpUrl(u) ||
        isPosHostedHttpUrl(u)
    ) {
        return true;
    }
    // 全局 OSS URL-only 自定义 CDN（如 qiaodoumayijiang.online）：
    // 七牛域名缓存未命中时，仍须把本应用图床路径认作公网链，否则灯箱会报「未找到 OSS 公网原图」。
    return /\/canvas-materials\/(?:images|thumbnails|videos|Music)\//i.test(u);
}

/** 本应用图床公网链 */
function isAppOssPublicHttpUrl(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    return !!u && isOssPublicHttpUrl(u);
}

/** 列表封面对象：thumbnails/ 或误放到 images/ 的 *-list.webp（不是原图） */
export function isOssListCoverObjectUrl(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    if (!u) return false;
    return /\/thumbnails\//i.test(u) || /-list\.(webp|jpe?g|png)(?:$|\?)/i.test(u);
}

/** 图床 images/ 裸原图（排除 thumbnails、*-list.webp、服务端缩放封面） */
export function isOssBareOriginalImageUrl(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    if (!u || !isOssPublicHttpUrl(u)) return false;
    if (isOssListCoverObjectUrl(u)) return false;
    if (hasOssServerThumbProcess(u)) return false;
    return /\/images\//i.test(u);
}

/** 误把 thumbnails 对象名放到 images/ 时，改回 thumbnails/ 真链 */
export function ossThumbnailsPathFromMisplacedImagesUrl(url: string): string {
    const u = String(url || '').trim();
    if (!u) return u;
    if (/\/images\//i.test(u) && /-list\.(webp|jpe?g|png)(?:$|\?)/i.test(u)) {
        return u.replace(/\/images\//i, '/thumbnails/');
    }
    return u;
}

/** 图床公网原图 URL（阿里云 / Cloudinary / 七牛），不含 thumbnails/ 与视频 */
export function isHostedMediaOriginalImageUrl(url: string | undefined | null): boolean {
    const raw = String(url || '').trim();
    const u = normalizeOssPublicHttpUrl(raw) || raw;
    if (!u || !isOssPublicHttpUrl(u)) return false;
    if (isOssListCoverObjectUrl(u)) return false;
    if (/\/videos\//i.test(u) || /\/Music\//i.test(u)) return false;
    if (/\.(mp4|webm|mov|m4v)(\?|$)/i.test(u)) return false;
    return true;
}

/**
 * 远程媒体加载是否应设 crossOrigin。
 * 阿里云 OSS 公网桶多数未对 localhost / 桌面端配 CORS；设 anonymous 会导致 <img> 直接 onerror，
 * 而不设仍可展示（Canvas2D 可 drawImage，仅无法读像素）。与 probeHttpImageDimensionsUncached 一致。
 */
export function shouldSetCrossOriginForRemoteMediaUrl(url: string | undefined): boolean {
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) return false;
    if (isOssPublicHttpUrl(u)) return false;
    return true;
}

/**
 * 云项目 OSS 直链：瓦片层（WebGL/Canvas2D）易失败且 z-index 在节点下方；
 * 保留 DOM <img>/<video> 直连 OSS 展示（不设 crossOrigin），与性能面板「DOM」模式一致。
 */
export function canvasNodePrefersOssDomDisplay(node: CanvasNode): boolean {
    if (isCanvasLocalCacheMode()) return false;
    const st = (node.settings || {}) as Record<string, unknown>;
    const content = typeof node.content === 'string' ? node.content.trim() : '';

    if (node.type === 'input-image') {
        if (isGlobalOssUrlOnlyNode(node)) return true;
        const thumb =
            typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
                ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
                : '';
        if (isOssPublicHttpUrl(thumb) || isOssPublicHttpUrl(content)) return true;
        return false;
    }

    if (node.type === 'preview') {
        if (isOssPublicHttpUrl(content)) return true;
        const mj = node.previewMjImages;
        if (Array.isArray(mj) && mj.some((u) => isOssPublicHttpUrl(String(u || '').trim()))) {
            return true;
        }
        return false;
    }

    if (node.type === 'gen-image' || node.type === 'gen-video') {
        const oss = getGenNodeOssDisplayUrl(node);
        if (isOssPublicHttpUrl(oss) || isOssPublicHttpUrl(content)) return true;
        return false;
    }

    if (node.type === 'gen-3d') {
        const thumb =
            typeof st._ossThumbnailUrl === 'string'
                ? String(st._ossThumbnailUrl).trim()
                : typeof st.ossThumbnailUrl === 'string'
                  ? String(st.ossThumbnailUrl).trim()
                  : '';
        const remote = typeof st._ossRemoteUrl === 'string' ? String(st._ossRemoteUrl).trim() : '';
        if (isOssPublicHttpUrl(thumb) || isOssPublicHttpUrl(remote) || isOssPublicHttpUrl(content)) return true;
        return false;
    }

    if (node.type === 'video-input') {
        const thumb =
            typeof st._ossThumbnailUrl === 'string'
                ? String(st._ossThumbnailUrl).trim()
                : typeof st.ossThumbnailUrl === 'string'
                  ? String(st.ossThumbnailUrl).trim()
                  : '';
        if (isOssPublicHttpUrl(thumb)) return true;
        if (isOssPublicHttpUrl(content)) return true;
        return false;
    }

    return false;
}

/** 修复 OSS 公网 URL 中未编码的空格、中文路径段（浏览器 <img> 无法加载） */
/**
 * 图床「视频截帧」查询串：返回 JPEG，可作 img 封面。
 * 七牛 `vframe/jpg`、阿里云 `video/snapshot`；路径仍可能含 /videos/*.mp4。
 */
export function isOssVideoFrameProcessUrl(url: string | undefined): boolean {
    const u = String(url || '').trim();
    if (!u || !/^https?:\/\//i.test(u)) return false;
    return (
        /(?:\?|&)vframe\/jpg\b/i.test(u) ||
        /(?:\?|&)x-oss-process=video\/snapshot\b/i.test(u)
    );
}

/**
 * 从已上传的 videos/ 播放地址构造图床截帧封面 URL（不下整片、不依赖本机 ffmpeg）。
 * 优先按 URL 域名推断（aliyuncs / 七牛公网），再回退当前图床配置。
 * 失败返回空串（Cloudinary / 非公网等）。
 */
export function isAliyunOssSignedMediaUrl(url: string | undefined | null): boolean {
    return /[?&](?:Expires|OSSAccessKeyId|Signature|x-oss-signature|x-oss-credential)=/i.test(
        String(url || ''),
    );
}

/**
 * 软截帧查询会作废预签名。去掉 vframe / video/snapshot，保留 Expires/Signature。
 */
export function recoverPlayableVideoUrlFromOssProcess(url: string): string {
    const u = String(url || '').trim();
    if (!u || !/^https?:\/\//i.test(u)) return u;
    if (!isOssVideoFrameProcessUrl(u)) return u;
    try {
        const parsed = new URL(u);
        const parts = parsed.search
            .replace(/^\?/, '')
            .split('&')
            .filter(
                (part) =>
                    part &&
                    !/^vframe\/jpg\b/i.test(part) &&
                    !/^x-oss-process=/i.test(part),
            );
        parsed.search = parts.length ? `?${parts.join('&')}` : '';
        return `${parsed.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
        return u.split(/[?#]/, 1)[0] || u;
    }
}

export function buildOssVideoFramePosterUrl(playUrl: string): string {
    const normalized = normalizeOssPublicHttpUrl(String(playUrl || '').trim()) || String(playUrl || '').trim();
    if (!normalized || !isOssPublicHttpUrl(normalized)) return '';
    // POS（S3 兼容私有桶）无截帧处理，剥签名再拼参数只会 403；封面走 Rust/ffmpeg
    if (isPosHostedHttpUrl(normalized)) return '';
    if (isOssVideoFrameProcessUrl(normalized)) return normalized;
    if (!isPlayableVideoDisplayUrl(normalized)) return '';
    try {
        const parsed = new URL(normalized);
        // 去掉旧的图片/视频处理参数，避免叠参
        parsed.search = '';
        const base = `${parsed.origin}${parsed.pathname}`;
        let provider = getMediaHostingProvider();
        if (/aliyuncs\.com/i.test(normalized)) provider = 'aliyun-oss';
        else if (isQiniuPublicHttpUrl(normalized)) provider = 'qiniu';
        if (provider === 'qiniu') {
            // offset 单位：秒；0 对部分源可能空帧，取 1s
            return `${base}?vframe/jpg/offset/1/w/512`;
        }
        if (provider === 'aliyun-oss') {
            // t 单位：毫秒
            return `${base}?x-oss-process=video/snapshot,t_1000,f_jpg,w_512,h_0,m_fast`;
        }
        return '';
    } catch {
        return '';
    }
}

/** 可作列表封面的图片 URL（排除裸 mp4；含图床视频截帧） */
export function isLikelyImageDisplayUrl(url: string | undefined | null | unknown): boolean {
    if (typeof url !== 'string' || !url) return false;
    if (workbenchMediaKind(url) === 'image' || url.startsWith('data:image') || url.startsWith('blob:')) return true;
    if (isOssVideoFrameProcessUrl(url)) return true;
    const lower = url.toLowerCase();
    if (lower.startsWith('data:video/')) return false;
    // Tauri convertFileSrc 封面：asset.localhost/.../preview_xxx.webp
    if (
        /^https?:\/\/asset\.(localhost|tauri\.localhost)\b/i.test(url) ||
        url.startsWith('asset:')
    ) {
        return (
            /\.(jpe?g|png|webp|gif|bmp)(\?|$)/i.test(lower) ||
            /preview_|thumbnails?|\/thumbs?\//i.test(lower)
        );
    }
    return (
        /\.(jpe?g|png|webp|gif|bmp)(\?|$)/i.test(lower) ||
        lower.includes('/thumbnails/')
    );
}

function isPlayableVideoDisplayUrl(url: string | undefined | null | unknown): boolean {
    if (typeof url !== 'string' || !url) return false;
    // 截帧 URL 路径虽带 .mp4 /videos/，实际响应为 JPEG，不当作可播视频
    const workbenchType = workbenchMediaKind(url);
    if (workbenchType) return workbenchType === 'video';
    if (isOssVideoFrameProcessUrl(url)) return false;
    const lower = url.toLowerCase();
    // Tauri convertFileSrc：Windows 路径常为 %5Cvideos%5C....mp4
    if (
        /^https?:\/\/asset\.(localhost|tauri\.localhost)\b/i.test(url) ||
        url.startsWith('asset:')
    ) {
        return (
            /\.(mp4|webm|mov|m4v)(\?|$)/i.test(lower) ||
            /videos?[%/\\]/i.test(lower) ||
            /(?:^|[_%])(?:vidu_|video)/i.test(lower)
        );
    }
    return (
        lower.startsWith('blob:') ||
        lower.startsWith('data:video/') ||
        /\.(mp4|webm|mov|m4v)(\?|$)/i.test(lower) ||
        lower.includes('/videos/')
    );
}

/** 紧凑视频节点 / 列表封面：可播放的视频 URL（含 blob / data:video） */
export function isLikelyVideoDisplayUrl(url: string | undefined): boolean {
    return isPlayableVideoDisplayUrl(url);
}

/** 仅接受真实图片封面，拒绝把 mp4 / videos/ 误当作 poster */
export function pickOssVideoImagePosterUrl(
    ...candidates: Array<string | null | undefined>
): string {
    for (const raw of candidates) {
        const u = String(raw || '').trim();
        if (!u) continue;
        if (isLikelyImageDisplayUrl(u) && !isPlayableVideoDisplayUrl(u)) {
            return normalizeOssPublicHttpUrl(u) || u;
        }
    }
    return '';
}

/**
 * 【性能优化】normalizeOssPublicHttpUrl 结果缓存：
 *  - 拖动整树 commit 时，N 个 InputImage/Gen 节点的 collect/pickInputImageOss* 路径会反复
 *    对相同 OSS URL 调 new URL + encodeURIComponent，单帧上百次。
 *  - 同一字符串结果固定，直接 string→string 缓存。
 *  - LRU 上限 1000 条，避免长时间运行内存膨胀。
 */
const normalizeOssCache = new Map<string, string>();
const NORMALIZE_OSS_CACHE_MAX = 1000;

export function normalizeOssPublicHttpUrl(url: string | undefined): string {
    const u = repairQiniuPublicUrl(String(url || '').trim());
    if (!u || !isOssPublicHttpUrl(u)) return u;
    if (isPosHostedHttpUrl(u)) {
        const cfg = loadMediaHostingOssConfig();
        if (getMediaHostingProvider(cfg) === 'pos') return refreshPosDisplayUrl(u, cfg);
        return u;
    }
    const cached = normalizeOssCache.get(u);
    if (cached !== undefined) return cached;
    let result: string;
    try {
        const parsed = new URL(u);
        const segments = parsed.pathname.split('/').filter((s) => s.length > 0);
        const encodedPath = '/' + segments.map((seg) => encodeURIComponent(decodeURIComponent(seg))).join('/');
        result = `${parsed.origin}${encodedPath}${parsed.search}${parsed.hash}`;
    } catch {
        result = u;
    }
    if (normalizeOssCache.size >= NORMALIZE_OSS_CACHE_MAX) {
        // 简易 FIFO：清掉最早一项（Map 保证插入顺序）
        const firstKey = normalizeOssCache.keys().next().value;
        if (firstKey !== undefined) normalizeOssCache.delete(firstKey);
    }
    normalizeOssCache.set(u, result);
    return result;
}

export function isGlobalOssUrlOnlyNode(node: CanvasNode): boolean {
    const st = node.settings as Record<string, unknown> | undefined;
    if (st?.[OSS_URL_ONLY_MODE_KEY]) return true;
    if (!isGlobalOssUploadEnabled()) return false;
    const c = typeof node.content === 'string' ? node.content.trim() : '';
    return isOssPublicHttpUrl(c) && Boolean(st?.[OSS_REMOTE_URL_SETTING_KEY]);
}

/** 节点仍绑定本地磁盘/IndexedDB 资产（未真正完成 OSS URL-only 迁移） */
export function nodeHasLocalCacheAssetMarkers(node: CanvasNode): boolean {
    const st = node.settings as Record<string, unknown> | undefined;
    const topAsset = String((node as { _contentAssetId?: string })._contentAssetId || '').trim();
    const mjPreviewIds = Array.isArray(st?._mjPreviewAssetIds)
        ? (st!._mjPreviewAssetIds as unknown[])
              .map((x) => String(x || '').trim())
              .filter(Boolean)
        : [];
    return Boolean(
        st &&
            ((typeof st._localCacheAssetId === 'string' && st._localCacheAssetId.trim()) ||
                (typeof st._contentAssetId === 'string' && st._contentAssetId.trim()) ||
                (typeof st._assetId === 'string' && st._assetId.trim()) ||
                topAsset ||
                mjPreviewIds.length > 0 ||
                (typeof st._blobUrl === 'string' && st._blobUrl.trim().startsWith('blob:')) ||
                (typeof st._canvasDisplayPreviewUrl === 'string' &&
                    st._canvasDisplayPreviewUrl.trim().startsWith('blob:')) ||
                (typeof st._localOriginalUrlHint === 'string' && st._localOriginalUrlHint.trim()) ||
                (typeof st._materialLibraryPath === 'string' && st._materialLibraryPath.trim()) ||
                (typeof st.editImageCommittedPreview === 'string' &&
                    st.editImageCommittedPreview.trim())),
    );
}

/** 画布节点本地资产 ID（不含 node.id 兜底）；节点尚未解析到时安全返回 undefined */
export function getCanvasNodePrimaryLocalAssetId(
    node: CanvasNode | null | undefined,
): string | undefined {
    if (!node) return undefined;
    const st = node.settings as Record<string, unknown> | undefined;
    // 多结果切换后 _contentAssetId 是当前主图；_localCacheAssetId 可能仍是首次生成残留
    const id = String(
        (typeof st?._contentAssetId === 'string' && st._contentAssetId.trim()) ||
            (typeof (node as { _contentAssetId?: string })._contentAssetId === 'string' &&
                (node as { _contentAssetId?: string })._contentAssetId?.trim()) ||
            (typeof st?._assetId === 'string' && st._assetId.trim()) ||
            (typeof st?._localCacheAssetId === 'string' && st._localCacheAssetId.trim()) ||
            '',
    ).trim();
    return id || undefined;
}

/** 生成 API：本地缓存节点返回 local-asset:// 句柄，由后续链路读盘并上传 OSS */
export function resolveLocalAssetRefForGenApi(node: CanvasNode): string | null {
    const id = getCanvasNodePrimaryLocalAssetId(node);
    if (!id) return null;

    // 全局 OSS 模式：只要节点已有可提交的公网原图，就绝不能回退 local-asset://。
    // 切换模式后常出现「_ossRemoteUrl + 残留 _assetId」并存；旧逻辑本地优先会导致
    // Seedance 去读盘，缓存缺失时直接报「未找到满足最小边长 300px 的原图」。
    if (isGlobalOssUploadEnabled() && !isCanvasLocalCacheMode()) {
        if (isGlobalOssUrlOnlyNode(node)) return null;
        if (node.type === 'gen-image' || node.type === 'gen-video') {
            if (getGenNodeOssOriginalUrl(node)) return null;
        }
        if (node.type === 'input-image') {
            const remote = getInputImageOssRemoteUrl(node);
            if (remote && isOssPublicHttpUrl(remote)) return null;
            const content = typeof node.content === 'string' ? node.content.trim() : '';
            if (isHostedMediaOriginalImageUrl(content) || isOssPublicHttpUrl(content)) return null;
        }
        const st = node.settings as Record<string, unknown> | undefined;
        const remoteSetting = String(st?.[OSS_REMOTE_URL_SETTING_KEY] || st?._ossRemoteUrl || '').trim();
        if (remoteSetting && isOssPublicHttpUrl(remoteSetting)) return null;
    }

    if (nodeHasLocalCacheAssetMarkers(node)) return `local-asset://${id}`;
    if (!isGlobalOssUrlOnlyNode(node)) return `local-asset://${id}`;
    return null;
}

/** 全局 OSS 画布 input-image：content 为 OSS HTTPS 即视为 URL-only 展示（含 _ossRemoteUrl 尚未写回） */
export function isInputImageGlobalOssCanvasNode(node: CanvasNode): boolean {
    if (node.type !== 'input-image') return false;
    if (isGlobalOssUrlOnlyNode(node)) return true;
    if (!isGlobalOssUploadEnabled()) return false;
    const c = typeof node.content === 'string' ? node.content.trim() : '';
    if (!isOssPublicHttpUrl(c)) return false;
    if (nodeHasLocalCacheAssetMarkers(node)) return false;
    return true;
}

/** 预览宫格拼接：上游为 OSS / 全局 OSS 时应上传拼接结果至 OSS 而非本地缓存 */
export function shouldPreviewGridStitchUploadToGlobalOss(options: {
    nodeSettings?: Record<string, unknown> | null;
    connectedGenImageNodes?: CanvasNode[];
    connectedInputImageNodes?: CanvasNode[];
    previewImageUrls?: string[];
}): boolean {
    if (!isGlobalOssUploadEnabled()) return false;
    const st = options.nodeSettings || {};
    if (st[OSS_URL_ONLY_MODE_KEY] || st._globalOssUrlOnly) return true;
    const mjRemotes = st[PREVIEW_MJ_OSS_REMOTE_URLS_KEY];
    if (Array.isArray(mjRemotes) && mjRemotes.some((r) => isOssPublicHttpUrl(String(r || '')))) {
        return true;
    }
    for (const n of options.connectedGenImageNodes || []) {
        const gs = (n.settings || {}) as Record<string, unknown>;
        if (gs[OSS_URL_ONLY_MODE_KEY] || gs._globalOssUrlOnly) return true;
        const remote = String(gs[OSS_REMOTE_URL_SETTING_KEY] || '').trim();
        if (isOssPublicHttpUrl(remote)) return true;
    }
    for (const n of options.connectedInputImageNodes || []) {
        if (isInputImageGlobalOssCanvasNode(n) || isGlobalOssUrlOnlyNode(n)) return true;
    }
    const urls = options.previewImageUrls || [];
    if (urls.length > 0 && urls.every((u) => isOssPublicHttpUrl(String(u || '').trim()))) return true;
    return false;
}

/** 宫格拼接完成后的 OSS 预览节点 settings 补丁 */
export function buildPreviewStitchOssNodeSettings(
    remoteUrl: string,
    displayUrl: string,
    extra?: Record<string, unknown>,
): Record<string, unknown> {
    return {
        previewGridRows: 1,
        previewGridCols: 1,
        _isStoryboardMosaic: true,
        _stitchedFullUrl: remoteUrl,
        _stitchedPreviewUrl: displayUrl,
        [OSS_URL_ONLY_MODE_KEY]: true,
        _globalOssUrlOnly: true,
        [OSS_REMOTE_URL_SETTING_KEY]: remoteUrl,
        [OSS_THUMBNAIL_URL_SETTING_KEY]: displayUrl,
        disableThumbnailCreationOnImport: true,
        ...extra,
    };
}

/** 预览节点拼图完成态：拼接全图 content_ref / URL */
export function getPreviewStitchedFullUrl(node: CanvasNode | undefined | null): string | null {
    if (!node || node.type !== 'preview') return null;
    const st = (node.settings || {}) as Record<string, unknown>;
    if (!st._isStoryboardMosaic) return null;
    const url = typeof st._stitchedFullUrl === 'string' ? st._stitchedFullUrl.trim() : '';
    return url || null;
}

/** 预览节点拼图完成态：拼接全图 assetId */
export function getPreviewStitchedContentAssetId(node: CanvasNode | undefined | null): string | undefined {
    if (!node || node.type !== 'preview') return undefined;
    const st = (node.settings || {}) as Record<string, unknown>;
    const fromNode = (node as { _contentAssetId?: string })._contentAssetId;
    const fromSettings = typeof st._contentAssetId === 'string' ? st._contentAssetId.trim() : '';
    return (fromNode && fromNode.trim()) || fromSettings || undefined;
}

/** 画布 input-image：宫格拼接大图 OSS 发送设置 */
export function buildMosaicInputImageOssSettings(
    remoteUrl: string,
    displayUrl: string,
): Record<string, unknown> {
    return {
        mediaType: 'image',
        _mosaicRefFull: remoteUrl,
        _mosaicRefPreview: displayUrl,
        [OSS_URL_ONLY_MODE_KEY]: true,
        [OSS_REMOTE_URL_SETTING_KEY]: remoteUrl,
        [OSS_THUMBNAIL_URL_SETTING_KEY]: displayUrl,
        disableThumbnailCreationOnImport: true,
    };
}

/**
 * PNG 原图直读 settings / content，禁止走 pickInputImageOssOriginalUrl。
 * 后者会再调 getInputImageDisplayUrl，形成无限递归（Maximum call stack size exceeded）。
 */
function pickStoredPngOriginalForDisplay(node: CanvasNode): string {
    const st = node.settings as Record<string, unknown> | undefined;
    const candidates = [
        typeof st?._historySelectedOriginalUrl === 'string'
            ? String(st._historySelectedOriginalUrl).trim()
            : '',
        typeof st?.[OSS_REMOTE_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_REMOTE_URL_SETTING_KEY]).trim()
            : '',
        typeof node.content === 'string' ? node.content.trim() : '',
    ];
    for (const raw of candidates) {
        if (
            raw &&
            urlLooksLikePng(raw) &&
            isOssPublicHttpUrl(raw) &&
            !/\/thumbnails\//i.test(raw)
        ) {
            return raw;
        }
    }
    return '';
}

/** 画布节点展示用 URL（缩略图）；禁止把裸 images/ 原图当展示源 */
export function getInputImageDisplayUrl(node: CanvasNode): string {
    const st = node.settings as Record<string, unknown> | undefined;
    const pngOriginal = pickStoredPngOriginalForDisplay(node);
    if (
        pngOriginal &&
        getMediaHostingProvider(loadMediaHostingOssConfig()) === 'aliyun-oss'
    ) {
        const pngDisplay = buildAliyunPngAlphaDisplayUrl(pngOriginal, 512);
        if (pngDisplay) return pngDisplay;
    }
    const historySelectedThumb =
        typeof st?._historySelectedThumbUrl === 'string'
            ? st._historySelectedThumbUrl.trim()
            : '';
    if (historySelectedThumb && /^https?:\/\//i.test(historySelectedThumb)) {
        return ensureOssCanvasThumbDisplayUrl(historySelectedThumb) || historySelectedThumb;
    }
    const thumb =
        typeof st?.[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? st[OSS_THUMBNAIL_URL_SETTING_KEY].trim()
            : '';
    if (thumb && /^https?:\/\//i.test(thumb)) {
        if (isTauriLocalOriginalImageUrl(thumb)) {
            /* fall through */
        } else {
            return ensureOssCanvasThumbDisplayUrl(thumb) || thumb;
        }
    }
    const canvasPreview =
        typeof st?._canvasDisplayPreviewUrl === 'string' ? st._canvasDisplayPreviewUrl.trim() : '';
    if (canvasPreview && isTauriLocalPreviewDisplayUrl(canvasPreview)) return canvasPreview;
    const c = typeof node.content === 'string' ? node.content.trim() : '';
    if (isTauriLocalOriginalImageUrl(c)) return '';
    if (isTauriLocalPreviewDisplayUrl(c)) return c;
    if (/^https?:\/\//i.test(c) && !isTauriAssetProtocolUrl(c)) {
        const ensured = ensureOssCanvasThumbDisplayUrl(c);
        if (ensured) return ensured;
        // 裸 images/ 原图不可上屏（七牛 ensure 常为空）；有 thumbnails/ 或缩放参才放行
        if (/\/images\//i.test(c) && !/\/thumbnails\//i.test(c) && !hasOssServerThumbProcess(c)) {
            return lookupCanvasCardThumb(c);
        }
        return c;
    }
    if (c.startsWith('blob:')) {
        // 全局 OSS：仅会话内仍登记的 blob；死链让调用方回落 remote/thumbnails HTTPS
        if (isTrustedSessionBlobUrl(c)) return c;
        return lookupCanvasCardThumb(String(st?.[OSS_REMOTE_URL_SETTING_KEY] || st?._assetId || ''));
    }
    if (c.startsWith('data:')) return c;
    const assetHint = [c, st?._assetId, st?._contentAssetId, st?._localCacheAssetId, st?.[OSS_REMOTE_URL_SETTING_KEY]]
        .map(item => String(item || '').trim())
        .find(Boolean) || '';
    const known = lookupCanvasCardThumb(assetHint);
    if (known) return known;
    return c && !isTauriAssetProtocolUrl(c) ? c : '';
}

/**
 * 分镜视表镜头图 / 首尾帧：若误存了 thumbnails/，调用视频 API 前转为 images/ 原图，避免与画布缩略图链路混用。
 */
export function resolveShotMediaUrlForApi(url: string | undefined | null): string {
    const u = String(url || '').trim();
    if (!u) return u;
    if (isOssPublicHttpUrl(u) && /\/thumbnails\//i.test(u)) {
        return ossImagesPathFromUrl(u);
    }
    return u;
}

/** 将 OSS 缩略图路径转为 images/ 原图路径（若已是 images/ 则不变） */
export function ossImagesPathFromUrl(url: string): string {
    const u = String(url || '').trim();
    if (!u) return u;
    if (!/\/thumbnails\//i.test(u)) return u;
    const fromDedup =
        lookupGlobalOssRemoteByDisplayUrl(u) || lookupGlobalOssRemoteByThumbnailStem(u);
    if (
        fromDedup &&
        isOssPublicHttpUrl(fromDedup) &&
        !isOssListCoverObjectUrl(fromDedup)
    ) {
        return normalizeOssPublicHttpUrl(fromDedup) || fromDedup;
    }
    const replaced = u.replace(/\/thumbnails\//i, '/images/');
    // 对象名不同：xxx-list.webp 在 images/ 下不存在，禁止发明 404 假原图
    if (/-list\.(webp|jpe?g|png)(?:$|\?)/i.test(replaced)) return u;
    return replaced;
}

/**
 * 将公网图床 URL 规范为「裸原图」：去掉列表/画布用的服务端缩放参（l_512 / imageView2）。
 * 灯箱、下载、发送到画布、API 原图链路应走此函数；列表封面继续用 ensureHistoryOssListDisplayUrl。
 */
export function toHistoryOssBareOriginalUrl(url: string | undefined | null): string | null {
    const raw = String(url || '').trim();
    if (!raw || !isOssPublicHttpUrl(raw)) return null;
    let normalized = normalizeOssPublicHttpUrl(raw) || raw;
    if (isHistoryBackupFolderOssUrl(normalized)) return null;
    normalized = stripOssImageProcessParams(normalized) || normalized;
    if (/\/thumbnails\//i.test(normalized) || isOssListCoverObjectUrl(normalized)) {
        const resolved = resolveGlobalOssThumbnailToOriginalUrl(normalized);
        if (!resolved) return null;
        normalized = stripOssImageProcessParams(resolved) || resolved;
    }
    if (!isOssMaterialImagesOrVideosUrl(normalized) && !/\/music\//i.test(normalized)) {
        // 仍可能是未带 images/ 路径的自定义域名原图；去掉缩放参后返回
        if (hasOssServerThumbProcess(raw)) return normalized;
        return normalized;
    }
    return normalized;
}

/**
 * 全局 OSS thumbnails/ → images/ 原图（dedup / 素材库索引；对象名不同，禁止仅靠路径替换）。
 */
export function resolveGlobalOssThumbnailToOriginalUrl(
    url: string | undefined | null
): string | null {
    const raw = String(url || '').trim();
    if (!raw || !isOssPublicHttpUrl(raw)) return null;
    const normalized = normalizeOssPublicHttpUrl(raw) || raw;
    // Generation History 备份目录不是全局素材原图；勿当作 images/ 真源返回
    if (isHistoryBackupFolderOssUrl(normalized)) return null;
    const listCoverOnImages =
        /\/images\//i.test(normalized) && /-list\.(webp|jpe?g|png)(?:$|\?)/i.test(normalized);
    if (isOssMaterialImagesOrVideosUrl(normalized) && !listCoverOnImages) {
        // 列表封面常把 images/ 加上 ?x-oss-process=…l_512；灯箱必须剥参才是真原图
        return stripOssImageProcessParams(normalized) || normalized;
    }
    const thumbUrl = /\/thumbnails\//i.test(normalized)
        ? normalized
        : listCoverOnImages
          ? ossThumbnailsPathFromMisplacedImagesUrl(normalized)
          : '';
    if (!thumbUrl) return null;

    const fromDedup = lookupGlobalOssRemoteByDisplayUrl(thumbUrl);
    if (fromDedup && isOssMaterialImagesOrVideosUrl(fromDedup) && !isHistoryBackupFolderOssUrl(fromDedup)) {
        return normalizeOssPublicHttpUrl(fromDedup) || fromDedup;
    }

    const fromBackup = lookupMaterialBackupOssRemoteByDisplayUrl(thumbUrl);
    if (fromBackup && isOssMaterialImagesOrVideosUrl(fromBackup) && !isHistoryBackupFolderOssUrl(fromBackup)) {
        return normalizeOssPublicHttpUrl(fromBackup) || fromBackup;
    }

    const fromStem = lookupGlobalOssRemoteByThumbnailStem(thumbUrl);
    if (fromStem && isOssMaterialImagesOrVideosUrl(fromStem) && !isHistoryBackupFolderOssUrl(fromStem)) {
        return normalizeOssPublicHttpUrl(fromStem) || fromStem;
    }

    const fromHistory = lookupHistoryOssRemoteByThumbnailStem(thumbUrl);
    if (
        fromHistory &&
        isOssMaterialImagesOrVideosUrl(fromHistory) &&
        !isHistoryBackupFolderOssUrl(fromHistory)
    ) {
        return normalizeOssPublicHttpUrl(fromHistory) || fromHistory;
    }

    return null;
}

/**
 * 画布 / Agent 入图：content 用 thumbnails 真链，_ossRemoteUrl 用 images 真原图。
 * 禁止把 thumbnails/xxx-list.webp 路径替换成 images/xxx-list.webp。
 */
export function resolveOssDisplayRemotePair(url: string | undefined | null): {
    display: string;
    remote: string;
} {
    const raw = String(url || '').trim();
    if (!raw || !isOssPublicHttpUrl(raw)) return { display: '', remote: '' };
    const normalized = normalizeOssPublicHttpUrl(raw) || raw;
    const listCoverOnImages =
        /\/images\//i.test(normalized) && /-list\.(webp|jpe?g|png)(?:$|\?)/i.test(normalized);
    const thumbHint = /\/thumbnails\//i.test(normalized)
        ? normalized
        : listCoverOnImages
          ? ossThumbnailsPathFromMisplacedImagesUrl(normalized)
          : lookupGlobalOssDisplayByRemoteUrl(normalized) || '';

    let remote = '';
    if (isOssBareOriginalImageUrl(normalized)) {
        remote = normalized;
    } else if (thumbHint) {
        remote = resolveGlobalOssThumbnailToOriginalUrl(thumbHint) || '';
    }
    if (remote && isOssListCoverObjectUrl(remote)) remote = '';

    const display =
        thumbHint ||
        (remote ? lookupGlobalOssDisplayByRemoteUrl(remote) || '' : '') ||
        (remote ? ensureOssCanvasThumbDisplayUrl(remote) : '') ||
        (/\/thumbnails\//i.test(normalized) ? normalized : '');

    return {
        display: display || remote || (/\/thumbnails\//i.test(normalized) ? normalized : ''),
        remote,
    };
}

/**
 * 历史 / 灯箱取 OSS 链：字段均可缺省。
 * 调用方常只有 url/_ossRemoteUrl 等子集，不必凑齐完整 HistoryItem。
 */
export type HistoryOssUrlSource = Partial<
    Pick<
        HistoryItem,
        | 'id'
        | 'type'
        | 'url'
        | 'originalUrl'
        | 'thumbnailUrl'
        | 'videoPosterUrl'
        | 'audioUrl'
        | '_assetId'
        | 'ossUploaded'
        | '_globalOssUrlOnly'
        | '_ossRemoteUrl'
        | '_ossThumbnailUrl'
        | 'mjImages'
        | 'mjThumbnails'
        | 'selectedMjImageIndex'
    >
>;

/** 多图历史：当前选中分图索引（0-based） */
export function pickHistoryMjSlotIndex(
    item: Pick<HistoryItem, 'selectedMjImageIndex'>
): number {
    return Math.max(0, Number(item.selectedMjImageIndex ?? 0));
}

/** 多图历史：指定分图列表缩略图 URL */
export function pickHistoryMjSlotThumbUrl(
    item: Pick<
        HistoryItem,
        | 'mjImages'
        | 'mjThumbnails'
        | 'thumbnailUrl'
        | '_ossThumbnailUrl'
        | 'url'
        | '_ossRemoteUrl'
        | 'originalUrl'
        | 'selectedMjImageIndex'
    >,
    index?: number
): string | null {
    const idx = index ?? pickHistoryMjSlotIndex(item);
    const fromMjThumbs = item.mjThumbnails?.[idx];
    if (fromMjThumbs && isLikelyImageDisplayUrl(fromMjThumbs)) {
        return normalizeOssPublicHttpUrl(fromMjThumbs) || fromMjThumbs;
    }
    const mj = item.mjImages?.[idx];
    if (mj && isOssPublicHttpUrl(mj) && /\/thumbnails\//i.test(mj)) {
        return normalizeOssPublicHttpUrl(mj) || mj;
    }
    if (idx === 0) {
        const main = pickHistoryOssThumbUrl(item);
        if (main) return main;
    }
    return mj && isLikelyImageDisplayUrl(mj) ? normalizeOssPublicHttpUrl(mj) || mj : null;
}

function isHistoryMjListThumbUrl(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    if (!u) return false;
    if (/\/thumbnails\//i.test(u) || /-list\.webp(?:$|\?)/i.test(u)) return true;
    if (isTauriLocalPreviewDisplayUrl(u)) return true;
    return false;
}

function finalizeHistoryMjSlotOriginal(url: string | undefined | null): string | null {
    const raw = String(url || '').trim();
    if (!raw || isHistoryMjListThumbUrl(raw)) return null;
    if (isOssPublicHttpUrl(raw)) {
        // crop 分图保留 process；resize/list 封面剥参
        if (/x-oss-process=image\/crop/i.test(raw)) {
            return normalizeOssPublicHttpUrl(raw) || raw;
        }
        const bare = toHistoryOssBareOriginalUrl(raw) || resolveGlobalOssThumbnailToOriginalUrl(raw);
        if (!bare || isHistoryMjListThumbUrl(bare)) return null;
        return normalizeOssPublicHttpUrl(bare) || bare;
    }
    return raw;
}

/** 多图历史：指定分图原图 URL（images/ 或本地 blob）；绝不返回 thumbnails/-list.webp */
export function pickHistoryMjSlotOriginalUrl(
    item: Pick<
        HistoryItem,
        | 'mjImages'
        | 'mjThumbnails'
        | 'url'
        | '_ossRemoteUrl'
        | 'originalUrl'
        | 'selectedMjImageIndex'
    >,
    index?: number
): string | null {
    const idx = index ?? pickHistoryMjSlotIndex(item);
    const mj = item.mjImages?.[idx];
    const thumb = item.mjThumbnails?.[idx];

    // 1) mjImages 槽位已是（或可升级为）images/ 原图
    if (mj) {
        const fromMj = finalizeHistoryMjSlotOriginal(mj);
        if (fromMj) return fromMj;
        // mjImages 误存缩略图：dedup 升级
        if (isOssPublicHttpUrl(mj) && isHistoryMjListThumbUrl(mj)) {
            const resolved = resolveGlobalOssThumbnailToOriginalUrl(mj);
            const ok = finalizeHistoryMjSlotOriginal(resolved);
            if (ok) return ok;
        }
    }

    // 2) 列表缩略图 → images/（历史污染时 mjImages 可能是本地 preview_-list）
    if (thumb) {
        const fromThumb = finalizeHistoryMjSlotOriginal(thumb);
        if (fromThumb) return fromThumb;
        if (isOssPublicHttpUrl(thumb)) {
            const resolved = resolveGlobalOssThumbnailToOriginalUrl(thumb);
            const ok = finalizeHistoryMjSlotOriginal(resolved);
            if (ok) return ok;
        }
    }

    // 3) 本地模式：blob/data 或非列表预览的本地路径
    if (mj) {
        const normalized = String(mj).trim();
        if (
            !isHistoryMjListThumbUrl(normalized) &&
            (normalized.startsWith('blob:') ||
                normalized.startsWith('data:') ||
                (!isOssPublicHttpUrl(normalized) && normalized.length > 0))
        ) {
            return normalized;
        }
    }

    if (idx === 0) {
        const main = pickHistoryOssOriginalUrl(item);
        return finalizeHistoryMjSlotOriginal(main) || main;
    }
    return null;
}

/**
 * 历史项已经转存到当前图床 videos/ 时，后来的完成回写不能再用厂商临时链盖掉播放地址。
 */
export function keepStoredVideoHistoryUrl(
    item: { url?: string; _ossRemoteUrl?: string },
    incomingUrl: string,
): string {
    const stored =
        normalizeOssPublicHttpUrl(String(item._ossRemoteUrl || '').trim()) ||
        String(item._ossRemoteUrl || '').trim();
    if (
        stored &&
        isOssPublicHttpUrl(stored) &&
        /\/videos\//i.test(stored) &&
        !isOssVideoFrameProcessUrl(stored)
    ) {
        const current = String(item.url || '').trim();
        if (current && isOssPublicHttpUrl(current) && /\/videos\//i.test(current)) return current;
        return stored;
    }
    const incoming = String(incomingUrl || '').trim();
    return incoming || String(item.url || '');
}

/**
 * 图床原片还没落上时，灯箱仍可播放厂商临时 HTTPS。
 * 可灵回链常在 kechuangai 域名上，没有 .mp4，也不在 /videos/ 下。
 */
export function pickVendorVideoPlaybackUrl(
    ...candidates: Array<string | null | undefined>
): string {
    for (const raw of candidates) {
        const s = String(raw || '').trim();
        if (!/^https?:\/\//i.test(s)) continue;
        if (isOssVideoFrameProcessUrl(s)) continue;
        if (/\/thumbnails\//i.test(s) || isOssListCoverObjectUrl(s)) continue;
        if (isLikelyImageDisplayUrl(s) && !isLikelyVideoDisplayUrl(s)) continue;
        return s;
    }
    return '';
}

/** 生成历史 / 灯箱：云端 OSS 原图或视频直链（与本地缓存路径分离） */
export function resolveHistoryLightboxOssOriginalUrl(
    item: HistoryOssUrlSource
): string | null {
    if ((item as HistoryItem).mjImages && (item as HistoryItem).mjImages!.length > 1) {
        const slot = pickHistoryMjSlotOriginalUrl(item as HistoryItem);
        if (slot) return slot;
    }

    if (item.type === 'video') {
        for (const u of [item._ossRemoteUrl, item.originalUrl, item.url]) {
            if (!u || !isOssPublicHttpUrl(u)) continue;
            if (item._globalOssUrlOnly && isHistoryBackupFolderOssUrl(u)) continue;
            const normalized = normalizeOssPublicHttpUrl(u) || u;
            if (/\/videos\//i.test(normalized)) return normalized;
        }
    }
    if (item.type === 'audio') {
        for (const u of [item._ossRemoteUrl, item.originalUrl, item.url, item.audioUrl]) {
            if (!u || !isOssPublicHttpUrl(u)) continue;
            if (item._globalOssUrlOnly && isHistoryBackupFolderOssUrl(u)) continue;
            return normalizeOssPublicHttpUrl(u) || u;
        }
    }

    const fromPick = pickHistoryOssOriginalUrl(item);
    if (fromPick) return fromPick;

    for (const u of [
        item._ossRemoteUrl,
        item.originalUrl,
        item.url,
        item._ossThumbnailUrl,
        item.thumbnailUrl,
    ]) {
        if (item._globalOssUrlOnly && u && isHistoryBackupFolderOssUrl(u)) continue;
        const resolved = resolveGlobalOssThumbnailToOriginalUrl(u);
        if (resolved) {
            if (item._globalOssUrlOnly && isHistoryBackupFolderOssUrl(resolved)) continue;
            return resolved;
        }
    }
    return null;
}

/** 灯箱应走 OSS 出网原图/原视频，不读本地 assetStore / manifest */
export function isHistoryLightboxOssOnlyMode(
    item: Pick<
        HistoryItem,
        | 'id'
        | 'type'
        | '_assetId'
        | 'ossUploaded'
        | '_globalOssUrlOnly'
        | 'url'
        | 'thumbnailUrl'
        | '_ossThumbnailUrl'
        | '_ossRemoteUrl'
        | 'originalUrl'
    >
): boolean {
    if (item._globalOssUrlOnly) return true;
    if (!item.ossUploaded && !isGlobalOssUploadEnabled()) return false;
    return isHistoryItemCloudStored(item);
}

/**
 * 分镜镜头参考图展示 URL 回退（无 image_thumb_urls 时）。
 * OSS images/ 与 thumbnails/ 对象名不同，不能路径替换；仅规范化已有 thumbnails/，images/ 原样展示避免 404。
 */
export function resolveShotMediaDisplayUrl(url: string | undefined | null): string {
    const u = String(url || '').trim();
    if (!u) return u;
    if (!isGlobalOssUploadEnabled()) return u;
    if (!isOssPublicHttpUrl(u)) return u;
    if (/\/thumbnails\//i.test(u)) return normalizeOssPublicHttpUrl(u) || u;
    if (/\/images\//i.test(u)) return normalizeOssPublicHttpUrl(u) || u;
    return u;
}

function pickOssGenVideoPlaybackUrl(url: string | undefined | null): string | null {
    const raw = String(url || '').trim();
    if (!raw || !isOssPublicHttpUrl(raw)) return null;
    const normalized = normalizeOssPublicHttpUrl(raw) || raw;
    // 软截帧（?vframe / video/snapshot）路径含 /videos/*.mp4，绝不能当 <video src>
    if (isOssVideoFrameProcessUrl(normalized) || isLikelyImageDisplayUrl(normalized)) {
        return null;
    }
    if (isLikelyVideoDisplayUrl(normalized)) {
        return normalized;
    }
    // 裸 /videos/ 且非截帧：仍可作播放源（扩展名缺失的兼容）
    if (/\/videos\//i.test(normalized) && !isOssVideoFrameProcessUrl(normalized)) {
        return normalized;
    }
    const fromDedup = lookupGlobalOssRemoteByDisplayUrl(normalized);
    if (fromDedup) {
        const fromPair = pickOssGenVideoPlaybackUrl(fromDedup);
        if (fromPair) return fromPair;
    }
    const fromThumb = resolveGlobalOssThumbnailToOriginalUrl(raw);
    if (fromThumb) {
        const fromPair = pickOssGenVideoPlaybackUrl(fromThumb);
        if (fromPair) return fromPair;
    }
    return null;
}

/**
 * 紧凑视频节点播放：仅返回可播放的 OSS videos/ 或 mp4 等直链，避免误用 thumbnails/ 封面。
 */
export function getGenNodeOssVideoPlaybackUrl(
    sourceNode: CanvasNode | undefined | null,
    imageIndex?: number
): string | null {
    if (!sourceNode || sourceNode.type !== 'gen-video') return null;

    const st = (sourceNode.settings || {}) as Record<string, unknown>;
    const idx = Math.max(0, imageIndex ?? Number(st.selectedMjImageIndex ?? 0));
    const genImages =
        (st.generatedImages as Array<{ fullUrl?: string; thumbUrl?: string; url?: string }> | undefined) ||
        [];

    // 优先标量播放链，避免 thumbUrl 软截帧（/videos/*.mp4?vframe）抢占播放源
    for (const key of [OSS_REMOTE_URL_SETTING_KEY, 'previewOssRemoteUrl'] as const) {
        const v = pickOssGenVideoPlaybackUrl(
            typeof st[key] === 'string' ? String(st[key]).trim() : ''
        );
        if (v) return v;
    }

    if (genImages.length > 0) {
        const item = genImages[Math.min(idx, genImages.length - 1)];
        for (const u of [item?.fullUrl, item?.url]) {
            const v = pickOssGenVideoPlaybackUrl(u);
            if (v) return v;
        }
        // thumbUrl 仅在确认为可播视频时采用（已在 pick 内拒绝 vframe/图片）
        const fromItemThumb = pickOssGenVideoPlaybackUrl(item?.thumbUrl);
        if (fromItemThumb) return fromItemThumb;
    }

    const thumbSetting =
        typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
            : '';
    const fromThumbSetting = pickOssGenVideoPlaybackUrl(thumbSetting);
    if (fromThumbSetting) return fromThumbSetting;

    const content = String(sourceNode.content || '').trim();
    const fromContent = pickOssGenVideoPlaybackUrl(content);
    if (fromContent) return fromContent;

    return null;
}

function acceptGenSlotOssOriginal(raw: string | undefined | null): string | null {
    const u = String(raw || '').trim();
    if (!u || !isOssPublicHttpUrl(u) || isHistoryBackupFolderOssUrl(u)) return null;
    if (/\/thumbnails\//i.test(u)) return resolveGlobalOssThumbnailToOriginalUrl(u);
    if (!isOssMaterialImagesOrVideosUrl(u)) return null;
    return normalizeOssPublicHttpUrl(u) || u;
}

/** 显式槽位：只读这一格的 fullUrl / thumb，不借用节点 content 或标量 _ossRemoteUrl。 */
function ossOriginalAtExplicitGenSlot(
    st: Record<string, unknown>,
    imageIndex: number,
): string | null {
    const idx = Math.max(0, Math.floor(imageIndex));
    const genImages =
        (st.generatedImages as Array<{ fullUrl?: string; thumbUrl?: string; url?: string }> | undefined) ||
        [];
    const item = genImages[idx];
    if (!item) return null;
    for (const raw of [item.fullUrl, item.url, item.thumbUrl]) {
        const hit = acceptGenSlotOssOriginal(raw);
        if (hit) return hit;
    }
    return null;
}

/**
 * 绘画/视频节点在全局 OSS 下的原图 HTTPS（images/ 或 videos/），供右键「发送到画布」等使用。
 */
export function getGenNodeOssOriginalUrl(
    sourceNode: CanvasNode | undefined | null,
    imageIndex?: number
): string | null {
    if (!sourceNode) return null;
    if (sourceNode.type === 'gen-video') {
        return getGenNodeOssVideoPlaybackUrl(sourceNode, imageIndex);
    }
    if (sourceNode.type !== 'gen-image') return null;

    const st = (sourceNode.settings || {}) as Record<string, unknown>;
    const genImages =
        (st.generatedImages as Array<{ fullUrl?: string; thumbUrl?: string; url?: string }> | undefined) ||
        [];
    const generationVersionsForSlot = Array.isArray(st.generationVersions)
        ? (st.generationVersions as unknown[])
        : [];
    if (typeof imageIndex === 'number' && Number.isFinite(imageIndex)) {
        const slotted = ossOriginalAtExplicitGenSlot(st, imageIndex);
        if (slotted) return slotted;
        const multi = genImages.length > 1 || generationVersionsForSlot.length > 1;
        const selected = Math.max(0, Number(st.selectedMjImageIndex ?? st.activeGenerationVersionIndex ?? 0));
        // 其它格子没有自己的原图时，禁止回落到当前主图，否则拼图每一格都是同一张。
        if (multi && Math.floor(imageIndex) !== selected) return null;
    }
    const idx = Math.max(0, imageIndex ?? Number(st.selectedMjImageIndex ?? 0));

    // 多结果：先按当前主图缩略图精确配对 images/，禁止直接回落节点标量 _ossRemoteUrl（常为最新一张）
    const displayThumbCandidates = [
        typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
            : '',
        String(sourceNode.content || '').trim(),
        String(genImages[Math.min(idx, Math.max(genImages.length - 1, 0))]?.thumbUrl || '').trim(),
        typeof sourceNode.thumbnailUrl === 'string' ? sourceNode.thumbnailUrl.trim() : '',
    ].filter((u, i, all) => !!u && all.indexOf(u) === i);

    const generationVersions = Array.isArray(st.generationVersions)
        ? (st.generationVersions as Array<Record<string, unknown>>)
        : [];
    const multiResult = generationVersions.length > 1;

    for (const display of displayThumbCandidates) {
        if (!isOssPublicHttpUrl(display) || !/\/thumbnails\//i.test(display)) continue;
        const exactMapped = lookupGlobalOssRemoteByDisplayUrl(display);
        if (
            exactMapped &&
            isOssPublicHttpUrl(exactMapped) &&
            !/\/thumbnails\//i.test(exactMapped) &&
            !isHistoryBackupFolderOssUrl(exactMapped)
        ) {
            return normalizeOssPublicHttpUrl(exactMapped) || exactMapped;
        }
    }

    if (generationVersions.length > 0) {
        const activeIdx = Math.max(
            0,
            Math.min(
                Number(st.activeGenerationVersionIndex ?? 0),
                generationVersions.length - 1,
            ),
        );
        const matchByDisplay = (ver: Record<string, unknown>): boolean => {
            const thumbs = [
                String(ver.ossThumbnailUrl || '').trim(),
                String(ver.thumbnailUrl || '').trim(),
                String(ver.content || '').trim(),
            ].filter(Boolean);
            return displayThumbCandidates.some((d) => {
                if (thumbs.includes(d)) return true;
                if (!isOssPublicHttpUrl(d)) return false;
                const dNorm = normalizeOssPublicHttpUrl(d) || d;
                return thumbs.some((t) => {
                    if (!isOssPublicHttpUrl(t)) return false;
                    return (normalizeOssPublicHttpUrl(t) || t) === dNorm;
                });
            });
        };
        // 多结果：仅接受「当前主图缩略图」精确命中的条目；禁止回落 activeIdx（常为最新一轮）
        const matched =
            generationVersions.find(matchByDisplay) ||
            (!multiResult ? generationVersions[activeIdx] : null);
        if (matched) {
            for (const raw of [
                String(matched.ossRemoteUrl || '').trim(),
                String(matched.originalUrl || '').trim(),
            ]) {
                if (
                    raw &&
                    isOssPublicHttpUrl(raw) &&
                    !/\/thumbnails\//i.test(raw) &&
                    !isHistoryBackupFolderOssUrl(raw)
                ) {
                    return normalizeOssPublicHttpUrl(raw) || raw;
                }
            }
        }
        // 多结果且主图缩略图未能配对到条目：禁止再读标量最新 remote
        if (multiResult && displayThumbCandidates.some((d) => /\/thumbnails\//i.test(d))) {
            return null;
        }
    }

    if (genImages.length > 0) {
        const item = genImages[Math.min(idx, genImages.length - 1)];
        const full = String(item?.fullUrl || item?.url || '').trim();
        if (full && isOssPublicHttpUrl(full)) {
            // 多结果：禁止对 thumbnails/ 走模糊 stem，仅接受已是 images/ 或精确 dedup
            if (/\/thumbnails\//i.test(full)) {
                const exact = lookupGlobalOssRemoteByDisplayUrl(full);
                if (
                    exact &&
                    isOssPublicHttpUrl(exact) &&
                    !/\/thumbnails\//i.test(exact) &&
                    !isHistoryBackupFolderOssUrl(exact)
                ) {
                    return normalizeOssPublicHttpUrl(exact) || exact;
                }
                if (!multiResult) {
                    const resolved = resolveGlobalOssThumbnailToOriginalUrl(full);
                    if (resolved) return resolved;
                }
            } else if (isOssMaterialImagesOrVideosUrl(full)) {
                return normalizeOssPublicHttpUrl(full) || full;
            }
        }
        const thumb = String(item?.thumbUrl || '').trim();
        if (thumb && isOssPublicHttpUrl(thumb)) {
            const exact = lookupGlobalOssRemoteByDisplayUrl(thumb);
            if (
                exact &&
                isOssPublicHttpUrl(exact) &&
                !/\/thumbnails\//i.test(exact) &&
                !isHistoryBackupFolderOssUrl(exact)
            ) {
                return normalizeOssPublicHttpUrl(exact) || exact;
            }
            if (!multiResult) {
                const fromThumb = resolveGlobalOssThumbnailToOriginalUrl(thumb);
                if (fromThumb) return fromThumb;
            }
        }
    }

    const remote =
        typeof st[OSS_REMOTE_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_REMOTE_URL_SETTING_KEY]).trim()
            : '';
    const settingsThumb =
        typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
            : '';
    // 标量 remote 仅在与当前主图缩略图对齐时可用，避免多结果残留「最新一张」
    const scalarAligned =
        !multiResult ||
        !displayThumbCandidates.length ||
        (settingsThumb && displayThumbCandidates.includes(settingsThumb));
    if (remote && isOssPublicHttpUrl(remote) && scalarAligned) {
        const resolved =
            resolveGlobalOssThumbnailToOriginalUrl(remote) ||
            (isOssMaterialImagesOrVideosUrl(remote)
                ? normalizeOssPublicHttpUrl(remote) || remote
                : null);
        if (resolved) return resolved;
    }

    if (Boolean(st[OSS_URL_ONLY_MODE_KEY])) {
        const content = String(sourceNode.content || '').trim();
        if (content && isOssPublicHttpUrl(content)) {
            const exact = lookupGlobalOssRemoteByDisplayUrl(content);
            if (exact && isOssMaterialImagesOrVideosUrl(exact) && !isHistoryBackupFolderOssUrl(exact)) {
                return normalizeOssPublicHttpUrl(exact) || exact;
            }
            if (!multiResult) {
                const fromContent = resolveGlobalOssThumbnailToOriginalUrl(content);
                if (fromContent) return fromContent;
            }
            if (isOssMaterialImagesOrVideosUrl(content)) {
                return normalizeOssPublicHttpUrl(content) || content;
            }
        }
    }

    return null;
}

/** 全局 OSS 绘画节点：画布展示用缩略图 URL */
export function getGenNodeOssDisplayUrl(
    sourceNode: CanvasNode | undefined | null,
    imageIndex?: number
): string | null {
    if (!sourceNode || (sourceNode.type !== 'gen-image' && sourceNode.type !== 'gen-video')) {
        return null;
    }
    const st = (sourceNode.settings || {}) as Record<string, unknown>;
    const idx = Math.max(0, imageIndex ?? Number(st.selectedMjImageIndex ?? 0));
    const isVideo = sourceNode.type === 'gen-video';
    const genImages =
        (st.generatedImages as Array<{ fullUrl?: string; thumbUrl?: string }> | undefined) || [];
    if (genImages.length > 0) {
        const item = genImages[Math.min(idx, genImages.length - 1)];
        const thumb = String(item?.thumbUrl || '').trim();
        if (thumb && isOssPublicHttpUrl(thumb)) {
            if (isVideo) {
                const poster = pickOssVideoImagePosterUrl(thumb);
                if (poster) return poster;
            } else {
                // thumbUrl 可能误挂 images/：补服务端缩放；真 thumbnails/ 原样
                const ensured = ensureOssCanvasThumbDisplayUrl(thumb);
                if (ensured && (!/\/images\//i.test(ensured) || hasOssServerThumbProcess(ensured) || /\/thumbnails\//i.test(ensured))) {
                    return ensured;
                }
            }
        }
    }
    const thumbSetting =
        typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
            : '';
    if (thumbSetting && isOssPublicHttpUrl(thumbSetting)) {
        if (isVideo) {
            const poster = pickOssVideoImagePosterUrl(thumbSetting);
            if (poster) return poster;
        } else {
            const ensured = ensureOssCanvasThumbDisplayUrl(thumbSetting);
            if (ensured) return ensured;
        }
    }
    const rootPoster =
        typeof (sourceNode as { videoPosterUrl?: string }).videoPosterUrl === 'string'
            ? String((sourceNode as { videoPosterUrl?: string }).videoPosterUrl).trim()
            : '';
    const settingsPoster =
        typeof st.videoPosterUrl === 'string' ? String(st.videoPosterUrl).trim() : '';
    if (isVideo) {
        const poster = pickOssVideoImagePosterUrl(rootPoster, settingsPoster);
        if (poster) return poster;
    }
    const content = String(sourceNode.content || '').trim();
    // 绘画节点只允许 thumbnails/ 或服务端 512 缩放链上屏。
    if (content && isOssPublicHttpUrl(content)) {
        if (isVideo) {
            return pickOssVideoImagePosterUrl(content) || null;
        }
        const ensured = ensureOssCanvasThumbDisplayUrl(content);
        if (
            ensured &&
            (/\/thumbnails\//i.test(ensured) ||
                hasOssServerThumbProcess(ensured) ||
                !/\/images\//i.test(ensured))
        ) {
            return ensured;
        }
    }
    // 最后：有原图则合成缩放预览，避免画布空壳
    const remote =
        typeof st[OSS_REMOTE_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_REMOTE_URL_SETTING_KEY]).trim()
            : '';
    if (
        !isVideo &&
        remote &&
        isAppOssPublicHttpUrl(remote) &&
        (/\/images\//i.test(remote) || /\/thumbnails\//i.test(remote))
    ) {
        return ensureOssCanvasThumbDisplayUrl(remote) || null;
    }
    return null;
}

function isOssMaterialImagesOrVideosUrl(url: string): boolean {
    const raw = String(url || '').trim();
    if (!raw) return false;
    // normalize 已加缓存（同一 URL 单帧只 new URL 一次），保留以兼容未 normalize 的调用方
    const u = normalizeOssPublicHttpUrl(raw) || raw;
    if (!u || !isOssPublicHttpUrl(u)) return false;
    if (/\/thumbnails\//i.test(u)) return false;
    if (/-list\.(webp|jpe?g|png)(?:$|\?)/i.test(u)) return false;
    return /\/images\//i.test(u) || /\/videos\//i.test(u);
}

function pushOssOriginalCandidate(seen: Set<string>, out: string[], url: string | undefined | null): void {
    const raw = String(url || '').trim();
    if (!raw) return;
    let u = normalizeOssPublicHttpUrl(raw) || raw;
    // 列表封面常把 images/ 加上 x-oss-process 缩放参；候选必须剥参才是真原图
    u = stripOssImageProcessParams(u) || u;
    if (!u || seen.has(u) || !isOssMaterialImagesOrVideosUrl(u)) return;
    if (hasOssServerThumbProcess(u)) return;
    seen.add(u);
    out.push(u);
}

/**
 * 【性能优化】HISTORY 同步反序列化与索引缓存：
 *  - 多个 GenImageVideoNode / InputImage 会在每次 render 同步调用本文件的多个函数，每个都
 *    走一遍 `localStorage.getItem('qiaodoumayi_history') + JSON.parse`，画布拖动松手时
 *    138+ 节点同时 render → 单帧数百毫秒。
 *  - raw 字符串引用比较：HISTORY 没变就复用上次 parse 结果；变了自动失效。
 *  - 同时构建 id/_assetId Map 索引，把 `findHistoryItemForAssetOrId` 从 O(n) 降到 O(1)。
 */
let cachedHistoryRaw: string | null = null;
let cachedHistoryList: HistoryItem[] = [];
let cachedHistoryByIdIndex: Map<string, HistoryItem> | null = null;

/**
 * App 内存中的生成历史（磁盘冷 key 下 sync localStorage.getItem 恒为 null）。
 * 画布灯箱必须用这份列表才能从「批量素材管理」已有的 images/ 原图反查截断 thumbnails。
 */
let liveHistoryListForOssLookup: HistoryItem[] | null = null;
/** 批量素材管理全量目录 / 磁盘权威扫描，避免 App 关面板冷索引把 images/ 原图丢掉 */
let extraHistoryItemsForOssLookup: HistoryItem[] = [];
let cachedOssHistoryIndexKey = '';
let cachedOssHistoryStemIndex: Map<string, string> | null = null;
let cachedOssHistoryPrefixIndex: Map<string, string> | null = null;
let cachedOssHistoryDisplayIndex: Map<string, string> | null = null;
let cachedOssHistoryLogicalIndex: Map<string, string> | null = null;
let cachedOssHistoryByIdIndex: Map<string, HistoryItem> | null = null;
let authorityHistoryOssIndexPromise: Promise<void> | null = null;
let authorityHistoryOssIndexReady = false;

export function setLiveHistoryListForOssLookup(items: HistoryItem[] | null): void {
    liveHistoryListForOssLookup = items;
    invalidateHistoryOssStemIndexes();
}

/** 把批量素材管理 / 全量历史合进反查索引（不覆盖 App 冷窗口） */
export function mergeExtraHistoryItemsForOssLookup(items: HistoryItem[] | null | undefined): void {
    if (!items?.length) return;
    const byId = new Map(extraHistoryItemsForOssLookup.map((h) => [String(h.id), h]));
    let changed = false;
    for (const item of items) {
        const id = String(item?.id || '').trim();
        if (!id) continue;
        const prev = byId.get(id);
        if (!prev) {
            byId.set(id, item);
            changed = true;
            continue;
        }
        const nextRemote = acceptIndexedHistoryOssOriginal(item._ossRemoteUrl) || prev._ossRemoteUrl;
        if (
            nextRemote !== prev._ossRemoteUrl ||
            item.thumbnailUrl !== prev.thumbnailUrl ||
            item._ossThumbnailUrl !== prev._ossThumbnailUrl
        ) {
            byId.set(id, {
                ...prev,
                ...item,
                _ossRemoteUrl: nextRemote || item._ossRemoteUrl || prev._ossRemoteUrl,
                originalUrl: acceptIndexedHistoryOssOriginal(item.originalUrl) || prev.originalUrl,
            });
            changed = true;
        }
    }
    if (!changed && byId.size === extraHistoryItemsForOssLookup.length) return;
    extraHistoryItemsForOssLookup = [...byId.values()];
    invalidateHistoryOssStemIndexes();
}

function historyItemsForOssLookup(): HistoryItem[] {
    const byId = new Map<string, HistoryItem>();
    const push = (item: HistoryItem | undefined) => {
        const id = String(item?.id || '').trim();
        if (!id || !item) return;
        const prev = byId.get(id);
        if (!prev) {
            byId.set(id, item);
            return;
        }
        byId.set(id, {
            ...prev,
            ...item,
            _ossRemoteUrl:
                acceptIndexedHistoryOssOriginal(item._ossRemoteUrl) ||
                acceptIndexedHistoryOssOriginal(prev._ossRemoteUrl) ||
                item._ossRemoteUrl ||
                prev._ossRemoteUrl,
            originalUrl:
                acceptIndexedHistoryOssOriginal(item.originalUrl) ||
                acceptIndexedHistoryOssOriginal(prev.originalUrl) ||
                item.originalUrl ||
                prev.originalUrl,
            thumbnailUrl: item.thumbnailUrl || prev.thumbnailUrl,
            _ossThumbnailUrl: item._ossThumbnailUrl || prev._ossThumbnailUrl,
        });
    };
    for (const h of extraHistoryItemsForOssLookup) push(h);
    for (const h of liveHistoryListForOssLookup || []) push(h);
    if (byId.size === 0) {
        for (const h of loadHistoryListSync()) push(h);
    }
    return [...byId.values()];
}

function acceptIndexedHistoryOssOriginal(url: string | undefined | null): string {
    const raw = String(url || '').trim();
    if (!raw || !isOssPublicHttpUrl(raw)) return '';
    if (/\/thumbnails\//i.test(raw) || isOssListCoverObjectUrl(raw)) return '';
    const u = stripOssImageProcessParams(normalizeOssPublicHttpUrl(raw) || raw) || raw;
    if (!isOssMaterialImagesOrVideosUrl(u) || hasOssServerThumbProcess(u)) return '';
    if (isHistoryBackupFolderOssUrl(u)) return '';
    return u;
}

function ossDisplayUrlLookupKey(url: string | undefined | null): string {
    const raw = String(url || '').trim();
    if (!raw || !isOssPublicHttpUrl(raw)) return '';
    return (
        stripOssImageProcessParams(normalizeOssPublicHttpUrl(raw) || raw) || raw
    ).split('?')[0];
}

function ossDisplayUrlLookupKeys(url: string | undefined | null): string[] {
    const primary = ossDisplayUrlLookupKey(url);
    if (!primary) return [];
    const keys = new Set<string>([primary]);
    const listMatch = primary.match(/^(.*-list)\.(webp|jpe?g|png)$/i);
    if (listMatch) {
        for (const ext of ['jpg', 'jpeg', 'webp', 'png']) {
            keys.add(`${listMatch[1]}.${ext}`);
        }
    }
    return [...keys];
}

function invalidateHistoryOssStemIndexes(): void {
    cachedOssHistoryIndexKey = '';
    cachedOssHistoryStemIndex = null;
    cachedOssHistoryPrefixIndex = null;
    cachedOssHistoryDisplayIndex = null;
    cachedOssHistoryLogicalIndex = null;
    cachedOssHistoryByIdIndex = null;
}

function historyOssIndexSourceKey(items: HistoryItem[]): string {
    return `${extraHistoryItemsForOssLookup.length}|${liveHistoryListForOssLookup?.length || 0}|${items.length}|${items[0]?.id || ''}|${items[items.length - 1]?.id || ''}`;
}

function ensureHistoryOssStemIndexes(items: HistoryItem[]): {
    exact: Map<string, string>;
    prefix: Map<string, string>;
    display: Map<string, string>;
    logical: Map<string, string>;
} {
    const key = historyOssIndexSourceKey(items);
    if (
        cachedOssHistoryIndexKey === key &&
        cachedOssHistoryStemIndex &&
        cachedOssHistoryPrefixIndex &&
        cachedOssHistoryDisplayIndex &&
        cachedOssHistoryLogicalIndex
    ) {
        return {
            exact: cachedOssHistoryStemIndex,
            prefix: cachedOssHistoryPrefixIndex,
            display: cachedOssHistoryDisplayIndex,
            logical: cachedOssHistoryLogicalIndex,
        };
    }
    const exact = new Map<string, string>();
    const prefix = new Map<string, string>();
    const display = new Map<string, string>();
    const logical = new Map<string, string>();
    const ambiguous = new Set<string>();
    const logicalAmbiguous = new Set<string>();
    const addLogical = (fromUrl: string, original: string) => {
        const logicalKey = extractOssMaterialLogicalNameKey(fromUrl);
        if (!logicalKey) return;
        const existing = logical.get(logicalKey);
        if (existing && existing !== original) logicalAmbiguous.add(logicalKey);
        else if (!existing) logical.set(logicalKey, original);
    };
    const addOriginal = (url: string | undefined | null) => {
        const bare = acceptIndexedHistoryOssOriginal(url);
        if (!bare) return;
        addOssStemToIndexes(extractOssMaterialObjectStem(bare), bare, exact, prefix, ambiguous);
        addLogical(bare, bare);
    };
    const addThumbToOriginal = (thumb: string | undefined | null, original: string) => {
        const t = String(thumb || '').trim();
        if (!t) return;
        for (const keyUrl of ossDisplayUrlLookupKeys(t)) {
            if (!keyUrl || (!/\/thumbnails\//i.test(keyUrl) && !isOssListCoverObjectUrl(keyUrl))) {
                continue;
            }
            if (!display.has(keyUrl)) display.set(keyUrl, original);
            addOssStemToIndexes(extractOssMaterialObjectStem(keyUrl), original, exact, prefix, ambiguous);
            addLogical(keyUrl, original);
        }
    };
    for (const item of items) {
        const originals = [
            acceptIndexedHistoryOssOriginal(item._ossRemoteUrl),
            acceptIndexedHistoryOssOriginal(item.originalUrl),
            acceptIndexedHistoryOssOriginal(item.url),
            ...(Array.isArray(item.mjImages)
                ? item.mjImages.map((u) => acceptIndexedHistoryOssOriginal(u))
                : []),
        ].filter(Boolean);
        const primary = originals[0] || '';
        for (const orig of originals) addOriginal(orig);
        if (primary) {
            addThumbToOriginal(item.thumbnailUrl, primary);
            addThumbToOriginal(item._ossThumbnailUrl, primary);
            addThumbToOriginal(item.url, primary);
            if (Array.isArray(item.mjThumbnails)) {
                for (const thumb of item.mjThumbnails) addThumbToOriginal(thumb, primary);
            }
            if (Array.isArray(item.mjImages)) {
                item.mjImages.forEach((slot, idx) => {
                    const slotOrig = acceptIndexedHistoryOssOriginal(slot);
                    const slotThumb =
                        (Array.isArray(item.mjThumbnails) ? item.mjThumbnails[idx] : '') || '';
                    if (slotOrig && slotThumb) addThumbToOriginal(slotThumb, slotOrig);
                });
            }
        }
    }
    for (const ts of ambiguous) prefix.delete(ts);
    for (const k of logicalAmbiguous) logical.delete(k);
    cachedOssHistoryIndexKey = key;
    cachedOssHistoryStemIndex = exact;
    cachedOssHistoryPrefixIndex = prefix;
    cachedOssHistoryDisplayIndex = display;
    cachedOssHistoryLogicalIndex = logical;
    cachedOssHistoryByIdIndex = null;
    return { exact, prefix, display, logical };
}

function ensureHistoryOssByIdIndex(items: HistoryItem[]): Map<string, HistoryItem> {
    const key = historyOssIndexSourceKey(items);
    if (cachedOssHistoryIndexKey === key && cachedOssHistoryByIdIndex) {
        return cachedOssHistoryByIdIndex;
    }
    ensureHistoryOssStemIndexes(items);
    const map = new Map<string, HistoryItem>();
    for (const h of items) {
        const id = String(h.id || '').trim();
        if (id && !map.has(id)) map.set(id, h);
        const aid = String(h._assetId || '').trim();
        if (aid && !map.has(aid)) map.set(aid, h);
        const mjIds = (h as HistoryItem & { _mjAssetIds?: string[] })._mjAssetIds;
        if (Array.isArray(mjIds)) {
            for (const mid of mjIds) {
                const m = String(mid || '').trim();
                if (m && !map.has(m)) map.set(m, h);
            }
        }
    }
    cachedOssHistoryByIdIndex = map;
    return map;
}

/** 列表封面 thumbnails/xxx-list.jpg → 同一条历史里配对的 images/ 原图（对象名可以不同） */
export function lookupHistoryOssRemoteByThumbnailStem(
    thumbUrl: string | undefined | null,
    historyItems?: HistoryItem[] | null,
): string | null {
    const raw = String(thumbUrl || '').trim();
    if (!raw || !isOssPublicHttpUrl(raw)) return null;
    if (!/\/thumbnails\//i.test(raw) && !isOssListCoverObjectUrl(raw)) return null;
    const items = historyItems || historyItemsForOssLookup();
    if (!items.length) return null;
    const { exact, prefix, display, logical } = ensureHistoryOssStemIndexes(items);
    for (const displayKey of ossDisplayUrlLookupKeys(raw)) {
        const displayHit = display.get(displayKey) || '';
        if (displayHit && isOssMaterialImagesOrVideosUrl(displayHit)) return displayHit;
    }
    const stem = extractOssMaterialObjectStem(raw);
    if (stem && stem.length >= 8) {
        const hit = exact.get(stem) ?? prefix.get(stem) ?? '';
        if (hit && isOssMaterialImagesOrVideosUrl(hit)) return hit;
    }
    const logicalKey = extractOssMaterialLogicalNameKey(raw);
    const logicalHit = logicalKey ? logical.get(logicalKey) || '' : '';
    return logicalHit && isOssMaterialImagesOrVideosUrl(logicalHit) ? logicalHit : null;
}

export async function ensureAuthorityHistoryOssIndex(): Promise<void> {
    if (authorityHistoryOssIndexReady && extraHistoryItemsForOssLookup.length > 0) return;
    if (authorityHistoryOssIndexPromise) {
        await authorityHistoryOssIndexPromise;
        return;
    }
    authorityHistoryOssIndexPromise = (async () => {
        try {
            const { loadAllHistoryPages } = await import('./historyPersistence');
            const page = await loadAllHistoryPages({ pageSize: 500, mediaType: 'image' });
            mergeExtraHistoryItemsForOssLookup(page.items.map((h) => sanitizeHistoryItemOnLoad(h)));
            authorityHistoryOssIndexReady = extraHistoryItemsForOssLookup.length > 0;
        } catch (e) {
            console.warn('[globalOssMaterial] 全量历史 OSS 反查索引失败:', e);
        }
    })();
    try {
        await authorityHistoryOssIndexPromise;
    } finally {
        authorityHistoryOssIndexPromise = null;
    }
}

function ensureHistoryByIdIndex(list: HistoryItem[]): Map<string, HistoryItem> {
    if (cachedHistoryByIdIndex) return cachedHistoryByIdIndex;
    const map = new Map<string, HistoryItem>();
    for (const h of list) {
        const id = String(h.id || '').trim();
        if (id && !map.has(id)) map.set(id, h);
        const aid = String(h._assetId || '').trim();
        if (aid && !map.has(aid)) map.set(aid, h);
        const mjIds = (h as HistoryItem & { _mjAssetIds?: string[] })._mjAssetIds;
        if (Array.isArray(mjIds)) {
            for (const mid of mjIds) {
                const m = String(mid || '').trim();
                if (m && !map.has(m)) map.set(m, h);
            }
        }
    }
    cachedHistoryByIdIndex = map;
    return map;
}

function loadHistoryListSync(): HistoryItem[] {
    try {
        const raw = readLocalStorageCached('qiaodoumayi_history');
        if (!raw) {
            if (cachedHistoryRaw !== null) {
                cachedHistoryRaw = null;
                cachedHistoryList = [];
                cachedHistoryByIdIndex = null;
            }
            return cachedHistoryList;
        }
        if (raw === cachedHistoryRaw) return cachedHistoryList;
        const parsed = JSON.parse(raw) as HistoryItem[];
        cachedHistoryRaw = raw;
        cachedHistoryList = Array.isArray(parsed) ? parsed : [];
        cachedHistoryByIdIndex = null;
        invalidateHistoryOssStemIndexes();
        return cachedHistoryList;
    } catch {
        return cachedHistoryList;
    }
}

function pickHistoryStoredOssOriginalUrl(
    item: HistoryOssUrlSource
): string | null {
    /** 全局 OSS 条目拒绝 Generation History 推演假链；并剥掉列表 l_512 缩放参 */
    const acceptBare = (u: string | null | undefined): string | null => {
        const bare = toHistoryOssBareOriginalUrl(u);
        if (!bare) return null;
        if (!isOssMaterialImagesOrVideosUrl(bare)) return null;
        if (item._globalOssUrlOnly && isHistoryBackupFolderOssUrl(bare)) return null;
        // 仍带缩放参则视为列表封面，不能当原图
        if (hasOssServerThumbProcess(bare)) return null;
        return bare;
    };

    for (const u of [item._ossRemoteUrl, item.originalUrl]) {
        const bare = acceptBare(u);
        if (bare) return bare;
        if (u && item._globalOssUrlOnly && isHistoryBackupFolderOssUrl(u)) continue;
        const repaired = acceptBare(resolveGlobalOssThumbnailToOriginalUrl(u));
        if (repaired) return repaired;
    }
    for (const u of [item._ossThumbnailUrl, item.thumbnailUrl, item.url]) {
        if (!u || !isAppOssPublicHttpUrl(u)) continue;
        if (item._globalOssUrlOnly && isHistoryBackupFolderOssUrl(u)) continue;
        const fromDedup = acceptBare(lookupGlobalOssRemoteByDisplayUrl(u));
        if (fromDedup) return fromDedup;
        // url 常为 images/?x-oss-process=l_512 列表封面：剥参即原图
        const fromUrl = acceptBare(u);
        if (fromUrl) return fromUrl;
        const fromResolve = acceptBare(resolveGlobalOssThumbnailToOriginalUrl(u));
        if (fromResolve) return fromResolve;
    }
    return null;
}

export function findHistoryItemForAssetOrId(assetOrId: string): HistoryItem | null {
    const id = String(assetOrId || '').trim();
    if (!id) return null;
    const extraLive = historyItemsForOssLookup();
    if (extraLive.length) {
        const hit = ensureHistoryOssByIdIndex(extraLive).get(id);
        if (hit) return hit;
    }
    const history = loadHistoryListSync();
    if (!history.length) return null;
    return ensureHistoryByIdIndex(history).get(id) ?? null;
}

/** 画布 input-image：来自生成历史多图拖入时写入的分图索引 */
export const HISTORY_MJ_SLOT_INDEX_SETTING_KEY = '_historyMjSlotIndex';
export const HISTORY_SOURCE_TASK_ID_SETTING_KEY = '_historySourceTaskId';

export function readInputImageHistoryMjSlot(node: CanvasNode): number | undefined {
    const st = node.settings as Record<string, unknown> | undefined;
    const raw = st?.[HISTORY_MJ_SLOT_INDEX_SETTING_KEY];
    if (typeof raw === 'number' && Number.isFinite(raw)) {
        return Math.max(0, Math.floor(raw));
    }
    return undefined;
}

function pickHistoryOssOriginalForLinkedInputImageNode(
    node: CanvasNode,
    hist: HistoryItem
): string | null {
    const slot = readInputImageHistoryMjSlot(node);
    if (slot !== undefined && hist.mjImages && hist.mjImages.length > 1) {
        return pickHistoryMjSlotOriginalUrl(hist, slot);
    }
    return pickHistoryStoredOssOriginalUrl(hist);
}

export function getInputImagePrimaryAssetId(node: CanvasNode): string | undefined {
    const st = node.settings as Record<string, unknown> | undefined;
    const id = String(
        (typeof st?._localCacheAssetId === 'string' && st._localCacheAssetId.trim()) ||
            (typeof st?._assetId === 'string' && st._assetId.trim()) ||
            (typeof st?._contentAssetId === 'string' && st._contentAssetId.trim()) ||
            (typeof (node as { _contentAssetId?: string })._contentAssetId === 'string' &&
                (node as { _contentAssetId?: string })._contentAssetId?.trim()) ||
            node.id
    ).trim();
    return id || undefined;
}

/**
 * settings._ossRemoteUrl 误存为 thumbnails/ 时，dedup / 历史存储 /（非全局 OSS）History 推导 images/
 */
export function repairPollutedInputImageOssRemoteUrl(node: CanvasNode): string | undefined {
    if (node.type !== 'input-image') return undefined;
    const st = node.settings as Record<string, unknown> | undefined;
    const remoteRaw =
        typeof st?.[OSS_REMOTE_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_REMOTE_URL_SETTING_KEY]).trim()
            : '';
    if (!remoteRaw || !isOssPublicHttpUrl(remoteRaw)) return undefined;
    const remote = stripOssImageProcessParams(normalizeOssPublicHttpUrl(remoteRaw) || remoteRaw) || remoteRaw;
    if (isOssMaterialImagesOrVideosUrl(remote) && !hasOssServerThumbProcess(remote)) return remote;
    const thumbRemote = /\/thumbnails\//i.test(remote)
        ? remote
        : ossThumbnailsPathFromMisplacedImagesUrl(remote);
    if (!/\/thumbnails\//i.test(thumbRemote)) return undefined;

    const fromMisplaced = resolveGlobalOssThumbnailToOriginalUrl(thumbRemote);
    if (fromMisplaced && isOssMaterialImagesOrVideosUrl(fromMisplaced)) {
        return normalizeOssPublicHttpUrl(fromMisplaced) || fromMisplaced;
    }

    const fromDisplay = lookupGlobalOssRemoteByDisplayUrl(getInputImageDisplayUrl(node));
    if (fromDisplay && isOssMaterialImagesOrVideosUrl(fromDisplay)) {
        return normalizeOssPublicHttpUrl(fromDisplay) || fromDisplay;
    }

    const thumbSetting =
        typeof st?.[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
            : '';
    if (thumbSetting) {
        const fromThumb = lookupGlobalOssRemoteByDisplayUrl(thumbSetting);
        if (fromThumb && isOssMaterialImagesOrVideosUrl(fromThumb)) {
            return normalizeOssPublicHttpUrl(fromThumb) || fromThumb;
        }
    }

    const assetId = getInputImagePrimaryAssetId(node);
    if (assetId) {
        const hist = findHistoryItemForAssetOrId(assetId);
        if (hist) {
            const stored = pickHistoryOssOriginalForLinkedInputImageNode(node, hist);
            if (stored) return stored;
        }
    }

    const sourceTaskId = String(st?.[HISTORY_SOURCE_TASK_ID_SETTING_KEY] || '').trim();
    if (sourceTaskId) {
        const histByTask = findHistoryItemForAssetOrId(sourceTaskId);
        if (histByTask) {
            const stored = pickHistoryOssOriginalForLinkedInputImageNode(node, histByTask);
            if (stored) return stored;
        }
    }

    // 本地缓存模式禁止「假装已上传」推导 Generation History/images/{assetId}。
    // 否则 MJ 切图右侧 input-image 会对不存在的 CDN 对象发 HEAD/GET → 404。

    return undefined;
}

export function getInputImageOssRemoteUrl(node: CanvasNode): string | undefined {
    const fixed = repairPollutedInputImageOssRemoteUrl(node);
    if (fixed) return fixed;
    const st = node.settings as Record<string, unknown> | undefined;
    const u =
        typeof st?.[OSS_REMOTE_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_REMOTE_URL_SETTING_KEY]).trim()
            : '';
    if (!u || !/^https?:\/\//i.test(u)) return undefined;
    if (/\/thumbnails\//i.test(u) || /-list\.(webp|jpe?g|png)(?:$|\?)/i.test(u)) return undefined;
    return u;
}

/** 工具链原图 OSS 候选 URL（按可信度排序，仅 images/ 或 videos/） */
export function collectInputImageOssOriginalCandidates(node: CanvasNode): string[] {
    if (node.type !== 'input-image') return [];
    const st = node.settings as Record<string, unknown> | undefined;
    const seen = new Set<string>();
    const out: string[] = [];

    const historySelectedOriginal =
        typeof st?._historySelectedOriginalUrl === 'string'
            ? String(st._historySelectedOriginalUrl).trim()
            : '';
    pushOssOriginalCandidate(seen, out, historySelectedOriginal);
    pushOssOriginalCandidate(seen, out, repairPollutedInputImageOssRemoteUrl(node));
    pushOssOriginalCandidate(seen, out, getInputImageOssRemoteUrl(node));

    const matPath =
        typeof st?._materialLibraryPath === 'string' ? String(st._materialLibraryPath).trim() : '';
    if (matPath) {
        pushOssOriginalCandidate(seen, out, getMaterialBackupOssOriginalUrl(matPath));
    }

    const displayUrl = getInputImageDisplayUrl(node);
    pushOssOriginalCandidate(seen, out, lookupGlobalOssRemoteByDisplayUrl(displayUrl));
    pushOssOriginalCandidate(seen, out, resolveGlobalOssThumbnailToOriginalUrl(displayUrl));

    const thumbSetting =
        typeof st?.[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
            : '';
    if (thumbSetting) {
        pushOssOriginalCandidate(seen, out, lookupGlobalOssRemoteByDisplayUrl(thumbSetting));
        pushOssOriginalCandidate(seen, out, resolveGlobalOssThumbnailToOriginalUrl(thumbSetting));
    }

    const content = typeof node.content === 'string' ? node.content.trim() : '';
    if (content && isOssPublicHttpUrl(content)) {
        pushOssOriginalCandidate(seen, out, lookupGlobalOssRemoteByDisplayUrl(content));
        pushOssOriginalCandidate(seen, out, resolveGlobalOssThumbnailToOriginalUrl(content));
    }

    const assetId = getInputImagePrimaryAssetId(node);
    if (assetId) {
        const hist = findHistoryItemForAssetOrId(assetId);
        if (hist) {
            pushOssOriginalCandidate(seen, out, pickHistoryOssOriginalForLinkedInputImageNode(node, hist));
        }
    }

    const stSourceTaskId = String(st?.[HISTORY_SOURCE_TASK_ID_SETTING_KEY] || '').trim();
    if (stSourceTaskId) {
        const histByTask = findHistoryItemForAssetOrId(stSourceTaskId);
        if (histByTask) {
            pushOssOriginalCandidate(
                seen,
                out,
                pickHistoryOssOriginalForLinkedInputImageNode(node, histByTask)
            );
        }
    }

    const histByNodeId = findHistoryItemForAssetOrId(node.id);
    if (histByNodeId) {
        pushOssOriginalCandidate(seen, out, pickHistoryOssOriginalForLinkedInputImageNode(node, histByNodeId));
    }

    // 本地缓存模式禁止按 assetId 推演 Generation History/images/{id}（未上传必 404）。
    // 真实 OSS 原图仅来自上文字段 / 历史项已存 URL。

    return out;
}

export function pickInputImageOssOriginalUrl(node: CanvasNode): string {
    return collectInputImageOssOriginalCandidates(node)[0] || '';
}

export function deriveInputImageOssOriginalUrl(node: CanvasNode): string | undefined {
    return collectInputImageOssOriginalCandidates(node)[0] || undefined;
}

export type PreviewDownloadResolveContext = {
    previewNode?: CanvasNode | null;
    upstreamNodes?: CanvasNode[];
    mediaType?: 'image' | 'video' | 'audio';
    /** 预览多图索引，用于 previewMjOssRemoteUrls / _previewMjAssetIds 对齐 */
    imageIndex?: number;
};

function pickOssRemoteForDownload(remote: string, mediaType: 'image' | 'video' | 'audio'): string {
    const r = normalizeOssPublicHttpUrl(String(remote || '').trim());
    if (!r || !isOssPublicHttpUrl(r)) return '';
    if (mediaType === 'image') return ossImagesPathFromUrl(r);
    return r;
}

function resolveOssRemoteFromNodeSettings(
    settings: Record<string, unknown> | undefined,
    mediaType: 'image' | 'video' | 'audio',
    displayUrl?: string,
    previewMjImages?: string[]
): string {
    if (!settings) return '';
    const mjRemotes = settings[PREVIEW_MJ_OSS_REMOTE_URLS_KEY];
    if (Array.isArray(mjRemotes) && displayUrl && Array.isArray(previewMjImages)) {
        const idx = previewMjImages.findIndex((u) => String(u || '').trim() === String(displayUrl).trim());
        if (idx >= 0) {
            const paired = String(mjRemotes[idx] || '').trim();
            if (paired && isOssPublicHttpUrl(paired)) {
                return pickOssRemoteForDownload(paired, mediaType) || normalizeOssPublicHttpUrl(paired) || paired;
            }
        }
    }
    // 视频下载：优先 videos/ 原链，避免 preview 字段指向封面缩略图（约 20KB WebP）
    if (mediaType === 'video') {
        const remote = String(settings[OSS_REMOTE_URL_SETTING_KEY] || '').trim();
        const fromRemote = pickOssRemoteForDownload(remote, 'video');
        if (fromRemote) return fromRemote;
        const previewOss = String(settings.previewOssRemoteUrl || '').trim();
        if (previewOss && isOssPublicHttpUrl(previewOss) && /\/videos\//i.test(previewOss)) {
            return normalizeOssPublicHttpUrl(previewOss) || previewOss;
        }
        return '';
    }
    const previewOss = String(settings.previewOssRemoteUrl || '').trim();
    if (previewOss && isOssPublicHttpUrl(previewOss)) {
        return pickOssRemoteForDownload(previewOss, mediaType) || normalizeOssPublicHttpUrl(previewOss) || previewOss;
    }
    const remote = String(settings[OSS_REMOTE_URL_SETTING_KEY] || '').trim();
    if (remote && isOssPublicHttpUrl(remote)) {
        return pickOssRemoteForDownload(remote, mediaType) || normalizeOssPublicHttpUrl(remote) || remote;
    }
    return '';
}

/**
 * 预览节点下载：画布展示多为 thumbnails/ 或 blob，下载须用 images/ 原图或上游 _ossRemoteUrl。
 */
export function resolvePreviewDownloadUrl(
    displayUrl: string,
    ctx: PreviewDownloadResolveContext = {}
): string {
    const display = String(displayUrl || '').trim();
    const mediaType = ctx.mediaType ?? 'image';
    const st = (ctx.previewNode?.settings || {}) as Record<string, unknown>;

    // 拼图完成态：下载须用拼接全图，禁止回退上游 gen-image 首图或 previewMjImages 槽位。
    const stitchedFull = getPreviewStitchedFullUrl(ctx.previewNode);
    if (stitchedFull && mediaType === 'image') {
        if (!isCanvasLocalCacheMode() && st._ossUrlOnlyMode) {
            const remote = String(st[OSS_REMOTE_URL_SETTING_KEY] || st._ossRemoteUrl || '').trim();
            if (remote && isOssPublicHttpUrl(remote)) {
                return pickOssRemoteForDownload(remote, mediaType) || normalizeOssPublicHttpUrl(remote) || remote;
            }
        }
        return stitchedFull;
    }

    if (typeof ctx.imageIndex === 'number' && ctx.imageIndex >= 0) {
        const mjRemotes = st[PREVIEW_MJ_OSS_REMOTE_URLS_KEY];
        if (Array.isArray(mjRemotes)) {
            const paired = String(mjRemotes[ctx.imageIndex] || '').trim();
            if (paired && isOssPublicHttpUrl(paired)) {
                return (
                    pickOssRemoteForDownload(paired, mediaType) ||
                    normalizeOssPublicHttpUrl(paired) ||
                    paired
                );
            }
        }
    }

    const fromPreview = resolveOssRemoteFromNodeSettings(
        st,
        mediaType,
        display,
        ctx.previewNode?.previewMjImages as string[] | undefined
    );
    if (fromPreview) return fromPreview;

    for (const up of ctx.upstreamNodes || []) {
        if (up.type === 'gen-image' || up.type === 'gen-video') {
            const gen = getGenNodeOssOriginalUrl(up);
            if (gen) {
                return mediaType === 'image' ? ossImagesPathFromUrl(gen) : gen;
            }
        }
        if (up.type === 'topaz-upscale' || up.type === 'jimeng-super-resolution' || up.type === 'image-wash' || up.type === 'image-upscale' || up.type === 'fal-rembg' || up.type === 'virtual-try-on') {
            const fromUp = resolveOssRemoteFromNodeSettings(
                (up.settings || {}) as Record<string, unknown>,
                mediaType
            );
            if (fromUp) return fromUp;
        }
    }

    if (display && isOssPublicHttpUrl(display) && /\/thumbnails\//i.test(display)) {
        const fromDedup = lookupGlobalOssRemoteByDisplayUrl(display);
        if (fromDedup && isOssMaterialImagesOrVideosUrl(fromDedup)) {
            return normalizeOssPublicHttpUrl(fromDedup) || fromDedup;
        }
    }

    const genImages = (st.generatedImages as Array<{ fullUrl?: string }> | undefined) || [];
    const imageIdx = typeof ctx.imageIndex === 'number' && ctx.imageIndex >= 0 ? ctx.imageIndex : 0;
    const genFull = String(genImages[imageIdx]?.fullUrl || genImages[0]?.fullUrl || '').trim();
    const originalResultUrl = String(st.originalResultUrl || '').trim();
    const remoteFallback = genFull || originalResultUrl;
    if (
        mediaType === 'image' &&
        remoteFallback &&
        /^https?:\/\//i.test(remoteFallback) &&
        (display.startsWith('content_ref:') || display.startsWith('blob:'))
    ) {
        if (isOssPublicHttpUrl(remoteFallback)) {
            return (
                pickOssRemoteForDownload(remoteFallback, mediaType) ||
                normalizeOssPublicHttpUrl(remoteFallback) ||
                remoteFallback
            );
        }
        return remoteFallback;
    }

    return display;
}

/**
 * 任意画布节点下载用原图/原视频 OSS URL（须用 settings._ossRemoteUrl，不能靠 thumbnails→images 换路径：
 * images/ 与 thumbnails/ 对象名不同）。
 */
export function getCanvasNodeOssOriginalUrl(
    node: CanvasNode,
    mediaType: 'image' | 'video' | 'audio' = 'image'
): string | null {
    if (node.type === 'gen-image' || node.type === 'gen-video') {
        const gen = getGenNodeOssOriginalUrl(node);
        return gen || null;
    }

    const st = (node.settings || {}) as Record<string, unknown>;
    const fromRemote = resolveOssRemoteFromNodeSettings(st, mediaType);
    if (fromRemote) return fromRemote;

    const genImages =
        (st.generatedImages as Array<{ fullUrl?: string; thumbUrl?: string }> | undefined) || [];
    if (genImages.length > 0) {
        const full = String(genImages[0]?.fullUrl || '').trim();
        if (full && isOssPublicHttpUrl(full)) {
            return mediaType === 'image' ? ossImagesPathFromUrl(full) : full;
        }
    }

    if (node.type === 'input-image') {
        const derived = deriveInputImageOssOriginalUrl(node);
        if (derived) return derived;
        const remote = getInputImageOssRemoteUrl(node);
        if (remote) {
            return mediaType === 'image' ? ossImagesPathFromUrl(remote) : remote;
        }
    }

    return null;
}

/** 按节点类型解析下载 URL（预览节点含上游放大/超分） */
export function resolveNodeDownloadUrl(
    node: CanvasNode,
    displayUrl?: string | null,
    options?: {
        upstreamNodes?: CanvasNode[];
        mediaType?: 'image' | 'video' | 'audio';
        imageIndex?: number;
    }
): string {
    const mediaType = options?.mediaType ?? 'image';
    const url = String(
        displayUrl ?? (typeof node.content === 'string' ? node.content : '') ?? ''
    ).trim();

    if (node.type === 'preview') {
        return resolvePreviewDownloadUrl(url, {
            previewNode: node,
            upstreamNodes: options?.upstreamNodes,
            mediaType,
            imageIndex: options?.imageIndex,
        });
    }

    if (node.type === 'input-image' && mediaType === 'image') {
        const st = (node.settings || {}) as Record<string, unknown>;
        const localAssetId = String(
            st._localCacheAssetId || st._contentAssetId || st._assetId || ''
        ).trim();
        if (localAssetId && (url.startsWith('blob:') || url.startsWith('data:'))) {
            return url;
        }
        const committedRemote =
            typeof st.editImageCommittedOssRemote === 'string'
                ? normalizeOssPublicHttpUrl(st.editImageCommittedOssRemote) || st.editImageCommittedOssRemote.trim()
                : '';
        const committedPreview =
            typeof st.editImageCommittedPreview === 'string' ? st.editImageCommittedPreview.trim() : '';
        if (committedRemote) return committedRemote;
        if (committedPreview) return committedPreview;
        const derived = deriveInputImageOssOriginalUrl(node);
        if (derived) return derived;
    }

    const oss = getCanvasNodeOssOriginalUrl(node, mediaType);
    if (oss) return oss;

    if (node.type === 'gen-image' || node.type === 'gen-video') {
        const historyOss = pickHistoryOssUrlForGenNode(node);
        if (historyOss) return historyOss;
    }

    return url;
}

/** 预览下载：OSS 原图 URL 优先；blob / content_ref 展示则尝试 assetStore / 本地原图 */
export async function resolvePreviewDownloadUrlAsync(
    displayUrl: string,
    ctx: PreviewDownloadResolveContext = {}
): Promise<string> {
    const display = String(displayUrl || '').trim();
    const mediaType = ctx.mediaType ?? 'image';
    const resolved = resolvePreviewDownloadUrl(displayUrl, ctx);
    if (
        mediaType === 'image' &&
        resolved !== display &&
        !resolved.startsWith('blob:') &&
        !resolved.startsWith('content_ref:')
    ) {
        return resolved;
    }

    const previewNode = ctx.previewNode;
    const st = (previewNode?.settings || {}) as Record<string, unknown>;
    const stitchedFull = getPreviewStitchedFullUrl(previewNode);
    const stitchedAssetId = getPreviewStitchedContentAssetId(previewNode);

    const { readPreviewWindowAssetOriginalUrl, readLocalCacheManifestAssetAsUrl } = await import(
        './historyLocalAssetResolve'
    );

    if (stitchedFull && mediaType === 'image') {
        if (isCanvasLocalCacheMode() && stitchedAssetId) {
            try {
                const { localCacheManager } = await import('../hooks/useCacheDirectory');
                const syncHit = localCacheManager.getCachedAssetUrlSync(stitchedAssetId);
                if (syncHit) return syncHit;
                const fromManifest = await readLocalCacheManifestAssetAsUrl(stitchedAssetId);
                if (fromManifest) return fromManifest;
            } catch {
                /* 继续回退 */
            }
        }
        const fromStitched = await readPreviewWindowAssetOriginalUrl(stitchedAssetId, stitchedFull);
        if (fromStitched) return fromStitched;
        if (stitchedFull.startsWith('content_ref:') || stitchedFull.startsWith('blob:') || stitchedFull.startsWith('data:')) {
            return stitchedFull;
        }
    }

    const idx = typeof ctx.imageIndex === 'number' && ctx.imageIndex >= 0 ? ctx.imageIndex : 0;
    const mjAssetIds = (previewNode as { _previewMjAssetIds?: string[] } | undefined)?._previewMjAssetIds;
    const assetId =
        (typeof mjAssetIds?.[idx] === 'string' && mjAssetIds[idx]?.trim()) ||
        (typeof previewNode?._contentAssetId === 'string' && previewNode._contentAssetId.trim()) ||
        (typeof st._contentAssetId === 'string' && String(st._contentAssetId).trim()) ||
        undefined;

    if (display.startsWith('content_ref:')) {
        const fromOriginal = await readPreviewWindowAssetOriginalUrl(assetId, display);
        if (fromOriginal) return fromOriginal;
        try {
            const { contentStore } = await import('./contentStore');
            await contentStore.init();
            const fromRef = await contentStore.get(contentStore.extractId(display));
            if (fromRef) {
                if (assetId) {
                    const fromStore = await readPreviewWindowAssetOriginalUrl(assetId, fromRef);
                    if (fromStore) return fromStore;
                }
                return fromRef;
            }
        } catch {
            /* 继续同步回退 */
        }
        return resolved;
    }

    if (!display.startsWith('blob:')) return resolved;
    if (resolved !== display && !resolved.startsWith('blob:')) return resolved;

    if (mediaType !== 'image') return resolved;

    const fromPreviewOriginal = await readPreviewWindowAssetOriginalUrl(assetId, display);
    if (fromPreviewOriginal) return fromPreviewOriginal;

    const relPath =
        typeof st._compactOriginalRelPath === 'string' ? String(st._compactOriginalRelPath) : undefined;

    const { getFullBlobUrlForDisplayUrl } = await import('./helpers');
    const fullUrl = await getFullBlobUrlForDisplayUrl(displayUrl, assetId ?? null, relPath ?? null);
    return fullUrl || resolved;
}

function findFirstDefaultUpstreamNode(
    targetNodeId: string,
    connections: Array<{ from: string; to: string; inputType?: string }>,
    nodes: CanvasNode[],
): CanvasNode | undefined {
    const incoming = connections.filter(
        (c) => c.to === targetNodeId && (!c.inputType || c.inputType === 'default'),
    );
    if (incoming.length === 0) return undefined;
    return nodes.find((n) => n.id === incoming[0].from);
}

/**
 * 智能超清 / 图像放大等：将 getConnectedInputImages 的展示 URL 解析为原图（本地 assetStore / OSS images/）。
 * 批量绘画右侧 output 图片输入节点、紧凑绘画节点等 content 常为缩略 blob，须按 assetId 取原图。
 */
export async function resolveConnectedInputOriginalUrlAsync(
    targetNodeId: string,
    displayUrl: string,
    connections: Array<{ from: string; to: string; inputType?: string }>,
    nodes: CanvasNode[],
    opts?: { assetId?: string; mediaType?: 'image' | 'video' },
): Promise<string> {
    const display = String(displayUrl || '').trim();
    if (!display) return '';

    const mediaType = opts?.mediaType ?? 'image';
    if (mediaType === 'image' && isOssPublicHttpUrl(display)) {
        const { upgradeOssUrlToOriginalForGenApi } = await import('./genNodeOutputUrl');
        const upgraded = upgradeOssUrlToOriginalForGenApi(display);
        if (upgraded && upgraded !== display) return upgraded;
        if (!/\/thumbnails\//i.test(display)) {
            return normalizeOssPublicHttpUrl(display) || display;
        }
    }

    const upstream = findFirstDefaultUpstreamNode(targetNodeId, connections, nodes);
    if (!upstream) {
        if (display.startsWith('content_ref:')) {
            return resolvePreviewDownloadUrlAsync(display, { mediaType });
        }
        return display;
    }

    const syncResolved = resolveNodeDownloadUrl(upstream, display, { mediaType });
    if (
        syncResolved !== display &&
        !syncResolved.startsWith('blob:') &&
        !syncResolved.startsWith('content_ref:')
    ) {
        return syncResolved;
    }

    if (upstream.type === 'preview') {
        const { getPreviewIncomingNodes } = await import('./canvasNodeThumbUrl');
        const upstreamNodes = getPreviewIncomingNodes(upstream.id, nodes, connections);
        return resolvePreviewDownloadUrlAsync(display, {
            previewNode: upstream,
            upstreamNodes,
            mediaType,
        });
    }

    if (upstream.type === 'gen-image' || upstream.type === 'gen-video') {
        const { resolveGenNodeOriginalUrlForCropExpand } = await import('./genNodeOutputUrl');
        const fromGen = await resolveGenNodeOriginalUrlForCropExpand(upstream, display);
        if (fromGen) return fromGen;
    }

    const st = (upstream.settings || {}) as Record<string, unknown>;
    const assetId =
        String(opts?.assetId || '').trim() ||
        (upstream.type === 'input-image'
            ? String(
                  st._localCacheAssetId || st._contentAssetId || st._assetId || upstream._contentAssetId || '',
              ).trim()
            : '') ||
        (await import('./genNodeOutputUrl')).resolveAssetIdForGenNodeDisplay(upstream, display) ||
        undefined;

    if (assetId && mediaType === 'image') {
        const { readLocalOriginalAssetAsUrl } = await import('./historyLocalAssetResolve');
        const hint =
            typeof st._localOriginalUrlHint === 'string' ? String(st._localOriginalUrlHint).trim() : undefined;
        try {
            const fromDisk = await readLocalOriginalAssetAsUrl(assetId, hint);
            if (fromDisk) return fromDisk;
        } catch {
            /* continue */
        }
    }

    if (display.startsWith('blob:') || display.startsWith('content_ref:') || display.startsWith('data:')) {
        const relPath =
            typeof st._compactOriginalRelPath === 'string' ? String(st._compactOriginalRelPath) : null;
        const { getFullBlobUrlForDisplayUrl } = await import('./helpers');
        const full = await getFullBlobUrlForDisplayUrl(display, assetId ?? null, relPath);
        if (full) return full;
    }

    if (display.startsWith('content_ref:')) {
        try {
            const { contentStore } = await import('./contentStore');
            await contentStore.init();
            const fromRef = await contentStore.get(contentStore.extractId(display));
            if (fromRef) return fromRef;
        } catch {
            /* ignore */
        }
    }

    return syncResolved || display;
}

/** 收集节点上所有 OSS 缩略图 URL（画布展示 / 预加载用） */
/**
 * collectOssThumbUrlsFromNode 的按节点缓存。
 * OSS 视口调度在每次 nodes 变化时会对全部节点调用 2～3 次（签名、分区、预载候选），
 * 内部有正则与 URL normalize。节点对象不可变：settings/content 引用不变、图床配置与
 * 存储模式未切换时结果必然相同，直接复用。
 */
const ossThumbUrlsCache = new WeakMap<
    CanvasNode,
    {
        type: CanvasNode['type'];
        settings: CanvasNode['settings'];
        content: CanvasNode['content'];
        configEpoch: number;
        localCacheMode: boolean;
        result: string[];
    }
>();

export function collectOssThumbUrlsFromNode(node: CanvasNode): string[] {
    const configEpoch = getOssConfigEpoch();
    const localCacheMode = isCanvasLocalCacheMode();
    const cached = ossThumbUrlsCache.get(node);
    if (
        cached &&
        cached.type === node.type &&
        cached.settings === node.settings &&
        cached.content === node.content &&
        cached.configEpoch === configEpoch &&
        cached.localCacheMode === localCacheMode
    ) {
        return cached.result;
    }
    const result = computeOssThumbUrlsFromNode(node);
    ossThumbUrlsCache.set(node, {
        type: node.type,
        settings: node.settings,
        content: node.content,
        configEpoch,
        localCacheMode,
        result,
    });
    return result;
}

function computeOssThumbUrlsFromNode(node: CanvasNode): string[] {
    if (!isGlobalOssUploadEnabled()) return [];
    const out: string[] = [];
    const add = (raw: string | undefined | null) => {
        const u = normalizeOssPublicHttpUrl(String(raw || '').trim()) || String(raw || '').trim();
        if (u && /^https?:\/\//i.test(u)) out.push(u);
    };

    if (node.type === 'input-image') {
        add(getInputImageDisplayUrl(node));
        return [...new Set(out)];
    }

    if (node.type === 'gen-image' || node.type === 'gen-video') {
        const st = (node.settings || {}) as Record<string, unknown>;
        const gen =
            (st.generatedImages as Array<{ thumbUrl?: string; fullUrl?: string; url?: string }> | undefined) ||
            [];
        for (const item of gen) {
            add(item?.thumbUrl);
            const full = String(item?.fullUrl || item?.url || '').trim();
            if (full && isOssPublicHttpUrl(full) && /\/thumbnails\//i.test(full)) add(full);
        }
        add(getGenNodeOssDisplayUrl(node));
        const content = String(node.content || '').trim();
        if (isOssPublicHttpUrl(content)) add(content);
        return [...new Set(out)];
    }

    return [];
}

const inputImageDownstreamUrlCache = new WeakMap<
    CanvasNode,
    {
        settings: CanvasNode['settings'];
        content: CanvasNode['content'];
        localCacheMode: boolean;
        /** 全局 OSS 上传开关会独立于 settings/content 变化，其切换也必须使旧结果失效 */
        ossUploadEnabled: boolean;
        result: string;
    }
>();

/** 存储模式切换 / 换图后清下游 URL 缓存，避免仍返回失效 OSS 直链 */
export function invalidateInputImageDownstreamUrlCache(node?: CanvasNode): void {
    if (node) {
        inputImageDownstreamUrlCache.delete(node);
        return;
    }
    // WeakMap 无法全清；仅支持单节点失效
}

/** 下游连线 / API：改图合成优先，否则原图或视频直链 */
export function resolveInputImageUrlForDownstream(node: CanvasNode): string {
    const localCacheMode = isCanvasLocalCacheMode();
    const ossUploadEnabled = isGlobalOssUploadEnabled();
    const cached = inputImageDownstreamUrlCache.get(node);
    if (
        cached &&
        cached.settings === node.settings &&
        cached.content === node.content &&
        cached.localCacheMode === localCacheMode &&
        cached.ossUploadEnabled === ossUploadEnabled
    ) {
        return cached.result;
    }
    const finish = (result: string): string => {
        inputImageDownstreamUrlCache.set(node, {
            settings: node.settings,
            content: node.content,
            localCacheMode,
            ossUploadEnabled,
            result,
        });
        return result;
    };
    if (node.type === 'input-image') {
        const editUrl = pickInputImageEditCompositeUrlForDownstream(node);
        if (editUrl) return finish(editUrl);
    }

    const st = node.settings as Record<string, unknown> | undefined;
    const hasEditComposite = node.type === 'input-image' && hasInputImageEditComposite(node);
    const localBlob = typeof st?._blobUrl === 'string' ? st._blobUrl.trim() : '';
    const localAssetRef = resolveLocalAssetRefForGenApi(node);

    // 全局 OSS：先透传公网原图，避免残留 local-asset 标记抢走提交地址。
    if (!hasEditComposite && isGlobalOssUploadEnabled() && !localCacheMode) {
        const repairedEarly = repairPollutedInputImageOssRemoteUrl(node);
        if (repairedEarly) return finish(repairedEarly);
        const ossEarly = getInputImageOssRemoteUrl(node);
        if (ossEarly) return finish(normalizeOssPublicHttpUrl(ossEarly) || ossEarly);
    }

    // 本地 object URL 会被预览缓存回收；下游生成必须优先用可从磁盘/assetStore 重读的资产句柄。
    if (!hasEditComposite && localCacheMode && localAssetRef) return finish(localAssetRef);

    // 本地模式：content 上的可信 blob / asset.localhost 优先于可能过期的 settings._blobUrl
    if (!hasEditComposite && localCacheMode) {
        const content = typeof node.content === 'string' ? node.content.trim() : '';
        if (content) {
            if (content.startsWith('blob:') && isTrustedSessionBlobUrl(content)) {
                return finish(content);
            }
            if (isTauriAssetProtocolUrl(content)) {
                return finish(content);
            }
        }
    }

    if (!hasEditComposite && (localBlob.startsWith('blob:') || localBlob.startsWith('data:'))) {
        if (localBlob.startsWith('blob:') && !isTrustedSessionBlobUrl(localBlob)) {
            // 跳过已失效会话 blob，继续走 display / OSS
        } else {
            return finish(localBlob);
        }
    }

    if (localAssetRef) return finish(localAssetRef);

    const repaired = repairPollutedInputImageOssRemoteUrl(node);
    if (repaired) return finish(repaired);
    const oss = getInputImageOssRemoteUrl(node);
    if (oss) return finish(normalizeOssPublicHttpUrl(oss) || oss);
    const display = getInputImageDisplayUrl(node);
    return finish(isOssPublicHttpUrl(display) ? normalizeOssPublicHttpUrl(display) || display : display);
}

/** 工具栏原图轨 / 懒加载 ref：候选链首个 images/ URL，禁止 content thumbnails 兜底 */
export function pickInputImageOriginalLazyRef(node: CanvasNode): string {
    const ossOriginal = pickInputImageOssOriginalUrl(node);
    if (ossOriginal) return ossOriginal;
    const st = node.settings as Record<string, unknown> | undefined;
    const localBlob = typeof st?._blobUrl === 'string' ? st._blobUrl.trim() : '';
    if (localBlob.startsWith('data:') || (localBlob.startsWith('blob:') && isTrustedSessionBlobUrl(localBlob))) {
        return localBlob;
    }
    const raw = typeof node.content === 'string' ? node.content.trim() : '';
    if (!raw) return '';
    if (isOssPublicHttpUrl(raw) && /\/thumbnails\//i.test(raw)) return '';
    if (raw.startsWith('data:') || (raw.startsWith('blob:') && isTrustedSessionBlobUrl(raw))) return raw;
    if (raw.startsWith('blob:')) return '';
    return raw;
}

async function resolveOssOriginalToDisplayBlobUrl(
    url: string,
    assetIdHint?: string
): Promise<string | null> {
    const normalized = normalizeOssPublicHttpUrl(url) || url;
    if (!isOssMaterialImagesOrVideosUrl(normalized)) return null;
    const { resolveOssPublicUrlForDisplay } = await import('./ossUrlLocalCache');
    return resolveOssPublicUrlForDisplay(normalized, {
        assetId: assetIdHint,
        skipPersist: true,
        downloadTimeoutMs: 120000,
        forceNetwork: true,
    });
}

export async function resolveInputImageNodeContentForCrop(node: CanvasNode): Promise<string> {
    const assetId = getInputImagePrimaryAssetId(node);
    const candidates = collectInputImageOssOriginalCandidates(node);
    const ossUrlOnly = isGlobalOssUrlOnlyNode(node);
    const localCacheMode = isCanvasLocalCacheMode() && !ossUrlOnly;

    const resolveLocalOriginalForCrop = async (): Promise<string> => {
        const st = node.settings as Record<string, unknown> | undefined;
        const remoteHint = candidates[0] || getInputImageOssRemoteUrl(node);
        const compactPath =
            typeof st?._compactOriginalRelPath === 'string' ? String(st._compactOriginalRelPath).trim() : '';
        const idHints = [
            assetId,
            st?._localCacheAssetId,
            st?._contentAssetId,
            st?._assetId,
            (node as { _contentAssetId?: string })._contentAssetId,
        ]
            .map((x) => String(x || '').trim())
            .filter(Boolean);

        if (assetId) {
            const { readLocalOriginalAssetAsUrl, readLocalOriginalAssetBlob, resolveLocalCachedDisplayUrls } =
                await import('./historyLocalAssetResolve');

            try {
                const fromDisk = await readLocalOriginalAssetAsUrl(assetId, remoteHint);
                if (fromDisk && isLocalCanvasDisplayUrl(fromDisk)) return fromDisk;
            } catch {
                /* try next */
            }

            try {
                const cached = await resolveLocalCachedDisplayUrls(assetId);
                if (cached?.originalUrl && isLocalCanvasDisplayUrl(cached.originalUrl)) {
                    return cached.originalUrl;
                }
            } catch {
                /* try next */
            }

            try {
                const blob = await readLocalOriginalAssetBlob(assetId, remoteHint);
                if (blob?.size) return URL.createObjectURL(blob);
            } catch {
                /* try next */
            }
        }

        try {
            const { assetStore } = await import('./assetStore');
            await assetStore.init();
            for (const id of idHints) {
                const fromStore = await assetStore.getAssetUrl(id);
                if (fromStore && isLocalCanvasDisplayUrl(fromStore)) return fromStore;
            }
        } catch {
            /* ignore */
        }

        const lazyRef = pickInputImageOriginalLazyRef(node);
        const displayBlob =
            lazyRef.startsWith('blob:') || lazyRef.startsWith('data:')
                ? lazyRef
                : typeof node.content === 'string' &&
                    (node.content.startsWith('blob:') || node.content.startsWith('data:'))
                  ? node.content.trim()
                  : typeof st?._blobUrl === 'string' && st._blobUrl.startsWith('blob:')
                    ? st._blobUrl.trim()
                    : '';

        if (displayBlob) {
            const { getFullBlobForDisplayUrl, ensureResolvableBlobUrl } = await import('./helpers');
            for (const id of idHints) {
                const fb = await getFullBlobForDisplayUrl(displayBlob, id, compactPath || null);
                if (fb) return URL.createObjectURL(fb);
            }
            const live = await ensureResolvableBlobUrl(
                displayBlob,
                idHints,
                compactPath ? [compactPath] : [],
            );
            if (live) return live;
        }

        return '';
    };

    if (localCacheMode) {
        const fromLocal = await resolveLocalOriginalForCrop();
        if (fromLocal) return fromLocal;
        return '';
    }

    // OSS URL-only / 全局 OSS 展示：拆切/扩图弹窗直接用 HTTPS 原图直链。
    // 禁止先 forceNetwork 下整图——失败或超时会一直停在生产历史脱出的缩略图上。
    if ((ossUrlOnly || isCanvasOssDisplayMode()) && candidates.length > 0) {
        const bare = stripOssImageProcessParams(candidates[0]) || candidates[0];
        if (bare && isOssPublicHttpUrl(bare) && !/\/thumbnails\//i.test(bare)) {
            return bare;
        }
    }

    // 全局 OSS 模式：工具链优先读盘原图，再走 OSS 候选链
    if (assetId) {
        const { readLocalOriginalAssetAsUrl, resolveLocalCachedDisplayUrls } = await import(
            './historyLocalAssetResolve'
        );
        const fromDisk = await readLocalOriginalAssetAsUrl(assetId);
        if (fromDisk) return fromDisk;
        const cached = await resolveLocalCachedDisplayUrls(assetId);
        if (cached?.originalUrl) return cached.originalUrl;
    }

    for (const ossUrl of candidates) {
        const blobUrl = await resolveOssOriginalToDisplayBlobUrl(ossUrl, assetId);
        if (blobUrl) return blobUrl;
    }

    if (candidates.length === 0 && assetId) {
        const { readLocalOriginalAssetBlob } = await import('./historyLocalAssetResolve');
        const blob = await readLocalOriginalAssetBlob(assetId);
        if (blob?.size) return URL.createObjectURL(blob);
    }

    let url = pickInputImageOriginalLazyRef(node);
    const { contentStore } = await import('./contentStore');
    if (url && contentStore.isContentRef(url)) {
        try {
            await contentStore.init();
            const resolved = await contentStore.get(contentStore.extractId(url));
            if (resolved) url = resolved;
        } catch (e) {
            console.warn('[globalOssMaterial] content_ref 解析失败:', e);
        }
    }

    if (assetId) {
        const { readLocalOriginalAssetBlob } = await import('./historyLocalAssetResolve');
        const remoteHint = candidates[0] || getInputImageOssRemoteUrl(node);
        const blob = await readLocalOriginalAssetBlob(assetId, remoteHint);
        if (blob?.size) return URL.createObjectURL(blob);
    }

    if (isOssPublicHttpUrl(url) && /\/thumbnails\//i.test(url)) return '';

    if (url?.startsWith('blob:') && assetId) {
        const { ensureResolvableBlobUrl } = await import('./helpers');
        const live = await ensureResolvableBlobUrl(url, [assetId]);
        if (live) return live;
        return '';
    }

    return url;
}

/** 生成历史裁切：优先 OSS 原图（images/），避免仅用缩略图拆切 */
export function pickHistoryOssOriginalUrl(
    item: HistoryOssUrlSource
): string | null {
    const stored = pickHistoryStoredOssOriginalUrl(item);
    if (stored) return stored;

    // 本地画布模式：禁止按 assetId 推演 Generation History 公网路径（未实际上传会 404）。
    // 仅当历史项已标记 ossUploaded 且 derive 出真实 URL 时才可用（见 deriveHistoryItemOssUrls 门闩）。
    // 全局 OSS URL-only 永不走此分支（实体在 canvas-materials/）。
    if (!isGlobalOssUploadEnabled() && !item._globalOssUrlOnly) {
        const derived = deriveHistoryItemOssUrls(item as HistoryItem);
        if (
            derived.remoteUrl &&
            isOssMaterialImagesOrVideosUrl(derived.remoteUrl) &&
            item.ossUploaded
        ) {
            return normalizeOssPublicHttpUrl(derived.remoteUrl) || derived.remoteUrl;
        }
    }

    for (const u of [item._ossRemoteUrl, item.originalUrl, item.url]) {
        if (!u || !isAppOssPublicHttpUrl(u)) continue;
        // 全局 OSS：跳过 Generation History 假链，避免灯箱/下载 404
        if (item._globalOssUrlOnly && isHistoryBackupFolderOssUrl(u)) continue;
        const bare = toHistoryOssBareOriginalUrl(u);
        if (bare && !/\/thumbnails\//i.test(bare) && !hasOssServerThumbProcess(bare)) {
            return bare;
        }
        const resolved = toHistoryOssBareOriginalUrl(resolveGlobalOssThumbnailToOriginalUrl(u));
        if (resolved) {
            if (item._globalOssUrlOnly && isHistoryBackupFolderOssUrl(resolved)) continue;
            if (!hasOssServerThumbProcess(resolved)) return resolved;
        }
    }
    return null;
}

function normalizeUrlForHistoryMatch(u: string): string {
    return String(u || '').trim().split('?')[0];
}

/** 画布 gen 节点 ↔ 生成历史 taskId（sourceNodeId / assetId / URL 匹配） */
export function findHistoryItemForGenNode(node: CanvasNode): HistoryItem | null {
    const history = loadHistoryListSync();
    if (!history.length) return null;

    const st = (node.settings || {}) as Record<string, unknown>;
    const contentAssetId =
        (node as unknown as { _contentAssetId?: string })._contentAssetId ||
        (typeof st._contentAssetId === 'string' ? st._contentAssetId.trim() : '') ||
        (typeof st._assetId === 'string' ? st._assetId.trim() : '');

    if (contentAssetId) {
        const byAsset = ensureHistoryByIdIndex(history).get(contentAssetId);
        // Alt 复制空节点可能误留源任务 assetId：禁止把源历史成片绑到新节点
        if (
            byAsset &&
            (genNodeHasOwnGeneratedOutput(node) ||
                String(byAsset.sourceNodeId || '') === String(node.id))
        ) {
            return byAsset;
        }
    }

    const byNodeId = ensureHistoryByIdIndex(history).get(String(node.id));
    if (byNodeId) return byNodeId;

    const nodeUrls = new Set<string>();
    const live = normalizeUrlForHistoryMatch(String(node.content || ''));
    if (live) nodeUrls.add(live);
    const genImages =
        (st.generatedImages as Array<{ fullUrl?: string; thumbUrl?: string; url?: string }> | undefined) ||
        [];
    for (const g of genImages) {
        for (const raw of [g.fullUrl, g.url, g.thumbUrl]) {
            const u = normalizeUrlForHistoryMatch(String(raw || ''));
            if (u) nodeUrls.add(u);
        }
    }

    const completed = history.filter(
        (h) => String(h.sourceNodeId || '') === String(node.id) && (!h.status || h.status === 'completed')
    );
    if (!completed.length) return null;

    const matched = completed.filter((h) => {
        if (!nodeUrls.size) return true;
        const hu = normalizeUrlForHistoryMatch(h.url || '');
        return hu && [...nodeUrls].some((nu) => nu === hu);
    });

    const pool = matched.length ? matched : completed;
    return pool.sort(
        (a, b) => new Date(b.time || 0).getTime() - new Date(a.time || 0).getTime()
    )[0];
}

/** 画布 gen 节点：历史 OSS 备份完成后的原图/视频 OSS HTTPS */
export function pickHistoryOssUrlForGenNode(node: CanvasNode): string | null {
    const item = findHistoryItemForGenNode(node);
    if (!item) return null;
    if (!item.ossUploaded && !item._globalOssUrlOnly) return null;
    return pickHistoryOssOriginalUrl(item);
}

/** 仅接受 images/videos 裸原图，拒绝 thumbnails/-list.webp */
function acceptHistoryCanvasOssOriginal(u: string | null | undefined): string | null {
    const s = String(u || '').trim();
    if (!s || !isOssPublicHttpUrl(s) || isHistoryBackupFolderOssUrl(s)) return null;
    if (isOssListCoverObjectUrl(s)) return null;
    const stripped = toHistoryOssBareOriginalUrl(s) || stripOssImageProcessParams(s) || s;
    if (
        hasOssServerThumbProcess(stripped) &&
        !/x-oss-process=image\/crop/i.test(stripped)
    ) {
        return null;
    }
    const bare = toHistoryOssBareOriginalUrl(stripped) || normalizeOssPublicHttpUrl(stripped) || stripped;
    if (!bare || isOssListCoverObjectUrl(bare)) return null;
    return bare;
}

/** 历史项四槽是否已是互不重复的 images/ 原图 */
export function historyItemHasDistinctMjOssOriginals(
    item: Pick<HistoryItem, 'mjImages'>,
): boolean {
    const originals = (item.mjImages || [])
        .map((u) => acceptHistoryCanvasOssOriginal(u))
        .filter((u): u is string => Boolean(u));
    return originals.length > 1 && new Set(originals).size === originals.length;
}

/**
 * 无画布侧输出时：用 mjThumbnails / 列表缩略图经 dedup 反查四槽 images/。
 * 删除切图节点 + 刷新后，历史/批量必须靠这条链路自给自足。
 */
export function healHistoryMjImagesFromStoredThumbs(item: HistoryItem): HistoryItem {
    if (historyItemHasDistinctMjOssOriginals(item)) return item;

    // 1) mjImages 本身已是（或可剥参得到）互不重复的 images/ —— 常见于七牛软链落库
    const fromMj = (item.mjImages || []).map(
        (u) =>
            acceptHistoryCanvasOssOriginal(u) ||
            acceptHistoryCanvasOssOriginal(toHistoryOssBareOriginalUrl(u)) ||
            '',
    );
    if (
        fromMj.length > 1 &&
        fromMj.every(Boolean) &&
        new Set(fromMj).size === fromMj.length
    ) {
        const selected = Math.min(
            Math.max(0, Number(item.selectedMjImageIndex ?? 0)),
            fromMj.length - 1,
        );
        return {
            ...item,
            mjImages: fromMj,
            selectedMjImageIndex: selected,
            _ossRemoteUrl: fromMj[selected] || fromMj[0],
            originalUrl: fromMj[selected] || fromMj[0],
            mjOriginalUrl: fromMj[0],
            _globalOssUrlOnly: true,
            ossUploaded: true,
        };
    }

    // 未切宫格却把同一张复合图写进 4 槽：收成单图，避免灯箱要求 4 张 distinct 后失败
    if (
        item.type !== 'video' &&
        fromMj.length > 1 &&
        fromMj.every(Boolean) &&
        new Set(fromMj).size === 1
    ) {
        const one = fromMj[0];
        return {
            ...item,
            mjImages: undefined,
            mjThumbnails: undefined,
            selectedMjImageIndex: 0,
            _ossRemoteUrl: one,
            originalUrl: one,
            mjOriginalUrl: one,
            _globalOssUrlOnly: true,
            ossUploaded: true,
        };
    }

    if (!acceptHistoryCanvasOssOriginal(item._ossRemoteUrl)) {
        const one = fromMj.find(Boolean);
        if (one) {
            return {
                ...item,
                _ossRemoteUrl: one,
                originalUrl: item.originalUrl || one,
                mjOriginalUrl: item.mjOriginalUrl || one,
            };
        }
    }

    // 2) mjThumbnails / 列表缩略图经 dedup 反查
    const thumbs = item.mjThumbnails?.length
        ? item.mjThumbnails
        : item.mjImages?.length
          ? item.mjImages
          : [];
    if (thumbs.length <= 1) return item;
    const originals = thumbs.map(
        (thumb) =>
            acceptHistoryCanvasOssOriginal(resolveGlobalOssThumbnailToOriginalUrl(thumb)) ||
            acceptHistoryCanvasOssOriginal(toHistoryOssBareOriginalUrl(thumb)) ||
            '',
    );
    if (!originals.every(Boolean) || new Set(originals).size !== originals.length) {
        return item;
    }
    const selected = Math.min(
        Math.max(0, Number(item.selectedMjImageIndex ?? 0)),
        originals.length - 1,
    );
    const safeThumbs = (item.mjThumbnails || []).map((u) =>
        u && /\/thumbnails\//i.test(u) ? u : '',
    );
    return {
        ...item,
        mjImages: originals,
        ...(safeThumbs.some(Boolean) && safeThumbs.length === originals.length
            ? { mjThumbnails: safeThumbs }
            : {}),
        selectedMjImageIndex: selected,
        _ossRemoteUrl: originals[selected] || originals[0],
        originalUrl: originals[selected] || originals[0],
        mjOriginalUrl: originals[0],
        _globalOssUrlOnly: true,
        ossUploaded: true,
    };
}

/**
 * 直接从画布 MJ 切图输出节点收集四槽 images/（不依赖历史反查）。
 * 删除任一/全部侧输出前调用，保证 SQLite 固化后刷新仍可读。
 */
export function collectMjSideOutputGroupsFromCanvasNodes(
    nodes: CanvasNode[] | null | undefined,
): Array<{
    historyTaskId: string;
    genSourceId: string;
    remotes: string[];
    thumbs: string[];
}> {
    if (!nodes?.length) return [];
    type SlotEntry = { remote: string; thumb: string };
    const groups = new Map<
        string,
        { historyTaskId: string; genSourceId: string; slots: Map<number, SlotEntry> }
    >();

    for (const n of nodes) {
        if (n.type !== 'input-image') continue;
        const st = (n.settings || {}) as Record<string, unknown>;
        const owner = String(st._genBatchOutputSourceId || '').trim();
        const taskTag = String(st[HISTORY_SOURCE_TASK_ID_SETTING_KEY] || '').trim();
        const slotRaw = Number(st._genBatchOutputSlot);
        if (!owner && !taskTag && !Number.isFinite(slotRaw)) continue;
        const remote = acceptHistoryCanvasOssOriginal(pickInputImageOssOriginalUrl(n));
        if (!remote) continue;
        const slot = Number.isFinite(slotRaw) ? Math.max(0, Math.floor(slotRaw)) : 0;
        const thumb =
            normalizeUrlForHistoryMatch(getInputImageDisplayUrl(n)) ||
            normalizeUrlForHistoryMatch(
                typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
                    ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY])
                    : '',
            ) ||
            normalizeUrlForHistoryMatch(typeof n.content === 'string' ? n.content : '');
        const key = taskTag || owner || n.id;
        let group = groups.get(key);
        if (!group) {
            group = { historyTaskId: taskTag, genSourceId: owner, slots: new Map() };
            groups.set(key, group);
        } else {
            if (taskTag && !group.historyTaskId) group.historyTaskId = taskTag;
            if (owner && !group.genSourceId) group.genSourceId = owner;
        }
        group.slots.set(slot, { remote, thumb });
    }

    const out: Array<{
        historyTaskId: string;
        genSourceId: string;
        remotes: string[];
        thumbs: string[];
    }> = [];
    for (const group of groups.values()) {
        const slotIndexes = [...group.slots.keys()].sort((a, b) => a - b);
        if (slotIndexes.length <= 1) continue;
        const minSlot = slotIndexes[0];
        const maxSlot = slotIndexes[slotIndexes.length - 1];
        const remotes = Array.from({ length: maxSlot - minSlot + 1 }, () => '');
        const thumbs = Array.from({ length: maxSlot - minSlot + 1 }, () => '');
        for (const [slot, entry] of group.slots) {
            remotes[slot - minSlot] = entry.remote;
            thumbs[slot - minSlot] = entry.thumb;
        }
        const valid = remotes.filter(Boolean);
        if (valid.length <= 1 || new Set(valid).size <= 1) continue;
        out.push({
            historyTaskId: group.historyTaskId,
            genSourceId: group.genSourceId,
            remotes,
            thumbs,
        });
    }
    return out;
}

/** 用画布侧输出四槽 images/ 固化历史项（删除节点前 / 生成完成后） */
export function applyDistinctMjOssSlotsToHistoryItem(
    item: HistoryItem,
    remotes: string[],
    thumbs?: string[],
): HistoryItem {
    const valid = remotes.filter(Boolean);
    if (valid.length <= 1 || new Set(valid).size <= 1) return item;
    if (historyItemHasDistinctMjOssOriginals(item)) {
        const old = item.mjImages || [];
        const same =
            old.length === remotes.length && remotes.every((url, index) => url === old[index]);
        if (same) return item;
        // 已有完整四槽时，只允许同等或更多 distinct 覆盖，禁止删除过程中 3/2 槽降级
        const oldDistinct = new Set(
            old.map((u) => acceptHistoryCanvasOssOriginal(u)).filter(Boolean),
        ).size;
        if (oldDistinct >= new Set(valid).size) return item;
    }
    const selected = Math.min(
        Math.max(0, Number(item.selectedMjImageIndex ?? 0)),
        remotes.length - 1,
    );
    const selectedRemote = remotes[selected] || valid[0];
    return {
        ...item,
        mjImages: remotes,
        ...(thumbs && thumbs.length === remotes.length && thumbs.some(Boolean)
            ? { mjThumbnails: thumbs }
            : {}),
        selectedMjImageIndex: selected,
        _ossRemoteUrl: selectedRemote || item._ossRemoteUrl,
        originalUrl: selectedRemote || item.originalUrl,
        mjOriginalUrl: valid[0] || item.mjOriginalUrl,
        _globalOssUrlOnly: true,
        ossUploaded: true,
    };
}

/**
 * MJ 切图后右侧「上传节点」(input-image)：按槽位收集 images/ 原图。
 * 历史常误存 thumbnails/-list.webp，灯箱应以这些节点的 _ossRemoteUrl 为准。
 */
export function collectMjSideOutputOssRemotesForHistoryItem(
    item: Pick<HistoryItem, 'id' | '_assetId' | 'sourceNodeId' | 'selectedMjImageIndex'> &
        Partial<Pick<HistoryItem, 'mjImages' | 'mjThumbnails'>>,
    nodes: CanvasNode[] | null | undefined
): string[] {
    if (!nodes?.length) return [];
    const histId = String(item.id || '').trim();
    const sourceId = String(item.sourceNodeId || '').trim();

    const findGenNodeId = (): string => {
        if (sourceId && nodes.some((n) => n.id === sourceId && n.type === 'gen-image')) {
            return sourceId;
        }
        for (const n of nodes) {
            if (n.type !== 'gen-image') continue;
            const st = (n.settings || {}) as Record<string, unknown>;
            const ids = [
                String(st._contentAssetId || '').trim(),
                String(st._assetId || '').trim(),
                String(st[HISTORY_SOURCE_TASK_ID_SETTING_KEY] || '').trim(),
                n.id,
            ].filter(Boolean);
            if (histId && ids.includes(histId)) return n.id;
            const hist = findHistoryItemForGenNode(n);
            if (hist && String(hist.id) === histId) return n.id;
        }
        // 上传节点上直接挂了 _historySourceTaskId
        for (const n of nodes) {
            if (n.type !== 'input-image') continue;
            const st = (n.settings || {}) as Record<string, unknown>;
            if (histId && String(st[HISTORY_SOURCE_TASK_ID_SETTING_KEY] || '').trim() === histId) {
                const owner = String(st._genBatchOutputSourceId || '').trim();
                if (owner) return owner;
            }
        }
        return '';
    };

    const genId = findGenNodeId();
    // 旧版本上传节点没有 _historySourceTaskId / 历史 sourceNodeId。
    // 用四张列表缩略图与 input-image 的 content/_ossThumbnailUrl 精确匹配回槽位。
    const historySlotHints = Array.from(
        {
            length: Math.max(
                item.mjImages?.length || 0,
                item.mjThumbnails?.length || 0,
            ),
        },
        (_, index) => {
            const values = [item.mjThumbnails?.[index], item.mjImages?.[index]]
                .map((u) => normalizeUrlForHistoryMatch(String(u || '')))
                .filter(Boolean);
            return new Set(values);
        },
    );
    const candidates: Array<{
        slot: number;
        remote: string;
        taskMatch: boolean;
        legacyThumbMatch: boolean;
    }> = [];

    for (const n of nodes) {
        if (n.type !== 'input-image') continue;
        const st = (n.settings || {}) as Record<string, unknown>;
        const owner = String(st._genBatchOutputSourceId || '').trim();
        const taskTag = String(st[HISTORY_SOURCE_TASK_ID_SETTING_KEY] || '').trim();
        const taskMatch = !!(histId && taskTag === histId);
        let matchedLegacySlot = -1;
        if (!taskMatch && !(genId && owner === genId) && historySlotHints.length > 1) {
            const nodeDisplayHints = [
                getInputImageDisplayUrl(n),
                typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
                    ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY])
                    : '',
                typeof n.content === 'string' ? n.content : '',
            ]
                .map(normalizeUrlForHistoryMatch)
                .filter(Boolean);
            matchedLegacySlot = historySlotHints.findIndex(
                (slotHints) =>
                    slotHints.size > 0 &&
                    nodeDisplayHints.some((hint) => slotHints.has(hint)),
            );
        }
        const owned = (genId && owner === genId) || taskMatch || matchedLegacySlot >= 0;
        if (!owned) continue;
        const remote = acceptHistoryCanvasOssOriginal(pickInputImageOssOriginalUrl(n));
        if (!remote) continue;
        const slotRaw = Number(st._genBatchOutputSlot);
        const slot =
            matchedLegacySlot >= 0
                ? matchedLegacySlot
                : Number.isFinite(slotRaw)
                  ? Math.max(0, Math.floor(slotRaw))
                  : candidates.length;
        candidates.push({
            slot,
            remote,
            taskMatch,
            legacyThumbMatch: matchedLegacySlot >= 0,
        });
    }

    if (candidates.length === 0) return [];
    // 优先本 task 打标的上传节点；否则取有原图的槽位（追加生成时槽号可能是 4..7）
    const pool = candidates.some((c) => c.taskMatch)
        ? candidates.filter((c) => c.taskMatch)
        : candidates.some((c) => c.legacyThumbMatch)
          ? candidates.filter((c) => c.legacyThumbMatch)
          : candidates;
    pool.sort((a, b) => a.slot - b.slot);
    // 追加生成时槽号可能从 4 开始；归一化到本批次 0..N，同时保留中间空槽。
    const minSlot = pool[0]?.slot ?? 0;
    const maxSlot = pool[pool.length - 1]?.slot ?? minSlot;
    const out = Array.from({ length: maxSlot - minSlot + 1 }, () => '');
    for (const candidate of pool) {
        out[candidate.slot - minSlot] = candidate.remote;
    }
    return out;
}

/**
 * 历史项缺少 `_ossRemoteUrl`（假链被清洗 / 未写入）时，从画布 gen / input-image 节点回填全局 OSS 原图。
 */
export function findCanvasNodeOssOriginalForHistoryItem(
    item: Pick<HistoryItem, 'id' | '_assetId' | 'sourceNodeId' | 'type' | 'selectedMjImageIndex'>,
    nodes: CanvasNode[] | null | undefined
): string | null {
    if (!nodes?.length) return null;
    const histId = String(item.id || '').trim();
    const assetId = String(item._assetId || '').trim();
    const sourceId = String(item.sourceNodeId || '').trim();
    const mjIndex =
        typeof item.selectedMjImageIndex === 'number' && Number.isFinite(item.selectedMjImageIndex)
            ? Math.max(0, Math.floor(item.selectedMjImageIndex))
            : 0;

    // 优先：切图上传节点（真 images/），勿用历史里被污染的 thumbnails
    const sideRemotes = collectMjSideOutputOssRemotesForHistoryItem(item, nodes);
    if (sideRemotes.length > 0) {
        const slot = sideRemotes[mjIndex] || sideRemotes.find(Boolean) || '';
        const hit = acceptHistoryCanvasOssOriginal(slot);
        if (hit) return hit;
    }

    const fromNode = (n: CanvasNode | undefined): string | null => {
        if (!n) return null;
        if (n.type === 'gen-image' || n.type === 'gen-video') {
            return acceptHistoryCanvasOssOriginal(getGenNodeOssOriginalUrl(n, mjIndex));
        }
        if (n.type === 'input-image') {
            return acceptHistoryCanvasOssOriginal(pickInputImageOssOriginalUrl(n));
        }
        return null;
    };

    if (sourceId) {
        const hit = fromNode(nodes.find((n) => n.id === sourceId));
        if (hit) return hit;
    }

    for (const n of nodes) {
        if (n.type !== 'gen-image' && n.type !== 'gen-video' && n.type !== 'input-image') continue;
        const st = (n.settings || {}) as Record<string, unknown>;
        const ids = [
            String(st._contentAssetId || '').trim(),
            String(st._assetId || '').trim(),
            String(st._localCacheAssetId || '').trim(),
            String(st[HISTORY_SOURCE_TASK_ID_SETTING_KEY] || '').trim(),
            n.id,
        ].filter(Boolean);
        if (
            (histId && ids.includes(histId)) ||
            (assetId && ids.includes(assetId)) ||
            (histId && n.id === histId)
        ) {
            const hit = fromNode(n);
            if (hit) return hit;
        }
        if (n.type === 'gen-image' || n.type === 'gen-video') {
            // 全局 OSS 常清掉 _contentAssetId：用历史反查 sourceNodeId
            const hist = findHistoryItemForGenNode(n);
            if (hist && String(hist.id) === histId) {
                const hit = fromNode(n);
                if (hit) return hit;
            }
        }
    }
    return null;
}

/**
 * 全局 OSS 历史项：用画布节点 HTTPS 原图回填被污染的 `_ossRemoteUrl` / mjImages（对齐特稳：灯箱只认公网链）。
 * 切图场景优先采用右侧上传节点 images/，禁止把 thumbnails/-list.webp 当原图保留。
 */
export function applyCanvasOssRemoteHealToHistoryItem(
    item: HistoryItem,
    nodes: CanvasNode[] | null | undefined
): HistoryItem {
    if (!item._globalOssUrlOnly && !item.ossUploaded) return item;

    // 【性能】快速路径：存储原图已有效且未被污染时，跳过全画布节点扫描。
    // 打开 800+ 条生产历史时 hydrate 会逐条调用本函数，节点扫描（含
    // findHistoryItemForGenNode 对全量历史的 filter/sort）是 O(items×nodes) 主线程热点，
    // 与「打开面板瞬间拖画布掉帧」直接相关。
    const storedFast = acceptHistoryCanvasOssOriginal(pickHistoryOssOriginalUrl(item));
    if (storedFast) {
        const mjFast =
            historyItemHasDistinctMjOssOriginals(item) ||
            !Array.isArray(item.mjImages) ||
            item.mjImages.length <= 1;
        if (
            mjFast &&
            item._ossRemoteUrl === storedFast &&
            (!item.originalUrl || item.originalUrl === storedFast)
        ) {
            return item;
        }
    }

    const sideRemotes = collectMjSideOutputOssRemotesForHistoryItem(item, nodes);
    const stored = acceptHistoryCanvasOssOriginal(pickHistoryOssOriginalUrl(item));
    const fromCanvas =
        acceptHistoryCanvasOssOriginal(findCanvasNodeOssOriginalForHistoryItem(item, nodes)) ||
        null;
    const primary = stored || fromCanvas || sideRemotes.find(Boolean) || null;

    let next: HistoryItem = item;
    if (primary) {
        const remotePolluted =
            !acceptHistoryCanvasOssOriginal(item._ossRemoteUrl) ||
            !acceptHistoryCanvasOssOriginal(item.originalUrl);
        if (remotePolluted || item._ossRemoteUrl !== primary) {
            next = {
                ...next,
                _ossRemoteUrl: primary,
                originalUrl: primary,
                mjOriginalUrl: primary,
            };
        }
    }

    // MJ 四宫格：用上传节点槽位 images/ 覆写被污染的 mjImages（thumbnails）
    if (sideRemotes.length > 1 && sideRemotes.some(Boolean)) {
        const storedMjOriginals = Array.isArray(item.mjImages)
            ? item.mjImages
                  .map((u) => acceptHistoryCanvasOssOriginal(u))
                  .filter((u): u is string => Boolean(u))
            : [];
        const storedMjHasDuplicateSlots =
            storedMjOriginals.length > 1 &&
            new Set(storedMjOriginals).size < storedMjOriginals.length;
        const storedMjDiffersFromCanvas =
            !Array.isArray(item.mjImages) ||
            item.mjImages.length !== sideRemotes.length ||
            sideRemotes.some(
                (remote, index) =>
                    Boolean(remote) &&
                    acceptHistoryCanvasOssOriginal(item.mjImages?.[index]) !== remote,
            );
        const mjPolluted =
            !Array.isArray(item.mjImages) ||
            item.mjImages.length <= 1 ||
            storedMjHasDuplicateSlots ||
            storedMjDiffersFromCanvas ||
            item.mjImages.some(
                (u) =>
                    !acceptHistoryCanvasOssOriginal(u) ||
                    /\/thumbnails\//i.test(String(u || '')) ||
                    /-list\.webp(?:$|\?)/i.test(String(u || '')),
            );
        if (mjPolluted) {
            next = {
                ...next,
                mjImages: sideRemotes,
                selectedMjImageIndex: Math.min(
                    Math.max(0, Number(item.selectedMjImageIndex ?? 0)),
                    sideRemotes.length - 1,
                ),
                _ossRemoteUrl:
                    sideRemotes[Math.max(0, Number(item.selectedMjImageIndex ?? 0))] ||
                    sideRemotes.find(Boolean) ||
                    next._ossRemoteUrl,
                originalUrl:
                    sideRemotes[Math.max(0, Number(item.selectedMjImageIndex ?? 0))] ||
                    sideRemotes.find(Boolean) ||
                    next.originalUrl,
                mjOriginalUrl: sideRemotes.find(Boolean) || next.mjOriginalUrl,
            };
        }
    }

    // 列表封面仍可用 thumbnails；勿用原图字段冒充封面
    let thumbHttps: string | undefined;
    for (const u of [item._ossThumbnailUrl, item.thumbnailUrl, item.url, ...(item.mjThumbnails || [])]) {
        if (
            u &&
            isOssPublicHttpUrl(u) &&
            !isHistoryBackupFolderOssUrl(u) &&
            (/\/thumbnails\//i.test(u) || hasOssServerThumbProcess(u) || /-list\.webp(?:$|\?)/i.test(u))
        ) {
            thumbHttps = normalizeOssPublicHttpUrl(u) || u;
            break;
        }
    }
    if (thumbHttps && next !== item) {
        next = {
            ...next,
            _ossThumbnailUrl: item._ossThumbnailUrl || thumbHttps,
            thumbnailUrl: item.thumbnailUrl || thumbHttps,
            // url 继续给列表封面用缩略图，灯箱走 mjImages / _ossRemoteUrl
            url: /\/thumbnails\//i.test(String(item.url || '')) || /-list\.webp(?:$|\?)/i.test(String(item.url || ''))
                ? item.url
                : item.url || thumbHttps,
        };
    }

    return next;
}

/**
 * 从字段列表挑公网 HTTPS（可排除 Generation History 假链；可选允许 thumbnails/）。
 */
function pickHttpsOssField(
    item: Partial<HistoryItem>,
    opts?: { allowThumbnail?: boolean; skipBackupFolder?: boolean }
): string | null {
    const allowThumb = opts?.allowThumbnail !== false;
    const skipBackup = opts?.skipBackupFolder !== false;
    for (const u of [
        item._ossRemoteUrl,
        item.originalUrl,
        item.url,
        item._ossThumbnailUrl,
        item.thumbnailUrl,
        item.videoPosterUrl,
        item.audioUrl,
    ]) {
        const raw = String(u || '').trim();
        if (!raw || !isOssPublicHttpUrl(raw)) continue;
        if (skipBackup && isHistoryBackupFolderOssUrl(raw)) continue;
        if (!allowThumb && /\/thumbnails\//i.test(raw)) continue;
        return normalizeOssPublicHttpUrl(raw) || raw;
    }
    return null;
}

/**
 * 灯箱项 id 可能是画布节点 id，或 `node_canvas_{nodeId}_{ts}`；失败态 url 不再等于 content。
 */
function findCanvasNodeForHistoryLightbox(
    item: Pick<HistoryItem, 'id' | 'url' | '_ossThumbnailUrl' | 'thumbnailUrl' | 'originalUrl'>,
    nodes?: CanvasNode[] | null,
): CanvasNode | undefined {
    if (!nodes?.length) return undefined;
    const id = String(item.id || '').trim();
    if (id) {
        const direct = nodes.find((n) => n.id === id);
        if (direct) return direct;
        const prefixed = id.match(/^node_canvas_(.+)_\d+$/);
        if (prefixed?.[1]) {
            const byPrefix = nodes.find((n) => n.id === prefixed[1]);
            if (byPrefix) return byPrefix;
        }
    }
    const urlHints = [item.url, item._ossThumbnailUrl, item.thumbnailUrl, item.originalUrl]
        .map((u) => String(u || '').trim())
        .filter((u) => u && !u.startsWith('pending-oss:') && isOssPublicHttpUrl(u));
    for (const u of urlHints) {
        const hit = nodes.find(
            (n) => n.type === 'input-image' && typeof n.content === 'string' && n.content === u,
        );
        if (hit) return hit;
    }
    return undefined;
}

/**
 * 双击生产历史灯箱：解析全局 OSS 公网 HTTPS（磁盘权威 + 画布 + thumbnails→images）。
 * 对齐特稳：返回链接而非 data/blob。
 */
export async function resolveHistoryGlobalOssLightboxUrl(
    item: HistoryItem,
    nodes?: CanvasNode[] | null
): Promise<{ url: string; item: HistoryItem } | null> {
    // 刷新后内存 dedup 索引可能尚未从 SQLite hydrate；旧历史依赖它将四张
    // thumbnails/-list.webp 精确反查为对应 images/ 原图。
    try {
        const { hydrateGlobalOssUploadDedupFromSqlite } = await import('./globalOssUploadDedup');
        await hydrateGlobalOssUploadDedupFromSqlite();
    } catch {
        /* 继续走画布节点 / 磁盘历史恢复 */
    }
    const mergeDisk = async (): Promise<HistoryItem> => {
        try {
            const { lookupHistoryItemByIdFromAuthority } = await import('./historyPersistence');
            const disk = await lookupHistoryItemByIdFromAuthority(String(item.id));
            if (!disk) return item;
            return {
                ...item,
                ...disk,
                // 内存里的生成中进度优先；OSS 字段以磁盘非空为准
                _ossRemoteUrl: item._ossRemoteUrl || disk._ossRemoteUrl,
                originalUrl: item.originalUrl || disk.originalUrl,
                _ossThumbnailUrl: item._ossThumbnailUrl || disk._ossThumbnailUrl,
                thumbnailUrl: item.thumbnailUrl || disk.thumbnailUrl,
                url: item.url && isOssPublicHttpUrl(item.url) ? item.url : disk.url || item.url,
                sourceNodeId: item.sourceNodeId || disk.sourceNodeId,
                _globalOssUrlOnly: item._globalOssUrlOnly || disk._globalOssUrlOnly,
                ossUploaded: item.ossUploaded || disk.ossUploaded,
            };
        } catch {
            return item;
        }
    };

    let merged = await mergeDisk();
    merged = healHistoryMjImagesFromStoredThumbs(merged);
    merged = applyCanvasOssRemoteHealToHistoryItem(merged, nodes);

    try {
        await ensureAuthorityHistoryOssIndex();
    } catch {
        /* 索引失败仍走下方字段 / 画布反查 */
    }

    const matchedNode =
        nodes?.find((n) => n.id === merged.id) ||
        findCanvasNodeForHistoryLightbox(merged, nodes);
    const nodeSt = (matchedNode?.settings || {}) as Record<string, unknown>;
    const displayHints = [
        merged._ossThumbnailUrl,
        merged.thumbnailUrl,
        merged.url,
        ...(merged.mjThumbnails || []),
        typeof matchedNode?.content === 'string' ? matchedNode.content : '',
        typeof nodeSt._ossThumbnailUrl === 'string' ? nodeSt._ossThumbnailUrl : '',
        typeof nodeSt._historySelectedThumbUrl === 'string' ? nodeSt._historySelectedThumbUrl : '',
        typeof nodeSt._historySelectedOriginalUrl === 'string' ? nodeSt._historySelectedOriginalUrl : '',
        typeof nodeSt._ossRemoteUrl === 'string' ? nodeSt._ossRemoteUrl : '',
    ];

    // 1) 切图上传节点 / images/videos 原图（禁止 thumbnails 冒充）
    const sideRemotes = collectMjSideOutputOssRemotesForHistoryItem(merged, nodes);
    const mjIdx = Math.max(0, Number(merged.selectedMjImageIndex ?? 0));
    const mjSlotOriginals = Array.isArray(merged.mjImages)
        ? merged.mjImages.map((u) => acceptHistoryCanvasOssOriginal(u) || '')
        : [];
    let remote =
        acceptHistoryCanvasOssOriginal(sideRemotes[mjIdx]) ||
        acceptHistoryCanvasOssOriginal(sideRemotes.find(Boolean)) ||
        acceptHistoryCanvasOssOriginal(mjSlotOriginals[mjIdx]) ||
        acceptHistoryCanvasOssOriginal(mjSlotOriginals.find(Boolean)) ||
        acceptHistoryCanvasOssOriginal(pickHistoryOssOriginalUrl(merged)) ||
        acceptHistoryCanvasOssOriginal(findCanvasNodeOssOriginalForHistoryItem(merged, nodes)) ||
        acceptHistoryCanvasOssOriginal(
            pickHttpsOssField(merged, { allowThumbnail: false, skipBackupFolder: true }),
        );

    // 2) thumbnails/ → images/（dedup / 历史封面配对）；仍不要把 thumbnails 直接当灯箱主链
    if (!remote) {
        for (const u of displayHints) {
            const resolved = acceptHistoryCanvasOssOriginal(
                resolveGlobalOssThumbnailToOriginalUrl(u) ||
                    lookupHistoryOssRemoteByThumbnailStem(u),
            );
            if (resolved) {
                remote = resolved;
                break;
            }
        }
    }

    // 2b) 缩略图已上屏、原图仍在转存：等同一对 images/ 完成（MJ 刚回传时常见）
    if (!remote) {
        for (const u of [merged._ossThumbnailUrl, merged.thumbnailUrl, merged.url, ...(merged.mjThumbnails || [])]) {
            const pending = await waitForPendingGlobalOssOriginalByDisplayUrl(String(u || ''));
            const resolved = acceptHistoryCanvasOssOriginal(pending);
            if (resolved) {
                remote = resolved;
                break;
            }
        }
    }

    // 3) 画布 gen 展示链再试 dedup（仍拒绝裸 thumbnails）
    if (!remote && merged.sourceNodeId && nodes?.length) {
        const n = nodes.find((x) => x.id === merged.sourceNodeId);
        const disp = getGenNodeOssDisplayUrl(n);
        remote = acceptHistoryCanvasOssOriginal(resolveGlobalOssThumbnailToOriginalUrl(disp));
    }

    if (!remote) return null;

    const next: HistoryItem = {
        ...merged,
        ...(sideRemotes.length > 1 && sideRemotes.some(Boolean) ? { mjImages: sideRemotes } : {}),
        // 灯箱主链必须是 images/；列表封面保留原 thumbnails url 字段
        originalUrl: remote,
        _ossRemoteUrl: remote,
        mjOriginalUrl: sideRemotes.find(Boolean) || remote,
        _globalOssUrlOnly: true,
        ossUploaded: true,
    };
    return { url: remote, item: next };
}

/** 预览节点全局 OSS：按宫格索引取 images/ 原图（无则回退缩略图展示 URL） */
export function pickPreviewOssRemoteUrl(
    previewNode: CanvasNode | null | undefined,
    imageIndex = 0,
    displayUrl?: string
): string | null {
    if (!previewNode) return null;
    const st = (previewNode.settings || {}) as Record<string, unknown>;
    const mjRemotes = st[PREVIEW_MJ_OSS_REMOTE_URLS_KEY];
    if (Array.isArray(mjRemotes) && mjRemotes.length > 0) {
        const idx = Math.max(0, Math.min(imageIndex, mjRemotes.length - 1));
        const paired = String(mjRemotes[idx] || '').trim();
        if (paired && isOssPublicHttpUrl(paired)) return normalizeOssPublicHttpUrl(paired) || paired;
    }
    const resolved = resolveOssRemoteFromNodeSettings(
        st,
        'image',
        displayUrl,
        previewNode.previewMjImages as string[] | undefined
    );
    return resolved || null;
}

export function shouldSkipLocalPersistForGlobalOss(): boolean {
    return isGlobalOssUploadEnabled();
}

function fileToDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
}

/**
 * 历史/批量列表、OSS thumbnails/ 用的预览长边（像素）。
 * 默认 media-preview w≈512：更清晰，WebP 体积仍远小于原图。
 */
export const LIST_PREVIEW_MAX_EDGE = 512;
/** WebP 质量（0–1）；不支持 WebP 编码时回退 JPEG */
export const LIST_PREVIEW_WEBP_QUALITY = 0.86;

let canvasWebpExportSupported: boolean | null = null;

export function isCanvasWebpExportSupported(): boolean {
    if (canvasWebpExportSupported !== null) return canvasWebpExportSupported;
    try {
        const c = document.createElement('canvas');
        canvasWebpExportSupported = c.toDataURL('image/webp', 0.5).startsWith('data:image/webp');
    } catch {
        canvasWebpExportSupported = false;
    }
    return canvasWebpExportSupported;
}

function canvasToDataUrlAsync(
    canvas: HTMLCanvasElement,
    mimeType: 'image/webp' | 'image/jpeg' | 'image/png',
    quality: number,
): Promise<string | null> {
    return new Promise((resolve) => {
        if (typeof canvas.toBlob !== 'function') {
            try {
                resolve(canvas.toDataURL(mimeType, quality));
            } catch {
                resolve(null);
            }
            return;
        }
        canvas.toBlob(
            (blob) => {
                if (!blob) {
                    resolve(null);
                    return;
                }
                const reader = new FileReader();
                reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
                reader.onerror = () => resolve(null);
                reader.readAsDataURL(blob);
            },
            mimeType,
            quality,
        );
    });
}

function runListPreviewEncodeWhenIdle(task: () => void): void {
    const run = () => {
        if (isCanvasViewInteracting()) {
            window.setTimeout(run, 160);
            return;
        }
        task();
    };
    if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: 2000 });
    } else {
        window.setTimeout(run, 80);
    }
}

/** 将图片源转为列表用 WebP（或 JPEG 回退）data URL */
export async function generateListPreviewDataUrl(
    imageSrc: string,
    maxSize: number = LIST_PREVIEW_MAX_EDGE,
    quality: number = LIST_PREVIEW_WEBP_QUALITY
): Promise<{
    dataUrl: string;
    mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
    sourceWidth?: number;
    sourceHeight?: number;
}> {
    const useWebp = isCanvasWebpExportSupported();
    const mimeType: 'image/webp' | 'image/jpeg' | 'image/png' = useWebp ? 'image/webp' : 'image/jpeg';

    return new Promise((resolve) => {
        const img = new Image();
        let settled = false;
        const finish = (result: {
            dataUrl: string;
            mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
            sourceWidth?: number;
            sourceHeight?: number;
        }) => {
            if (settled) return;
            settled = true;
            img.onload = null;
            img.onerror = null;
            img.removeAttribute('src');
            resolve(result);
        };
        if (/^https?:\/\//i.test(imageSrc)) {
            img.crossOrigin = 'anonymous';
        }

        img.onload = () => {
            try {
                runListPreviewEncodeWhenIdle(() => {
                    try {
                        const canvas = document.createElement('canvas');
                        const ctx = canvas.getContext('2d', { alpha: true });
                        if (!ctx) {
                            finish({ dataUrl: imageSrc, mimeType: 'image/jpeg' });
                            return;
                        }
                        const sourceWidth = img.naturalWidth || img.width;
                        const sourceHeight = img.naturalHeight || img.height;
                        let width = sourceWidth;
                        let height = sourceHeight;
                        if (width > maxSize || height > maxSize) {
                            const ratio = Math.min(maxSize / width, maxSize / height);
                            width = Math.max(1, Math.round(width * ratio));
                            height = Math.max(1, Math.round(height * ratio));
                        }
                        canvas.width = width;
                        canvas.height = height;
                        ctx.imageSmoothingEnabled = true;
                        ctx.imageSmoothingQuality = 'medium';
                        ctx.drawImage(img, 0, 0, width, height);
                        const outMime: 'image/webp' | 'image/jpeg' | 'image/png' =
                            shouldEncodeThumbnailAsPng({
                                imageData: imageSrc,
                                ctx,
                                width,
                                height,
                            })
                                ? 'image/png'
                                : mimeType;
                        void canvasToDataUrlAsync(canvas, outMime, quality).then((dataUrl) => {
                            canvas.width = 1;
                            canvas.height = 1;
                            finish({
                                dataUrl: dataUrl?.startsWith(`data:${outMime}`) ? dataUrl : imageSrc,
                                mimeType: outMime,
                                sourceWidth,
                                sourceHeight,
                            });
                        });
                    } catch {
                        finish({ dataUrl: imageSrc, mimeType: 'image/jpeg' });
                    }
                });
            } catch {
                finish({ dataUrl: imageSrc, mimeType: 'image/jpeg' });
            }
        };
        img.onerror = () => finish({ dataUrl: imageSrc, mimeType: 'image/jpeg' });
        img.src = imageSrc;
    });
}

let listPreviewBuildTail: Promise<void> = Promise.resolve();

function enqueueListPreviewBuild<T>(task: () => Promise<T>): Promise<T> {
    const work = listPreviewBuildTail.then(task, task);
    listPreviewBuildTail = work.then(
        () => undefined,
        () => undefined
    );
    return work;
}

async function buildListPreviewFileFromBlobInner(
    blob: Blob,
    baseName = 'list-preview',
    maxSize = LIST_PREVIEW_MAX_EDGE,
): Promise<File> {
    const sourceFile =
        blob instanceof File
            ? blob
            : new File([blob], `${baseName}.bin`, { type: blob.type || 'application/octet-stream' });
    const objectUrl = URL.createObjectURL(sourceFile);
    try {
        let dataUrl = '';
        let mimeType: 'image/webp' | 'image/jpeg' | 'image/png' = isCanvasWebpExportSupported()
            ? 'image/webp'
            : 'image/jpeg';
        try {
            // Worker + OffscreenCanvas 负责大图解码/缩放，避免阻塞 WebView UI 线程。
            const { thumbnailStore } = await import('./thumbnailStore');
            dataUrl = await thumbnailStore.generateThumbnail(
                objectUrl,
                maxSize,
                LIST_PREVIEW_WEBP_QUALITY
            );
            if (dataUrl.startsWith('data:image/png')) mimeType = 'image/png';
            else if (dataUrl.startsWith('data:image/jpeg')) mimeType = 'image/jpeg';
            else if (dataUrl.startsWith('data:image/webp')) mimeType = 'image/webp';
        } catch {
            /* 旧 WebView 降级到串行主线程编码 */
        }
        if (!dataUrl.startsWith('data:image')) {
            const fallback = await generateListPreviewDataUrl(
                objectUrl,
                maxSize,
                LIST_PREVIEW_WEBP_QUALITY
            );
            dataUrl = fallback.dataUrl;
            mimeType = fallback.mimeType;
        }
        const outBlob = await (await fetch(dataUrl)).blob();
        const ext = mimeType === 'image/webp' ? 'webp' : mimeType === 'image/png' ? 'png' : 'jpg';
        const safeBase = baseName.replace(/[^\w.\-]+/g, '_').slice(0, 64) || 'list-preview';
        const outFile = new File([outBlob], `${safeBase}.${ext}`, { type: mimeType });
        const outputSize = await readImageFilePixelSize(outFile);
        if (
            !outputSize ||
            Math.max(outputSize.width, outputSize.height) > maxSize
        ) {
            throw new Error(
                `[globalOssMaterial] 缩略图编码未收敛到 ${maxSize}px，拒绝上传原图到 thumbnails/`,
            );
        }
        return outFile;
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
}

/**
 * 从 Blob/File 生成列表预览 WebP 文件（上传 OSS thumbnails/ 与本地 preview 共用）。
 * 全局串行，防止批量回图/打开历史时同时解码多张大图造成瞬时内存峰值。
 */
export function buildListPreviewFileFromBlob(
    blob: Blob,
    baseName = 'list-preview',
    maxSize = LIST_PREVIEW_MAX_EDGE,
): Promise<File> {
    return enqueueListPreviewBuild(() =>
        buildListPreviewFileFromBlobInner(blob, baseName, maxSize),
    );
}

async function buildThumbnailFileFromImageFile(file: File, maxSize = LIST_PREVIEW_MAX_EDGE): Promise<File> {
    const base = file.name.replace(/\.[^.]+$/, '') || 'thumb';
    return buildListPreviewFileFromBlob(file, `${base}-list`, maxSize);
}

/**
 * 全局 OSS 混合：生成/上传完成后写入本地 thumbnails/preview_{contentId}，供历史/批量列表优先展示。
 */
export async function isLocalListPreviewWebp(contentId: string): Promise<boolean> {
    const id = String(contentId || '').trim();
    if (!id) return false;
    try {
        const { localCacheManager } = await import('../hooks/useCacheDirectory');
        await localCacheManager.ensureRestored();
        if (!localCacheManager.isAvailable()) return false;
        const assetId = `preview_${id}`;
        const meta = localCacheManager.getAssetManifestMeta(assetId);
        if (!meta) return false;
        return (
            meta.mimeType === 'image/webp' ||
            meta.mimeType === 'image/png' ||
            /\.(webp|png)$/i.test(meta.fileName)
        );
    } catch {
        return false;
    }
}

/** 将 http(s)/blob/data 图片源解析为 Blob（供本地 preview 缩略图生成）；Tauri 下优先后端下载绕过 CORS */
export async function resolveImageSourceToBlob(source: string): Promise<Blob | null> {
    const s = String(source || '').trim();
    if (!s) return null;
    try {
        if (s.startsWith('data:') || s.startsWith('blob:')) {
            const res = await fetch(s);
            if (!res.ok) return null;
            const blob = await res.blob();
            return blob.type.startsWith('image/') ? blob : null;
        }
        if (s.startsWith('http://') || s.startsWith('https://')) {
            const { isTauriRuntime } = await import('./networkFetchMonitor');
            if (isTauriRuntime()) {
                try {
                    const { downloadWithFallback } = await import('./tauriDownloader');
                    const blob = await downloadWithFallback(s, 120000);
                    if (blob?.size) {
                        if (blob.type.startsWith('image/')) return blob;
                        const lower = s.toLowerCase();
                        const mime = lower.includes('.png')
                            ? 'image/png'
                            : lower.includes('.webp')
                              ? 'image/webp'
                              : lower.includes('.gif')
                                ? 'image/gif'
                                : 'image/jpeg';
                        return new Blob([await blob.arrayBuffer()], { type: mime });
                    }
                } catch {
                    /* 继续 dev 代理 */
                }
            }
            if (import.meta.env.DEV && typeof window !== 'undefined') {
                try {
                    const proxyPath = `/api/image-proxy?url=${encodeURIComponent(s)}`;
                    const res = await fetch(proxyPath, { credentials: 'same-origin' });
                    if (res.ok) {
                        const blob = await res.blob();
                        if (blob.type.startsWith('image/')) return blob;
                    }
                } catch {
                    /* ignore */
                }
            }
        }
    } catch {
        /* ignore */
    }
    return null;
}

/**
 * 生图回传：写入 WebP preview 缩略图到本地 thumbnails/ 与 thumbnailStore，供节点预览窗口读取。
 * previewAssetId 通常为 taskId_mj_i；contentAssetId 为原图 assetId（taskId 或 taskId_i）。
 */
export async function persistGenResultPreviewThumbnail(
    imageUrl: string,
    previewAssetId: string,
    contentAssetId?: string
): Promise<string | null> {
    const previewId = String(previewAssetId || '').trim();
    if (!previewId) return null;
    const blob = await resolveImageSourceToBlob(imageUrl);
    if (!blob) return null;
    await persistHistoryListThumbnailLocal(previewId, blob, { forceReplace: true });
    const contentId = String(contentAssetId || '').trim();
    if (contentId && contentId !== previewId) {
        await persistHistoryListThumbnailLocal(contentId, blob, { forceReplace: true });
    }
    const { readLocalPreviewThumbnailAsUrl } = await import('./historyLocalAssetResolve');
    return (
        (await readLocalPreviewThumbnailAsUrl(previewId)) ||
        (contentId ? await readLocalPreviewThumbnailAsUrl(contentId) : null)
    );
}

const localHistoryListThumbnailInflight = new Map<string, Promise<boolean>>();

function trackLocalHistoryListThumbnailTask(id: string, task: Promise<boolean>): Promise<boolean> {
    localHistoryListThumbnailInflight.set(id, task);
    const cleanup = () => {
        if (localHistoryListThumbnailInflight.get(id) === task) {
            localHistoryListThumbnailInflight.delete(id);
        }
    };
    void task.then(cleanup, cleanup);
    return task;
}

export function persistHistoryListThumbnailLocal(
    contentId: string,
    imageSource: File | Blob,
    _options?: { forceReplace?: boolean }
): Promise<boolean> {
    const id = String(contentId || '').trim();
    if (!id) return Promise.resolve(false);
    const inflight = localHistoryListThumbnailInflight.get(id);
    if (inflight) return inflight;

    const task = persistHistoryListThumbnailLocalImpl(id, imageSource);
    return trackLocalHistoryListThumbnailTask(id, task);
}

async function persistHistoryListThumbnailLocalImpl(
    id: string,
    imageSource: File | Blob,
    alreadyScheduled = false,
): Promise<boolean> {
    try {
        const { localCacheManager } = await import('../hooks/useCacheDirectory');
        await localCacheManager.ensureRestored();
        if (!localCacheManager.isAvailable()) return false;
        if (localCacheManager.hasThumbnail(id, 'preview')) {
            // 已有可读 preview（jpg/webp 皆可）时保持物理路径稳定，即使调用方要求 forceReplace。
            // task/asset id 是不可变内容键；为格式升级删掉已绑到 DOM 的旧 jpg，会产生
            // asset.localhost 500，且 WebView 可能缓存该失败直到节点重新挂载。
            const existing = await localCacheManager.readThumbnail(id, 'preview').catch(() => null);
            if (existing) return true;
        }

        const work = async (): Promise<boolean> => {
            // 排队期间其它入口可能已写好；重查可避免无意义解码和覆盖。
            if (localCacheManager.hasThumbnail(id, 'preview')) {
                const existing = await localCacheManager.readThumbnail(id, 'preview').catch(() => null);
                if (existing) return true;
                // manifest 残留但文件确实丢失：只在空闲队列内清坏记录并重建。
                await localCacheManager.removeAsset(`preview_${id}`);
            }
            const thumbFile = await buildListPreviewFileFromBlob(
                imageSource,
                `preview-${id.replace(/[^\w.\-]+/g, '_').slice(0, 48)}`
            );
            const dataUrl = await fileToDataUrl(thumbFile);
            const ok = await localCacheManager.saveThumbnail(id, dataUrl, 'preview');
            if (ok) {
                try {
                    const { thumbnailStore } = await import('./thumbnailStore');
                    await thumbnailStore.storePreviewOnly(id, dataUrl);
                } catch {
                    /* 非致命 */
                }
            }
            return ok;
        };
        return alreadyScheduled ? await work() : await runLocalPreviewWork(work);
    } catch (e) {
        console.warn('[globalOssMaterial] 本地列表缩略图保存失败:', id, e);
        return false;
    }
}

/**
 * registerExistingAsset 的兜底缩略图链：把“读原图 → Worker 解码 → 写 preview”
 * 放在同一个本地队列槽中，避免先并发读出多张 4K Blob 再排队编码导致内存尖峰。
 */
export function persistHistoryListThumbnailFromLocalAsset(assetId: string): Promise<boolean> {
    const id = String(assetId || '').trim();
    if (!id) return Promise.resolve(false);
    const inflight = localHistoryListThumbnailInflight.get(id);
    if (inflight) return inflight;

    const task = runLocalPreviewWork(async (): Promise<boolean> => {
        try {
            const { localCacheManager } = await import('../hooks/useCacheDirectory');
            await localCacheManager.ensureRestored();
            if (!localCacheManager.isAvailable()) return false;
            if (localCacheManager.hasThumbnail(id, 'preview')) {
                const existing = await localCacheManager.readThumbnail(id, 'preview').catch(() => null);
                if (existing) return true;
            }
            const row = await localCacheManager.readAsset(id);
            if (!row?.blob?.size || !row.blob.type.startsWith('image/')) return false;
            return await persistHistoryListThumbnailLocalImpl(id, row.blob, true);
        } catch {
            return false;
        }
    });
    return trackLocalHistoryListThumbnailTask(id, task);
}

export async function persistGlobalOssListThumbnailLocal(
    contentId: string,
    imageSource: File | Blob,
    options?: { forceReplace?: boolean }
): Promise<boolean> {
    const id = String(contentId || '').trim();
    // 全局 OSS URL-only：不写本地 preview（与设置「不写 IndexedDB/本地缩略图」一致）
    if (!id || isGlobalOssUploadEnabled()) return false;
    return persistHistoryListThumbnailLocal(contentId, imageSource, options);
}

/** 历史/批量列表：优先读本地 preview 缩略图（data URL） */
export async function readHistoryHybridListThumbnail(
    item: Pick<HistoryItem, 'id' | '_assetId' | 'mjImages' | 'selectedMjImageIndex'> & {
        _mjAssetIds?: string[];
    },
    mjIndex?: number
): Promise<string | null> {
    const { readLocalPreviewThumbnailAsUrl } = await import('./historyLocalAssetResolve');
    const ids: string[] = [];
    const mjAssetIds = Array.isArray(item._mjAssetIds) ? item._mjAssetIds : [];
    if (typeof mjIndex === 'number') {
        if (mjAssetIds[mjIndex]) ids.push(String(mjAssetIds[mjIndex]));
        ids.push(`${item.id}_${mjIndex}`);
        ids.push(`${item.id}_mj_${mjIndex}`);
    } else if (item.mjImages && item.mjImages.length > 1) {
        const idx = item.selectedMjImageIndex ?? 0;
        if (mjAssetIds[idx]) ids.push(String(mjAssetIds[idx]));
        ids.push(`${item.id}_${idx}`);
        ids.push(`${item.id}_mj_${idx}`);
    }
    if (item._assetId) ids.push(item._assetId);
    ids.push(item.id);
    const seen = new Set<string>();
    for (const raw of ids) {
        const id = String(raw || '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const local = await readLocalPreviewThumbnailAsUrl(id);
        if (local) return local;
    }
    return null;
}

function inferImageBlobMime(blob: Blob, urlHint?: string): string {
    if (blob.type && blob.type.startsWith('image/') && blob.type !== 'application/octet-stream') {
        return blob.type;
    }
    const hint = String(urlHint || '').toLowerCase();
    if (hint.includes('.webp')) return 'image/webp';
    if (hint.includes('.png')) return 'image/png';
    if (hint.includes('.jpeg') || hint.includes('.jpg')) return 'image/jpeg';
    if (hint.includes('.gif')) return 'image/gif';
    if (hint.includes('/thumbnails/')) return 'image/webp';
    if (hint.includes('/images/')) return 'image/png';
    return 'image/png';
}

function isLikelyImageBlob(blob: Blob, urlHint?: string): boolean {
    if (blob.type && blob.type.startsWith('image/')) return true;
    const hint = String(urlHint || '').toLowerCase();
    if (hint.includes('/thumbnails/') || hint.includes('/images/')) return true;
    return /\.(jpe?g|png|webp|gif)(\?|$)/i.test(hint);
}

function normalizeImageBlob(blob: Blob, urlHint?: string): Blob {
    const mime = inferImageBlobMime(blob, urlHint);
    if (blob.type === mime) return blob;
    return new Blob([blob], { type: mime });
}

/** 旧数据：首次进入可视区时从 OSS 缩略图 URL 回填本地 preview_{id}（仅一次） */
export async function backfillGlobalOssListThumbnailFromOssUrl(
    contentId: string,
    ossThumbUrl: string,
    options?: { forceReplace?: boolean }
): Promise<boolean> {
    const id = String(contentId || '').trim();
    const url = normalizeOssPublicHttpUrl(String(ossThumbUrl || '').trim()) || '';
    if (!id || !url || !isOssPublicHttpUrl(url)) return false;
    if (isHistoryOssPublicUrlKnownMissing(url)) return false;
    try {
        const { localCacheManager } = await import('../hooks/useCacheDirectory');
        await localCacheManager.ensureRestored();
        if (
            localCacheManager.isAvailable() &&
            localCacheManager.hasThumbnail(id, 'preview') &&
            !options?.forceReplace &&
            (await isLocalListPreviewWebp(id))
        ) {
            return true;
        }
        let blob: Blob | null = null;
        try {
            const { downloadWithFallback } = await import('./tauriDownloader');
            blob = await downloadWithFallback(url, 60000);
        } catch (e) {
            if (isHistoryOssNotFoundError(e)) {
                markHistoryOssPublicUrlMissing(url);
                return false;
            }
        }
        if (!blob || !isLikelyImageBlob(blob, url)) return false;
        const needReplace =
            options?.forceReplace ||
            (localCacheManager.isAvailable() &&
                localCacheManager.hasThumbnail(id, 'preview') &&
                !(await isLocalListPreviewWebp(id)));
        return persistGlobalOssListThumbnailLocal(id, normalizeImageBlob(blob, url), {
            forceReplace: needReplace,
        });
    } catch (e) {
        if (isHistoryOssNotFoundError(e)) {
            markHistoryOssPublicUrlMissing(url);
            return false;
        }
        console.warn('[globalOssMaterial] OSS 缩略图回填本地失败:', id, e);
        return false;
    }
}

/**
 * 历史/批量：旧视频进入可视区时生成 WebP 列表封面并优先本地展示（不拉 mp4）。
 * 来源顺序：已有 WebP preview → OSS/HTTP 封面图 → 本地缓存 mp4 抽首帧。
 */
export async function ensureHistoryVideoListCoverWebp(
    item: Pick<
        HistoryItem,
        | 'id'
        | '_assetId'
        | 'thumbnailUrl'
        | 'videoPosterUrl'
        | '_ossThumbnailUrl'
        | 'url'
        | 'originalUrl'
        | '_ossRemoteUrl'
    >,
    opts?: { localVideoPlayUrl?: string | null }
): Promise<string | null> {
    const { isHistoryListMediaIoActive } = await import('./historyRemoteFetchGate');
    if (!isHistoryListMediaIoActive()) return null;
    const ids = [item._assetId, item.id].filter(Boolean) as string[];
    for (const cid of ids) {
        if (!isHistoryListMediaIoActive()) return null;
        if (await isLocalListPreviewWebp(cid)) {
            return readHistoryHybridListThumbnail(item);
        }
    }

    const thumbCandidates: string[] = [];
    for (const u of [
        pickHistoryOssThumbUrl(item),
        item._ossThumbnailUrl,
        item.thumbnailUrl,
        item.videoPosterUrl,
    ]) {
        if (u && isLikelyImageDisplayUrl(u) && !thumbCandidates.includes(u)) {
            thumbCandidates.push(u);
        }
    }

    const { localCacheManager } = await import('../hooks/useCacheDirectory');
    await localCacheManager.ensureRestored();
    const hasPreview = ids.some((cid) => localCacheManager.hasThumbnail(cid, 'preview'));
    const forceReplace = hasPreview && !(await isLocalListPreviewWebp(item.id));

    for (const ossThumb of thumbCandidates) {
        if (!isOssPublicHttpUrl(ossThumb)) continue;
        if (isHistoryOssPublicUrlKnownMissing(ossThumb)) continue;
        await backfillGlobalOssListThumbnailFromOssUrl(item.id, ossThumb, { forceReplace });
        const updated = await readHistoryHybridListThumbnail(item);
        if (updated) return updated;
    }

    for (const httpImg of thumbCandidates) {
        if (!/^https?:\/\//i.test(httpImg) || isOssPublicHttpUrl(httpImg)) continue;
        try {
            let blob: Blob | null = null;
            try {
                const { downloadWithFallback } = await import('./tauriDownloader');
                blob = await downloadWithFallback(httpImg, 60000);
            } catch {
                /* ignore */
            }
            if (blob && isLikelyImageBlob(blob, httpImg)) {
                await persistHistoryListThumbnailLocal(
                    item.id,
                    normalizeImageBlob(blob, httpImg),
                    { forceReplace: true }
                );
                const updated = await readHistoryHybridListThumbnail(item);
                if (updated) return updated;
            }
        } catch {
            /* ignore */
        }
    }

    const videoCandidates = [
        opts?.localVideoPlayUrl,
        item.url,
        item.originalUrl,
        item._ossRemoteUrl,
        pickHistoryOssOriginalUrl(item),
    ].filter((u): u is string => !!u && (/^https?:\/\//i.test(u) || isPlayableVideoDisplayUrl(u)));

    // 仅对「可能有 CORS」的公网 HTTPS 抽帧；阿里云/火山 TOS 等禁止（会 206 涨堆且必失败）
    const { captureVideoPosterDataUrl, isBrowserCorsHostileVideoUrl } = await import('./image');
    for (const playUrl of videoCandidates) {
        if (!/^https?:\/\//i.test(playUrl)) continue;
        if (/^https?:\/\/asset\.(localhost|tauri\.localhost)\b/i.test(playUrl)) continue;
        if (isBrowserCorsHostileVideoUrl(playUrl)) continue;
        try {
            const dataUrl = await captureVideoPosterDataUrl(playUrl);
            const posterBlob = await (await fetch(dataUrl)).blob();
            if (posterBlob.size > 0) {
                await persistHistoryListThumbnailLocal(item.id, posterBlob, { forceReplace: true });
                const updated = await readHistoryHybridListThumbnail(item);
                if (updated) return updated;
            }
        } catch {
            /* ignore */
        }
    }

    for (const playUrl of videoCandidates) {
        if (isOssPublicHttpUrl(playUrl)) continue;
        if (/^https?:\/\/asset\.(localhost|tauri\.localhost)\b/i.test(playUrl) || playUrl.startsWith('asset:')) {
            continue;
        }
        if (isBrowserCorsHostileVideoUrl(playUrl)) continue;
        if (!isPlayableVideoDisplayUrl(playUrl)) continue;
        try {
            const dataUrl = await captureVideoPosterDataUrl(playUrl);
            const posterBlob = await (await fetch(dataUrl)).blob();
            if (posterBlob.size > 0) {
                await persistHistoryListThumbnailLocal(item.id, posterBlob, { forceReplace: true });
                const updated = await readHistoryHybridListThumbnail(item);
                if (updated) return updated;
            }
        } catch {
            /* ignore */
        }
    }

    // 本地已落盘：统一入口优先读盘抽帧；CORS 敌对远程不传给浏览器 <video>
    try {
        const { ensureHistoryVideoPreviewThumbnailForAssetId } = await import('./historyOssBackup');
        const remoteHint =
            [item._ossRemoteUrl, item.originalUrl, item.url]
                .map((u) => String(u || '').trim())
                .find(
                    (u) =>
                        /^https?:\/\//i.test(u) &&
                        !/^https?:\/\/asset\.(localhost|tauri\.localhost)\b/i.test(u) &&
                        !isBrowserCorsHostileVideoUrl(u),
                ) || undefined;
        for (const cid of ids) {
            await ensureHistoryVideoPreviewThumbnailForAssetId(cid, { remotePlayUrl: remoteHint });
            const updated = await readHistoryHybridListThumbnail(item);
            if (updated) return updated;
        }
    } catch {
        /* ignore */
    }

    const posPlay = videoCandidates.find(
        (u) => isPosHostedHttpUrl(u) && isPlayableVideoDisplayUrl(u),
    );
    if (posPlay) {
        try {
            const poster = await extractAndUploadVideoPosterFromRemoteUrl(
                posPlay,
                String(item.id || 'video'),
            );
            if (poster.posterUrl && isLikelyImageDisplayUrl(poster.posterUrl)) {
                return poster.posterUrl;
            }
        } catch {
            /* 抽封面失败时列表仍显示播放图标，不把整段视频当封面 */
        }
    }

    return readHistoryHybridListThumbnail(item);
}

function historyListPreviewContentId(itemId: string, mjIndex?: number): string {
    return typeof mjIndex === 'number' ? `${itemId}_${mjIndex}` : itemId;
}

const historyImageCoverEnsureInflight = new Map<string, Promise<string | null>>();
/** 会话内已完成封面升级的任务，虚拟列表 remount 不再重复拉远程原图 */
const historyImageCoverEnsureDoneIds = new Set<string>();

export function markHistoryImageCoverEnsureDone(itemId: string): void {
    const id = String(itemId || '').trim();
    if (id) historyImageCoverEnsureDoneIds.add(id);
}

export function isHistoryImageCoverEnsureDone(itemId: string): boolean {
    return historyImageCoverEnsureDoneIds.has(String(itemId || '').trim());
}

/** 会话级：虚拟列表 remount 后同一任务不再重复发起封面升级 */
const historyImageCoverEnsureStartedIds = new Set<string>();

export function tryBeginHistoryImageCoverEnsure(itemId: string): boolean {
    const id = String(itemId || '').trim();
    if (!id || isHistoryImageCoverEnsureDone(id)) return false;
    if (historyImageCoverEnsureStartedIds.has(id)) return false;
    historyImageCoverEnsureStartedIds.add(id);
    return true;
}

export function resetHistoryImageCoverEnsure(itemId: string): void {
    const id = String(itemId || '').trim();
    if (!id) return;
    historyImageCoverEnsureDoneIds.delete(id);
    historyImageCoverEnsureStartedIds.delete(id);
}

async function persistHistoryListCoverThumbnail(
    contentId: string,
    blob: Blob,
    options?: { forceReplace?: boolean }
): Promise<boolean> {
    return persistHistoryListThumbnailLocal(contentId, blob, options);
}

function isInlineOrBlobImageUrl(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    return u.startsWith('blob:') || u.startsWith('data:image');
}

async function downloadImageBlobForListCover(url: string): Promise<Blob | null> {
    const u = String(url || '').trim();
    if (!u) return null;
    if (isOssPublicHttpUrl(u) && isHistoryOssPublicUrlKnownMissing(u)) return null;

    if (/^https?:\/\//i.test(u)) {
        try {
            const { peekSessionDownloadedBlob } = await import('./tauriDownloader');
            const sessionHit = peekSessionDownloadedBlob(u);
            if (sessionHit?.size && isLikelyImageBlob(sessionHit, u)) {
                return normalizeImageBlob(sessionHit, u);
            }
        } catch {
            /* ignore */
        }
        try {
            const { resolveLocalBlobByRemoteUrl } = await import('./historyLocalAssetResolve');
            const localBlob = await resolveLocalBlobByRemoteUrl(u);
            if (localBlob?.size && isLikelyImageBlob(localBlob, u)) {
                return normalizeImageBlob(localBlob, u);
            }
        } catch {
            /* ignore */
        }
    }

    try {
        return await withHistoryRemoteFetchGate(async () => {
            try {
                if (u.startsWith('blob:') || u.startsWith('data:image')) {
                    const res = await fetch(u);
                    if (res.ok) return await res.blob();
                    return null;
                }
                if (!/^https?:\/\//i.test(u)) return null;
                const { downloadWithFallback } = await import('./tauriDownloader');
                const blob = await downloadWithFallback(u, 60000);
                return isLikelyImageBlob(blob, u) ? normalizeImageBlob(blob, u) : blob;
            } catch (e) {
                if (isOssPublicHttpUrl(u) && isHistoryOssNotFoundError(e)) {
                    markHistoryOssPublicUrlMissing(u);
                }
            }
            return null;
        });
    } catch (e) {
        const { isHistoryListMediaIoCancelledError } = await import('./historyRemoteFetchGate');
        if (isHistoryListMediaIoCancelledError(e)) return null;
        throw e;
    }
}

/**
 * 历史/批量：旧图片进入可视区时生成/升级 WebP 列表缩略图（含 MJ 多图分格）。
 * 来源：已有 WebP preview → OSS/HTTP 缩略图 → 本地 images/ 原图。
 */
export async function ensureHistoryImageListCoverWebp(
    item: Pick<
        HistoryItem,
        | 'id'
        | '_assetId'
        | 'type'
        | 'ossUploaded'
        | '_globalOssUrlOnly'
        | 'thumbnailUrl'
        | '_ossThumbnailUrl'
        | 'url'
        | 'originalUrl'
        | '_ossRemoteUrl'
        | 'mjImages'
        | 'mjThumbnails'
    >,
    opts?: { localImageUrl?: string | null; mjIndex?: number }
): Promise<string | null> {
    if (item.type === 'video' || item.type === 'audio') return null;
    if (item._globalOssUrlOnly || isHistoryGlobalOssDisplay(item)) {
        markHistoryImageCoverEnsureDone(item.id);
        return null;
    }
    const { isHistoryListMediaIoActive } = await import('./historyRemoteFetchGate');
    if (!isHistoryListMediaIoActive()) return null;

    const mjIndex = opts?.mjIndex;
    const contentId = historyListPreviewContentId(item.id, mjIndex);
    if (typeof mjIndex !== 'number' && isHistoryImageCoverEnsureDone(item.id)) {
        return readHistoryHybridListThumbnail(item, mjIndex);
    }
    const inflightKey = `${contentId}:${mjIndex ?? 'main'}`;
    const inflight = historyImageCoverEnsureInflight.get(inflightKey);
    if (inflight) return inflight;

    const work = ensureHistoryImageListCoverWebpInner(item, opts, contentId, mjIndex);
    historyImageCoverEnsureInflight.set(inflightKey, work);
    try {
        return await work;
    } finally {
        if (historyImageCoverEnsureInflight.get(inflightKey) === work) {
            historyImageCoverEnsureInflight.delete(inflightKey);
        }
    }
}

async function ensureHistoryImageListCoverWebpInner(
    item: Pick<
        HistoryItem,
        | 'id'
        | '_assetId'
        | 'type'
        | 'ossUploaded'
        | '_globalOssUrlOnly'
        | 'thumbnailUrl'
        | '_ossThumbnailUrl'
        | 'url'
        | 'originalUrl'
        | '_ossRemoteUrl'
        | 'mjImages'
        | 'mjThumbnails'
    >,
    opts: { localImageUrl?: string | null; mjIndex?: number } | undefined,
    contentId: string,
    mjIndex: number | undefined
): Promise<string | null> {
    try {
        return await ensureHistoryImageListCoverWebpInnerWork(item, opts, contentId, mjIndex);
    } finally {
        if (typeof mjIndex !== 'number') {
            markHistoryImageCoverEnsureDone(item.id);
        } else {
            markHistoryImageCoverEnsureDone(contentId);
        }
    }
}

async function ensureHistoryImageListCoverWebpInnerWork(
    item: Pick<
        HistoryItem,
        | 'id'
        | '_assetId'
        | 'type'
        | 'ossUploaded'
        | '_globalOssUrlOnly'
        | 'thumbnailUrl'
        | '_ossThumbnailUrl'
        | 'url'
        | 'originalUrl'
        | '_ossRemoteUrl'
        | 'mjImages'
        | 'mjThumbnails'
    >,
    opts: { localImageUrl?: string | null; mjIndex?: number } | undefined,
    contentId: string,
    mjIndex: number | undefined
): Promise<string | null> {
    const previewIds = [...new Set([contentId, item._assetId, item.id].filter(Boolean) as string[])];

    for (const cid of previewIds) {
        if (await isLocalListPreviewWebp(cid)) {
            return readHistoryHybridListThumbnail(item, mjIndex);
        }
    }

    const thumbCandidates: string[] = [];
    if (typeof mjIndex === 'number') {
        const mjThumb = item.mjThumbnails?.[mjIndex];
        const mjImg = item.mjImages?.[mjIndex];
        if (mjThumb && isLikelyImageDisplayUrl(mjThumb)) thumbCandidates.push(mjThumb);
        if (mjImg && isLikelyImageDisplayUrl(mjImg)) thumbCandidates.push(mjImg);
    }
    for (const u of [
        pickHistoryOssThumbUrl(item),
        item._ossThumbnailUrl,
        item.thumbnailUrl,
        item.url,
        item.originalUrl,
    ]) {
        if (u && isLikelyImageDisplayUrl(u) && !thumbCandidates.includes(u)) {
            thumbCandidates.push(u);
        }
    }

    const { localCacheManager } = await import('../hooks/useCacheDirectory');
    await localCacheManager.ensureRestored();
    const hasOldPreview = previewIds.some((cid) => localCacheManager.hasThumbnail(cid, 'preview'));
    const forceReplace = hasOldPreview && !(await isLocalListPreviewWebp(contentId));
    const mjSlotAssetId =
        typeof mjIndex === 'number' && Array.isArray((item as HistoryItem)._mjAssetIds)
            ? String((item as HistoryItem & { _mjAssetIds?: string[] })._mjAssetIds?.[mjIndex] || '').trim()
            : '';
    const hasLocalOriginalAsset =
        localCacheManager.isAvailable() &&
        [
            mjSlotAssetId,
            item._assetId,
            item.id,
            ...(typeof mjIndex === 'number'
                ? [`${item.id}_mj_${mjIndex}`, `${item.id}_${mjIndex}`]
                : []),
        ].some((id) => !!id && localCacheManager.hasAsset(String(id)));

    const remoteUrlHints = [
        typeof mjIndex === 'number' ? item.mjImages?.[mjIndex] : undefined,
        pickHistoryOssOriginalUrl(item),
        item._ossRemoteUrl,
        item.originalUrl,
        item.url,
    ].filter((u): u is string => !!u && /^https?:\/\//i.test(u) && !/asset\.localhost/i.test(u));

    if (!hasLocalOriginalAsset && remoteUrlHints.length > 0) {
        try {
            const { resolveLocalBlobByRemoteUrl } = await import('./historyLocalAssetResolve');
            for (const remoteHint of remoteUrlHints) {
                const blob = await resolveLocalBlobByRemoteUrl(remoteHint);
                if (!blob?.size || !isLikelyImageBlob(blob, remoteHint)) continue;
                await persistHistoryListCoverThumbnail(
                    contentId,
                    normalizeImageBlob(blob, remoteHint),
                    { forceReplace: true }
                );
                markHistoryImageCoverEnsureDone(item.id);
                const updated = await readHistoryHybridListThumbnail(item, mjIndex);
                if (updated) return updated;
            }
        } catch {
            /* ignore */
        }
    }

    try {
        const { readLocalOriginalAssetBlob } = await import('./historyLocalAssetResolve');
        const remoteHint =
            (typeof mjIndex === 'number' ? item.mjImages?.[mjIndex] : undefined) ||
            pickHistoryOssOriginalUrl(item) ||
            item._ossRemoteUrl ||
            item.url;
        const assetIds =
            typeof mjIndex === 'number'
                ? [mjSlotAssetId, `${item.id}_mj_${mjIndex}`, `${item.id}_${mjIndex}`, item._assetId, item.id]
                : [item._assetId, item.id];
        for (const aid of [...new Set(assetIds.filter(Boolean) as string[])]) {
            const blob = await readLocalOriginalAssetBlob(aid, remoteHint);
            if (!blob || !isLikelyImageBlob(blob, remoteHint)) continue;
            await persistHistoryListCoverThumbnail(
                contentId,
                normalizeImageBlob(blob, remoteHint),
                { forceReplace: true }
            );
            const updated = await readHistoryHybridListThumbnail(item, mjIndex);
            if (updated) {
                markHistoryImageCoverEnsureDone(item.id);
                return updated;
            }
        }
    } catch {
        /* ignore */
    }

    if (hasLocalOriginalAsset) {
        // 有磁盘原图但尚无 WebP：走 Rust/convertFileSrc 生成，勿标记 done 后永久空白
        try {
            const { ensureLocalPreviewDisplayUrl } = await import('./historyLocalAssetResolve');
            for (const cid of previewIds) {
                const preview = await ensureLocalPreviewDisplayUrl(String(cid), { maxDim: 256 });
                if (preview) {
                    markHistoryImageCoverEnsureDone(item.id);
                    return preview;
                }
            }
        } catch {
            /* ignore */
        }
        const existing = await readHistoryHybridListThumbnail(item, mjIndex);
        if (existing) {
            markHistoryImageCoverEnsureDone(item.id);
            return existing;
        }
        // 仍无封面：不 mark done，允许下次可视区重试
        return null;
    }

    const localUrlCandidates = [
        opts?.localImageUrl,
        typeof mjIndex === 'number' ? item.mjImages?.[mjIndex] : undefined,
    ].filter(
        (u): u is string =>
            !!u && isLikelyImageDisplayUrl(u) && !isOssPublicHttpUrl(u) && isInlineOrBlobImageUrl(u)
    );

    for (const localUrl of localUrlCandidates) {
        const blob = await downloadImageBlobForListCover(localUrl);
        if (blob && isLikelyImageBlob(blob, localUrl)) {
            await persistHistoryListCoverThumbnail(contentId, blob, { forceReplace: true });
            const updated = await readHistoryHybridListThumbnail(item, mjIndex);
            if (updated) return updated;
        }
    }

    for (const thumbUrl of thumbCandidates) {
        if (!isOssPublicHttpUrl(thumbUrl)) continue;
        if (isHistoryOssPublicUrlKnownMissing(thumbUrl)) continue;
        await backfillGlobalOssListThumbnailFromOssUrl(contentId, thumbUrl, { forceReplace });
        const updated = await readHistoryHybridListThumbnail(item, mjIndex);
        if (updated) return updated;
    }

    for (const origUrl of [
        pickHistoryOssOriginalUrl(item),
        item._ossRemoteUrl,
        item.originalUrl,
    ]) {
        if (!origUrl || !isOssPublicHttpUrl(origUrl)) continue;
        if (isHistoryOssPublicUrlKnownMissing(origUrl)) continue;
        const blob = await downloadImageBlobForListCover(origUrl);
        if (blob && isLikelyImageBlob(blob, origUrl)) {
            await persistHistoryListCoverThumbnail(contentId, blob, { forceReplace: true });
            const updated = await readHistoryHybridListThumbnail(item, mjIndex);
            if (updated) return updated;
        }
    }

    for (const thumbUrl of thumbCandidates) {
        if (!/^https?:\/\//i.test(thumbUrl) || isOssPublicHttpUrl(thumbUrl)) continue;
        if (hasLocalOriginalAsset) continue;
        const blob = await downloadImageBlobForListCover(thumbUrl);
        if (blob && isLikelyImageBlob(blob, thumbUrl)) {
            await persistHistoryListCoverThumbnail(contentId, blob, { forceReplace: true });
            markHistoryImageCoverEnsureDone(item.id);
            const updated = await readHistoryHybridListThumbnail(item, mjIndex);
            if (updated) return updated;
        }
    }

    return readHistoryHybridListThumbnail(item, mjIndex);
}

/** 列表展示 URL：本地缩略图优先，否则 OSS thumbnails/（跳过已知 404） */
export function pickHistoryHybridListThumb(
    item: HistoryOssUrlSource,
    localThumb: string | null | undefined
): string | undefined {
    if (localThumb) return localThumb;
    const oss = pickHistoryOssThumbUrl(item);
    if (oss && isHistoryOssPublicUrlKnownMissing(oss)) return undefined;
    return oss || undefined;
}

/** 历史/批量：视频列表封面（本地 WebP/blob 优先，避免闪黑与重复 OSS 出网） */
export function pickHistoryVideoListCoverUrl(
    ...candidates: (string | undefined | null)[]
): string | undefined {
    for (const u of candidates) {
        if (u && !isOssPublicHttpUrl(u) && isLikelyImageDisplayUrl(u)) return u;
    }
    for (const u of candidates) {
        if (u && isLikelyImageDisplayUrl(u)) return u;
    }
    return undefined;
}

export type GlobalMaterialUploadResult = {
    /** 原图 / 视频 / 音频直链（images 或 videos） */
    remoteUrl: string;
    /**
     * 画布展示用：
     * - 图片：thumbnails/
     * - 视频：首帧封面 thumbnails/（抽帧失败时回退 videos/ 同 remoteUrl）
     * - 音频：同 remoteUrl
     */
    displayUrl: string;
    mediaType: 'image' | 'video' | 'audio';
    /** 上传前从本地文件读取的原图像素（避免画布再 HTTP 探测 images/ 原图） */
    imageWidth?: number;
    imageHeight?: number;
    /** 视频封面 HTTPS（thumbnails/）；与 displayUrl 一致时有值 */
    posterUrl?: string;
};

/** 从本地图片 File 读取像素尺寸（上传阶段调用，不发起网络请求） */
export async function readImageFilePixelSize(
    file: File
): Promise<{ width: number; height: number } | null> {
    try {
        if (typeof createImageBitmap === 'function') {
            const bmp = await createImageBitmap(file);
            const w = bmp.width;
            const h = bmp.height;
            bmp.close();
            if (w > 0 && h > 0) return { width: w, height: h };
        }
    } catch {
        /* fallback */
    }
    return new Promise((resolve) => {
        const objectUrl = URL.createObjectURL(file);
        const img = new Image();
        const timer = setTimeout(() => {
            URL.revokeObjectURL(objectUrl);
            resolve(null);
        }, 15000);
        img.onload = () => {
            clearTimeout(timer);
            URL.revokeObjectURL(objectUrl);
            const w = img.naturalWidth || img.width || 0;
            const h = img.naturalHeight || img.height || 0;
            resolve(w > 0 && h > 0 ? { width: w, height: h } : null);
        };
        img.onerror = () => {
            clearTimeout(timer);
            URL.revokeObjectURL(objectUrl);
            resolve(null);
        };
        img.src = objectUrl;
    });
}

/** 上传图片：原图 → images/，缩略图 → thumbnails/（同文件指纹复用已有 URL） */
export async function uploadGlobalMaterialImage(file: File): Promise<GlobalMaterialUploadResult> {
    const cached = await tryReuseGlobalOssUploadFromFile(file, 'image');
    if (cached) return cached;

    const pixelSize = await readImageFilePixelSize(file);
    const remoteUrl = await uploadFileToGlobalMaterialImagesOss(file);
    const thumbFile = await buildThumbnailFileFromImageFile(file);
    const displayUrl = await uploadFileToGlobalMaterialThumbnailsOss(thumbFile);
    const result: GlobalMaterialUploadResult = {
        remoteUrl,
        displayUrl,
        mediaType: 'image',
        imageWidth: pixelSize?.width,
        imageHeight: pixelSize?.height,
    };
    await rememberGlobalOssUploadForFile(file, result);
    return result;
}

/**
 * 从本地视频 File 抽约 1s 帧 → list preview → thumbnails/。
 * 必须在仍持有 File/blob 时调用：上传后的 OSS mp4 无 CORS，浏览器无法再抽帧。
 * 对齐 uploadRemoteVideoResultToGlobalOss 既有封面链。
 */
async function extractAndUploadVideoPosterFromLocalFile(
    file: File,
    fileBaseName: string
): Promise<{ posterUrl?: string; imageWidth?: number; imageHeight?: number }> {
    const safeBase = String(fileBaseName || 'video')
        .replace(/[^\w.\-]+/g, '_')
        .slice(0, 64) || 'video';
    const previewObjectUrl = URL.createObjectURL(file);
    try {
        const { captureVideoPosterFrame } = await import('./image');
        const frame = await captureVideoPosterFrame(previewObjectUrl);
        if (!frame?.dataUrl) return {};
        let imageWidth: number | undefined;
        let imageHeight: number | undefined;
        if (frame.width > 0 && frame.height > 0) {
            imageWidth = frame.width;
            imageHeight = frame.height;
        }
        const posterResp = await fetch(frame.dataUrl);
        const posterBlob = await posterResp.blob();
        const posterPreviewFile = await buildListPreviewFileFromBlob(
            posterBlob,
            `${safeBase}-poster`
        );
        if (posterPreviewFile.size > 0) {
            await persistGlobalOssListThumbnailLocal(fileBaseName, posterPreviewFile);
        }
        // 视频封面本身已是 512px 缩略图，直传 thumbnails/ 避免二次编码与冗余 images/ 副本
        const posterRawUrl = await uploadFileToGlobalMaterialThumbnailsOss(posterPreviewFile);
        const posterUrl = normalizeOssPublicHttpUrl(posterRawUrl) || undefined;
        return { posterUrl, imageWidth, imageHeight };
    } catch (e) {
        console.warn('[globalOssMaterial] 视频首帧封面上传 OSS 失败:', e);
        return {};
    } finally {
        try {
            URL.revokeObjectURL(previewObjectUrl);
        } catch {
            /* ignore */
        }
    }
}

function videoUploadBaseName(file: File): string {
    const raw = String(file.name || 'video').replace(/\.[^.]+$/, '').trim();
    return raw || 'video';
}

/**
 * 图床截帧 JPEG（小图）下载 → list preview → thumbnails/。
 * 失败时软回退：直接返回截帧 URL（可作 img src，不下整片 mp4）。
 */
async function extractAndUploadVideoPosterFromCdnFrame(
    playUrl: string,
    fileBaseName: string,
): Promise<{ posterUrl?: string; imageWidth?: number; imageHeight?: number }> {
    const frameUrl = buildOssVideoFramePosterUrl(playUrl);
    if (!frameUrl) return {};
    const safeBase =
        String(fileBaseName || 'video')
            .replace(/[^\w.\-]+/g, '_')
            .slice(0, 64) || 'video';
    try {
        const { downloadWithFallback } = await import('./tauriDownloader');
        // 截帧响应为 JPEG（通常 <200KB），禁止把裸 mp4 当源
        const blob = await downloadWithFallback(frameUrl, 60000, { cacheResult: false });
        if (blob && blob.size > 0 && blob.size < 8 * 1024 * 1024) {
            const type = String(blob.type || '').toLowerCase();
            const looksImage =
                type.startsWith('image/') ||
                (!type && blob.size < 2 * 1024 * 1024);
            if (looksImage) {
                const posterPreviewFile = await buildListPreviewFileFromBlob(
                    blob,
                    `${safeBase}-poster`,
                );
                if (posterPreviewFile.size > 0) {
                    await persistGlobalOssListThumbnailLocal(fileBaseName, posterPreviewFile);
                }
                const posterRawUrl = await uploadFileToGlobalMaterialThumbnailsOss(posterPreviewFile);
                const posterUrl = normalizeOssPublicHttpUrl(posterRawUrl) || undefined;
                if (posterUrl) return { posterUrl };
            }
        }
    } catch (e) {
        console.warn('[globalOssMaterial] 图床视频截帧下载/上传失败，软回退截帧 URL:', safeBase, e);
    }
    // 软回退：img src=截帧 URL，仍不下整片
    return { posterUrl: frameUrl };
}

/**
 * 远程 HTTPS 视频 → 封面 thumbnails/（整片 mp4 不进 WebView）。
 * 优先图床截帧（七牛 vframe / 阿里云 video/snapshot，不依赖本机 ffmpeg）；
 * 再尝试 Rust/ffmpeg；最后软回退截帧 URL。
 */
export async function extractAndUploadVideoPosterFromRemoteUrl(
    playUrl: string,
    fileBaseName: string,
): Promise<{ posterUrl?: string; imageWidth?: number; imageHeight?: number }> {
    const sourceUrl = String(playUrl || '').trim();
    if (!/^https?:\/\//i.test(sourceUrl)) return {};
    const safeBase =
        String(fileBaseName || 'video')
            .replace(/[^\w.\-]+/g, '_')
            .slice(0, 64) || 'video';

    let softCdnPoster = '';

    // 1) 图床截帧（本机无 ffmpeg 时的主路径；用户环境多为七牛）
    if (buildOssVideoFramePosterUrl(sourceUrl)) {
        const fromCdn = await extractAndUploadVideoPosterFromCdnFrame(sourceUrl, safeBase);
        if (fromCdn.posterUrl && !isOssVideoFrameProcessUrl(fromCdn.posterUrl)) {
            return fromCdn;
        }
        if (fromCdn.posterUrl) softCdnPoster = fromCdn.posterUrl;
    }

    // 2) Rust/ffmpeg（可选增强；无 ffmpeg 时静默失败）
    if (isTauriEnvironment()) {
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const result = await invoke<{
                jpegBase64?: string;
                jpeg_base64?: string;
                width?: number;
                height?: number;
            }>('extract_remote_video_poster_jpeg', {
                args: { sourceUrl, maxDim: 512 },
            });
            const b64 = String(result?.jpegBase64 || result?.jpeg_base64 || '').trim();
            if (b64) {
                const binary = atob(b64);
                const bytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
                const posterBlob = new Blob([bytes], { type: 'image/jpeg' });
                if (posterBlob.size) {
                    const posterPreviewFile = await buildListPreviewFileFromBlob(
                        posterBlob,
                        `${safeBase}-poster`,
                    );
                    if (posterPreviewFile.size > 0) {
                        await persistGlobalOssListThumbnailLocal(fileBaseName, posterPreviewFile);
                    }
                    const posterRawUrl = await uploadFileToGlobalMaterialThumbnailsOss(posterPreviewFile);
                    const posterUrl = normalizeOssPublicHttpUrl(posterRawUrl) || undefined;
                    if (posterUrl) {
                        const imageWidth =
                            typeof result?.width === 'number' && result.width > 0
                                ? result.width
                                : undefined;
                        const imageHeight =
                            typeof result?.height === 'number' && result.height > 0
                                ? result.height
                                : undefined;
                        return { posterUrl, imageWidth, imageHeight };
                    }
                }
            }
        } catch (e) {
            console.warn('[globalOssMaterial] Rust 远程视频抽封面失败:', safeBase, e);
        }
    }

    // 3) 软回退截帧 URL（可显示封面；heal 仍可后续升格为 thumbnails/）
    if (softCdnPoster) return { posterUrl: softCdnPoster };
    return extractAndUploadVideoPosterFromCdnFrame(sourceUrl, safeBase);
}

/** 上传视频：videos/ + 本地抽帧封面 → thumbnails/（展示优先封面） */
export async function uploadGlobalMaterialVideo(file: File): Promise<GlobalMaterialUploadResult> {
    const cached = await tryReuseGlobalOssUploadFromFile(file, 'video');
    if (cached) {
        const remoteUrl = normalizeOssPublicHttpUrl(cached.remoteUrl) || cached.remoteUrl;
        const displayUrl = normalizeOssPublicHttpUrl(cached.displayUrl) || cached.displayUrl;
        const hasPoster =
            Boolean(cached.posterUrl) ||
            (Boolean(displayUrl) && displayUrl !== remoteUrl && !/\/videos\//i.test(displayUrl));
        // 旧缓存仅有 mp4：持有 File 时补抽封面并回写指纹缓存
        if (!hasPoster) {
            const poster = await extractAndUploadVideoPosterFromLocalFile(
                file,
                videoUploadBaseName(file)
            );
            if (poster.posterUrl) {
                const result: GlobalMaterialUploadResult = {
                    remoteUrl,
                    displayUrl: poster.posterUrl,
                    mediaType: 'video',
                    posterUrl: poster.posterUrl,
                    imageWidth: poster.imageWidth ?? cached.imageWidth,
                    imageHeight: poster.imageHeight ?? cached.imageHeight,
                };
                await rememberGlobalOssUploadForFile(file, result);
                return result;
            }
        }
        return {
            ...cached,
            remoteUrl,
            displayUrl,
            ...(hasPoster && displayUrl !== remoteUrl ? { posterUrl: cached.posterUrl || displayUrl } : {}),
        };
    }

    const remoteUrlRaw = await uploadFileToGlobalMaterialVideosOss(file);
    const remoteUrl = normalizeOssPublicHttpUrl(remoteUrlRaw) || remoteUrlRaw;
    const poster = await extractAndUploadVideoPosterFromLocalFile(file, videoUploadBaseName(file));
    const posterUrl = poster.posterUrl;
    const result: GlobalMaterialUploadResult = {
        remoteUrl,
        displayUrl: posterUrl || remoteUrl,
        mediaType: 'video',
        imageWidth: poster.imageWidth,
        imageHeight: poster.imageHeight,
        ...(posterUrl ? { posterUrl } : {}),
    };
    await rememberGlobalOssUploadForFile(file, result);
    return result;
}

/** 音频上传 Music/（生成音乐、语音合成与全局 OSS 音频） */
export async function uploadGlobalMaterialAudio(file: File): Promise<GlobalMaterialUploadResult> {
    const cached = await tryReuseGlobalOssUploadFromFile(file, 'audio');
    if (cached) return cached;

    const remoteUrl = await uploadFileToGlobalMaterialMusicOss(file);
    const result: GlobalMaterialUploadResult = { remoteUrl, displayUrl: remoteUrl, mediaType: 'audio' };
    await rememberGlobalOssUploadForFile(file, result);
    return result;
}

export type GenResultOssPair = {
    remoteUrl: string;
    /** 图片为 thumbnails/；视频为首帧封面图 URL（列表展示用） */
    displayUrl: string;
    posterUrl?: string;
    /** 上传前从原图 blob 读取的像素（非 thumbnails/ 尺寸） */
    imageWidth?: number;
    imageHeight?: number;
};

export function formatImagePixelSizeLabel(w: number, h: number): string | undefined {
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return undefined;
    return `${Math.round(w)}×${Math.round(h)}`;
}

const OSS_THUMB_MAX_EDGE = LIST_PREVIEW_MAX_EDGE;

/**
 * 是否为 OSS 缩略图常见像素，用于避免写入 previewActualSize。
 * - 长边约 512（含余量）
 * - 宽/高任一边贴 512、另一边略大（如按宽 512 缩放的竖图 512×683，对应 2K 3:4 的 1728×2304）
 */
export function isLikelyOssThumbnailPixelSize(width: number, height: number): boolean {
    if (width <= 0 || height <= 0) return false;
    const max = Math.max(width, height);
    if (max <= OSS_THUMB_MAX_EDGE + 48) return true;
    // 真 2K 原图长边远超 512×2；贴边 512 的多为缩略图误测
    if (
        (width === OSS_THUMB_MAX_EDGE || height === OSS_THUMB_MAX_EDGE) &&
        max <= OSS_THUMB_MAX_EDGE * 2 + 64
    ) {
        return true;
    }
    return false;
}

/** 紧凑绘画节点预览窗：是否为缩略图展示 URL（排除 OSS images/ 原图链） */
export function isGenNodeCanvasThumbDisplayUrl(
    url: string | undefined | null,
    options?: { fullUrlHint?: string }
): boolean {
    const u = String(url || '').trim();
    if (!u) return false;
    if (/\/thumbnails\//i.test(u) || /(?:[/\\]|%5[cC])thumbnails(?:[/\\]|%5[cC])/i.test(u)) return true;
    // Rust 直传后的服务端按需缩放 URL：不产生前端 Blob，也可作为轻量预览。
    if (/(?:\?|&)x-oss-process=image\/resize/i.test(u) || /(?:\?|&)imageView2\/2\/w\/\d+/i.test(u)) {
        return true;
    }
    // Tauri convertFileSrc：thumbnails/preview 可挂窗；images/ 原图禁止
    if (isTauriAssetProtocolUrl(u)) {
        if (isTauriLocalPreviewDisplayUrl(u)) return true;
        if (isTauriLocalOriginalImageUrl(u)) return false;
        return false;
    }
    if (isOssPublicHttpUrl(u) && /\/images\//i.test(u)) return false;
    const full = String(options?.fullUrlHint || '').trim();
    if (full) {
        if (u === full) return false;
        const nu = isOssPublicHttpUrl(u) ? normalizeOssPublicHttpUrl(u) || u : u;
        const nf = isOssPublicHttpUrl(full) ? normalizeOssPublicHttpUrl(full) || full : full;
        if (nu === nf) return false;
    }
    if (u.startsWith('content_ref:')) return true;
    if (u.startsWith('blob:') || u.startsWith('data:')) return true;
    if (/^https?:\/\//i.test(u)) return false;
    return false;
}

export function extractPreviewActualSizeFromOssSettings(
    settings?: Record<string, unknown> | null
): string | undefined {
    if (!settings) return undefined;
    for (const key of ['previewActualSize', 'imageSize', 'previewSize'] as const) {
        const v = settings[key];
        if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return undefined;
}

export function extractPreviewActualSizeFromOssPack(
    ossPack?: Pick<GenOssPack, 'ossSettings' | 'imageWidth' | 'imageHeight'> | null
): string | undefined {
    if (!ossPack) return undefined;
    const fromSettings = extractPreviewActualSizeFromOssSettings(ossPack.ossSettings);
    if (fromSettings) return fromSettings;
    const w = ossPack.imageWidth;
    const h = ossPack.imageHeight;
    if (typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0) {
        return formatImagePixelSizeLabel(w, h);
    }
    return undefined;
}

/** 从节点或 images/ URL 解析原图分辨率标签 */
export async function resolveOssOriginalPreviewSizeLabel(
    sourceNode: CanvasNode | null | undefined,
    remoteUrlHint?: string | null,
    options?: { preferRemoteProbe?: boolean }
): Promise<string | undefined> {
    const readFromSettings = (): string | undefined => {
        const fromSettings = extractPreviewActualSizeFromOssSettings(
            (sourceNode?.settings || {}) as Record<string, unknown>
        );
        if (!fromSettings) return undefined;
        const parsed = parsePreviewSizeLabel(fromSettings);
        if (parsed && !isLikelyOssThumbnailPixelSize(parsed.w, parsed.h)) {
            return fromSettings;
        }
        return undefined;
    };

    const remote =
        String(remoteUrlHint || '').trim() ||
        getGenNodeOssOriginalUrl(sourceNode ?? null) ||
        '';

    if (options?.preferRemoteProbe && remote && /^https?:\/\//i.test(remote)) {
        const dims = await probeHttpImageDimensions(remote);
        if (dims && dims.width > 0 && dims.height > 0) {
            return formatImagePixelSizeLabel(dims.width, dims.height) || readFromSettings();
        }
        return readFromSettings();
    }

    const fromSettings = readFromSettings();
    if (fromSettings) return fromSettings;
    if (!remote || !/^https?:\/\//i.test(remote)) return undefined;
    const dims = await probeHttpImageDimensions(remote);
    if (!dims || dims.width <= 0 || dims.height <= 0) return undefined;
    return formatImagePixelSizeLabel(dims.width, dims.height) || undefined;
}

function parsePreviewSizeLabel(label: unknown): { w: number; h: number } | null {
    if (typeof label !== 'string') return null;
    const m = label.trim().match(/^(\d+)\s*[×xX]\s*(\d+)$/);
    if (!m) return null;
    const w = Number(m[1]);
    const h = Number(m[2]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
    return { w, h };
}

function collectGenNodeContentAssetIdCandidates(
    node: CanvasNode,
    imageIndex: number
): string[] {
    const settings = (node.settings || {}) as Record<string, unknown>;
    const generated = (settings.generatedImages as Array<{ id?: string; assetId?: string; fullUrl?: string }> | undefined) || [];
    const gi = generated[Math.min(imageIndex, Math.max(0, generated.length - 1))];
    const mjIds = Array.isArray(settings._mjAssetIds)
        ? (settings._mjAssetIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
        : [];
    const previewIds = Array.isArray(settings._mjPreviewAssetIds)
        ? (settings._mjPreviewAssetIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
        : [];
    const raw = [
        typeof settings._contentAssetId === 'string' ? settings._contentAssetId : '',
        (node as CanvasNode & { _contentAssetId?: string })._contentAssetId || '',
        gi?.assetId || '',
        mjIds[imageIndex] || '',
        previewIds[imageIndex] || '',
    ].filter(Boolean);
    return Array.from(new Set(raw));
}

/**
 * 绘画节点：解析原图像素（本地缓存 / OSS images/ / assetStore），避免把 256px 缩略图尺寸写入标题栏。
 */
export async function probeGenNodeOriginalImageDimensions(
    node: CanvasNode,
    options?: { imageIndex?: number; displaySrc?: string; remoteUrlHint?: string }
): Promise<{ width: number; height: number } | null> {
    const imageIndex = Math.max(0, Number(options?.imageIndex ?? (node.settings as Record<string, unknown>)?.selectedMjImageIndex ?? 0));
    const settings = (node.settings || {}) as Record<string, unknown>;
    const generated = (settings.generatedImages as Array<{ fullUrl?: string }> | undefined) || [];
    const gi = generated[Math.min(imageIndex, Math.max(0, generated.length - 1))];
    const contentUrl = String(node.content || '').trim();
    const ossThumb = String(settings._ossThumbnailUrl || '').trim();
    const displaySrcOpt = String(options?.displaySrc || '').trim();
    const displayIsThumb =
        /\/thumbnails\//i.test(contentUrl) ||
        /\/thumbnails\//i.test(ossThumb) ||
        /\/thumbnails\//i.test(displaySrcOpt);
    const sizeLooksThumbDerived = (w: number, h: number) =>
        isLikelyOssThumbnailPixelSize(w, h) ||
        // 展示链是 thumbnails/ 时，任一边贴 LIST_PREVIEW_MAX_EDGE(512) 多为缩略图误写入
        (displayIsThumb && (w === LIST_PREVIEW_MAX_EDGE || h === LIST_PREVIEW_MAX_EDGE));

    const fromSettings = extractPreviewActualSizeFromOssSettings(settings);
    if (fromSettings) {
        const parsed = parsePreviewSizeLabel(fromSettings);
        if (parsed && !sizeLooksThumbDerived(parsed.w, parsed.h)) {
            return { width: parsed.w, height: parsed.h };
        }
    }

    const ossOrig = getGenNodeOssOriginalUrl(node, imageIndex);
    const remoteHint =
        String(options?.remoteUrlHint || '').trim() ||
        String(gi?.fullUrl || '').trim() ||
        ossOrig ||
        '';
    const remoteCandidates = [
        ossOrig,
        remoteHint,
        String(settings._ossRemoteUrl || '').trim(),
        resolveGlobalOssThumbnailToOriginalUrl(displaySrcOpt),
        resolveGlobalOssThumbnailToOriginalUrl(contentUrl),
        resolveGlobalOssThumbnailToOriginalUrl(ossThumb),
    ]
        .map((u) => String(u || '').trim())
        .filter((u) => u && /^https?:\/\//i.test(u) && !/\/thumbnails\//i.test(u));
    for (const remote of remoteCandidates) {
        const dims = await probeHttpImageDimensionsForLayout(undefined, remote);
        if (dims && dims.width > 0 && dims.height > 0 && !isLikelyOssThumbnailPixelSize(dims.width, dims.height)) {
            return dims;
        }
    }

    const { readLocalOriginalAssetBlob } = await import('./historyLocalAssetResolve');
    const { getImageDimensionsFromBlob } = await import('./helpers');
    for (const assetId of collectGenNodeContentAssetIdCandidates(node, imageIndex)) {
        try {
            const blob = await readLocalOriginalAssetBlob(assetId, remoteHint || remoteCandidates[0] || undefined);
            if (!blob?.size) continue;
            const dims = await getImageDimensionsFromBlob(blob);
            if (dims.width > 0 && dims.height > 0 && !isLikelyOssThumbnailPixelSize(dims.width, dims.height)) {
                return dims;
            }
        } catch {
            /* try next */
        }
    }

    try {
        const { assetStore } = await import('./assetStore');
        await assetStore.init();
        for (const assetId of collectGenNodeContentAssetIdCandidates(node, imageIndex)) {
            try {
                const blob = await assetStore.getAssetBlob(assetId);
                if (!blob?.size) continue;
                const dims = await getImageDimensionsFromBlob(blob);
                if (dims.width > 0 && dims.height > 0 && !isLikelyOssThumbnailPixelSize(dims.width, dims.height)) {
                    return dims;
                }
            } catch {
                /* try next */
            }
        }
    } catch {
        /* ignore */
    }

    const displaySrc = displaySrcOpt;
    if (displaySrc.startsWith('blob:')) {
        try {
            const { getFullBlobForDisplayUrl, getOriginalDimensionsForDisplayUrl } = await import('./helpers');
            const mapped = getOriginalDimensionsForDisplayUrl(displaySrc);
            if (mapped && mapped.width > 0 && !isLikelyOssThumbnailPixelSize(mapped.width, mapped.height)) {
                return mapped;
            }
            const relPath = settings._compactOriginalRelPath as string | undefined;
            const assetHint = collectGenNodeContentAssetIdCandidates(node, imageIndex)[0];
            const full = await getFullBlobForDisplayUrl(displaySrc, assetHint ?? null, relPath ?? null);
            if (full) {
                const dims = await getImageDimensionsFromBlob(full);
                if (dims.width > 0 && dims.height > 0 && !isLikelyOssThumbnailPixelSize(dims.width, dims.height)) {
                    return dims;
                }
            }
        } catch {
            /* ignore */
        }
    }

    return null;
}

/** 绘画节点标题栏：原图分辨率文案（非缩略图） */
export async function resolveGenImageOriginalSizeLabel(
    node: CanvasNode,
    options?: { imageIndex?: number; displaySrc?: string; remoteUrlHint?: string }
): Promise<string | undefined> {
    const dims = await probeGenNodeOriginalImageDimensions(node, options);
    if (!dims || dims.width <= 0 || dims.height <= 0) return undefined;
    return formatImagePixelSizeLabel(dims.width, dims.height);
}

/** 生成节点 / 历史：标题栏与实际分辨率（来自原图，非 256px 缩略图） */
export function buildOssGenPreviewSizeSettings(
    pairs: Pick<GenResultOssPair, 'imageWidth' | 'imageHeight' | 'remoteUrl'>[]
): Record<string, unknown> {
    const first = pairs.find(
        (p) =>
            typeof p.imageWidth === 'number' &&
            typeof p.imageHeight === 'number' &&
            p.imageWidth > 0 &&
            p.imageHeight > 0
    );
    if (!first) return {};
    const label = formatImagePixelSizeLabel(first.imageWidth!, first.imageHeight!);
    if (!label) return {};
    return { previewActualSize: label, previewSize: label, imageSize: label };
}

/** 上传阶段未读到像素时，HTTP 探测 images/ 原图 */
export async function resolveOssGenPreviewSizeSettings(
    pairs: GenResultOssPair[]
): Promise<Record<string, unknown>> {
    const fromUpload = buildOssGenPreviewSizeSettings(pairs);
    if (fromUpload.previewActualSize) return fromUpload;
    const remote = String(pairs[0]?.remoteUrl || '').trim();
    if (!remote || !/^https?:\/\//i.test(remote)) return {};
    const dims = await probeHttpImageDimensions(remote);
    if (!dims || dims.width <= 0 || dims.height <= 0) return {};
    const label = formatImagePixelSizeLabel(dims.width, dims.height);
    return label ? { previewActualSize: label, previewSize: label, imageSize: label } : {};
}

export type OssImageDisplayReadyPartial = {
    displayUrl: string;
    imageWidth?: number;
    imageHeight?: number;
    /** 多图时的槽位；complete 链仅对 index===0 提前上屏 */
    index?: number;
};

export type UploadRemoteImageToGlobalOssOptions = {
    /** 缩略图 thumbnails/ 已就绪（原图 images/ 可能仍在上传） */
    onDisplayReady?: (partial: OssImageDisplayReadyPartial) => void;
    /** 透传给 onDisplayReady */
    resultIndex?: number;
};

function guessImageMimeExtFromUrl(sourceUrl: string): { mime: string; ext: string } {
    const cleanPath = sourceUrl.split(/[?#]/, 1)[0]?.toLowerCase() || '';
    const mime = /\.jpe?g$/.test(cleanPath)
        ? 'image/jpeg'
        : /\.webp$/.test(cleanPath)
          ? 'image/webp'
          : /\.gif$/.test(cleanPath)
            ? 'image/gif'
            : 'image/png';
    const ext = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1] || 'png';
    return { mime, ext };
}

function isOssImageAssetUrlForListCover(url: string): boolean {
    const lower = String(url || '').toLowerCase();
    if (!lower) return false;
    if (/\.(mp4|webm|mov|m4v)(\?|$)/i.test(lower) || lower.includes('/videos/')) return false;
    return (
        /\/images\//i.test(lower) ||
        /\.(jpe?g|png|webp|gif|bmp)(\?|$)/i.test(lower)
    );
}

/** 七牛公网 HEAD / imageView2 探测易 400，禁止走渲染进程探测链（刷控制台 + 卡顿）。 */
function shouldSkipQiniuHttpProbe(url?: string | null): boolean {
    if (getMediaHostingProvider(loadMediaHostingOssConfig()) === 'qiniu') return true;
    const u = String(url || '').trim();
    if (!u) return false;
    if (/(?:\?|&)imageView2\//i.test(u)) return true;
    if (isPosHostedHttpUrl(u)) return true;
    return isQiniuPublicHttpUrl(u);
}

/** Rust 直传后使用图床按需缩放 URL，不在 WebView 中下载原图生成缩略图。 */
function buildRemoteTransferDisplayUrl(remoteUrl: string): string {
    const normalized = normalizeOssPublicHttpUrl(remoteUrl) || remoteUrl;
    const cfg = loadMediaHostingOssConfig();
    const provider = getMediaHostingProvider(cfg);
    const sep = normalized.includes('?') ? '&' : '?';
    if (provider === 'aliyun-oss') {
        if (urlLooksLikePng(normalized)) {
            return buildAliyunPngAlphaDisplayUrl(normalized, LIST_PREVIEW_MAX_EDGE) ||
                `${normalized}${sep}x-oss-process=image/resize,l_512/format,png`;
        }
        return `${normalized}${sep}x-oss-process=image/resize,l_512`;
    }
    // 七牛大图 imageView2 常 400；不拼软链，等真实 thumbnails/ 或留空。
    if (provider === 'qiniu') {
        return normalized;
    }
    return normalized;
}

/** 转存后立刻补 thumbnails/：单图可略高于 idle heal，仍禁止超大 MJ 复合图进堆 */
const MAX_TRANSFER_REAL_THUMB_BYTES = 12 * 1024 * 1024;
/** MJ 四宫格复合图：允许更大原图仅用于生成 512px 缩略图（Tauri 下载后立即缩略并丢弃） */
const MAX_TRANSFER_REAL_THUMB_BYTES_LARGE = 32 * 1024 * 1024;

/**
 * 直传后软缩放不可用（七牛大图 imageView2 400）时：仅在体积可控时下载并上传真实 thumbnails/。
 * 超限则返回 null，避免把 20MB 原图拉进 WebView。
 */
async function tryUploadRealThumbnailForTransferredRemote(
    remoteUrl: string,
    safeBase: string,
    opts?: { maxBytes?: number },
): Promise<{ displayUrl: string; imageWidth?: number; imageHeight?: number } | null> {
    const bare = stripOssImageProcessParams(remoteUrl) || remoteUrl;
    if (!bare || !isOssPublicHttpUrl(bare) || /\/thumbnails\//i.test(bare)) return null;
    const maxBytes = opts?.maxBytes ?? MAX_OSS_GEN_THUMB_HEAL_DOWNLOAD_BYTES;

    const probed = await probeHttpContentLengthBytes(bare);
    if (probed != null && probed > maxBytes) {
        return null;
    }

    const delaysMs = [0, 600, 1600];
    let lastError = '';
    for (let attempt = 0; attempt < delaysMs.length; attempt++) {
        const wait = delaysMs[attempt];
        if (wait > 0) {
            await new Promise<void>((resolve) => window.setTimeout(resolve, wait));
        }
        try {
            const { downloadWithFallback } = await import('./tauriDownloader');
            const blob = await downloadWithFallback(bare, 60000, { cacheResult: false });
            if (!blob?.size || blob.size > maxBytes) {
                lastError = blob?.size
                    ? `blob ${blob.size} > max ${maxBytes}`
                    : 'empty blob';
                continue;
            }
            const thumbFile = await buildThumbnailFileFromImageFile(
                new File([blob], `${safeBase}.png`, { type: blob.type || 'image/png' }),
            );
            const displayUrlRaw = await uploadFileToGlobalMaterialThumbnailsOss(thumbFile);
            const displayUrl = normalizeOssPublicHttpUrl(displayUrlRaw) || displayUrlRaw;
            if (!displayUrl || !/\/thumbnails\//i.test(displayUrl)) {
                lastError = 'thumbnail upload missing /thumbnails/';
                continue;
            }
            const pixelSize = await readImageFilePixelSize(
                new File([blob], `${safeBase}.png`, { type: blob.type || 'image/png' }),
            );
            registerPendingGlobalOssOriginalByDisplayUrl(displayUrl, Promise.resolve(bare));
            try {
                await rememberGlobalOssUploadForFile(thumbFile, {
                    remoteUrl: bare,
                    displayUrl,
                    mediaType: 'image',
                });
            } catch {
                /* ignore */
            }
            return {
                displayUrl,
                imageWidth: pixelSize?.width,
                imageHeight: pixelSize?.height,
            };
        } catch (e) {
            lastError = e instanceof Error ? e.message : String(e);
        }
    }
    if (lastError) {
        console.warn(
            '[globalOssMaterial] 真实 512px 缩略图生成失败:',
            safeBase,
            lastError,
        );
    }
    return null;
}

/** 是否已带图床按需缩放参数（可当画布轻量预览，勿再剥参记成原图） */
export function hasOssServerThumbProcess(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    if (!u) return false;
    return (
        /(?:\?|&)x-oss-process=image\/resize/i.test(u) ||
        /(?:\?|&)imageView2\/2\/w\/\d+/i.test(u)
    );
}

/**
 * 历史列表封面：thumbnails/ 原样返回；images/ 原图则改成服务端缩放 URL。
 * 不下载二进制，只改查询参数。
 * 七牛：不拼 imageView2（会 400）；裸 images/ 返回空，等待真实 512px thumbnails/。
 */
export function ensureHistoryOssListDisplayUrl(remoteUrl: string): string {
    const normalized = normalizeOssPublicHttpUrl(remoteUrl) || remoteUrl;
    if (!normalized) return remoteUrl;
    if (/\/thumbnails\//i.test(normalized)) return normalized;
    if (hasOssServerThumbProcess(normalized)) {
        return normalized;
    }
    if (!isOssImageAssetUrlForListCover(normalized)) return normalized;
    if (getMediaHostingProvider(loadMediaHostingOssConfig()) === 'qiniu') {
        return '';
    }
    return buildRemoteTransferDisplayUrl(normalized);
}

/**
 * 画布紧凑预览展示 URL：优先 thumbnails/；裸 images/ 强制补服务端缩放，禁止原图像素上屏。
 * 七牛裸 images/ 返回空：禁止原图上屏，等真实 512px thumbnails/。
 */
export function ensureOssCanvasThumbDisplayUrl(url: string | undefined | null): string {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (/\/images\//i.test(raw) && /-list\.(webp|jpe?g|png)(?:$|\?)/i.test(raw)) {
        const asThumb = ossThumbnailsPathFromMisplacedImagesUrl(raw);
        return normalizeOssPublicHttpUrl(asThumb) || asThumb;
    }
    if (/\/thumbnails\//i.test(raw)) return normalizeOssPublicHttpUrl(raw) || raw;
    if (hasOssServerThumbProcess(raw)) return normalizeOssPublicHttpUrl(raw) || raw;
    if (/^https?:\/\//i.test(raw) && /\/images\//i.test(raw) && !/\/thumbnails\//i.test(raw)) {
        if (getMediaHostingProvider(loadMediaHostingOssConfig()) === 'qiniu') {
            return '';
        }
        return ensureHistoryOssListDisplayUrl(raw);
    }
    return raw;
}

/**
 * 已持有原图像素：先传 thumbnails/ 并可立刻上屏，再传 images/。
 * 避免「先整图直传 OSS → 再二次拉图做缩略」拖慢首屏。
 */
async function uploadImageBlobThumbFirstToGlobalOss(
    sourceBlob: Blob,
    safeBase: string,
    mimeHint: string,
    extHint: string,
    options?: UploadRemoteImageToGlobalOssOptions
): Promise<GenResultOssPair> {
    const mime = (sourceBlob.type || mimeHint || 'image/png').split(';')[0].trim() || 'image/png';
    let ext = extHint || 'png';
    if (mime.includes('jpeg') || mime.includes('jpg')) ext = 'jpg';
    else if (mime.includes('webp')) ext = 'webp';
    else if (mime.includes('gif')) ext = 'gif';
    else if (mime.includes('png')) ext = 'png';

    const sourceFile = new File([sourceBlob], `${safeBase}.${ext}`, { type: mime });
    const pixelSize = await readImageFilePixelSize(sourceFile);
    const thumbFile = await buildThumbnailFileFromImageFile(sourceFile);
    const displayUrlRaw = await uploadFileToGlobalMaterialThumbnailsOss(thumbFile);
    const displayUrl = normalizeOssPublicHttpUrl(displayUrlRaw) || displayUrlRaw;
    const remoteUpload = uploadFileToGlobalMaterialImagesOss(sourceFile);
    registerPendingGlobalOssOriginalByDisplayUrl(displayUrl, remoteUpload);
    try {
        options?.onDisplayReady?.({
            displayUrl,
            imageWidth: pixelSize?.width,
            imageHeight: pixelSize?.height,
            index: options?.resultIndex,
        });
    } catch {
        /* 上屏回调失败不影响上传 */
    }

    const remoteUrlRaw = await remoteUpload;
    const remoteUrl = normalizeOssPublicHttpUrl(remoteUrlRaw) || remoteUrlRaw;
    return {
        remoteUrl,
        displayUrl,
        imageWidth: pixelSize?.width,
        imageHeight: pixelSize?.height,
    };
}

/** 前端兼容链禁止把超过此体积的整图拉进 WebView（Rust 直传失败时的硬闸；略宽于视频因 PNG 常见更大） */
export const MAX_WEBVIEW_IMAGE_FALLBACK_BYTES = 16 * 1024 * 1024;

/** 前端兼容链禁止把超过此体积的整片视频拉进 WebView（Rust 直传失败时的硬闸） */
const MAX_WEBVIEW_VIDEO_FALLBACK_BYTES = 8 * 1024 * 1024;

/** API 原始回传视频 URL（OSS 转存前），供「假 mp4=封面 JPEG」时重传 */
export const SOURCE_REMOTE_RESULT_URL_SETTING_KEY = '_sourceRemoteResultUrl';

const MIN_TRUSTED_VIDEO_BYTES = 48 * 1024;

function bytesLookLikeImageMagic(bytes: Uint8Array): boolean {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return true; // JPEG
    }
    if (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47
    ) {
        return true; // PNG
    }
    if (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
    ) {
        return true; // WEBP
    }
    if (
        bytes.length >= 6 &&
        bytes[0] === 0x47 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x38 &&
        (bytes[4] === 0x37 || bytes[4] === 0x39) &&
        bytes[5] === 0x61
    ) {
        return true; // GIF
    }
    return false;
}

function bytesLookLikeVideoContainer(bytes: Uint8Array): boolean {
    // ISO BMFF: ....ftyp
    if (
        bytes.length >= 8 &&
        bytes[4] === 0x66 &&
        bytes[5] === 0x74 &&
        bytes[6] === 0x79 &&
        bytes[7] === 0x70
    ) {
        return true;
    }
    // WebM / Matroska EBML
    if (
        bytes.length >= 4 &&
        bytes[0] === 0x1a &&
        bytes[1] === 0x45 &&
        bytes[2] === 0xdf &&
        bytes[3] === 0xa3
    ) {
        return true;
    }
    return false;
}

/** 前端兼容链：拒绝把封面 JPEG 当 mp4 再传 videos/ */
async function assertBlobLooksLikePlayableVideo(blob: Blob, label: string): Promise<void> {
    const type = String(blob.type || '').toLowerCase();
    if (type.startsWith('image/')) {
        throw new Error(`[video guard] ${label}: blob MIME 为图片 (${type}, ${blob.size} bytes)`);
    }
    const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    if (bytesLookLikeImageMagic(head)) {
        throw new Error(`[video guard] ${label}: 字节魔数为图片而非视频 (${blob.size} bytes)`);
    }
    if (bytesLookLikeVideoContainer(head)) return;
    if (type.startsWith('video/') && blob.size >= MIN_TRUSTED_VIDEO_BYTES) return;
    throw new Error(
        `[video guard] ${label}: 无法识别为视频容器 (mime=${type || 'unknown'}, ${blob.size} bytes)`,
    );
}

/** 浏览器 HEAD/Range 不可信：无 CORS、Tracking Prevention，或会把成片协商成封面 JPEG。改由 Tauri/Rust 验字节。 */
function shouldSkipBrowserVideoImageProbe(url: string): boolean {
    const u = String(url || '').trim();
    if (!u) return false;
    try {
        const host = new URL(u).hostname.toLowerCase();
        if (host === 'vidgen.x.ai' || host.endsWith('.vidgen.x.ai')) return true;
    } catch {
        if (/vidgen\.x\.ai/i.test(u)) return true;
    }
    return false;
}

/**
 * 探测：videos/*.mp4 是否实际为封面 JPEG（历史误转存 / Accept 协商假体）。
 * 1) 软截帧 URL → true
 * 2) HEAD Content-Type / 过小体积
 * 3) Range 读前 16 字节魔数（可揭穿 MIME 标成 video/mp4 的 JPEG）
 * 失败时返回 false（不误伤真实视频）。
 */
export async function probeRemoteUrlLooksLikeImageNotVideo(url: string): Promise<boolean> {
    const u = String(url || '').trim();
    if (!u || !/^https?:\/\//i.test(u)) return false;
    if (isOssVideoFrameProcessUrl(u)) return true;
    if (!isPlayableVideoDisplayUrl(u) && !/\/videos\//i.test(u)) return false;
    // Grok 等 CDN：浏览器探测会误判封面，改由 Tauri 落盘后再验
    if (shouldSkipBrowserVideoImageProbe(u)) return false;

    if (isTauriEnvironment()) {
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const result = await invoke<{ contentType: string; bytes: number[] }>('probe_remote_media_prefix', { url: u });
            const prefix = new Uint8Array(result.bytes);
            if (result.contentType.toLowerCase().startsWith('image/') || bytesLookLikeImageMagic(prefix)) return true;
            if (bytesLookLikeVideoContainer(prefix)) return false;
            return prefix.length > 0 && prefix.length < 32;
        } catch {
            // A failed optional probe must not retry the same URL through browser CORS.
            return false;
        }
    }

    try {
        const head = await fetch(u, {
            method: 'HEAD',
            mode: 'cors',
            credentials: 'omit',
            cache: 'no-store',
            headers: { Accept: 'video/*,application/octet-stream,*/*;q=0.8' },
        });
        if (head.ok) {
            const ct = String(head.headers.get('content-type') || '')
                .split(';')[0]
                .trim()
                .toLowerCase();
            if (ct.startsWith('image/')) return true;
            const len = Number(head.headers.get('content-length') || 0);
            if (
                Number.isFinite(len) &&
                len > 0 &&
                len < MIN_TRUSTED_VIDEO_BYTES &&
                !ct.startsWith('video/')
            ) {
                return true;
            }
        }
    } catch {
        /* HEAD 不可用则继续 Range */
    }

    try {
        const ranged = await fetch(u, {
            method: 'GET',
            mode: 'cors',
            credentials: 'omit',
            cache: 'no-store',
            headers: {
                Range: 'bytes=0-63',
                Accept: 'video/*,application/octet-stream,*/*;q=0.8',
            },
        });
        if (!ranged.ok && ranged.status !== 206) return false;
        const buf = new Uint8Array(await ranged.arrayBuffer());
        if (bytesLookLikeImageMagic(buf)) return true;
        if (bytesLookLikeVideoContainer(buf)) return false;
        // 有响应体但既非图也非容器：过小则当假视频
        if (buf.length > 0 && buf.length < 32) return true;
    } catch {
        /* CORS / 网络：不判定 */
    }
    return false;
}

/** 将 API 回传 URL（http/data/blob）上传至 OSS images + thumbnails */
export async function uploadRemoteImageResultToGlobalOss(
    sourceUrl: string,
    fileBaseName: string,
    options?: UploadRemoteImageToGlobalOssOptions
): Promise<GenResultOssPair> {
    const { takeNativeHostedOpenAiImage } = await import('./openAiImageHosting');
    const hosted = takeNativeHostedOpenAiImage(sourceUrl);
    if (hosted) {
        options?.onDisplayReady?.({ displayUrl: hosted.displayUrl, imageWidth: hosted.imageWidth,
            imageHeight: hosted.imageHeight, index: options.resultIndex });
        return hosted;
    }
    const safeBase = fileBaseName.replace(/[^\w.\-]+/g, '_').slice(0, 64);

    // Gemini 等接口已经返回 Base64：先出缩略图上屏，再传原图（避免等完整 images/）。
    if (sourceUrl.startsWith('data:')) {
        try {
            const response = await fetch(sourceUrl);
            const sourceBlob = await response.blob();
            if (sourceBlob?.size) {
                if (sourceBlob.size > MAX_WEBVIEW_IMAGE_FALLBACK_BYTES) {
                    throw new Error(
                        `[OOM guard] 图片兼容链拒绝 Base64 ${sourceBlob.size} 字节进入 WebView（上限 ${MAX_WEBVIEW_IMAGE_FALLBACK_BYTES}）`,
                    );
                }
                return await uploadImageBlobThumbFirstToGlobalOss(
                    sourceBlob,
                    safeBase,
                    sourceBlob.type || 'image/png',
                    'png',
                    options
                );
            }
        } catch (directBase64Error) {
            if (
                directBase64Error instanceof Error &&
                directBase64Error.message.includes('[OOM guard]')
            ) {
                throw directBase64Error;
            }
            console.warn(
                '[globalOssMaterial] Base64 缩略图优先链失败，回退兼容链:',
                directBase64Error instanceof Error ? directBase64Error.message : String(directBase64Error)
            );
        }
        try {
            const remoteUrl = await uploadBase64DataUrlToGlobalMaterialHosting(
                sourceUrl,
                `${safeBase}.png`,
                'images'
            );
            if (remoteUrl) {
                const response = await fetch(sourceUrl);
                const sourceBlob = await response.blob();
                const sourceFile = new File([sourceBlob], `${safeBase}.png`, {
                    type: sourceBlob.type || 'image/png',
                });
                const pixelSize = await readImageFilePixelSize(sourceFile);
                const thumbFile = await buildThumbnailFileFromImageFile(sourceFile);
                const displayUrl = await uploadFileToGlobalMaterialThumbnailsOss(thumbFile);
                const normalizedDisplay = normalizeOssPublicHttpUrl(displayUrl) || displayUrl;
                registerPendingGlobalOssOriginalByDisplayUrl(
                    normalizedDisplay,
                    Promise.resolve(remoteUrl)
                );
                try {
                    options?.onDisplayReady?.({
                        displayUrl: normalizedDisplay,
                        imageWidth: pixelSize?.width,
                        imageHeight: pixelSize?.height,
                        index: options?.resultIndex,
                    });
                } catch {
                    /* ignore */
                }
                return {
                    remoteUrl: normalizeOssPublicHttpUrl(remoteUrl),
                    displayUrl: normalizedDisplay,
                    imageWidth: pixelSize?.width,
                    imageHeight: pixelSize?.height,
                };
            }
        } catch (directBase64Error) {
            console.warn(
                '[globalOssMaterial] Base64 原文直传失败，回退兼容链:',
                directBase64Error instanceof Error ? directBase64Error.message : String(directBase64Error)
            );
        }
    }

    if (/^https?:\/\//i.test(sourceUrl)) {
        const { mime, ext } = guessImageMimeExtFromUrl(sourceUrl);
        // 公网回图优先由 Rust 直接转存，原图字节不得经过 WebView IPC。
        // 远端转存暂时没有服务端缩略图时以原图 URL 作为数据层 display；
        // 画布紧凑预览会拒绝 images/ 原图，宁可短暂空壳也不把 2K/4K 解码进渲染器。
        const provider = getMediaHostingProvider(loadMediaHostingOssConfig());
        try {
            if (provider === 'qiniu') {
                // 512px 缩略图先于原图上传完成：立即上屏，原图 URL 以 pending promise 挂在缩略图上。
                let earlyDisplayUrl = '';
                let settleOriginal: ((url: string) => void) | undefined;
                let failOriginal: ((error: unknown) => void) | undefined;
                const transferred = await transferRemoteImageUrlToGlobalMaterialQiniuWithThumb(
                    sourceUrl,
                    `${safeBase}.${ext}`,
                    mime,
                    (ready) => {
                        if (earlyDisplayUrl || !/\/thumbnails\//i.test(ready.displayUrl)) return;
                        earlyDisplayUrl = ready.displayUrl;
                        const original = new Promise<string>((resolve, reject) => {
                            settleOriginal = resolve;
                            failOriginal = reject;
                        });
                        original.catch(() => undefined);
                        registerPendingGlobalOssOriginalByDisplayUrl(earlyDisplayUrl, original);
                        try {
                            options?.onDisplayReady?.({
                                displayUrl: earlyDisplayUrl,
                                imageWidth: ready.imageWidth || undefined,
                                imageHeight: ready.imageHeight || undefined,
                                index: options?.resultIndex,
                            });
                        } catch {
                            /* 上屏回调失败不影响原图转存 */
                        }
                    },
                ).catch((error) => {
                    failOriginal?.(error);
                    throw error;
                });
                if (!transferred?.remoteUrl) failOriginal?.(new Error('七牛转存未返回原图 URL'));
                if (transferred?.remoteUrl) {
                    const normalizedRemote =
                        normalizeOssPublicHttpUrl(transferred.remoteUrl) || transferred.remoteUrl;
                    let displayUrl =
                        transferred.displayUrl && /\/thumbnails\//i.test(transferred.displayUrl)
                            ? transferred.displayUrl
                            : '';
                    let imageWidth = transferred.imageWidth;
                    let imageHeight = transferred.imageHeight;
                    if (!displayUrl && !transferred.thumbnailAttempted) {
                        // Rust 缩略图未出：再试下载原图/源链补 512px（带短延迟重试）。
                        let realThumb = await tryUploadRealThumbnailForTransferredRemote(
                            normalizedRemote,
                            safeBase,
                            { maxBytes: MAX_TRANSFER_REAL_THUMB_BYTES },
                        );
                        if (!realThumb && sourceUrl !== normalizedRemote) {
                            realThumb = await tryUploadRealThumbnailForTransferredRemote(
                                sourceUrl,
                                safeBase,
                                { maxBytes: MAX_TRANSFER_REAL_THUMB_BYTES },
                            );
                        }
                        if (!realThumb) {
                            realThumb = await tryUploadRealThumbnailForTransferredRemote(
                                sourceUrl !== normalizedRemote ? sourceUrl : normalizedRemote,
                                safeBase,
                                { maxBytes: MAX_TRANSFER_REAL_THUMB_BYTES_LARGE },
                            );
                        }
                        if (realThumb) {
                            displayUrl = realThumb.displayUrl;
                            imageWidth = realThumb.imageWidth ?? imageWidth;
                            imageHeight = realThumb.imageHeight ?? imageHeight;
                        }
                    }
                    if (!displayUrl) {
                        settleOriginal?.(normalizedRemote);
                        console.warn(
                            '[globalOssMaterial] 七牛转存成功但 512px 缩略图暂缺，保留原图供后续切图/补缩略图:',
                            safeBase,
                        );
                        return {
                            remoteUrl: normalizedRemote,
                            displayUrl: '',
                            imageWidth,
                            imageHeight,
                        };
                    }
                    settleOriginal?.(normalizedRemote);
                    if (displayUrl !== earlyDisplayUrl) {
                        registerPendingGlobalOssOriginalByDisplayUrl(
                            displayUrl,
                            Promise.resolve(normalizedRemote),
                        );
                        try {
                            options?.onDisplayReady?.({
                                displayUrl,
                                imageWidth,
                                imageHeight,
                                index: options?.resultIndex,
                            });
                        } catch {
                            /* 上屏回调失败不影响原图转存 */
                        }
                    }
                    return {
                        remoteUrl: normalizedRemote,
                        displayUrl,
                        imageWidth,
                        imageHeight,
                    };
                }
            } else {
            const remoteUrl = await transferRemoteUrlToGlobalMaterialHosting(
                sourceUrl,
                `${safeBase}.${ext}`,
                mime,
                'images'
            );
            if (remoteUrl) {
                const softDisplay = buildRemoteTransferDisplayUrl(remoteUrl);
                // 七牛大图 imageView2 常 400；禁止 HEAD/IMG 探测软链（控制台刷错 + 主线程卡顿）。
                // 优先真实 thumbnails/；失败时 display 留空，绝不用裸 images/ 冒充展示链。
                let displayUrl = '';
                let imageWidth: number | undefined;
                let imageHeight: number | undefined;
                const normalizedRemote = normalizeOssPublicHttpUrl(remoteUrl) || remoteUrl;
                // POS 的 <img> 能打开原图，探测会成功，但那不是列表缩略图。必须先传 thumbnails/。
                const posNeedsRealThumb = provider === 'pos';
                try {
                    const softOk = posNeedsRealThumb
                        ? null
                        : await Promise.race([
                              probeHttpImageDimensions(softDisplay),
                              new Promise<null>((resolve) =>
                                  window.setTimeout(() => resolve(null), 2500),
                              ),
                          ]);
                    if (softOk && softOk.width > 0 && softOk.height > 0) {
                        displayUrl = softDisplay;
                        imageWidth = softOk.width;
                        imageHeight = softOk.height;
                    } else {
                        const realThumb = await tryUploadRealThumbnailForTransferredRemote(
                            remoteUrl,
                            safeBase,
                            posNeedsRealThumb
                                ? { maxBytes: MAX_TRANSFER_REAL_THUMB_BYTES }
                                : undefined,
                        );
                        if (realThumb) {
                            displayUrl = realThumb.displayUrl;
                            imageWidth = realThumb.imageWidth ?? imageWidth;
                            imageHeight = realThumb.imageHeight ?? imageHeight;
                        } else {
                            displayUrl = softDisplay;
                        }
                    }
                } catch {
                    /* ignore */
                }
                if (displayUrl) {
                    registerPendingGlobalOssOriginalByDisplayUrl(
                        displayUrl,
                        Promise.resolve(normalizedRemote),
                    );
                }
                try {
                    options?.onDisplayReady?.({
                        displayUrl: displayUrl || '',
                        imageWidth,
                        imageHeight,
                        index: options?.resultIndex,
                    });
                } catch {
                    /* 上屏回调失败不影响原图转存 */
                }
                return {
                    remoteUrl: normalizedRemote,
                    displayUrl,
                    imageWidth,
                    imageHeight,
                };
            }
            }
        } catch (directTransferError) {
            // 原生七牛已完成有界重试；不能再进入 WebView 整图下载链重复等待。
            if (provider === 'qiniu') throw directTransferError;
            console.warn(
                '[globalOssMaterial] 后端远程直传失败，回退前端兼容链:',
                directTransferError instanceof Error ? directTransferError.message : String(directTransferError)
            );
        }
    }

    let blob: Blob | null = null;
    if (sourceUrl.startsWith('data:image') || sourceUrl.startsWith('data:')) {
        const res = await fetch(sourceUrl);
        blob = await res.blob();
    } else if (sourceUrl.startsWith('blob:')) {
        try {
            const res = await fetch(sourceUrl);
            if (res.ok) blob = await res.blob();
        } catch {
            /* fall through */
        }
    } else if (sourceUrl.startsWith('http://') || sourceUrl.startsWith('https://')) {
        // 对齐视频：下载前 HEAD 拦大文件；CORS 失败则下载后再验体积。
        // 七牛 HEAD / imageView2 常 400，跳过探测，改下载后验体积。
        if (!shouldSkipQiniuHttpProbe(sourceUrl)) {
            try {
                const head = await fetch(sourceUrl, { method: 'HEAD' });
                const contentLength = Number(head.headers.get('content-length') || 0);
                if (
                    Number.isFinite(contentLength) &&
                    contentLength > MAX_WEBVIEW_IMAGE_FALLBACK_BYTES
                ) {
                    throw new Error(
                        `[OOM guard] 图片兼容链拒绝 Content-Length=${contentLength} > ${MAX_WEBVIEW_IMAGE_FALLBACK_BYTES}: ${sourceUrl.slice(0, 80)}`,
                    );
                }
            } catch (headErr) {
                if (
                    headErr instanceof Error &&
                    headErr.message.includes('[OOM guard]')
                ) {
                    throw headErr;
                }
                /* HEAD 不可用则继续下载后校验 */
            }
        }
        const { downloadWithFallback } = await import('./tauriDownloader');
        blob = await downloadWithFallback(sourceUrl, 120000, { cacheResult: false });
    }
    if (!blob || !blob.size) {
        throw new Error(`无法读取生成图: ${sourceUrl.slice(0, 80)}`);
    }
    if (blob.size > MAX_WEBVIEW_IMAGE_FALLBACK_BYTES) {
        throw new Error(
            `[OOM guard] 图片兼容链拒绝 ${blob.size} 字节进入 WebView（上限 ${MAX_WEBVIEW_IMAGE_FALLBACK_BYTES}）: ${sourceUrl.slice(0, 80)}`,
        );
    }
    const mime = blob.type || 'image/png';
    let ext = 'png';
    if (mime.includes('jpeg') || mime.includes('jpg')) ext = 'jpg';
    else if (mime.includes('webp')) ext = 'webp';
    else if (mime.includes('gif')) ext = 'gif';
    return uploadImageBlobThumbFirstToGlobalOss(blob, safeBase, mime, ext, options);
}

/** 将 API 回传视频 URL 上传至 OSS videos/ + 封面 thumbnails/（复用 uploadGlobalMaterialVideo） */
export async function uploadRemoteVideoResultToGlobalOss(
    sourceUrl: string,
    fileBaseName: string
): Promise<GenResultOssPair> {
    const safeBase = fileBaseName.replace(/[^\w.\-]+/g, '_').slice(0, 64);
    if (/^https?:\/\//i.test(sourceUrl)) {
        sourceUrl = recoverPlayableVideoUrlFromOssProcess(sourceUrl) || sourceUrl;
        // 源链已是「假 mp4」（历史误传封面）：拒绝再次当视频转存。
        // Grok 等敌对 CDN 跳过浏览器探测，避免协商封面误杀真片。
        if (
            !shouldSkipBrowserVideoImageProbe(sourceUrl) &&
            (await probeRemoteUrlLooksLikeImageNotVideo(sourceUrl))
        ) {
            throw new Error(
                `[video guard] 源 URL 响应为图片封面，拒绝写入 videos/: ${sourceUrl.slice(0, 96)}`,
            );
        }
        const cleanPath = sourceUrl.split(/[?#]/, 1)[0]?.toLowerCase() || '';
        const ext = /\.webm$/.test(cleanPath) ? 'webm' : /\.mov$/.test(cleanPath) ? 'mov' : 'mp4';
        const mime = ext === 'webm' ? 'video/webm' : ext === 'mov' ? 'video/quicktime' : 'video/mp4';
        try {
            const remoteUrl = await transferRemoteUrlToGlobalMaterialHosting(
                sourceUrl,
                `${safeBase}.${ext}`,
                mime,
                'videos',
            );
            if (remoteUrl) {
                const normalized = normalizeOssPublicHttpUrl(remoteUrl) || remoteUrl;
                // 转存后二次确认：防止旧后端/边缘路径仍写入 JPEG
                if (await probeRemoteUrlLooksLikeImageNotVideo(normalized)) {
                    throw new Error(
                        `[video guard] 转存结果仍为图片封面，拒绝上屏播放: ${normalized.slice(0, 96)}`,
                    );
                }
                // Rust 直传成功后：图床截帧 / ffmpeg 抽封面（仅小 JPEG 进前端），禁止再把整片 mp4 拉进 WebView
                const poster = await extractAndUploadVideoPosterFromRemoteUrl(
                    normalized || sourceUrl,
                    safeBase,
                );
                const posterUrl = poster.posterUrl;
                return {
                    remoteUrl: normalized,
                    displayUrl: posterUrl || normalized,
                    ...(posterUrl ? { posterUrl } : {}),
                    imageWidth: poster.imageWidth,
                    imageHeight: poster.imageHeight,
                };
            }
        } catch (directTransferError) {
            const msg =
                directTransferError instanceof Error
                    ? directTransferError.message
                    : String(directTransferError);
            // Rust 因 Accept/假体拒绝时：必须回退到与「本地模式」相同的 Tauri 直下
            //（download_file_bypass_cors 无 image/* Accept，才能拉到真实 mp4 再上传）。
            // 仅当源链本身已被探测为图片封面时才彻底放弃（避免把封面再写入 videos/）。
            if (msg.includes('[video guard]') && msg.includes('源 URL')) {
                throw directTransferError instanceof Error
                    ? directTransferError
                    : new Error(msg);
            }
            console.warn(
                '[globalOssMaterial] 视频后端远程直传失败，回退前端兼容链（对齐本地直下）:',
                msg,
            );
        }
    }

    let blob: Blob | null = null;
    if (sourceUrl.startsWith('blob:') || sourceUrl.startsWith('data:')) {
        const res = await fetch(sourceUrl);
        blob = await res.blob();
    } else if (sourceUrl.startsWith('http://') || sourceUrl.startsWith('https://')) {
        // Grok 等敌对 CDN：跳过浏览器 HEAD（协商封面），直接 Tauri 直下再验魔数。
        if (!shouldSkipBrowserVideoImageProbe(sourceUrl)) {
            try {
                const head = await fetch(sourceUrl, { method: 'HEAD' });
                const contentLength = Number(head.headers.get('content-length') || 0);
                if (
                    Number.isFinite(contentLength) &&
                    contentLength > MAX_WEBVIEW_VIDEO_FALLBACK_BYTES
                ) {
                    throw new Error(
                        `[OOM guard] 视频兼容链拒绝 Content-Length=${contentLength} > ${MAX_WEBVIEW_VIDEO_FALLBACK_BYTES}: ${sourceUrl.slice(0, 80)}`,
                    );
                }
                const headCt = String(head.headers.get('content-type') || '')
                    .split(';')[0]
                    .trim()
                    .toLowerCase();
                if (headCt.startsWith('image/')) {
                    throw new Error(
                        `[video guard] 兼容链 HEAD 为图片 (${headCt})，拒绝下载转存: ${sourceUrl.slice(0, 80)}`,
                    );
                }
            } catch (headErr) {
                if (
                    headErr instanceof Error &&
                    (headErr.message.includes('[OOM guard]') || headErr.message.includes('[video guard]'))
                ) {
                    throw headErr;
                }
                /* HEAD 不可用则继续下载后校验 */
            }
        }
        const { downloadWithFallback } = await import('./tauriDownloader');
        // 生成结果上传完成后即可释放；禁止下载层再保留一份完整视频 Blob。
        blob = await downloadWithFallback(sourceUrl, 300000, { cacheResult: false });
    }
    if (!blob || !blob.size) {
        throw new Error(`无法读取生成视频: ${sourceUrl.slice(0, 80)}`);
    }
    if (blob.size > MAX_WEBVIEW_VIDEO_FALLBACK_BYTES) {
        throw new Error(
            `[OOM guard] 视频兼容链拒绝 ${blob.size} 字节进入 WebView（上限 ${MAX_WEBVIEW_VIDEO_FALLBACK_BYTES}）: ${sourceUrl.slice(0, 80)}`,
        );
    }
    await assertBlobLooksLikePlayableVideo(blob, '兼容链');
    const mime = blob.type || 'video/mp4';
    let ext = 'mp4';
    if (mime.includes('webm')) ext = 'webm';
    else if (mime.includes('quicktime') || mime.includes('mov')) ext = 'mov';
    const file = new File([blob], `${safeBase}.${ext}`, { type: mime });
    const uploaded = await uploadGlobalMaterialVideo(file);
    const remoteUrl = normalizeOssPublicHttpUrl(uploaded.remoteUrl) || uploaded.remoteUrl;
    const posterUrl =
        uploaded.posterUrl ||
        (uploaded.displayUrl && uploaded.displayUrl !== uploaded.remoteUrl
            ? normalizeOssPublicHttpUrl(uploaded.displayUrl) || uploaded.displayUrl
            : undefined);
    const displayUrl = posterUrl || remoteUrl;
    return {
        remoteUrl,
        displayUrl,
        posterUrl,
        imageWidth: uploaded.imageWidth,
        imageHeight: uploaded.imageHeight,
    };
}

/** 将 API 回传音频 URL 上传至 OSS Music/（与 uploadGlobalMaterialAudio 一致） */
export async function uploadRemoteAudioResultToGlobalOss(
    sourceUrl: string,
    fileBaseName: string
): Promise<GenResultOssPair> {
    let blob: Blob | null = null;
    if (sourceUrl.startsWith('blob:') || sourceUrl.startsWith('data:')) {
        const res = await fetch(sourceUrl);
        blob = await res.blob();
    } else if (sourceUrl.startsWith('http://') || sourceUrl.startsWith('https://')) {
        const { downloadWithFallback } = await import('./tauriDownloader');
        blob = await downloadWithFallback(sourceUrl, 300000, { cacheResult: false });
    }
    if (!blob || !blob.size) {
        throw new Error(`无法读取生成音频: ${sourceUrl.slice(0, 80)}`);
    }
    const mime = blob.type || 'audio/mpeg';
    let ext = 'mp3';
    if (mime.includes('wav')) ext = 'wav';
    else if (mime.includes('ogg')) ext = 'ogg';
    else if (mime.includes('mp4') || mime.includes('aac')) ext = 'm4a';
    const safeBase = fileBaseName.replace(/[^\w.\-]+/g, '_').slice(0, 64);
    const file = new File([blob], `${safeBase}.${ext}`, { type: mime });
    const uploaded = await uploadGlobalMaterialAudio(file);
    const remoteUrl = normalizeOssPublicHttpUrl(uploaded.remoteUrl);
    return { remoteUrl, displayUrl: remoteUrl };
}

export type GenOssPack = {
    displayUrls: string[];
    remoteUrls: string[];
    generatedImages: GeneratedImageResult[];
    ossSettings: Record<string, unknown>;
    /** 首图原图像素（供历史列表比例等） */
    imageWidth?: number;
    imageHeight?: number;
};

/**
 * 画布 gen-video 节点 content：全局 OSS 下必须用 videos/ 原链播放；
 * displayUrls[0] 多为 poster 缩略图，写入 content 会导致播放器黑屏。
 */
export function pickGenVideoPlaybackUrl(
    ossPack: GenOssPack | null | undefined,
    remoteApiUrl: string,
    localBlobFallback?: string | null
): string {
    const ossRemote = String(ossPack?.remoteUrls?.[0] || '').trim();
    if (ossRemote) return ossRemote;
    const local = String(localBlobFallback || '').trim();
    if (local) return local;
    const remote = String(remoteApiUrl || '').trim();
    return remote;
}

/** 视频转存到当前图床后，历史只保留 videos/ 原片，不用封面或厂商临时链。 */
export function historyPatchFromAdoptedVideo(
    ossPack: GenOssPack,
    sourceUrl: string,
): Partial<HistoryItem> {
    const playback = pickGenVideoPlaybackUrl(ossPack, sourceUrl, null);
    const poster = pickOssVideoImagePosterUrl(ossPack.displayUrls?.[0]);
    const safe =
        playback &&
        !/vframe\/jpg|x-oss-process=video\/snapshot/i.test(playback) &&
        playback !== poster
            ? playback
            : String(ossPack.remoteUrls?.[0] || '').trim();
    return {
        ...buildHistoryItemPatchFromGlobalOss(ossPack, { type: 'video' }),
        ...(safe ? { url: safe, _ossRemoteUrl: safe, originalUrl: safe } : {}),
        _assetId: undefined,
    };
}

/**
 * 已经下载到内存的成片（官方接口要带 Key 才能下，远程直传拉不到）转入当前图床 videos/。
 */
export async function adoptVideoBlobToGlobalOss(
    blob: Blob,
    taskId: string,
    sourceUrl?: string,
): Promise<GenOssPack | null> {
    if (!isGlobalOssUploadEnabled() || !blob?.size) return null;
    try {
        const mime = blob.type || 'video/mp4';
        const ext = mime.includes('webm') ? 'webm' : mime.includes('quicktime') ? 'mov' : 'mp4';
        const safeBase = String(taskId || 'video').replace(/[^\w.\-]+/g, '_').slice(0, 64);
        const file = new File([blob], `${safeBase}.${ext}`, { type: mime });
        const uploaded = await uploadGlobalMaterialVideo(file);
        const remoteUrl = normalizeOssPublicHttpUrl(uploaded.remoteUrl) || uploaded.remoteUrl;
        if (!remoteUrl) return null;
        const poster = pickOssVideoImagePosterUrl(uploaded.posterUrl, uploaded.displayUrl);
        const sourceRemote = String(sourceUrl || '').trim();
        const sizeLabel =
            typeof uploaded.imageWidth === 'number' &&
            typeof uploaded.imageHeight === 'number'
                ? formatImagePixelSizeLabel(uploaded.imageWidth, uploaded.imageHeight)
                : undefined;
        return {
            displayUrls: poster ? [poster] : [],
            remoteUrls: [remoteUrl],
            generatedImages: [
                {
                    id: taskId,
                    thumbUrl: poster || '',
                    fullUrl: remoteUrl,
                    createdAt: Date.now(),
                },
            ],
            imageWidth: uploaded.imageWidth,
            imageHeight: uploaded.imageHeight,
            ossSettings: {
                [OSS_URL_ONLY_MODE_KEY]: true,
                [OSS_REMOTE_URL_SETTING_KEY]: remoteUrl,
                ...(poster ? { [OSS_THUMBNAIL_URL_SETTING_KEY]: poster } : {}),
                ...(sourceRemote && /^https?:\/\//i.test(sourceRemote)
                    ? { [SOURCE_REMOTE_RESULT_URL_SETTING_KEY]: sourceRemote }
                    : {}),
                disableThumbnailCreationOnImport: true,
                ...(sizeLabel ? { previewActualSize: sizeLabel, previewSize: sizeLabel } : {}),
            },
        };
    } catch (error) {
        console.warn('[globalOssMaterial] 本地视频字节转入当前图床失败:', error);
        return null;
    }
}

/** 画布 gen-music 节点：优先 OSS / Suno HTTPS，本地 blob 仅作离线回退 */
export function pickGenAudioPlaybackUrl(
    ossRemoteUrl: string | null | undefined,
    remoteApiUrl: string,
    localBlobFallback?: string | null
): string {
    const oss = String(ossRemoteUrl || '').trim();
    if (oss.startsWith('http://') || oss.startsWith('https://')) return oss;
    const remote = String(remoteApiUrl || '').trim();
    if (remote.startsWith('http://') || remote.startsWith('https://')) return remote;
    const local = String(localBlobFallback || '').trim();
    if (local) return local;
    return remote;
}

/** 生成完成：图片多图或单视频 → 全局 OSS；失败返回 null 由调用方回退本地缓存 */
export async function tryResolveGenResultForGlobalOss(
    resultUrls: string[],
    taskId: string,
    isVideo: boolean,
    options?: UploadRemoteImageToGlobalOssOptions
): Promise<GenOssPack | null> {
    if (!isGlobalOssUploadEnabled() || resultUrls.length === 0) return null;
    return generationResultIoGate.run(async (releaseIoSlot) => {
        // 单图：缩略图上屏后即归还 IO 槽，原图上传在槽外继续；否则批量任务会排队等前一张原图传完，
        // 画布/历史长时间停在 99%。多图仍整段占槽（后续槽位还要解码）。
        if (!isVideo && resultUrls.length === 1) {
            const onDisplayReady = options?.onDisplayReady;
            options = {
                ...options,
                onDisplayReady: (partial) => {
                    try {
                        onDisplayReady?.(partial);
                    } finally {
                        if (String(partial.displayUrl || '').trim()) releaseIoSlot();
                    }
                },
            };
        }
        try {
            if (isVideo) {
                const sourceRemote = String(resultUrls[0] || '').trim();
                const pair = await uploadRemoteVideoResultToGlobalOss(sourceRemote, taskId);
                const poster = pickOssVideoImagePosterUrl(pair.posterUrl, pair.displayUrl);
                const sizeLabel =
                    typeof pair.imageWidth === 'number' &&
                    typeof pair.imageHeight === 'number' &&
                    pair.imageWidth > 0 &&
                    pair.imageHeight > 0
                        ? formatImagePixelSizeLabel(pair.imageWidth, pair.imageHeight)
                        : undefined;
                return {
                    displayUrls: poster ? [poster] : [],
                    remoteUrls: [pair.remoteUrl],
                    generatedImages: [
                        {
                            id: taskId,
                            thumbUrl: poster || '',
                            fullUrl: pair.remoteUrl,
                            createdAt: Date.now(),
                        },
                    ],
                    imageWidth: pair.imageWidth,
                    imageHeight: pair.imageHeight,
                    ossSettings: {
                        [OSS_URL_ONLY_MODE_KEY]: true,
                        [OSS_REMOTE_URL_SETTING_KEY]: pair.remoteUrl,
                        ...(poster ? { [OSS_THUMBNAIL_URL_SETTING_KEY]: poster } : {}),
                        // 保留 API 原链，供误传封面 JPEG 时重传真实 mp4
                        ...(sourceRemote && /^https?:\/\//i.test(sourceRemote)
                            ? { [SOURCE_REMOTE_RESULT_URL_SETTING_KEY]: sourceRemote }
                            : {}),
                        disableThumbnailCreationOnImport: true,
                        ...(sizeLabel
                            ? { previewActualSize: sizeLabel, previewSize: sizeLabel }
                            : {}),
                    },
                };
            }
            const pairs = await resolveGenImageUrlsViaGlobalOss(resultUrls, taskId, options);
            if (!pairs?.length) return null;
            const previewSizePatch = await resolveOssGenPreviewSizeSettings(pairs);
            const first = pairs[0];
            return {
                displayUrls: pairs.map((p) => p.displayUrl),
                remoteUrls: pairs.map((p) => p.remoteUrl),
                generatedImages: buildGeneratedImagesFromOssPairs(pairs, taskId),
                imageWidth: first.imageWidth,
                imageHeight: first.imageHeight,
                ossSettings: {
                    [OSS_URL_ONLY_MODE_KEY]: true,
                    [OSS_REMOTE_URL_SETTING_KEY]: pairs[0].remoteUrl,
                    [OSS_THUMBNAIL_URL_SETTING_KEY]: pairs[0].displayUrl,
                    disableThumbnailCreationOnImport: true,
                    ...previewSizePatch,
                },
            };
        } catch (e) {
            console.warn('[globalOssMaterial] 生成结果上传 OSS 失败，将回退本地缓存:', e);
            return null;
        }
    });
}

const remoteVideoStorageJobs = new Map<string, Promise<GenOssPack | null>>();

/**
 * 把厂商临时视频转存到当前图床。同一任务和同一源链只跑一次。
 * 未开全局图床，或源链已经是 videos/ 原片时，不再转存。
 */
export function adoptRemoteVideoResultToGlobalOss(
    sourceUrl: string,
    taskId: string,
): Promise<GenOssPack | null> {
    const source = String(sourceUrl || '').trim();
    const id = String(taskId || '').trim();
    if (!source || !id || !isGlobalOssUploadEnabled()) return Promise.resolve(null);
    if (isOssPublicHttpUrl(source) && /\/videos\//i.test(source) && !isOssVideoFrameProcessUrl(source)) {
        return Promise.resolve(null);
    }
    const key = `${id}\n${source}`;
    let job = remoteVideoStorageJobs.get(key);
    if (!job) {
        job = tryResolveGenResultForGlobalOss([source], id, true).finally(() => {
            remoteVideoStorageJobs.delete(key);
        });
        remoteVideoStorageJobs.set(key, job);
    }
    return job;
}

const NATIVE_REMOTE_IMAGE_REHOST_CONCURRENCY = 4;

/**
 * Tauri 下七牛 / 阿里云 OSS 的公网 HTTPS 回图由 Rust 直接拉取并上传（七牛同步在 Rust 侧生成 512px 缩略图），
 * 字节不经过 WebView IPC，可安全有界并发；data:/blob:/POS/Cloudinary/非 Tauri 仍维持串行以控 WebView 峰值内存。
 */
export function canConcurrentlyRehostRemoteImagesInNativeBackend(resultUrls: string[]): boolean {
    if (resultUrls.length <= 1 || !isTauriEnvironment()) return false;
    if (!resultUrls.every((u) => /^https?:\/\//i.test(String(u || '').trim()))) return false;
    const provider = getMediaHostingProvider(loadMediaHostingOssConfig());
    return provider === 'qiniu' || provider === 'aliyun-oss';
}

/** 批量：API 多图回传 → OSS；失败返回 null 由调用方回退本地缓存 */
export async function resolveGenImageUrlsViaGlobalOss(
    resultUrls: string[],
    idPrefix: string,
    options?: UploadRemoteImageToGlobalOssOptions
): Promise<GenResultOssPair[] | null> {
    if (!isGlobalOssUploadEnabled() || resultUrls.length === 0) return null;
    try {
        if (canConcurrentlyRehostRemoteImagesInNativeBackend(resultUrls)) {
            const pairs = new Array<GenResultOssPair>(resultUrls.length);
            const workerCount = Math.min(NATIVE_REMOTE_IMAGE_REHOST_CONCURRENCY, resultUrls.length);
            let nextIndex = 0;
            let aborted = false;
            await Promise.all(
                Array.from({ length: workerCount }, async () => {
                    while (!aborted && nextIndex < resultUrls.length) {
                        const i = nextIndex++;
                        try {
                            pairs[i] = await uploadRemoteImageResultToGlobalOss(
                                resultUrls[i],
                                `${idPrefix}_${i}`,
                                {
                                    ...options,
                                    resultIndex: i,
                                    onDisplayReady:
                                        i === 0
                                            ? options?.onDisplayReady
                                            : undefined /* 仅首图提前上屏，避免多图闪槽 */,
                                },
                            );
                        } catch (error) {
                            aborted = true;
                            throw error;
                        }
                    }
                }),
            );
            return pairs;
        }
        const pairs: GenResultOssPair[] = [];
        // WebView 侧大图下载、解码、Base64 IPC 必须串行；Promise.all 会把多张图的峰值叠加到同一时刻。
        for (let i = 0; i < resultUrls.length; i++) {
            pairs.push(
                await uploadRemoteImageResultToGlobalOss(resultUrls[i], `${idPrefix}_${i}`, {
                    ...options,
                    resultIndex: i,
                    onDisplayReady:
                        i === 0
                            ? options?.onDisplayReady
                            : undefined /* 仅首图提前上屏，避免多图闪槽 */,
                }),
            );
            if (i + 1 < resultUrls.length) {
                await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
            }
        }
        return pairs;
    } catch (e) {
        console.warn('[globalOssMaterial] 生成结果上传 OSS 失败，将回退本地缓存:', e);
        return null;
    }
}

export function buildGeneratedImagesFromOssPairs(
    pairs: GenResultOssPair[],
    taskId: string
): Array<{ id: string; thumbUrl: string; fullUrl: string; createdAt: number }> {
    return pairs.map((p, index) => ({
        id: `${taskId}_${index}`,
        thumbUrl: p.displayUrl,
        fullUrl: p.remoteUrl,
        createdAt: Date.now(),
    }));
}

export async function uploadGlobalMaterialFile(file: File): Promise<GlobalMaterialUploadResult> {
    const mime = (file.type || '').toLowerCase();
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (mime.startsWith('video/') || ['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v', 'flv'].includes(ext)) {
        return uploadGlobalMaterialVideo(file);
    }
    if (mime.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus'].includes(ext)) {
        return uploadGlobalMaterialAudio(file);
    }
    return uploadGlobalMaterialImage(file);
}

export function buildUrlOnlyNodePatch(
    result: GlobalMaterialUploadResult,
    extraSettings?: Record<string, unknown>
): Partial<CanvasNode> {
    const w = result.imageWidth;
    const h = result.imageHeight;
    const imageSize =
        typeof w === 'number' &&
        typeof h === 'number' &&
        w > 0 &&
        h > 0 &&
        Number.isFinite(w) &&
        Number.isFinite(h)
            ? `${w}×${h}`
            : undefined;
    const remoteUrl = normalizeOssPublicHttpUrl(result.remoteUrl) || result.remoteUrl;
    const displayUrl = normalizeOssPublicHttpUrl(result.displayUrl) || result.displayUrl;
    const isVideo = result.mediaType === 'video';
    const extraPoster =
        isVideo && typeof extraSettings?.videoPosterUrl === 'string'
            ? String(extraSettings.videoPosterUrl).trim()
            : '';
    const posterUrl =
        (isVideo &&
            (result.posterUrl ||
                extraPoster ||
                (displayUrl && displayUrl !== remoteUrl && !/\/videos\//i.test(displayUrl)
                    ? displayUrl
                    : undefined))) ||
        undefined;
    const preserveAnimated = extraSettings?.animatedImage === true;
    return {
        content: preserveAnimated && remoteUrl ? remoteUrl : displayUrl,
        // 非视频显式清空，避免替换媒体后残留旧封面；OSS 未出封面时保留本地首帧
        videoPosterUrl: isVideo && posterUrl ? posterUrl : undefined,
        settings: {
            mediaType: result.mediaType,
            [OSS_REMOTE_URL_SETTING_KEY]: remoteUrl,
            [OSS_THUMBNAIL_URL_SETTING_KEY]: displayUrl,
            [OSS_URL_ONLY_MODE_KEY]: true,
            [OSS_UPLOADING_SETTING_KEY]: false,
            disableThumbnailCreationOnImport: true,
            ...(imageSize ? { imageSize } : {}),
            ...(isVideo && posterUrl ? { videoPosterUrl: posterUrl } : {}),
            ...extraSettings,
        },
        _contentAssetId: undefined,
    };
}

function applyUrlOnlyPatch(node: CanvasNode, patch: Partial<CanvasNode>): CanvasNode {
    return {
        ...node,
        ...patch,
        settings: {
            ...node.settings,
            ...(patch.settings as Record<string, unknown>),
        },
        _contentAssetId: undefined,
    };
}

type NodesSetter = Dispatch<SetStateAction<CanvasNode[]>>;

/**
 * URL-only 回填合帧：批量上传 / 补封面 / 补缩略图时，每个节点各自 setNodes(prev.map)
 * 会让 App 整树渲染 N 次、每次 O(N) 遍历。这里按 setNodes 分组排队，下一帧一次性写回。
 * 同一节点的多个 patch 按到达顺序依次叠加，结果与逐个调用一致。
 */
const pendingUrlOnlyPatches = new Map<NodesSetter, Map<string, Partial<CanvasNode>[]>>();
let urlOnlyPatchFlushScheduled = false;

/**
 * 立即写回排队中的 URL-only patch。调用方紧接着还要用 setNodes 改同一节点时先调这个，
 * 保证 patch 先于后续修改生效（与合帧前的执行顺序一致）。
 */
export function flushPendingUrlOnlyPatches(): void {
    flushUrlOnlyPatches();
}

function flushUrlOnlyPatches(): void {
    urlOnlyPatchFlushScheduled = false;
    const batches = [...pendingUrlOnlyPatches];
    pendingUrlOnlyPatches.clear();
    for (const [setNodes, byNode] of batches) {
        setNodes((prev) => {
            let changed = false;
            const next = prev.map((n) => {
                const patches = byNode.get(n.id);
                if (!patches) return n;
                changed = true;
                return patches.reduce(applyUrlOnlyPatch, n);
            });
            return changed ? next : prev;
        });
    }
}

function scheduleUrlOnlyPatchFlush(): void {
    if (urlOnlyPatchFlushScheduled) return;
    urlOnlyPatchFlushScheduled = true;
    let done = false;
    const run = () => {
        if (done) return;
        done = true;
        flushUrlOnlyPatches();
    };
    // rAF 合并同一帧的回填；窗口隐藏时 rAF 不触发，用定时器兜底
    if (typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(run);
    setTimeout(run, 50);
}

export function applyUrlOnlyPatchToNode(
    nodeId: string,
    setNodes: NodesSetter,
    patch: Partial<CanvasNode>
): void {
    let byNode = pendingUrlOnlyPatches.get(setNodes);
    if (!byNode) {
        byNode = new Map();
        pendingUrlOnlyPatches.set(setNodes, byNode);
    }
    const list = byNode.get(nodeId);
    if (list) list.push(patch);
    else byNode.set(nodeId, [patch]);
    scheduleUrlOnlyPatchFlush();
}

/** 全局 OSS 图片输入视频：是否缺少可用图片封面（旧项目仅存 mp4） */
export function isOssInputImageVideoMissingImagePoster(node: CanvasNode): boolean {
    if (!isGlobalOssUploadEnabled()) return false;
    if (node.type !== 'input-image') return false;
    const st = (node.settings || {}) as Record<string, unknown>;
    if (String(st.mediaType || '') !== 'video') return false;
    const candidates = [
        node.videoPosterUrl,
        st.videoPosterUrl,
        st[OSS_THUMBNAIL_URL_SETTING_KEY],
        typeof node.content === 'string' ? node.content : '',
    ];
    for (const raw of candidates) {
        const u = String(raw || '').trim();
        if (u && isLikelyImageDisplayUrl(u) && !isPlayableVideoDisplayUrl(u)) return false;
    }
    return true;
}

/**
 * 节点是否已有「本节点回片」痕迹（成片 URL / 封面 / generatedImages）。
 * 不含 previewOssRemoteUrl：Alt 复制空节点常误留该字段，不能当成已生成。
 */
export function genNodeHasOwnGeneratedOutput(node: CanvasNode): boolean {
    if (node.type !== 'gen-image' && node.type !== 'gen-video') return false;
    const st = (node.settings || {}) as Record<string, unknown>;
    const content = typeof node.content === 'string' ? node.content.trim() : '';
    if (content) return true;
    const rootPoster =
        typeof (node as { videoPosterUrl?: string }).videoPosterUrl === 'string'
            ? String((node as { videoPosterUrl?: string }).videoPosterUrl).trim()
            : '';
    if (rootPoster) return true;
    if (typeof node.thumbnailUrl === 'string' && node.thumbnailUrl.trim()) return true;
    if (typeof st.videoPosterUrl === 'string' && st.videoPosterUrl.trim()) return true;
    if (typeof st._localVideoPlaybackUrl === 'string' && st._localVideoPlaybackUrl.trim()) return true;
    if (typeof st[OSS_REMOTE_URL_SETTING_KEY] === 'string' && String(st[OSS_REMOTE_URL_SETTING_KEY]).trim()) {
        return true;
    }
    if (typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string' && String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()) {
        return true;
    }
    if (typeof st._canvasDisplayPreviewUrl === 'string' && st._canvasDisplayPreviewUrl.trim()) return true;
    const gen = st.generatedImages;
    if (Array.isArray(gen) && gen.length > 0) {
        for (const it of gen) {
            if (!it || typeof it !== 'object') continue;
            const o = it as Record<string, unknown>;
            if (typeof o.thumbUrl === 'string' && o.thumbUrl.trim()) return true;
            if (typeof o.fullUrl === 'string' && o.fullUrl.trim()) return true;
            if (typeof o.url === 'string' && o.url.trim()) return true;
        }
    }
    for (const key of ['mjImages', 'previewMjImages', 'batchImages'] as const) {
        const arr = st[key];
        if (Array.isArray(arr) && arr.some((u) => typeof u === 'string' && u.trim())) return true;
    }
    return false;
}

/** 全局 OSS 生成视频：有可播地址但缺少图片封面（content 仍是 mp4 / 空） */
export function isOssGenVideoMissingImagePoster(node: CanvasNode): boolean {
    if (!isGlobalOssUploadEnabled()) return false;
    if (node.type !== 'gen-video') return false;
    // Alt 复制空节点可能误留 previewOssRemoteUrl：有播放链但从未回片，禁止按历史补封面
    if (!genNodeHasOwnGeneratedOutput(node)) return false;
    if (!getGenNodeOssVideoPlaybackUrl(node)) return false;
    const st = (node.settings || {}) as Record<string, unknown>;
    const genItem = Array.isArray(st.generatedImages)
        ? (st.generatedImages as Array<{ thumbUrl?: string }>)[0]
        : undefined;
    const candidates = [
        node.videoPosterUrl,
        st.videoPosterUrl,
        st[OSS_THUMBNAIL_URL_SETTING_KEY],
        genItem?.thumbUrl,
        typeof node.content === 'string' ? node.content : '',
    ];
    for (const raw of candidates) {
        const u = String(raw || '').trim();
        if (u && isLikelyImageDisplayUrl(u) && !isPlayableVideoDisplayUrl(u)) return false;
    }
    return true;
}

/**
 * 自动补封面（软绑定）：只用内存 historyHint 或图床截帧 URL。
 * 禁止 loadHistoryFromAllSources 全量读盘，禁止为 heal 下载/上传二进制。
 * 新回传仍走 extractAndUploadVideoPosterFromRemoteUrl（可升格 thumbnails/）。
 */
const AUTO_OSS_VIDEO_POSTER_HEAL_ENABLED = true;

function pickOssInputImageVideoPlayUrl(node: CanvasNode): string {
    const st = (node.settings || {}) as Record<string, unknown>;
    const candidates = [
        st[OSS_REMOTE_URL_SETTING_KEY],
        typeof node.content === 'string' ? node.content : '',
    ];
    for (const raw of candidates) {
        const u = normalizeOssPublicHttpUrl(String(raw || '').trim()) || String(raw || '').trim();
        if (u && /^https?:\/\//i.test(u) && isPlayableVideoDisplayUrl(u)) return u;
    }
    return '';
}

/** 软 CDN 截帧 URL（不下二进制）；失败返回空 */
function pickSoftCdnVideoPosterUrl(playUrl: string): string {
    return pickOssVideoImagePosterUrl(buildOssVideoFramePosterUrl(playUrl));
}

/**
 * 打开历史项目 / 视口 heal：对缺少封面的 OSS 图片输入视频，只绑软 CDN 截帧 URL。
 * 不改本地缓存模式；不重传 videos/；不下整片、不上传 thumbnails/。
 */
export function ensureOssInputImageVideoPoster(
    node: CanvasNode,
): Partial<CanvasNode> | null {
    if (!isOssInputImageVideoMissingImagePoster(node)) return null;
    const playUrl = pickOssInputImageVideoPlayUrl(node);
    if (!playUrl) return null;
    const posterUrl = pickSoftCdnVideoPosterUrl(playUrl);
    if (!posterUrl) return null;
    return buildUrlOnlyNodePatch({
        remoteUrl: playUrl,
        displayUrl: posterUrl,
        mediaType: 'video',
        posterUrl,
    });
}

/**
 * 生成视频节点缺封面：优先内存 historyHint 封面，否则软 CDN 截帧 URL。
 * 禁止读盘全量历史、禁止为 heal 下载抽帧。
 */
export function ensureOssGenVideoPoster(
    node: CanvasNode,
    historyHint?: HistoryItem[],
): Partial<CanvasNode> | null {
    if (!isOssGenVideoMissingImagePoster(node)) return null;

    if (Array.isArray(historyHint) && historyHint.length > 0) {
        const fromHistory = pickHistoryOssVideoPosterForNode(historyHint, node);
        if (fromHistory) {
            return buildOssGenVideoPosterPatch(node, fromHistory);
        }
    }

    const playUrl = getGenNodeOssVideoPlaybackUrl(node);
    if (!playUrl) return null;
    const soft = pickSoftCdnVideoPosterUrl(playUrl);
    if (!soft) return null;
    return buildOssGenVideoPosterPatch(node, soft);
}

/** 有上限的「已尝试过」集合：heal 探测记录按会话累计且从不删除，长会话会无限膨胀 */
const HEAL_ATTEMPT_MAX = 2000;

/** LRU 式有界插入：刷新插入顺序，超限淘汰最旧 */
function addBoundedAttempt(set: Set<string>, key: string): void {
    set.delete(key);
    set.add(key);
    if (set.size > HEAL_ATTEMPT_MAX) {
        const oldest = set.values().next().value;
        if (oldest !== undefined) set.delete(oldest);
    }
}

const fakeOssVideoPlaybackHealAttempted = new Set<string>();

/**
 * 修复「videos/*.mp4 实际为封面 JPEG」导致的只显示帧 / 时长 0.0s。
 * 1) 若有 API 原链 `_sourceRemoteResultUrl`：重新转存真实视频；
 * 2) 否则把假 mp4 降级为封面，并尽量用非敌对原链作为播放地址。
 */
export async function healFakeOssGenVideoPlaybackIfNeeded(
    node: CanvasNode,
    updateNode: (id: string, patch: Partial<CanvasNode> & { settings?: Record<string, unknown> }) => void,
): Promise<boolean> {
    if (!isGlobalOssUploadEnabled() || node.type !== 'gen-video') return false;
    const id = String(node.id || '').trim();
    if (!id || fakeOssVideoPlaybackHealAttempted.has(id)) return false;

    const playUrl = getGenNodeOssVideoPlaybackUrl(node);
    if (!playUrl || !/^https?:\/\//i.test(playUrl)) return false;
    if (!(await probeRemoteUrlLooksLikeImageNotVideo(playUrl))) return false;

    addBoundedAttempt(fakeOssVideoPlaybackHealAttempted, id);
    const st = (node.settings || {}) as Record<string, unknown>;
    const sourceRemote = String(
        st[SOURCE_REMOTE_RESULT_URL_SETTING_KEY] || st._pendingRemoteResultUrl || '',
    ).trim();
    const existingPoster = pickOssVideoImagePosterUrl(
        node.videoPosterUrl,
        st.videoPosterUrl as string | undefined,
        st[OSS_THUMBNAIL_URL_SETTING_KEY] as string | undefined,
        typeof node.content === 'string' ? node.content : '',
    );
    // 假 mp4 本体即 JPEG，可作 img 封面
    const posterUrl = existingPoster || playUrl;

    if (
        sourceRemote &&
        /^https?:\/\//i.test(sourceRemote) &&
        sourceRemote !== playUrl &&
        !(await probeRemoteUrlLooksLikeImageNotVideo(sourceRemote))
    ) {
        try {
            const pair = await uploadRemoteVideoResultToGlobalOss(sourceRemote, `${id}-rehost`);
            const realPoster = pickOssVideoImagePosterUrl(pair.posterUrl, pair.displayUrl, posterUrl);
            updateNode(id, {
                content: realPoster || posterUrl,
                videoPosterUrl: realPoster || posterUrl,
                settings: {
                    ...st,
                    [OSS_URL_ONLY_MODE_KEY]: true,
                    [OSS_REMOTE_URL_SETTING_KEY]: pair.remoteUrl,
                    ...(realPoster ? { [OSS_THUMBNAIL_URL_SETTING_KEY]: realPoster } : {}),
                    [SOURCE_REMOTE_RESULT_URL_SETTING_KEY]: sourceRemote,
                    videoPosterUrl: realPoster || posterUrl,
                    generatedImages: [
                        {
                            id: `${id}-rehost`,
                            thumbUrl: realPoster || '',
                            fullUrl: pair.remoteUrl,
                            createdAt: Date.now(),
                        },
                    ],
                    error: null,
                },
            });
            console.info('[globalOssMaterial] 已重传真实视频，替换假 mp4 封面对象:', id);
            return true;
        } catch (e) {
            console.warn(
                '[globalOssMaterial] 假 mp4 重传失败，降级为封面-only:',
                e instanceof Error ? e.message : e,
            );
        }
    }

    const fallbackPlay =
        sourceRemote &&
        /^https?:\/\//i.test(sourceRemote) &&
        sourceRemote !== playUrl
            ? sourceRemote
            : '';

    updateNode(id, {
        content: posterUrl,
        videoPosterUrl: posterUrl,
        settings: {
            ...st,
            [OSS_THUMBNAIL_URL_SETTING_KEY]: posterUrl,
            videoPosterUrl: posterUrl,
            ...(fallbackPlay
                ? {
                      [OSS_REMOTE_URL_SETTING_KEY]: fallbackPlay,
                      generatedImages: [
                          {
                              id: `${id}-fallback`,
                              thumbUrl: posterUrl,
                              fullUrl: fallbackPlay,
                              createdAt: Date.now(),
                          },
                      ],
                  }
                : {
                      // 无可用播放链：清空假 videos/ 播放地址，避免 <video> 一直 0.0s
                      [OSS_REMOTE_URL_SETTING_KEY]: '',
                      generatedImages: [],
                  }),
            error: fallbackPlay
                ? null
                : '视频文件异常（图床中为封面图），请重新生成',
        },
    });
    return true;
}

/** 从历史项里找可挂到 gen-video 轻壳的图片封面 */
export function pickHistoryOssVideoPosterForNode(
    history: HistoryItem[],
    node: CanvasNode,
): string {
    if (!Array.isArray(history) || history.length === 0) return '';
    const nodeId = String(node.id || '').trim();
    const playUrl = getGenNodeOssVideoPlaybackUrl(node);
    let byRemote = '';
    for (const h of history) {
        if (h.type !== 'video') continue;
        const poster = pickOssVideoImagePosterUrl(
            h.videoPosterUrl,
            h._ossThumbnailUrl,
            h.thumbnailUrl,
            typeof h.url === 'string' && /\/thumbnails\//i.test(h.url) ? h.url : '',
        );
        if (!poster) continue;
        if (nodeId && String(h.sourceNodeId || '').trim() === nodeId) return poster;
        // 禁止仅凭同一条 OSS 播放链把源节点封面灌进 Alt 复制空节点
        if (
            genNodeHasOwnGeneratedOutput(node) &&
            playUrl &&
            [h._ossRemoteUrl, h.originalUrl, h.url].some(
                (u) => String(u || '').trim() === playUrl,
            )
        ) {
            byRemote = poster;
        }
    }
    return byRemote;
}

/** 打开项目前：把内存历史窗口里已有的视频封面合并进节点；无则软 CDN 截帧。禁止读盘全量历史。 */
export function mergeOssGenVideoPostersFromHistory(
    nodes: CanvasNode[],
    historyHint: HistoryItem[] = [],
): CanvasNode[] {
    if (!isGlobalOssUploadEnabled() || !nodes.length) return nodes;

    const history = Array.isArray(historyHint) ? historyHint : [];
    const next = [...nodes];
    let changed = false;

    for (let i = 0; i < next.length; i++) {
        const node = next[i]!;
        if (!isOssGenVideoMissingImagePoster(node)) continue;

        let poster =
            history.length > 0 ? pickHistoryOssVideoPosterForNode(history, node) : '';
        if (!poster) {
            const playUrl = getGenNodeOssVideoPlaybackUrl(node);
            poster = playUrl ? pickSoftCdnVideoPosterUrl(playUrl) : '';
        }
        if (!poster) continue;

        const patch = buildOssGenVideoPosterPatch(node, poster);
        if (!patch) continue;
        next[i] = {
            ...node,
            ...patch,
            settings: {
                ...(node.settings || {}),
                ...(patch.settings as Record<string, unknown>),
            },
        };
        changed = true;
    }

    return changed ? next : nodes;
}

function buildOssGenVideoPosterPatch(
    node: CanvasNode,
    posterUrlRaw: string,
    dims?: { imageWidth?: number; imageHeight?: number },
): Partial<CanvasNode> | null {
    const posterUrl = pickOssVideoImagePosterUrl(posterUrlRaw);
    if (!posterUrl) return null;
    const playUrl = getGenNodeOssVideoPlaybackUrl(node);
    const st = (node.settings || {}) as Record<string, unknown>;
    const genImages: GeneratedImageResult[] = Array.isArray(st.generatedImages)
        ? [...(st.generatedImages as GeneratedImageResult[])]
        : [];
    if (genImages.length > 0) {
        const first: GeneratedImageResult = { ...genImages[0], thumbUrl: posterUrl };
        if (!first.fullUrl && !first.url) {
            first.fullUrl = playUrl || posterUrl;
        }
        genImages[0] = first;
    }
    const sizeLabel =
        dims?.imageWidth &&
        dims?.imageHeight &&
        dims.imageWidth > 0 &&
        dims.imageHeight > 0
            ? `${dims.imageWidth}×${dims.imageHeight}`
            : undefined;
    return {
        content: posterUrl,
        videoPosterUrl: posterUrl,
        settings: {
            ...st,
            [OSS_THUMBNAIL_URL_SETTING_KEY]: posterUrl,
            [OSS_REMOTE_URL_SETTING_KEY]:
                (typeof st[OSS_REMOTE_URL_SETTING_KEY] === 'string' &&
                    String(st[OSS_REMOTE_URL_SETTING_KEY]).trim()) ||
                playUrl ||
                undefined,
            videoPosterUrl: posterUrl,
            ...(genImages.length > 0 ? { generatedImages: genImages } : {}),
            ...(sizeLabel
                ? {
                      previewActualSize: sizeLabel,
                      previewSize: sizeLabel,
                      imageSize: sizeLabel,
                  }
                : {}),
        },
    };
}

/**
 * 全局 OSS 绘画节点：是否缺少真正的 thumbnails/ 对象（仅有 images/ 或服务端缩放参时仍算缺失）。
 * 服务端 imageView2/x-oss-process 在部分 CDN 上可能直接回原图，需后台补传真实缩略图。
 */
export function isOssGenImageMissingRealThumbnail(node: CanvasNode): boolean {
    if (!isGlobalOssUploadEnabled()) return false;
    if (node.type !== 'gen-image') return false;
    if (node.isGenerating) return false;
    const st = (node.settings || {}) as Record<string, unknown>;
    if (st.isGenerating === true) return false;
    // 已软挂服务端缩放并放弃进堆补传：勿再 download 原图（大图 MJ 复合图）
    if (st._ossSoftServerThumb === true) return false;
    const genItem = Array.isArray(st.generatedImages)
        ? (st.generatedImages as Array<{ thumbUrl?: string }>)[0]
        : undefined;
    const candidates = [
        typeof node.content === 'string' ? node.content : '',
        typeof node.thumbnailUrl === 'string' ? node.thumbnailUrl : '',
        st[OSS_THUMBNAIL_URL_SETTING_KEY],
        st._canvasDisplayPreviewUrl,
        genItem?.thumbUrl,
    ];
    for (const raw of candidates) {
        if (/\/thumbnails\//i.test(String(raw || ''))) return false;
    }
    const original = getGenNodeOssOriginalUrl(node);
    return !!(
        original &&
        isOssPublicHttpUrl(original) &&
        /\/images\//i.test(original) &&
        !/\/thumbnails\//i.test(original)
    );
}

function buildOssGenImageThumbHealKey(node: CanvasNode): string {
    const original = String(getGenNodeOssOriginalUrl(node) || '')
        .trim()
        .split(/[?#]/, 1)[0];
    return `${String(node.id || '').trim()}\0${original}`;
}

/** 补缩略图下载上限：真实 512 预览通常 <1MB；超过说明 CDN 忽略了缩放参，禁止再拉进 JS 堆 */
const MAX_OSS_GEN_THUMB_HEAL_DOWNLOAD_BYTES = 4 * 1024 * 1024;

async function probeHttpContentLengthBytes(url: string): Promise<number | null> {
    const target = String(url || '').trim();
    if (!target || !/^https?:\/\//i.test(target)) return null;
    // 七牛大图 / imageView2 软链 HEAD 常 400；dev 代理再套一层只会刷控制台，不走代理。
    if (shouldSkipQiniuHttpProbe(target)) {
        return null;
    }
    try {
        const res = await fetch(target, {
            method: 'HEAD',
            credentials: 'omit',
            cache: 'no-store',
        });
        if (!res.ok) return null;
        const n = Number(res.headers.get('content-length') || 0);
        if (Number.isFinite(n) && n > 0) return n;
    } catch {
        /* ignore */
    }
    return null;
}

function buildOssGenImageDisplayPatch(
    node: CanvasNode,
    displayUrl: string,
    original: string,
    options?: { softServerThumb?: boolean },
): Partial<CanvasNode> {
    const softServerThumb = Boolean(options?.softServerThumb);
    const settings = { ...(node.settings || {}) } as Record<string, unknown>;
    const generated: GeneratedImageResult[] = Array.isArray(settings.generatedImages)
        ? [...(settings.generatedImages as GeneratedImageResult[])]
        : [];
    if (generated.length > 0) {
        generated[0] = {
            ...generated[0],
            thumbUrl: displayUrl,
            fullUrl: String(generated[0].fullUrl || original).trim() || original,
        };
    } else {
        generated.push({
            id: `heal-${Date.now()}`,
            thumbUrl: displayUrl,
            fullUrl: original,
            createdAt: Date.now(),
        });
    }

    const versions = Array.isArray(settings.generationVersions)
        ? [...(settings.generationVersions as Array<Record<string, unknown>>)]
        : null;
    const activeIdx = Math.max(0, Number(settings.activeGenerationVersionIndex ?? 0));
    if (versions && versions[activeIdx]) {
        const entry = { ...versions[activeIdx] };
        entry.ossThumbnailUrl = displayUrl;
        entry.thumbnailUrl = displayUrl;
        const entryContent = String(entry.content || '').trim();
        if (
            !entryContent ||
            (/\/images\//i.test(entryContent) && !/\/thumbnails\//i.test(entryContent))
        ) {
            entry.content = displayUrl;
        }
        const entryGen = Array.isArray(entry.generatedImages)
            ? [...(entry.generatedImages as Array<Record<string, unknown>>)]
            : [];
        if (entryGen[0]) {
            entryGen[0] = {
                ...entryGen[0],
                thumbUrl: displayUrl,
                fullUrl: String(entryGen[0].fullUrl || original).trim() || original,
            };
            entry.generatedImages = entryGen;
        }
        versions[activeIdx] = entry;
    }

    return {
        content: displayUrl,
        thumbnailUrl: displayUrl,
        settings: {
            [OSS_THUMBNAIL_URL_SETTING_KEY]: displayUrl,
            [OSS_REMOTE_URL_SETTING_KEY]:
                String(settings[OSS_REMOTE_URL_SETTING_KEY] || '').trim() || original,
            [OSS_URL_ONLY_MODE_KEY]: true,
            generatedImageUrl: displayUrl,
            generatedImages: generated,
            mjImages: [displayUrl],
            previewMjImages: [displayUrl],
            batchImages: [displayUrl],
            _canvasDisplayPreviewUrl: displayUrl,
            // 软挂服务端缩放时打标，避免会话内反复把大原图 download 进 JS 堆
            ...(softServerThumb ? { _ossSoftServerThumb: true } : { _ossSoftServerThumb: false }),
            ...(versions ? { generationVersions: versions } : {}),
        },
    };
}

/**
 * 从 images/ 原图补 thumbnails/。
 * 大图（MJ 复合图常见 20MB+）禁止整包进 WebView：先 HEAD，过大则只挂服务端缩放 URL。
 */
export async function ensureOssGenImageThumbnail(
    node: CanvasNode,
): Promise<Partial<CanvasNode> | null> {
    if (!isOssGenImageMissingRealThumbnail(node)) return null;
    const originalRaw = getGenNodeOssOriginalUrl(node);
    if (!originalRaw || !isOssPublicHttpUrl(originalRaw)) return null;
    const original = normalizeOssPublicHttpUrl(originalRaw) || originalRaw;
    const softDisplayUrl = ensureHistoryOssListDisplayUrl(original) || original;
    const fetchUrl = softDisplayUrl;
    const hostingProvider = getMediaHostingProvider(loadMediaHostingOssConfig());
    const bareOriginal =
        /\/images\//i.test(softDisplayUrl) &&
        !/\/thumbnails\//i.test(softDisplayUrl) &&
        !hasOssServerThumbProcess(softDisplayUrl);
    // 七牛和 POS 都没有可用的服务端缩放。裸 images/ 不能当缩略图挂上屏。
    const qiniuBare = bareOriginal && (hostingProvider === 'qiniu' || hostingProvider === 'pos');
    const fallbackSoftPatch = () => {
        // 七牛裸 images/ 不能当「软缩略」挂上屏（无 imageView2 可用）
        if (qiniuBare) return null;
        return buildOssGenImageDisplayPatch(node, softDisplayUrl, original, {
            softServerThumb: true,
        });
    };

    // 七牛 / POS 没有可用的服务端缩略参数：旧节点按受控体积下载一次，生成真正 512px thumbnails/。
    if (qiniuBare) {
        const safeBase = `heal-${String(node.id || 'node')
            .replace(/[^\w.-]+/g, '_')
            .slice(0, 24)}-${Date.now().toString(36)}`;
        const realThumb = await tryUploadRealThumbnailForTransferredRemote(
            original,
            safeBase,
            { maxBytes: MAX_TRANSFER_REAL_THUMB_BYTES },
        );
        return realThumb
            ? buildOssGenImageDisplayPatch(node, realThumb.displayUrl, original)
            : null;
    }

    // 1) 下载前探体积：CDN 忽略 x-oss-process 时 Content-Length 仍是原图体积
    const probed = await probeHttpContentLengthBytes(fetchUrl);
    if (probed != null && probed > MAX_OSS_GEN_THUMB_HEAL_DOWNLOAD_BYTES) {
        if (import.meta.env?.DEV) {
            console.info(
                '[globalOssMaterial] 补缩略图改用服务端缩放（跳过下载）',
                probed,
                String(node.id || ''),
            );
        }
        return fallbackSoftPatch();
    }

    // 2) 只拉缩放 URL，禁止再回落裸 images/ 原图（旧逻辑会把 20MB+ 灌进 JS 堆）
    const { downloadWithFallback } = await import('./tauriDownloader');
    let blob: Blob | null = null;
    try {
        blob = await downloadWithFallback(fetchUrl, 120000, { cacheResult: false });
    } catch {
        blob = null;
    }

    if (!blob?.size) {
        // 下载失败：仍挂软缩放 URL，避免节点继续指向裸原图被 <img> 解码撑爆内存
        return fallbackSoftPatch();
    }

    if (blob.size > MAX_OSS_GEN_THUMB_HEAL_DOWNLOAD_BYTES) {
        const oversized = blob.size;
        blob = null; // 尽快丢引用，便于 GC
        if (import.meta.env?.DEV) {
            console.info(
                '[globalOssMaterial] 补缩略图改用服务端缩放（响应仍过大）',
                oversized,
                String(node.id || ''),
            );
        }
        return fallbackSoftPatch();
    }

    try {
        const safeBase = `heal-${String(node.id || 'node')
            .replace(/[^\w.-]+/g, '_')
            .slice(0, 24)}-${Date.now().toString(36)}`;
        const thumbFile = await buildListPreviewFileFromBlob(blob, safeBase);
        blob = null;
        const displayUrlRaw = await uploadFileToGlobalMaterialThumbnailsOss(thumbFile);
        const displayUrl = normalizeOssPublicHttpUrl(displayUrlRaw) || displayUrlRaw;
        if (!displayUrl || !/\/thumbnails\//i.test(displayUrl)) {
            return fallbackSoftPatch();
        }

        registerPendingGlobalOssOriginalByDisplayUrl(displayUrl, Promise.resolve(original));
        try {
            await rememberGlobalOssUploadForFile(thumbFile, {
                remoteUrl: original,
                displayUrl,
                mediaType: 'image',
            });
        } catch {
            /* dedup 写入失败不阻断上屏 */
        }

        return buildOssGenImageDisplayPatch(node, displayUrl, original);
    } catch (e) {
        console.warn(
            '[globalOssMaterial] 补缩略图上传失败，回退服务端缩放:',
            String(node.id || ''),
            e,
        );
        return buildOssGenImageDisplayPatch(node, softDisplayUrl, original, {
            softServerThumb: true,
        });
    }
}

const AUTO_OSS_GEN_IMAGE_THUMB_HEAL_ENABLED = true;
const MAX_OSS_GEN_THUMB_HEAL_CONCURRENCY = 2;
const ossGenImageThumbHealAttempted = new Set<string>();
const ossGenImageThumbHealInFlight = new Set<string>();
const ossGenImageThumbHealPendingInteract = new Set<string>();
let ossGenImageThumbHealActive = 0;
const ossGenImageThumbHealQueue: Array<() => void> = [];

function pumpOssGenImageThumbHealQueue(): void {
    while (
        ossGenImageThumbHealActive < MAX_OSS_GEN_THUMB_HEAL_CONCURRENCY &&
        ossGenImageThumbHealQueue.length > 0
    ) {
        const next = ossGenImageThumbHealQueue.shift()!;
        ossGenImageThumbHealActive += 1;
        next();
    }
}

/**
 * 视口内绘画节点缺真实 thumbnails/ 时：后台受控并发（<=2）补齐缩略图并回写 content。
 * 每节点+原图 URL 最多尝试一次，交互期去重避免重复注册监听器。
 */
export function scheduleOssGenImageThumbHealIfNeeded(
    node: CanvasNode,
    setNodes: Dispatch<SetStateAction<CanvasNode[]>>,
): void {
    if (!AUTO_OSS_GEN_IMAGE_THUMB_HEAL_ENABLED || !isGlobalOssUploadEnabled() || !setNodes) {
        return;
    }
    if (!isOssGenImageMissingRealThumbnail(node)) return;
    const id = String(node.id || '').trim();
    if (!id) return;
    const key = buildOssGenImageThumbHealKey(node);
    if (
        ossGenImageThumbHealAttempted.has(key) ||
        ossGenImageThumbHealInFlight.has(key) ||
        ossGenImageThumbHealPendingInteract.has(key)
    ) {
        return;
    }
    if (isCanvasViewInteracting()) {
        ossGenImageThumbHealPendingInteract.add(key);
        const unsub = subscribeCanvasViewInteracting((active) => {
            if (active) return;
            unsub();
            ossGenImageThumbHealPendingInteract.delete(key);
            scheduleOssGenImageThumbHealIfNeeded(node, setNodes);
        });
        return;
    }

    ossGenImageThumbHealInFlight.add(key);
    const snapshot = node;
    const execute = async () => {
        try {
            if (isCanvasViewInteracting()) {
                ossGenImageThumbHealInFlight.delete(key);
                if (!ossGenImageThumbHealPendingInteract.has(key)) {
                    ossGenImageThumbHealPendingInteract.add(key);
                    const unsub = subscribeCanvasViewInteracting((active) => {
                        if (active) return;
                        unsub();
                        ossGenImageThumbHealPendingInteract.delete(key);
                        scheduleOssGenImageThumbHealIfNeeded(snapshot, setNodes);
                    });
                }
                return;
            }
            const patch = await ensureOssGenImageThumbnail(snapshot);
            if (patch) {
                applyUrlOnlyPatchToNode(snapshot.id, setNodes, patch);
            }
            addBoundedAttempt(ossGenImageThumbHealAttempted, key);
        } catch (e) {
            console.warn(
                '[globalOssMaterial] 绘画节点补缩略图失败:',
                String(snapshot.id || ''),
                e,
            );
            addBoundedAttempt(ossGenImageThumbHealAttempted, key);
        } finally {
            ossGenImageThumbHealInFlight.delete(key);
            ossGenImageThumbHealActive = Math.max(0, ossGenImageThumbHealActive - 1);
            pumpOssGenImageThumbHealQueue();
        }
    };

    ossGenImageThumbHealQueue.push(() => {
        if (typeof requestIdleCallback !== 'undefined') {
            requestIdleCallback(() => void execute(), { timeout: 2500 });
        } else {
            setTimeout(() => void execute(), 120);
        }
    });
    pumpOssGenImageThumbHealQueue();
}

/** 视口内轻壳发现缺封面时按需软绑定（每节点最多尝试一次成功；失败可再试） */
const ossVideoPosterHealAttempted = new Set<string>();

/**
 * 项目打开后异步补齐 OSS 视频封面（input-image + gen-video）。
 * 仅软 CDN / 内存 historyHint；不下二进制、不并发上传。
 */
export async function backfillOssInputImageVideoPostersAfterProjectOpen(
    nodes: CanvasNode[],
    setNodes: Dispatch<SetStateAction<CanvasNode[]>>,
    options?: {
        isCancelled?: () => boolean;
        historyHint?: HistoryItem[];
    },
): Promise<void> {
    if (!AUTO_OSS_VIDEO_POSTER_HEAL_ENABLED || !isGlobalOssUploadEnabled()) return;
    for (const n of nodes) {
        if (isOssGenVideoMissingImagePoster(n) || isOssInputImageVideoMissingImagePoster(n)) {
            ossVideoPosterHealAttempted.delete(String(n.id || ''));
        }
    }

    const historyHint = Array.isArray(options?.historyHint) ? options!.historyHint! : [];

    for (const node of nodes) {
        if (options?.isCancelled?.()) return;
        const patch =
            node.type === 'gen-video' && isOssGenVideoMissingImagePoster(node)
                ? ensureOssGenVideoPoster(node, historyHint)
                : node.type === 'input-image' && isOssInputImageVideoMissingImagePoster(node)
                  ? ensureOssInputImageVideoPoster(node)
                  : null;
        if (!patch) continue;
        applyUrlOnlyPatchToNode(node.id, setNodes, patch);
        addBoundedAttempt(ossVideoPosterHealAttempted, String(node.id || ''));
    }
}

/** 视口内轻壳发现缺封面时按需软绑定（同步；成功或无效 playUrl 才记 attempted） */
export function scheduleOssVideoPosterHealIfNeeded(
    node: CanvasNode,
    setNodes: Dispatch<SetStateAction<CanvasNode[]>>,
    historyHint?: HistoryItem[],
): void {
    if (!AUTO_OSS_VIDEO_POSTER_HEAL_ENABLED || !isGlobalOssUploadEnabled() || !setNodes) return;
    const id = String(node.id || '').trim();
    if (!id || ossVideoPosterHealAttempted.has(id)) return;

    const kind =
        node.type === 'gen-video' && isOssGenVideoMissingImagePoster(node)
            ? 'gen'
            : node.type === 'input-image' && isOssInputImageVideoMissingImagePoster(node)
              ? 'input'
              : null;
    if (!kind) return;

    const patch =
        kind === 'gen'
            ? ensureOssGenVideoPoster(node, historyHint)
            : ensureOssInputImageVideoPoster(node);
    if (!patch) {
        schedulePosVideoPosterHeal(node, kind, setNodes);
        return;
    }
    addBoundedAttempt(ossVideoPosterHealAttempted, id);
    applyUrlOnlyPatchToNode(id, setNodes, patch);
}

const posVideoPosterHealInFlight = new Set<string>();

/**
 * POS 私有桶没有图床截帧，软绑定拿不到封面：桌面端用 Rust/ffmpeg 抽一帧并上传 thumbnails/。
 * 每节点每会话只尝试一次（成功或失败都记 attempted），避免反复下载。
 */
function schedulePosVideoPosterHeal(
    node: CanvasNode,
    kind: 'gen' | 'input',
    setNodes: Dispatch<SetStateAction<CanvasNode[]>>,
): void {
    if (!isTauriEnvironment()) return;
    const id = String(node.id || '').trim();
    if (!id || posVideoPosterHealInFlight.has(id)) return;
    const playUrl = kind === 'gen'
        ? getGenNodeOssVideoPlaybackUrl(node) || ''
        : pickOssInputImageVideoPlayUrl(node);
    if (!playUrl || !isPosHostedHttpUrl(playUrl)) return;

    posVideoPosterHealInFlight.add(id);
    addBoundedAttempt(ossVideoPosterHealAttempted, id);
    const run = async () => {
        try {
            const poster = await extractAndUploadVideoPosterFromRemoteUrl(playUrl, `heal-${id}`);
            const posterUrl = pickOssVideoImagePosterUrl(poster.posterUrl);
            if (!posterUrl) return;
            const patch = kind === 'gen'
                ? buildOssGenVideoPosterPatch(node, posterUrl, poster)
                : buildUrlOnlyNodePatch({ remoteUrl: playUrl, displayUrl: posterUrl, mediaType: 'video', posterUrl });
            if (patch) applyUrlOnlyPatchToNode(id, setNodes, patch);
        } catch (e) {
            console.warn('[globalOssMaterial] POS 视频补封面失败:', id, e);
        } finally {
            posVideoPosterHealInFlight.delete(id);
        }
    };
    if (typeof requestIdleCallback !== 'undefined') {
        requestIdleCallback(() => void run(), { timeout: 2500 });
    } else {
        setTimeout(() => void run(), 120);
    }
}

const brokenOssVideoPosterHealAttempted = new Set<string>();
const brokenOssVideoPosterHealInFlight = new Set<string>();
const BROKEN_POSTER_HEAL_CONCURRENCY = 2;
let activeBrokenPosterHeals = 0;
const brokenPosterHealQueue: Array<() => void> = [];

function pumpBrokenPosterHealQueue(): void {
    while (activeBrokenPosterHeals < BROKEN_POSTER_HEAL_CONCURRENCY && brokenPosterHealQueue.length > 0) {
        const next = brokenPosterHealQueue.shift();
        if (!next) return;
        activeBrokenPosterHeals += 1;
        next();
    }
}

async function probeRemoteVideoUrlDefinitelyMissing(url: string): Promise<boolean> {
    const u = String(url || '').trim();
    if (!u || !/^https?:\/\//i.test(u)) return true;
    // 敌对 CDN（如 Grok）跳过浏览器 HEAD，避免误报缺失
    if (shouldSkipBrowserVideoImageProbe(u)) return false;
    try {
        const res = await fetch(u, { method: 'HEAD' });
        return res.status === 404 || res.status === 410;
    } catch {
        // 网络瞬断 / CORS 拒绝时保守视为“未证实缺失”，避免误重传整片 mp4
        return false;
    }
}

/**
 * 视频封面 <img> 实际加载失败（如历史删除误删了 thumbnails/*-poster-list.webp 或 videos/*.mp4）：
 * 1) 若当前播放地址（_ossRemoteUrl）仍存活：用图床截帧 / ffmpeg 重建并写回封面；
 * 2) 若当前播放地址已 404/410 且有 `_sourceRemoteResultUrl`：重新转存真实视频并重建封面。
 * 同节点+同失败 URL 每会话只尝试一次，并限制并发为 2。
 */
export function scheduleBrokenOssVideoPosterHeal(
    node: CanvasNode,
    failedPosterUrl: string,
    setNodes: Dispatch<SetStateAction<CanvasNode[]>>,
): void {
    if (!AUTO_OSS_VIDEO_POSTER_HEAL_ENABLED || !isGlobalOssUploadEnabled() || !setNodes) return;
    const failedUrl = String(failedPosterUrl || '').trim();
    if (!failedUrl || !/^https?:\/\//i.test(failedUrl)) return;
    const id = String(node.id || '').trim();
    if (!id) return;

    const st = (node.settings || {}) as Record<string, unknown>;
    const kind =
        node.type === 'gen-video'
            ? 'gen'
            : node.type === 'input-image' && String(st.mediaType || '') === 'video'
              ? 'input'
              : null;
    if (!kind) return;
    if (kind === 'gen' && !genNodeHasOwnGeneratedOutput(node)) return;

    const attemptKey = `${id}\0${failedUrl}`;
    if (
        brokenOssVideoPosterHealAttempted.has(attemptKey) ||
        brokenOssVideoPosterHealInFlight.has(attemptKey)
    ) {
        return;
    }

    const playUrl =
        kind === 'gen'
            ? getGenNodeOssVideoPlaybackUrl(node) || ''
            : pickOssInputImageVideoPlayUrl(node);
    const sourceRemote = String(
        st[SOURCE_REMOTE_RESULT_URL_SETTING_KEY] || st._pendingRemoteResultUrl || '',
    ).trim();
    if (!playUrl && !sourceRemote) return;
    // POS 临时维护期间跳过重复重传尝试（已有专门 POS 补封面流程）
    if (playUrl && isPosHostedHttpUrl(playUrl) && !sourceRemote) return;

    addBoundedAttempt(brokenOssVideoPosterHealAttempted, attemptKey);
    brokenOssVideoPosterHealInFlight.add(attemptKey);

    const runJob = async () => {
        try {
            const playUrlMissing = !playUrl || (await probeRemoteVideoUrlDefinitelyMissing(playUrl));
            if (!playUrlMissing && playUrl) {
                const poster = await extractAndUploadVideoPosterFromRemoteUrl(playUrl, `heal-${id}`);
                const posterUrl = pickOssVideoImagePosterUrl(poster.posterUrl);
                if (!posterUrl || posterUrl === failedUrl) return;
                const patch =
                    kind === 'gen'
                        ? buildOssGenVideoPosterPatch(node, posterUrl, poster)
                        : buildUrlOnlyNodePatch({
                              remoteUrl: playUrl,
                              displayUrl: posterUrl,
                              mediaType: 'video',
                              posterUrl,
                          });
                if (patch) applyUrlOnlyPatchToNode(id, setNodes, patch);
                return;
            }

            if (
                kind === 'gen' &&
                sourceRemote &&
                /^https?:\/\//i.test(sourceRemote) &&
                sourceRemote !== playUrl &&
                !isPosHostedHttpUrl(sourceRemote)
            ) {
                const pair = await uploadRemoteVideoResultToGlobalOss(sourceRemote, `${id}-rehost`);
                if (!pair?.remoteUrl || pair.remoteUrl === playUrl) return;
                const realPoster = pickOssVideoImagePosterUrl(pair.posterUrl, pair.displayUrl);
                const genImages: GeneratedImageResult[] = Array.isArray(st.generatedImages)
                    ? [...(st.generatedImages as GeneratedImageResult[])]
                    : [];
                const nextFirst: GeneratedImageResult = {
                    ...(genImages[0] || { id: `${id}-rehost`, createdAt: Date.now() }),
                    thumbUrl: realPoster || '',
                    fullUrl: pair.remoteUrl,
                };
                if (genImages.length > 0) genImages[0] = nextFirst;
                else genImages.push(nextFirst);
                const sizeLabel =
                    pair.imageWidth && pair.imageHeight && pair.imageWidth > 0 && pair.imageHeight > 0
                        ? `${pair.imageWidth}×${pair.imageHeight}`
                        : undefined;
                applyUrlOnlyPatchToNode(id, setNodes, {
                    content: realPoster || pair.remoteUrl,
                    videoPosterUrl: realPoster || undefined,
                    thumbnailUrl: realPoster || undefined,
                    settings: {
                        [OSS_URL_ONLY_MODE_KEY]: true,
                        [OSS_REMOTE_URL_SETTING_KEY]: pair.remoteUrl,
                        ...(realPoster ? { [OSS_THUMBNAIL_URL_SETTING_KEY]: realPoster } : {}),
                        [SOURCE_REMOTE_RESULT_URL_SETTING_KEY]: sourceRemote,
                        videoPosterUrl: realPoster || undefined,
                        generatedImages: genImages,
                        ...(sizeLabel
                            ? {
                                  previewActualSize: sizeLabel,
                                  previewSize: sizeLabel,
                                  imageSize: sizeLabel,
                              }
                            : {}),
                    },
                });
                console.info('[globalOssMaterial] 检测到视频及封面缺失，已从源链自动恢复:', id);
            }
        } catch (e) {
            console.warn('[globalOssMaterial] 失效视频封面自愈失败:', id, e);
        } finally {
            brokenOssVideoPosterHealInFlight.delete(attemptKey);
            activeBrokenPosterHeals = Math.max(0, activeBrokenPosterHeals - 1);
            pumpBrokenPosterHealQueue();
        }
    };

    brokenPosterHealQueue.push(() => {
        void runJob();
    });
    pumpBrokenPosterHealQueue();
}

/**
 * 全局模式：上传 OSS 后节点仅存 URL（content=缩略图 URL）。
 */
/** 【L12】URL-only 上传按 nodeId 的 in-flight 去重：重复触发（拖入/粘贴/重试并发）不重复上传 */
const ossUrlOnlyUploadsInFlight = new Set<string>();

export function scheduleGlobalOssUrlOnlyUpload(
    nodeId: string,
    setNodes: Dispatch<SetStateAction<CanvasNode[]>>,
    file: File
): void {
    if (!isGlobalOssUploadEnabled()) return;
    if (ossUrlOnlyUploadsInFlight.has(nodeId)) return;
    ossUrlOnlyUploadsInFlight.add(nodeId);

    setNodes((prev) =>
        prev.map((n) =>
            n.id === nodeId
                ? {
                      ...n,
                      settings: { ...n.settings, [OSS_UPLOADING_SETTING_KEY]: true },
                  }
                : n
        )
    );

    const run = async () => {
        try {
            const result = await uploadGlobalMaterialFile(file);
            applyUrlOnlyPatchToNode(nodeId, setNodes, buildUrlOnlyNodePatch(result));
        } catch (e) {
            console.warn('[globalOssMaterial] URL-only 上传失败:', nodeId, e);
            setNodes((prev) =>
                prev.map((n) =>
                    n.id === nodeId
                        ? {
                              ...n,
                              settings: { ...n.settings, [OSS_UPLOADING_SETTING_KEY]: false },
                          }
                        : n
                )
            );
        } finally {
            ossUrlOnlyUploadsInFlight.delete(nodeId);
        }
    };

    if (typeof requestIdleCallback !== 'undefined') {
        requestIdleCallback(() => void run(), { timeout: 2000 });
    } else {
        setTimeout(() => void run(), 50);
    }
}

/** @deprecated 使用 scheduleGlobalOssUrlOnlyUpload */
export function scheduleGlobalOssUploadForInputImageNode(
    nodeId: string,
    setNodes: Dispatch<SetStateAction<CanvasNode[]>>,
    opts: { file?: File; assetId?: string; fileName?: string }
): void {
    if (!opts.file) return;
    scheduleGlobalOssUrlOnlyUpload(nodeId, setNodes, opts.file);
}

/** 项目导出：URL-only 节点去掉 assetId，保留 OSS 字段 */
/** 历史项上可用的 OSS HTTPS 展示地址 */
export function pickHistoryOssHttpsUrl(
    item: HistoryOssUrlSource
): string | null {
    for (const u of [
        item._ossThumbnailUrl,
        item.thumbnailUrl,
        item._ossRemoteUrl,
        item.originalUrl,
        item.url,
    ]) {
        if (u && isAppOssPublicHttpUrl(u)) return normalizeOssPublicHttpUrl(u) || u;
    }
    return pickHistoryOssOriginalUrl(item);
}

/** 历史项画布展示：仅 thumbnails/、服务端缩放封面或专用缩略图字段，避免列表直接吃 images/ 原图 */
export function pickHistoryOssThumbUrl(
    item: HistoryOssUrlSource
): string | null {
    for (const u of [item._ossThumbnailUrl, item.thumbnailUrl]) {
        if (u && isAppOssPublicHttpUrl(u)) {
            const display = ensureHistoryOssListDisplayUrl(normalizeOssPublicHttpUrl(u) || u);
            if (display) return display;
        }
    }
    const any = pickHistoryOssHttpsUrl(item);
    if (any && /\/thumbnails\//i.test(any)) {
        return normalizeOssPublicHttpUrl(any) || any;
    }
    // 崩溃/未落盘缩略图字段时：用原图 HTTPS 拼服务端缩放封面，双击仍走原图。
    const original = pickHistoryOssOriginalUrl(item) || any;
    if (original && isAppOssPublicHttpUrl(original) && isOssImageAssetUrlForListCover(original)) {
        // 优先 dedup 里的真实 thumbnails/（七牛裸 images/ 不能当列表封面）
        const fromDedup = lookupGlobalOssDisplayByRemoteUrl(original);
        if (fromDedup && isAppOssPublicHttpUrl(fromDedup)) {
            const display = ensureHistoryOssListDisplayUrl(
                normalizeOssPublicHttpUrl(fromDedup) || fromDedup,
            );
            if (display) return display;
        }
        return ensureHistoryOssListDisplayUrl(original) || null;
    }
    return null;
}

/**
 * 全局 OSS 历史项：用本应用图床补齐列表封面字段。
 * 供 sanitize / 面板回填共用。
 */
export function fillHistoryOssListDisplayFields<T extends HistoryItem>(item: T): T {
    const next = item;
    const listThumb = pickHistoryOssThumbUrl(next);
    const original = pickHistoryOssOriginalUrl(next);
    if (!listThumb && !original) return next;

    const thumb = listThumb || (original ? ensureHistoryOssListDisplayUrl(original) : '');
    if (!thumb) return next;

    return {
        ...next,
        url: !next.url || next.url.startsWith('blob:') ? thumb : next.url,
        thumbnailUrl:
            !next.thumbnailUrl || next.thumbnailUrl.startsWith('blob:')
                ? thumb
                : ensureHistoryOssListDisplayUrl(next.thumbnailUrl) || next.thumbnailUrl,
        _ossThumbnailUrl: !next._ossThumbnailUrl ? thumb : next._ossThumbnailUrl,
        _ossRemoteUrl: original || next._ossRemoteUrl,
        originalUrl: original || next.originalUrl,
    };
}

/**
 * 全局 OSS 开：为缺失 thumbnails/ 的历史项补传 512px 缩略图或补齐列表封面字段。
 */
export async function ensureHistoryOssThumbForGlobalOss(
    item: HistoryItem,
): Promise<Partial<HistoryItem> | null> {
    if (!isGlobalOssUploadEnabled()) return null;
    if (item.type === 'audio') return null;

    const filled = fillHistoryOssListDisplayFields(item);
    const existingThumb = pickHistoryOssThumbUrl(filled);
    const existingOriginal = pickHistoryOssOriginalUrl(filled);

    // 七牛旧记录可能只有 images/ 原图：补真正的 512px thumbnails/，历史列表禁止原图兜底。
    if (!existingThumb && existingOriginal && item.type !== 'video') {
        const safeBase = `history-${String(item.id || 'oss')
            .replace(/[^\w.-]+/g, '_')
            .slice(0, 32)}-${Date.now().toString(36)}`;
        const realThumb = await tryUploadRealThumbnailForTransferredRemote(
            existingOriginal,
            safeBase,
            { maxBytes: MAX_TRANSFER_REAL_THUMB_BYTES },
        );
        if (realThumb) {
            return {
                url: realThumb.displayUrl,
                thumbnailUrl: realThumb.displayUrl,
                _ossThumbnailUrl: realThumb.displayUrl,
                _ossRemoteUrl: existingOriginal,
                originalUrl: existingOriginal,
                ossUploaded: true,
                _globalOssUrlOnly: true,
            };
        }
    }

    if (existingThumb || existingOriginal) {
        if (
            filled.url !== item.url ||
            filled.thumbnailUrl !== item.thumbnailUrl ||
            filled._ossThumbnailUrl !== item._ossThumbnailUrl ||
            filled._ossRemoteUrl !== item._ossRemoteUrl
        ) {
            return {
                url: filled.url,
                thumbnailUrl: filled.thumbnailUrl,
                _ossThumbnailUrl: filled._ossThumbnailUrl,
                _ossRemoteUrl: filled._ossRemoteUrl,
                originalUrl: filled.originalUrl,
                ossUploaded: filled.ossUploaded ?? item.ossUploaded,
                _globalOssUrlOnly: filled._globalOssUrlOnly ?? item._globalOssUrlOnly,
            };
        }
    }

    return null;
}

/** 启动/读取 localStorage 后：用 OSS HTTPS 替换失效 blob，避免 ERR_FILE_NOT_FOUND */
export function sanitizeHistoryItemOnLoad(item: HistoryItem): HistoryItem {
    let next = item;

    // 全局 OSS URL-only：清洗已被污染的 Generation History 推演假链，并尝试从 thumbnails/ dedup 恢复原图
    if (next._globalOssUrlOnly) {
        next = scrubGlobalOssHistoryBackupFakeUrls(next);
        // 删除切图节点后刷新：mjImages 可能仍是重复/缩略图，靠 mjThumbnails dedup 自愈
        next = healHistoryMjImagesFromStoredThumbs(next);
    } else if (next.ossUploaded) {
        const patch = patchHistoryItemOssUrlFields(next);
        if (Object.keys(patch).length > 0) {
            next = { ...next, ...patch };
        }
        next = healHistoryMjImagesFromStoredThumbs(next);
    }

    // 补齐本应用图床列表封面
    next = fillHistoryOssListDisplayFields(next);

    const ossHttps =
        next._globalOssUrlOnly || next.ossUploaded ? pickHistoryOssHttpsUrl(next) : null;
    if (ossHttps && isSpeechHistoryAudioItem(next)) {
        const remote = pickHistoryOssOriginalUrl(next) || ossHttps;
        return {
            ...next,
            url: next.url?.startsWith('blob:') || !next.url ? remote : next.url,
            audioUrl:
                next.audioUrl?.startsWith('blob:') || !next.audioUrl ? remote : next.audioUrl,
        };
    }
    if (ossHttps) {
        const thumbRaw =
            (next._ossThumbnailUrl && isAppOssPublicHttpUrl(next._ossThumbnailUrl)
                ? next._ossThumbnailUrl
                : null) ||
            (next.thumbnailUrl && isAppOssPublicHttpUrl(next.thumbnailUrl)
                ? next.thumbnailUrl
                : null) ||
            ossHttps;
        const thumb = ensureHistoryOssListDisplayUrl(thumbRaw);
        return {
            ...next,
            url: next.url?.startsWith('blob:') || !next.url ? thumb : next.url,
            thumbnailUrl:
                next.thumbnailUrl?.startsWith('blob:') || !next.thumbnailUrl
                    ? thumb
                    : ensureHistoryOssListDisplayUrl(next.thumbnailUrl),
            _ossThumbnailUrl: !next._ossThumbnailUrl ? thumb : next._ossThumbnailUrl,
        };
    }
    const stripBlob = (u: string | undefined) =>
        u && u.startsWith('blob:') ? '' : u || '';
    return {
        ...next,
        url: stripBlob(next.url) || '',
        thumbnailUrl: stripBlob(next.thumbnailUrl),
        // 清理会话 blob 但保留 MJ 槽位索引。
        mjImages: next.mjImages?.map((u) => (u?.startsWith('blob:') ? '' : u)),
    };
}

/**
 * 全局 OSS 历史项：去掉 Generation History/images/{id} 假链，优先用 canvas-materials 真源。
 * （旧版 sanitize 曾对 _globalOssUrlOnly 调用 patchHistoryItemOssUrlFields 写入该路径。）
 */
function scrubGlobalOssHistoryBackupFakeUrls(item: HistoryItem): HistoryItem {
    const scrub = (u: string | undefined): string | undefined => {
        if (!u || !isHistoryBackupFolderOssUrl(u)) return u;
        return undefined;
    };
    const next: HistoryItem = {
        ...item,
        _ossRemoteUrl: scrub(item._ossRemoteUrl),
        originalUrl: scrub(item.originalUrl),
        url: scrub(item.url) || '',
        _ossThumbnailUrl: scrub(item._ossThumbnailUrl),
        thumbnailUrl: scrub(item.thumbnailUrl),
        videoPosterUrl: scrub(item.videoPosterUrl),
        audioUrl: scrub(item.audioUrl),
    };
    const changed =
        next._ossRemoteUrl !== item._ossRemoteUrl ||
        next.originalUrl !== item.originalUrl ||
        next.url !== item.url ||
        next._ossThumbnailUrl !== item._ossThumbnailUrl ||
        next.thumbnailUrl !== item.thumbnailUrl ||
        next.videoPosterUrl !== item.videoPosterUrl ||
        next.audioUrl !== item.audioUrl;
    if (!changed) return item;

    const recovered = pickHistoryStoredOssOriginalUrl(next);
    if (recovered) {
        next._ossRemoteUrl = recovered;
        next.originalUrl = recovered;
    }

    const thumbCandidates = [next._ossThumbnailUrl, next.thumbnailUrl, next.url];
    const safeThumb = thumbCandidates.find(
        (u) => u && isOssPublicHttpUrl(u) && !isHistoryBackupFolderOssUrl(u)
    );
    if (safeThumb) {
        if (!next._ossThumbnailUrl) next._ossThumbnailUrl = safeThumb;
        if (!next.thumbnailUrl) next.thumbnailUrl = safeThumb;
        if (!next.url) next.url = safeThumb;
        // 有公网缩略图时尽量映射原图，避免灯箱只剩空 url
        if (!next._ossRemoteUrl) {
            const fromThumb = resolveGlobalOssThumbnailToOriginalUrl(safeThumb);
            if (fromThumb) {
                next._ossRemoteUrl = fromThumb;
                next.originalUrl = fromThumb;
            }
        }
    } else if (recovered && !next.url) {
        next.url = recovered;
    }

    return next;
}

function stripDeadSessionBlobSettings(st: Record<string, unknown>): void {
    for (const key of ['_blobUrl', '_canvasDisplayPreviewUrl'] as const) {
        const v = typeof st[key] === 'string' ? String(st[key]).trim() : '';
        if (isDeadSessionBlobUrl(v)) {
            st[key] = '';
        }
    }
}

/** 画布节点：全局 OSS 时 content 勿保留跨会话失效的 blob；纯本地缓存模式保留 blob URL */
export function sanitizeCanvasNodeOnLoad(node: CanvasNode): CanvasNode {
    node = normalizeRetiredCanvasNode(node);
    // 导入 JSON / 跨端数据：content 偶发非 string，先规范化避免渲染期 startsWith 崩溃
    const coercedContent = coerceCanvasMediaUrl((node as { content?: unknown }).content);
    if (coercedContent !== undefined && coercedContent !== node.content) {
        node = { ...node, content: coercedContent };
    } else if (node.content != null && typeof node.content !== 'string') {
        node = { ...node, content: '' };
    }
    const st = { ...(node.settings || {}) } as Record<string, unknown>;
    const repairStoredOssUrl = (raw: string): string => {
        const fixed = repairQiniuPublicUrl(String(raw || '').trim());
        return normalizeOssPublicHttpUrl(fixed) || fixed;
    };
    let thumb =
        typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
            : '';
    let remote =
        typeof st[OSS_REMOTE_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_REMOTE_URL_SETTING_KEY]).trim()
            : '';
    if (thumb) {
        thumb = repairStoredOssUrl(thumb);
        st[OSS_THUMBNAIL_URL_SETTING_KEY] = thumb;
    }
    if (remote) {
        remote = repairStoredOssUrl(remote);
        st[OSS_REMOTE_URL_SETTING_KEY] = remote;
    }
    const ossDisplay =
        (thumb && isOssPublicHttpUrl(thumb) ? thumb : '') ||
        (remote && isOssPublicHttpUrl(remote) ? remote : '');
    const ossUrlOnly = isGlobalOssUrlOnlyNode(node) || Boolean(st[OSS_URL_ONLY_MODE_KEY]);
    // 【H5】仅当「确有 OSS 展示链可替换」或节点本身是 URL-only 时才剥 blob：
    // 旧逻辑在全局 OSS 开关开启时无条件清空本地 blob content，导致本地模式建的项目
    // 切到 OSS 模式重开后节点空白、blob 丢失且无法恢复。
    const stripBlobForOss =
        ossUrlOnly || (isGlobalOssUploadEnabled() && Boolean(ossDisplay));

    // 旧项目 JSON 常残留上一会话 _blobUrl / 轻壳 preview；打开后必须清掉，
    // 否则灯箱、下游发送、useLazyContent 探测仍会 GET blob → ERR_FILE_NOT_FOUND。
    stripDeadSessionBlobSettings(st);
    if (node.type === 'input-image') {
        // 跨会话没有进行中的上传。残留标记会让图已经显示时顶栏仍被藏住，且必须早于下面的提前返回。
        if (st[OSS_UPLOADING_SETTING_KEY]) st[OSS_UPLOADING_SETTING_KEY] = false;
        if (st._dropPreviewPending) st._dropPreviewPending = false;
        if (st[CROP_SPLIT_PENDING_SETTING_KEY]) st[CROP_SPLIT_PENDING_SETTING_KEY] = false;
    }

    if (ossUrlOnly) {
        if (ossDisplay && typeof node.content === 'string' && node.content.startsWith('blob:')) {
            return {
                ...node,
                content: thumb && isOssPublicHttpUrl(thumb) ? thumb : ossDisplay,
                settings: st,
            };
        }
    }

    if (node.type === 'input-image' && remote && /\/thumbnails\//i.test(remote)) {
        const fixed = repairPollutedInputImageOssRemoteUrl(node);
        if (fixed) {
            st[OSS_REMOTE_URL_SETTING_KEY] = fixed;
        }
    }

    if (node.type === 'input-image') {
        const codexSourceRaw =
            typeof st._codexSourceUrl === 'string' ? String(st._codexSourceUrl).trim() : '';
        const codexSource = codexSourceRaw ? repairStoredOssUrl(codexSourceRaw) : '';
        if (!remote && codexSource && isOssPublicHttpUrl(codexSource)) {
            const thumbFromCodex = /\/thumbnails\//i.test(codexSource) ? codexSource : '';
            const remoteFromCodex = thumbFromCodex
                ? ossImagesPathFromUrl(codexSource)
                : codexSource;
            if (remoteFromCodex) {
                remote = remoteFromCodex;
                st[OSS_REMOTE_URL_SETTING_KEY] = remoteFromCodex;
            }
            if (thumbFromCodex) {
                thumb = thumbFromCodex;
                st[OSS_THUMBNAIL_URL_SETTING_KEY] = thumbFromCodex;
            }
            if (isGlobalOssUploadEnabled()) {
                st[OSS_URL_ONLY_MODE_KEY] = true;
            }
        }
    }

    let next: CanvasNode = { ...node, settings: st };
    if (typeof next.content === 'string' && isOssPublicHttpUrl(next.content)) {
        next = { ...next, content: repairStoredOssUrl(next.content) };
    }
    if (
        stripBlobForOss &&
        typeof next.content === 'string' &&
        next.content.startsWith('blob:')
    ) {
        next = { ...next, content: ossDisplay || '' };
    }

    const gi = st.generatedImages as GeneratedImageResult[] | undefined;
    if (stripBlobForOss && gi?.length) {
        let changed = false;
        const nextGi = gi.map((it) => {
            const full = String(it.fullUrl || it.url || '').trim();
            const th = String(it.thumbUrl || '').trim();
            let thumbUrl = th;
            let fullUrl = full;
            if (th.startsWith('blob:')) {
                changed = true;
                thumbUrl =
                    (th && isOssPublicHttpUrl(th) ? th : '') ||
                    (full && isOssPublicHttpUrl(full) ? full : '') ||
                    ossDisplay ||
                    '';
            }
            if (full.startsWith('blob:')) {
                changed = true;
                fullUrl =
                    (full && isOssPublicHttpUrl(full) ? full : '') ||
                    (remote && isOssPublicHttpUrl(remote) ? ossImagesPathFromUrl(remote) : '') ||
                    '';
            }
            return { ...it, thumbUrl, fullUrl };
        });
        if (changed) next = { ...next, settings: { ...st, generatedImages: nextGi } };
    }

    if (next.type === 'gen-music') {
        const audioSetting =
            typeof st.audioUrl === 'string' ? String(st.audioUrl).trim() : '';
        const httpsAudio =
            (audioSetting.startsWith('http://') || audioSetting.startsWith('https://')
                ? audioSetting
                : '') ||
            (remote && isOssPublicHttpUrl(remote) ? remote : '') ||
            (ossDisplay && isOssPublicHttpUrl(ossDisplay) ? ossDisplay : '');
        if (
            typeof next.content === 'string' &&
            next.content.startsWith('blob:') &&
            httpsAudio
        ) {
            st.audioUrl = httpsAudio;
            next = { ...next, content: httpsAudio, settings: st };
        } else if (stripBlobForOss && audioSetting.startsWith('blob:')) {
            const fixed = httpsAudio;
            if (fixed) {
                st.audioUrl = fixed;
                if (typeof next.content === 'string' && next.content.startsWith('blob:')) {
                    next = { ...next, content: fixed, settings: st };
                } else {
                    next = { ...next, settings: st };
                }
            }
        }
    }

    // 图片输入视频：打开项目时把已有图片封面对齐到 content / videoPosterUrl（轻壳与播放器共用）
    // 旧项目可能仅有 videos/ 原链、无 mediaType；根据 remote/content 推断为视频并写回 mediaType。
    if (next.type === 'input-image') {
        const contentStr = typeof next.content === 'string' ? next.content.trim() : '';
        const looksVideo =
            String(st.mediaType || '') === 'video' ||
            (remote && isPlayableVideoDisplayUrl(remote)) ||
            (contentStr && isPlayableVideoDisplayUrl(contentStr));
        if (looksVideo) {
            st.mediaType = 'video';
            const rootPoster =
                typeof next.videoPosterUrl === 'string' ? next.videoPosterUrl.trim() : '';
            const settingsPoster =
                typeof st.videoPosterUrl === 'string' ? String(st.videoPosterUrl).trim() : '';
            const imagePoster = pickOssVideoImagePosterUrl(
                rootPoster,
                settingsPoster,
                thumb,
                contentStr,
            );

            let videoSanitizeChanged = false;
            if (
                (!remote || !isPlayableVideoDisplayUrl(remote)) &&
                contentStr &&
                isPlayableVideoDisplayUrl(contentStr)
            ) {
                remote = repairStoredOssUrl(contentStr);
                st[OSS_REMOTE_URL_SETTING_KEY] = remote;
                videoSanitizeChanged = true;
            }

            if (imagePoster) {
                st[OSS_THUMBNAIL_URL_SETTING_KEY] = imagePoster;
                st.videoPosterUrl = imagePoster;
                next = {
                    ...next,
                    content: imagePoster,
                    videoPosterUrl: imagePoster,
                    settings: st,
                };
            } else if (videoSanitizeChanged || String(st.mediaType) === 'video') {
                next = { ...next, settings: st };
            }
        }
    }

    // 生成视频：打开项目时对齐图片封面字段；勿把 mp4 留在 content/videoPosterUrl 当「封面」
    if (next.type === 'gen-video') {
        const contentStr = typeof next.content === 'string' ? next.content.trim() : '';
        const rootPoster =
            typeof next.videoPosterUrl === 'string' ? next.videoPosterUrl.trim() : '';
        const settingsPoster =
            typeof st.videoPosterUrl === 'string' ? String(st.videoPosterUrl).trim() : '';
        const genItem = Array.isArray(st.generatedImages)
            ? (st.generatedImages as Array<{ thumbUrl?: string; fullUrl?: string; url?: string }>)[0]
            : undefined;
        const imagePoster = pickOssVideoImagePosterUrl(
            rootPoster,
            settingsPoster,
            thumb,
            genItem?.thumbUrl,
            contentStr,
        );
        const playUrl =
            (remote && isPlayableVideoDisplayUrl(remote) ? remote : '') ||
            (contentStr && isPlayableVideoDisplayUrl(contentStr) ? repairStoredOssUrl(contentStr) : '') ||
            (typeof genItem?.fullUrl === 'string' && isPlayableVideoDisplayUrl(genItem.fullUrl)
                ? repairStoredOssUrl(genItem.fullUrl)
                : '') ||
            (typeof genItem?.url === 'string' && isPlayableVideoDisplayUrl(genItem.url)
                ? repairStoredOssUrl(genItem.url)
                : '');

        let changed = false;
        if (playUrl && (!remote || !isPlayableVideoDisplayUrl(remote))) {
            remote = playUrl;
            st[OSS_REMOTE_URL_SETTING_KEY] = playUrl;
            changed = true;
        }
        if (imagePoster) {
            st[OSS_THUMBNAIL_URL_SETTING_KEY] = imagePoster;
            st.videoPosterUrl = imagePoster;
            if (Array.isArray(st.generatedImages) && st.generatedImages.length > 0) {
                const gi = [...(st.generatedImages as Array<Record<string, unknown>>)];
                gi[0] = {
                    ...gi[0],
                    thumbUrl: imagePoster,
                    fullUrl: String(gi[0]?.fullUrl || gi[0]?.url || playUrl || '').trim() || playUrl,
                };
                st.generatedImages = gi;
            }
            next = {
                ...next,
                content: imagePoster,
                videoPosterUrl: imagePoster,
                settings: st,
            };
            changed = false; // already assigned next
        } else if (changed) {
            // 仅有可播链、无图片封面：content 勿继续挂 mp4（轻壳会当成无封面占位）
            if (contentStr && isPlayableVideoDisplayUrl(contentStr)) {
                next = { ...next, content: '', settings: st };
            } else {
                next = { ...next, settings: st };
            }
        } else if (contentStr && isPlayableVideoDisplayUrl(contentStr) && playUrl) {
            // 已有 remote，但 content 仍是 mp4：清空展示 content，等待 heal / 保留 playback
            next = { ...next, content: '', videoPosterUrl: undefined, settings: st };
        }
    }

    return next;
}

function isInlineEmbeddableMediaUrl(value: unknown): value is string {
    const s = typeof value === 'string' ? value.trim() : '';
    if (!s) return false;
    return (
        s.startsWith('data:') ||
        s.startsWith('blob:') ||
        s.startsWith('content_ref:')
    );
}

/** 全局 OSS 项目管理保存：任意可写入 payload 的远程 HTTPS */
function isPersistableHttpsForProjectSave(value: unknown): boolean {
    const s = typeof value === 'string' ? value.trim() : '';
    if (!s) return false;
    return /^https?:\/\//i.test(s);
}

function pickOssDisplayUrlForProjectSave(
    thumb: string,
    remote: string,
    ossDisplay: string
): string {
    if (isPersistableHttpsForProjectSave(thumb)) return thumb;
    if (isPersistableHttpsForProjectSave(ossDisplay)) return ossDisplay;
    if (isPersistableHttpsForProjectSave(remote)) return remote;
    return '';
}

function pickOssFullUrlForProjectSave(
    remote: string,
    fullFromGi: string,
    nodeType: string
): string {
    if (isPersistableHttpsForProjectSave(remote)) {
        if (nodeType === 'input-image' && /\/thumbnails\//i.test(remote)) {
            return ossImagesPathFromUrl(remote);
        }
        return remote;
    }
    if (isPersistableHttpsForProjectSave(fullFromGi)) return fullFromGi;
    return '';
}

function clearPmScopedAssetMarkers(st: Record<string, unknown>): void {
    delete st._projectFullAssetKey;
    delete st._projectId;
    delete st._projectAssetKeys;
    if (typeof st._contentAssetId === 'string' && st._contentAssetId.startsWith('pm_')) {
        delete st._contentAssetId;
    }
    if (Array.isArray(st._mjAssetIds)) {
        st._mjAssetIds = (st._mjAssetIds as string[]).filter((id) => !String(id).startsWith('pm_'));
    }
    if (typeof st._blobUrl === 'string' && st._blobUrl.startsWith('blob:')) {
        st._blobUrl = '';
    }
}

/**
 * 全局 OSS 下项目管理保存：节点内联 base64/blob/content_ref 一律替换为 OSS HTTPS，
 * 避免 saveProject 再走本地 assets 落盘。
 */
export function sanitizeCanvasNodeForProjectSave(node: CanvasNode): CanvasNode {
    if (!isGlobalOssUploadEnabled()) return node;

    let next = sanitizeCanvasNodeOnLoad(node);
    const st = { ...(next.settings || {}) } as Record<string, unknown>;
    const thumb =
        typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
            : '';
    const remote =
        typeof st[OSS_REMOTE_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_REMOTE_URL_SETTING_KEY]).trim()
            : '';
    const ossDisplay =
        (thumb && isOssPublicHttpUrl(thumb) ? thumb : '') ||
        (remote && isOssPublicHttpUrl(remote) ? remote : '');
    const displayUrl = pickOssDisplayUrlForProjectSave(thumb, remote, ossDisplay);
    const gi = st.generatedImages as Array<{ thumbUrl?: string; fullUrl?: string; url?: string }> | undefined;
    const idx = Math.max(0, Number(st.selectedMjImageIndex ?? 0));
    const giRow = Array.isArray(gi) ? gi[idx] : undefined;
    const fullFromGi = String(giRow?.fullUrl || giRow?.url || '').trim();
    const fullUrl = pickOssFullUrlForProjectSave(remote, fullFromGi, next.type);

    const replaceInline = (value: unknown, kind: 'display' | 'full'): string | undefined => {
        if (typeof value !== 'string') return undefined;
        if (!isInlineEmbeddableMediaUrl(value)) return value;
        const picked = kind === 'full' ? fullUrl || displayUrl : displayUrl || fullUrl;
        return picked || '';
    };

    if (isInlineEmbeddableMediaUrl(next.content)) {
        const isVideo = next.type === 'gen-video' || st.mediaType === 'video';
        const replaced = replaceInline(next.content, isVideo ? 'full' : 'display');
        if (replaced !== undefined) next = { ...next, content: replaced };
    } else if (
        typeof next.content === 'string' &&
        isPersistableHttpsForProjectSave(next.content)
    ) {
        next = { ...next, content: normalizeOssPublicHttpUrl(next.content) || next.content };
    }

    if (typeof next.selectedPreviewImage === 'string' && isInlineEmbeddableMediaUrl(next.selectedPreviewImage)) {
        next = { ...next, selectedPreviewImage: displayUrl || fullUrl || '' };
    }

    if (Array.isArray(next.previewMjImages)) {
        const mjRemotes = st[PREVIEW_MJ_OSS_REMOTE_URLS_KEY];
        const remoteList = Array.isArray(mjRemotes)
            ? (mjRemotes as unknown[]).map((u) => String(u || '').trim())
            : [];
        let pmChanged = false;
        const nextPm = next.previewMjImages.map((u, i) => {
            if (!isInlineEmbeddableMediaUrl(u)) return u;
            pmChanged = true;
            const remoteAt = remoteList[i];
            if (isPersistableHttpsForProjectSave(remoteAt)) return remoteAt;
            return displayUrl || fullUrl || '';
        });
        if (pmChanged) next = { ...next, previewMjImages: nextPm };
    }

    if (Array.isArray(gi) && gi.length > 0) {
        let giChanged = false;
        const nextGi = gi.map((it) => {
            const row = { ...it };
            const rowFull = String(row.fullUrl || row.url || '').trim();
            const rowThumb = String(row.thumbUrl || '').trim();
            if (isInlineEmbeddableMediaUrl(rowThumb)) {
                row.thumbUrl =
                    (isPersistableHttpsForProjectSave(rowFull) ? rowFull : '') ||
                    displayUrl ||
                    fullUrl ||
                    '';
                giChanged = true;
            }
            if (isInlineEmbeddableMediaUrl(row.fullUrl)) {
                row.fullUrl =
                    pickOssFullUrlForProjectSave(remote, rowFull, next.type) || displayUrl || '';
                giChanged = true;
            }
            if (isInlineEmbeddableMediaUrl(row.url)) {
                row.url = row.fullUrl || pickOssFullUrlForProjectSave(remote, rowFull, next.type) || '';
                giChanged = true;
            }
            return row;
        });
        if (giChanged) st.generatedImages = nextGi;
    }

    for (const key of ['mjImages', 'batchImages'] as const) {
        const arr = st[key];
        if (!Array.isArray(arr)) continue;
        let arrChanged = false;
        const nextArr = (arr as string[]).map((u) => {
            if (!isInlineEmbeddableMediaUrl(u)) return u;
            arrChanged = true;
            return displayUrl || fullUrl || '';
        });
        if (arrChanged) st[key] = nextArr;
    }

    const gvs = st.generationVersions as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(gvs) && gvs.length > 0) {
        let gvChanged = false;
        const nextGvs = gvs.map((ver) => {
            if (!ver || typeof ver !== 'object') return ver;
            const outVer = { ...ver };
            // 每条结果只用自身的 OSS 链替换 blob，禁止把节点「当前主图」标量灌进全部版本
            const verRemote = String(outVer.ossRemoteUrl || outVer.originalUrl || '').trim();
            const verThumbHttps = String(
                outVer.ossThumbnailUrl || outVer.thumbnailUrl || '',
            ).trim();
            const verDisplay =
                (isPersistableHttpsForProjectSave(verThumbHttps) ? verThumbHttps : '') ||
                (isPersistableHttpsForProjectSave(verRemote) && /\/thumbnails\//i.test(verRemote)
                    ? verRemote
                    : '') ||
                '';
            const verFull =
                (isPersistableHttpsForProjectSave(verRemote) && !/\/thumbnails\//i.test(verRemote)
                    ? verRemote
                    : '') ||
                verDisplay ||
                '';
            const verThumb = String(outVer.ossThumbnailUrl || '').trim();
            if (isInlineEmbeddableMediaUrl(verThumb)) {
                // 没有本条 HTTPS 时宁可不写，也不要用最新一张覆盖历史版本
                if (verDisplay || verFull) {
                    outVer.ossThumbnailUrl = verDisplay || verFull;
                    gvChanged = true;
                }
            }
            const inner = outVer.generatedImages as Array<Record<string, unknown>> | undefined;
            if (Array.isArray(inner)) {
                let innerChanged = false;
                const innerNext = inner.map((img) => {
                    if (!img || typeof img !== 'object') return img;
                    const outImg = { ...img };
                    for (const k of ['thumbUrl', 'fullUrl', 'url'] as const) {
                        const v = outImg[k];
                        if (!isInlineEmbeddableMediaUrl(v)) continue;
                        const replacement =
                            k === 'fullUrl' || k === 'url'
                                ? verFull || verDisplay
                                : verDisplay || verFull;
                        if (!replacement) continue;
                        innerChanged = true;
                        outImg[k] = replacement;
                    }
                    return outImg;
                });
                if (innerChanged) {
                    outVer.generatedImages = innerNext;
                    gvChanged = true;
                }
            }
            return outVer;
        });
        if (gvChanged) st.generationVersions = nextGvs;
    }

    if (typeof next.maskContent === 'string' && isInlineEmbeddableMediaUrl(next.maskContent)) {
        next = { ...next, maskContent: '' };
    }

    if (displayUrl || fullUrl) {
        if (remote) st[OSS_REMOTE_URL_SETTING_KEY] = remote;
        if (thumb) st[OSS_THUMBNAIL_URL_SETTING_KEY] = thumb;
        st[OSS_URL_ONLY_MODE_KEY] = true;
        clearPmScopedAssetMarkers(st);
    }

    return { ...next, settings: st };
}

/** 已有 OSS HTTPS 时不再从 assetStore 恢复 blob（避免覆盖云端地址） */
/** 裁切/拆切得到的 blob URL → 上传全局 OSS（images + thumbnails） */
export async function uploadBlobUrlToGlobalMaterialImage(
    blobUrl: string,
    fileName: string
): Promise<GlobalMaterialUploadResult | null> {
    if (!isGlobalOssUploadEnabled()) return null;
    try {
        const res = await fetch(blobUrl);
        if (!res.ok) return null;
        const blob = await res.blob();
        const file = new File([blob], fileName, { type: blob.type || 'image/png' });
        return await uploadGlobalMaterialImage(file);
    } catch (e) {
        console.warn('[globalOssMaterial] 裁切图上传 OSS 失败:', fileName, e);
        return null;
    }
}

export type CropSplitLayout = {
    originX: number;
    originY: number;
    cols: number;
    nodeWidth: number;
    nodeHeight: number;
    spacingW: number;
    spacingH: number;
    baseName?: string;
};

export type CropSplitPersistedImage = {
    url: string;
    width: number;
    height: number;
    assetId: string;
};

/**
 * 裁切/拆切结果写入 assetStore；本地缓存模式 content=磁盘 preview（convertFileSrc），禁止 blob content。
 * 与 InputImageContextMenu.prepareSplitImagesForDisplay / MJ 侧输出一致。
 */
export async function persistCropSplitsToAssetStore(
    croppedImages: { url: string; width: number; height: number }[],
    prefix: string
): Promise<CropSplitPersistedImage[]> {
    const { assetStore } = await import('./assetStore');
    const {
        registerDisplayUrlAssetId,
        resizeBlobForDisplay,
        PREVIEW_CALLBACK_MAX_DIM,
        PREVIEW_CALLBACK_QUALITY,
        generateId,
    } = await import('./helpers');
    await assetStore.init();
    const now = Date.now();
    const CONCURRENCY = 2;
    const out: CropSplitPersistedImage[] = new Array(croppedImages.length);
    const localCacheMode = isCanvasLocalCacheMode();

    const persistOne = async (img: { url: string; width: number; height: number }, i: number) => {
        const res = await fetch(img.url);
        const originalBlob = await res.blob();
        const assetId = `split_${prefix}_${now}_${i}_${generateId()}`;
        await assetStore.saveBlobAsset(assetId, originalBlob, 'file://split-local');

        let displayUrl = '';

        if (localCacheMode) {
            try {
                const { localCacheManager, ensureCacheRootReadyForWrite } = await import(
                    '../hooks/useCacheDirectory'
                );
                await ensureCacheRootReadyForWrite();
                if (localCacheManager.isAvailable()) {
                    await localCacheManager.saveAsset(
                        assetId,
                        originalBlob,
                        originalBlob.type || 'image/png',
                        'file://split-local'
                    );
                }
                await persistHistoryListThumbnailLocal(assetId, originalBlob, { forceReplace: true });
                const { ensureLocalPreviewDisplayUrl } = await import('./historyLocalAssetResolve');
                displayUrl =
                    (await ensureLocalPreviewDisplayUrl(assetId, {
                        maxDim: PREVIEW_CALLBACK_MAX_DIM,
                    })) || '';
                // 确认 convertFileSrc 可读，避免节点 content 指向已删/未落盘文件 → asset.localhost 500
                if (displayUrl && isTauriAssetProtocolUrl(displayUrl)) {
                    try {
                        const probe = await fetch(displayUrl);
                        if (!probe.ok) displayUrl = '';
                    } catch {
                        displayUrl = '';
                    }
                }
            } catch {
                /* 下方内存缩略图仅非本地或 preview 全失败时兜底 */
            }
        } else {
            void (async () => {
                try {
                    const { localCacheManager, ensureCacheRootReadyForWrite } = await import(
                        '../hooks/useCacheDirectory'
                    );
                    await ensureCacheRootReadyForWrite();
                    if (localCacheManager.isAvailable()) {
                        await localCacheManager.saveAsset(
                            assetId,
                            originalBlob,
                            originalBlob.type || 'image/png',
                            'file://split-local'
                        );
                    }
                } catch {
                    /* 落盘失败仍可用 IDB */
                }
                try {
                    await persistHistoryListThumbnailLocal(assetId, originalBlob, { forceReplace: true });
                } catch {
                    /* ignore */
                }
            })();
        }

        if (!displayUrl) {
            const displayBlob = await resizeBlobForDisplay(
                originalBlob,
                PREVIEW_CALLBACK_MAX_DIM,
                PREVIEW_CALLBACK_QUALITY
            );
            displayUrl = URL.createObjectURL(displayBlob);
            // 本地模式仍后台再写 preview，供下次打开走 convertFileSrc
            if (localCacheMode) {
                void (async () => {
                    try {
                        await persistHistoryListThumbnailLocal(assetId, originalBlob, {
                            forceReplace: true,
                        });
                        const { ensureLocalPreviewDisplayUrl } = await import(
                            './historyLocalAssetResolve'
                        );
                        await ensureLocalPreviewDisplayUrl(assetId, {
                            maxDim: PREVIEW_CALLBACK_MAX_DIM,
                        });
                    } catch {
                        /* ignore */
                    }
                })();
            }
        }
        registerDisplayUrlAssetId(displayUrl, assetId);

        if (img.url.startsWith('blob:')) {
            try {
                URL.revokeObjectURL(img.url);
            } catch {
                /* ignore */
            }
        }
        out[i] = {
            url: displayUrl,
            width: img.width,
            height: img.height,
            assetId,
        };
    };

    for (let start = 0; start < croppedImages.length; start += CONCURRENCY) {
        const slice = croppedImages.slice(start, start + CONCURRENCY);
        await Promise.all(slice.map((img, offset) => persistOne(img, start + offset)));
    }
    return out;
}

type CropSplitSlotPrep = {
    content: string;
    settings: Record<string, unknown>;
    contentAssetId?: string;
    nodeName: string;
    pixelW: number;
    pixelH: number;
    frameW: number;
    frameH: number;
    prompt: string;
};

function layoutCropSplitFrames(
    frames: { width: number; height: number }[],
    layout: CropSplitLayout,
): { x: number; y: number; width: number; height: number }[] {
    const count = frames.length;
    const cols = Math.max(1, layout.cols || 1);
    const rows = Math.ceil(count / cols);
    const gapX = Math.max(
        12,
        Math.round((layout.spacingW || 0) - (layout.nodeWidth || 0)) || 20,
    );
    const gapY = Math.max(
        12,
        Math.round((layout.spacingH || 0) - (layout.nodeHeight || 0)) || 20,
    );
    const colWidths: number[] = Array.from({ length: cols }, () => 0);
    const rowHeights: number[] = Array.from({ length: rows }, () => 0);
    for (let i = 0; i < count; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        colWidths[col] = Math.max(colWidths[col], frames[i].width);
        rowHeights[row] = Math.max(rowHeights[row], frames[i].height);
    }
    const colOffsets: number[] = [];
    let accX = layout.originX;
    for (let c = 0; c < cols; c++) {
        colOffsets[c] = accX;
        accX += colWidths[c] + gapX;
    }
    const rowOffsets: number[] = [];
    let accY = layout.originY;
    for (let r = 0; r < rows; r++) {
        rowOffsets[r] = accY;
        accY += rowHeights[r] + gapY;
    }
    return frames.map((frame, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        return {
            x: colOffsets[col],
            y: rowOffsets[row],
            width: frame.width,
            height: frame.height,
        };
    });
}

/** 切分占位：先落空白 input-image 卡片（_cropSplitPending），再逐步填图 */
export async function createPlaceholderInputImageNodesForCropSplits(
    regions: { width: number; height: number }[],
    layout: CropSplitLayout,
    generateId: () => string,
): Promise<CanvasNode[]> {
    if (!regions.length) return [];
    const { calcInputImageNodeDisplaySize } = await import('./imageOptimizer');
    const frames = regions.map((r) => calcInputImageNodeDisplaySize(r.width, r.height));
    const positions = layoutCropSplitFrames(frames, layout);
    return regions.map((region, i) => {
        const nodeName = layout.baseName ? `${layout.baseName}_${i + 1}` : `裁切图_${i + 1}`;
        const frame = frames[i];
        const pos = positions[i];
        return {
            id: generateId(),
            type: 'input-image' as const,
            nodeName,
            x: pos.x,
            y: pos.y,
            width: frame.width,
            height: frame.height,
            content: '',
            prompt: '',
            settings: {
                hasCustomSize: true,
                imageSize: `${region.width}×${region.height}`,
                dimensions: { w: region.width, h: region.height },
                mediaType: 'image',
                disableThumbnailCreationOnImport: true,
                [CROP_SPLIT_PENDING_SETTING_KEY]: true,
            },
            dimensions: { w: region.width, h: region.height },
        };
    });
}

async function prepareOneCropSplitSlot(
    img: { url: string; width: number; height: number },
    index: number,
    baseName: string | undefined,
    preparedLocal: CropSplitPersistedImage[] | null,
): Promise<CropSplitSlotPrep> {
    const { contentStore } = await import('./contentStore');
    const { LOCAL_CACHE_ASSET_SETTING_KEY } = await import('./historyLocalAssetResolve');
    const { calcInputImageNodeDisplaySize } = await import('./imageOptimizer');
    const useOss = isGlobalOssUploadEnabled();
    const nodeName = baseName ? `${baseName}_${index + 1}` : `裁切图_${index + 1}`;
    const frame = calcInputImageNodeDisplaySize(img.width, img.height);

    let content = '';
    let settings: Record<string, unknown> = {
        hasCustomSize: true,
        imageSize: `${img.width}×${img.height}`,
        dimensions: { w: img.width, h: img.height },
        mediaType: 'image',
        disableThumbnailCreationOnImport: true,
        [CROP_SPLIT_PENDING_SETTING_KEY]: false,
    };
    let contentAssetId: string | undefined;
    let prompt = '';

    if (useOss) {
        const uploaded = await uploadBlobUrlToGlobalMaterialImage(
            img.url,
            `${nodeName.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'crop'}.png`,
        );
        if (uploaded) {
            const patch = buildUrlOnlyNodePatch(uploaded);
            content = patch.content || uploaded.displayUrl;
            settings = {
                ...settings,
                ...(patch.settings as Record<string, unknown>),
                hasCustomSize: true,
                imageSize: `${img.width}×${img.height}`,
                dimensions: { w: img.width, h: img.height },
                [CROP_SPLIT_PENDING_SETTING_KEY]: false,
            };
        }
    }

    if (!content && preparedLocal?.[index]) {
        const prep = preparedLocal[index];
        content = prep.url;
        contentAssetId = prep.assetId;
        let diskFileName: string | undefined;
        try {
            const { localCacheManager } = await import('../hooks/useCacheDirectory');
            const meta = localCacheManager.getAssetManifestMeta(prep.assetId);
            diskFileName =
                (meta?.fileName || '').replace(/^.*[/\\]/, '').trim() || undefined;
        } catch {
            /* ignore */
        }
        if (diskFileName) prompt = diskFileName;
        settings = {
            ...settings,
            _assetId: prep.assetId,
            _contentAssetId: prep.assetId,
            [LOCAL_CACHE_ASSET_SETTING_KEY]: prep.assetId,
            _canvasDisplayPreviewUrl: prep.url,
            disableThumbnailCreationOnImport: true,
            [CROP_SPLIT_PENDING_SETTING_KEY]: false,
            ...(diskFileName ? { _localDiskFileName: diskFileName } : {}),
            ...(isTauriLocalPreviewDisplayUrl(prep.url)
                ? {}
                : prep.url.startsWith('blob:')
                  ? { _blobUrl: undefined }
                  : {}),
        };
    }

    if (!content) {
        // 本地：单张即时落盘，便于占位后逐张显现
        if (!useOss) {
            const one = await persistCropSplitsToAssetStore([img], `grid_${index}`);
            if (one[0]) {
                const prep = one[0];
                content = prep.url;
                contentAssetId = prep.assetId;
                let diskFileName: string | undefined;
                try {
                    const { localCacheManager } = await import('../hooks/useCacheDirectory');
                    const meta = localCacheManager.getAssetManifestMeta(prep.assetId);
                    diskFileName =
                        (meta?.fileName || '').replace(/^.*[/\\]/, '').trim() || undefined;
                } catch {
                    /* ignore */
                }
                if (diskFileName) prompt = diskFileName;
                settings = {
                    ...settings,
                    _assetId: prep.assetId,
                    _contentAssetId: prep.assetId,
                    [LOCAL_CACHE_ASSET_SETTING_KEY]: prep.assetId,
                    _canvasDisplayPreviewUrl: prep.url,
                    disableThumbnailCreationOnImport: true,
                    [CROP_SPLIT_PENDING_SETTING_KEY]: false,
                    ...(diskFileName ? { _localDiskFileName: diskFileName } : {}),
                    ...(isTauriLocalPreviewDisplayUrl(prep.url)
                        ? {}
                        : prep.url.startsWith('blob:')
                          ? { _blobUrl: undefined }
                          : {}),
                };
            }
        }
        if (!content) {
            content = await contentStore.storeImageUrlAsRef(img.url);
        }
    }

    if (useOss && img.url.startsWith('blob:')) {
        try {
            URL.revokeObjectURL(img.url);
        } catch {
            /* ignore */
        }
    }

    return {
        content,
        settings,
        contentAssetId,
        nodeName,
        pixelW: img.width,
        pixelH: img.height,
        frameW: frame.width,
        frameH: frame.height,
        prompt,
    };
}

/**
 * 将已裁切图片逐步写入已有占位节点（每完成一张立刻 setNodes，感知更快）。
 */
export async function fillInputImageNodesFromCropSplits(
    nodeIds: string[],
    croppedImages: { url: string; width: number; height: number }[],
    setNodes: Dispatch<SetStateAction<CanvasNode[]>>,
    baseName?: string,
    preparedLocal?: CropSplitPersistedImage[] | null,
): Promise<void> {
    const count = Math.min(nodeIds.length, croppedImages.length);
    if (count <= 0) return;
    const CONCURRENCY = 2;
    const prepared = preparedLocal ?? null;

    const applySlot = (nodeId: string, slot: CropSplitSlotPrep) => {
        setNodes((prev) =>
            prev.map((n) => {
                if (n.id !== nodeId) return n;
                return {
                    ...n,
                    nodeName: slot.nodeName,
                    width: slot.frameW,
                    height: slot.frameH,
                    content: slot.content,
                    prompt: slot.prompt,
                    settings: {
                        ...(n.settings || {}),
                        ...slot.settings,
                        [CROP_SPLIT_PENDING_SETTING_KEY]: false,
                    },
                    dimensions: { w: slot.pixelW, h: slot.pixelH },
                    ...(slot.contentAssetId ? { _contentAssetId: slot.contentAssetId } : {}),
                };
            }),
        );
    };

    for (let start = 0; start < count; start += CONCURRENCY) {
        const batch = Array.from({ length: Math.min(CONCURRENCY, count - start) }, (_, offset) => {
            const i = start + offset;
            return prepareOneCropSplitSlot(croppedImages[i], i, baseName, prepared).then((slot) =>
                applySlot(nodeIds[i], slot),
            );
        });
        await Promise.all(batch);
    }
}

/** 宫格/拆切：按真实像素包边（calcInputImageNodeDisplaySize），与 MJ 侧输出一致 */
export async function createInputImageNodesFromCropSplits(
    croppedImages: { url: string; width: number; height: number }[],
    layout: CropSplitLayout,
    generateId: () => string
): Promise<import('../types').CanvasNode[]> {
    const { calcInputImageNodeDisplaySize } = await import('./imageOptimizer');
    const useOss = isGlobalOssUploadEnabled();
    const preparedLocal = useOss
        ? null
        : await persistCropSplitsToAssetStore(croppedImages, 'grid');

    const slots: CropSplitSlotPrep[] = [];

    for (let i = 0; i < croppedImages.length; i++) {
        const img = croppedImages[i];
        if (!useOss && preparedLocal?.[i]) {
            // 批量本地落盘路径：复用已持久化结果，避免再 persist 一次
            const { LOCAL_CACHE_ASSET_SETTING_KEY } = await import('./historyLocalAssetResolve');
            const prep = preparedLocal[i];
            const nodeName = layout.baseName ? `${layout.baseName}_${i + 1}` : `裁切图_${i + 1}`;
            const frame = calcInputImageNodeDisplaySize(img.width, img.height);
            let diskFileName: string | undefined;
            try {
                const { localCacheManager } = await import('../hooks/useCacheDirectory');
                const meta = localCacheManager.getAssetManifestMeta(prep.assetId);
                diskFileName =
                    (meta?.fileName || '').replace(/^.*[/\\]/, '').trim() || undefined;
            } catch {
                /* ignore */
            }
            slots.push({
                content: prep.url,
                settings: {
                    hasCustomSize: true,
                    imageSize: `${img.width}×${img.height}`,
                    dimensions: { w: img.width, h: img.height },
                    mediaType: 'image',
                    disableThumbnailCreationOnImport: true,
                    _assetId: prep.assetId,
                    _contentAssetId: prep.assetId,
                    [LOCAL_CACHE_ASSET_SETTING_KEY]: prep.assetId,
                    _canvasDisplayPreviewUrl: prep.url,
                    ...(diskFileName ? { _localDiskFileName: diskFileName } : {}),
                    ...(isTauriLocalPreviewDisplayUrl(prep.url)
                        ? {}
                        : prep.url.startsWith('blob:')
                          ? { _blobUrl: undefined }
                          : {}),
                },
                contentAssetId: prep.assetId,
                nodeName,
                pixelW: img.width,
                pixelH: img.height,
                frameW: frame.width,
                frameH: frame.height,
                prompt: diskFileName || '',
            });
            continue;
        }
        slots.push(await prepareOneCropSplitSlot(img, i, layout.baseName, preparedLocal));
    }

    // 按真实包边尺寸排布，避免自由裁切强制正方形导致「裸图」感
    const positions = layoutCropSplitFrames(
        slots.map((s) => ({ width: s.frameW, height: s.frameH })),
        layout,
    );

    return slots.map((slot, i) => {
        const pos = positions[i];
        return {
            id: generateId(),
            type: 'input-image' as const,
            nodeName: slot.nodeName,
            x: pos.x,
            y: pos.y,
            width: slot.frameW,
            height: slot.frameH,
            content: slot.content,
            prompt: slot.prompt,
            settings: slot.settings,
            dimensions: { w: slot.pixelW, h: slot.pixelH },
            ...(slot.contentAssetId ? { _contentAssetId: slot.contentAssetId } : {}),
        };
    });
}

/** 是否跳过「原图」本地恢复 / OSS 冷读下载（全局 OSS 开启时不写 IndexedDB/本地缩略图） */
export function historyItemSkipsLocalAssetRestore(item: HistoryItem): boolean {
    // 本地缓存模式：双轨/残留字段仍应尝试本地恢复，禁止直接跳过去播 OSS URL
    if (!isGlobalOssUploadEnabled()) {
        return false;
    }
    if ((item._globalOssUrlOnly || item.ossUploaded) && pickHistoryOssHttpsUrl(item)) {
        return true;
    }
    if (item.type === 'audio') {
        const url = String(item.url || item.audioUrl || '').trim();
        if (/^https?:\/\//i.test(url)) return true;
    }
    // 全局 OSS：第三方 API 临时 URL 不落本地（避免与 OSS 上传竞态；显式本地回退有 _assetId）
    if (!item._assetId) {
        const url = String(item.url || '').trim();
        if (url && /^https?:\/\//i.test(url) && !isOssPublicHttpUrl(url)) {
            return true;
        }
        if (item._globalOssUrlOnly || item.ossUploaded) {
            return true;
        }
    }
    return false;
}

export function isHistoryGlobalOssDisplay(item: Pick<HistoryItem, 'url' | 'thumbnailUrl' | 'ossUploaded' | '_globalOssUrlOnly' | '_ossThumbnailUrl' | '_ossRemoteUrl' | 'originalUrl'>): boolean {
    // 仅确认已有本应用图床公网链时才走全局 OSS 封面路径
    const hasAppOss = [
        item._ossRemoteUrl,
        item.originalUrl,
        item._ossThumbnailUrl,
        item.thumbnailUrl,
        item.url,
    ].some((u) => isAppOssPublicHttpUrl(u));
    if (item._globalOssUrlOnly) return hasAppOss;
    if (item.ossUploaded && isAppOssPublicHttpUrl(item.thumbnailUrl || item.url)) return true;
    if (isAppOssPublicHttpUrl(item._ossRemoteUrl) || isAppOssPublicHttpUrl(item.originalUrl)) return true;
    if (isGlobalOssUploadEnabled() && isAppOssPublicHttpUrl(item.thumbnailUrl || item._ossThumbnailUrl)) {
        return true;
    }
    return false;
}

type HistoryStorageModeListItem = Pick<
    HistoryItem,
    | 'id'
    | 'type'
    | 'status'
    | 'modelName'
    | 'apiConfig'
    | '_assetId'
    | '_mjAssetIds'
    | '_globalOssUrlOnly'
    | 'ossUploaded'
    | 'url'
    | 'audioUrl'
    | 'thumbnailUrl'
    | '_ossThumbnailUrl'
    | '_ossRemoteUrl'
    | 'originalUrl'
    | 'mjImages'
>;

/**
 * 生产历史列表：在指定存储模式下是否展示该条目（纯函数，不读全局开关）。
 * 全局 OSS 开 → 仅云端/全局 OSS 项；关 → 仅本地缓存项。另一侧不挂载卡片、不拉媒体。
 */
function isAuxImageToolHistoryItem(item: { prompt?: string }): boolean {
    const prompt = String(item.prompt || '');
    return prompt.includes('智能扩图') || prompt.includes('智能擦除');
}

function completedItemHasRemoteResult(item: HistoryStorageModeListItem): boolean {
    if (item.status === 'generating' || item.status === 'failed') return false;
    const urls = [item.url, item.originalUrl, item.thumbnailUrl, item.audioUrl, ...(item.mjImages || [])];
    return urls.some((u) => /^https?:\/\//i.test(String(u || '').trim()));
}

function auxImageToolHistoryHasResult(item: HistoryStorageModeListItem, assetId: string): boolean {
    if (assetId) return true;
    return [item.url, item.thumbnailUrl, item._ossRemoteUrl, item.originalUrl].some((u) =>
        Boolean(String(u || '').trim()),
    );
}

export function shouldShowHistoryItemInStorageMode(
    item: HistoryStorageModeListItem,
    ossMode: boolean,
): boolean {
    const healed = item as HistoryItem;
    const assetId = String(healed._assetId || '').trim();
    const cloudStored = isHistoryItemCloudStored(healed);
    const urlOnly = Boolean(healed._globalOssUrlOnly);

    if (healed.status === 'generating' || healed.status === 'failed') {
        if (urlOnly || (cloudStored && !assetId)) return ossMode;
        if (assetId && !urlOnly) return !ossMode;
        return ossMode ? !assetId : !cloudStored || !!assetId;
    }

    if (healed.type === '3d') {
        const hasResult = [healed.url, healed.thumbnailUrl, healed.originalUrl].some((u) =>
            Boolean(String(u || '').trim()),
        );
        if (ossMode) return urlOnly || cloudStored || (hasResult && !assetId);
        if (urlOnly) return false;
        return !!assetId || !cloudStored || hasResult;
    }

    if (ossMode) {
        if (urlOnly || cloudStored) return true;
        // 扩图/擦除常先落本地或供应商外链；不能等 OSS 回传才进当前列表
        if (isAuxImageToolHistoryItem(healed) && auxImageToolHistoryHasResult(healed, assetId)) return true;
        // 关画布后重新轮询：结果 URL 已回写，云端标记还没落上。没有本地素材 id 时留在当前列表。
        return !assetId && completedItemHasRemoteResult(healed);
    }

    // 本地模式：URL-only 属云端链（语音/音乐 OSS 回传可能残留幽灵 _assetId），一律不展示
    if (urlOnly) return false;
    // 音频：已落本应用云端链时不进本地列表（即使残留幽灵 _assetId / 缺 _globalOssUrlOnly）
    if (cloudStored && healed.type === 'audio') return false;
    return !!assetId || !cloudStored;
}

/**
 * 生产历史列表：当前全局 OSS 开关下是否展示该条目。
 */
export function shouldShowHistoryItemInCurrentStorageMode(item: HistoryStorageModeListItem): boolean {
    return shouldShowHistoryItemInStorageMode(item, isGlobalOssUploadEnabled());
}

/** SQLite 索引用：条目在本地 / OSS 列表各自是否可见（可同时为 true） */
export function historyItemStorageModeFlags(item: HistoryStorageModeListItem): {
    local: boolean;
    oss: boolean;
} {
    return {
        local: shouldShowHistoryItemInStorageMode(item, false),
        oss: shouldShowHistoryItemInStorageMode(item, true),
    };
}

/** 按当前存储模式过滤生产历史（列表展示用） */
export function filterHistoryByCurrentStorageMode(items: HistoryItem[]): HistoryItem[] {
    return items.filter(shouldShowHistoryItemInCurrentStorageMode);
}

/** 历史项生成时是否走云端存储（与当前全局 OSS 开关无关，只看条目自身字段） */
export function isHistoryItemCloudStored(
    item: HistoryOssUrlSource
): boolean {
    const healed = item as HistoryItem;
    if (healed._globalOssUrlOnly) {
        // URL-only 须有本应用图床链；仅 athena 不算云端
        if (
            [
                healed._ossRemoteUrl,
                healed.originalUrl,
                healed._ossThumbnailUrl,
                healed.thumbnailUrl,
                healed.url,
                healed.audioUrl,
            ].some((u) => isAppOssPublicHttpUrl(u))
        ) {
            return true;
        }
        // 音频自定义 CDN
        if (healed.type === 'audio') {
            for (const u of [healed._ossRemoteUrl, healed.audioUrl, healed.url, healed.originalUrl]) {
                const s = String(u || '').trim();
                if (!/^https?:\/\//i.test(s)) continue;
                if (healed.ossUploaded && healed._globalOssUrlOnly) return true;
                return true;
            }
        }
        return false;
    }
    if (healed.ossUploaded) {
        if (pickHistoryOssOriginalUrl(healed) || pickHistoryOssHttpsUrl(healed)) return true;
        // 音频：自定义 CDN（如 qiaodoumayijiang.online）未必过 isOssPublicHttpUrl，
        // 但 ossUploaded + HTTPS 播放链已表明走云端回传
        if (healed.type === 'audio') {
            for (const u of [healed._ossRemoteUrl, healed.audioUrl, healed.url, healed.originalUrl]) {
                const s = String(u || '').trim();
                if (!/^https?:\/\//i.test(s)) continue;
                return true;
            }
        }
        return false;
    }
    // 兜底：已有本应用图床公网链也视为云端项（修复 SQLite is_oss 漏标后列表空白）
    const probes = [
        healed._ossRemoteUrl,
        healed.originalUrl,
        healed._ossThumbnailUrl,
        healed.thumbnailUrl,
        healed.url,
        healed.audioUrl,
    ];
    for (const u of probes) {
        if (!isAppOssPublicHttpUrl(u)) continue;
        return true;
    }
    // 音频兜底：Music/ 公网链（含自定义 CDN 域名）
    if (healed.type === 'audio') {
        for (const u of [healed._ossRemoteUrl, healed.audioUrl, healed.url, healed.originalUrl]) {
            const s = String(u || '').trim();
            if (!/^https?:\/\//i.test(s)) continue;
            if (/\/(?:canvas-materials\/)?Music\//i.test(s)) return true;
        }
    }
    return false;
}

/**
 * 重新轮询把生成中写成完成时，先拿掉本地素材 id，避免云端列表把它当成另一边的记录滤掉。
 * 返回还没上云的结果，调用方再补传。
 */
export function keepRefreshedHistoryVisible(
    previous: HistoryItem[],
    next: HistoryItem[],
    ossMode: boolean,
): { items: HistoryItem[]; uploads: Array<{ id: string; url: string; video: boolean }> } {
    if (!ossMode || previous === next) return { items: next, uploads: [] };
    const before = new Map(previous.map((item) => [String(item.id), item]));
    const uploads: Array<{ id: string; url: string; video: boolean }> = [];
    let changed = false;
    const items = next.map((item) => {
        const old = before.get(String(item.id));
        if (!old || old.status === 'completed' || item.status !== 'completed') return item;
        if (item.type !== 'image' && item.type !== 'video') return item;
        if (isHistoryItemCloudStored(item)) return item;
        const url = String(item.url || item.originalUrl || '').trim();
        if (!/^https?:\/\//i.test(url)) return item;
        uploads.push({ id: String(item.id), url, video: item.type === 'video' });
        if (!item._assetId && !item._audioAssetId) return item;
        changed = true;
        return { ...item, _assetId: undefined, _audioAssetId: undefined };
    });
    return { items: changed ? items : next, uploads };
}

/** 是否允许显示「本地缓存」角标：该条生成时非纯云端项 */
export function isHistoryLocalOnlyBadgeMode(
    item: HistoryOssUrlSource
): boolean {
    return !isHistoryItemCloudStored(item);
}

/** 本地 videos/ 或 blob 中的整段视频（非 thumbnails 封面） */
export function isLocalVideoOriginalUrl(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    if (!u || isOssPublicHttpUrl(u)) return false;
    // Tauri convertFileSrc：Windows 路径常为 %5Cvideos%5C，不含字面量 /videos/
    if (isTauriAssetProtocolUrl(u)) {
        const lower = u.toLowerCase();
        return (
            /\.(mp4|webm|mov|m4v)(\?|$)/i.test(lower) ||
            /videos?[%/\\]/i.test(lower) ||
            /(?:^|[_%])(?:vidu_|video)/i.test(lower)
        );
    }
    if (/^https?:\/\//i.test(u) && !u.includes('/videos/')) return false;
    const lower = u.toLowerCase();
    return (
        lower.startsWith('blob:') ||
        lower.startsWith('data:video/') ||
        /\.(mp4|webm|mov|m4v)(\?|$)/i.test(lower) ||
        lower.includes('/videos/')
    );
}

function isLocalImageListCacheUrl(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    if (!u || isOssPublicHttpUrl(u)) return false;
    return u.startsWith('blob:') || u.startsWith('data:image') || !/^https?:\/\//i.test(u);
}

/** 生成历史 / 批量：「云端备份」角标（按条目生成时是否上云，不随当前 OSS 开关变化） */
export function shouldShowHistoryCloudBackupBadge(
    item: HistoryOssUrlSource
): boolean {
    return isHistoryItemCloudStored(item);
}

/** 生成历史 / 批量：「本地缓存」角标（按条目生成时是否走本地；封面 WebP 不算本地原图） */
export function shouldShowHistoryLocalCacheBadge(
    item: HistoryOssUrlSource,
    opts: {
        isCachedLocally?: boolean;
        localResolvedUrl?: string | null;
        localResolvedThumbnail?: string | null;
    }
): boolean {
    if (!isHistoryLocalOnlyBadgeMode(item)) return false;
    if (opts.isCachedLocally) return true;
    if (item.type === 'video') {
        return isLocalVideoOriginalUrl(opts.localResolvedUrl);
    }
    return isLocalImageListCacheUrl(opts.localResolvedThumbnail);
}

const httpImageDimensionCache = new Map<string, { width: number; height: number }>();
const HTTP_IMAGE_DIMENSION_CACHE_MAX = 800;
const httpImageDimensionInflight = new Map<
    string,
    Promise<{ width: number; height: number } | null>
>();
let httpImageDimensionProbeActive = 0;
const HTTP_IMAGE_DIMENSION_PROBE_MAX = 3;
const httpImageDimensionProbeWaiters: Array<() => void> = [];

function acquireHttpImageDimensionProbeSlot(): Promise<void> {
    if (httpImageDimensionProbeActive < HTTP_IMAGE_DIMENSION_PROBE_MAX) {
        httpImageDimensionProbeActive += 1;
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        httpImageDimensionProbeWaiters.push(() => {
            httpImageDimensionProbeActive += 1;
            resolve();
        });
    });
}

function releaseHttpImageDimensionProbeSlot(): void {
    httpImageDimensionProbeActive = Math.max(0, httpImageDimensionProbeActive - 1);
    const next = httpImageDimensionProbeWaiters.shift();
    if (next) next();
}

function probeHttpImageDimensionsUncached(
    url: string
): Promise<{ width: number; height: number } | null> {
    return new Promise((resolve) => {
        const img = new Image();
        const cleanup = () => {
            img.onload = null;
            img.onerror = null;
            img.removeAttribute('src');
        };
        // 仅读 naturalWidth/Height，不 draw 到 canvas；设 crossOrigin 会触发 OSS CORS 预检并控制台报错
        const timer = setTimeout(() => {
            cleanup();
            resolve(null);
        }, 20000);
        img.onload = () => {
            clearTimeout(timer);
            const w = img.naturalWidth || img.width || 0;
            const h = img.naturalHeight || img.height || 0;
            cleanup();
            resolve(w > 0 && h > 0 ? { width: w, height: h } : null);
        };
        img.onerror = () => {
            clearTimeout(timer);
            cleanup();
            resolve(null);
        };
        img.src = url;
    });
}

/** 从公网图片 URL 读取像素尺寸（带缓存与并发上限，避免 OSS 画布多节点同时解码原图卡顿） */
export function probeHttpImageDimensions(
    url: string
): Promise<{ width: number; height: number } | null> {
    const u = normalizeOssPublicHttpUrl(String(url || '').trim()) || String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) return Promise.resolve(null);

    const cached = httpImageDimensionCache.get(u);
    if (cached) return Promise.resolve(cached);

    let inflight = httpImageDimensionInflight.get(u);
    if (!inflight) {
        inflight = (async () => {
            await acquireHttpImageDimensionProbeSlot();
            try {
                return await probeHttpImageDimensionsUncached(u);
            } finally {
                releaseHttpImageDimensionProbeSlot();
            }
        })().then((result) => {
            if (result) {
                if (httpImageDimensionCache.size >= HTTP_IMAGE_DIMENSION_CACHE_MAX) {
                    const first = httpImageDimensionCache.keys().next().value;
                    if (first !== undefined) httpImageDimensionCache.delete(first);
                }
                httpImageDimensionCache.set(u, result);
            }
            httpImageDimensionInflight.delete(u);
            return result;
        });
        httpImageDimensionInflight.set(u, inflight);
    }
    return inflight;
}

/** 布局 / 标题栏：优先 images/ 原图尺寸，避免把 256px 缩略图像素写入 previewActualSize */
export function probeHttpImageDimensionsForLayout(
    thumbnailOrDisplayUrl: string | null | undefined,
    originalUrl?: string | null
): Promise<{ width: number; height: number } | null> {
    const thumb = String(thumbnailOrDisplayUrl || '').trim();
    const orig = String(originalUrl || '').trim();
    const prefer =
        (orig && /^https?:\/\//i.test(orig) ? orig : null) ||
        (thumb && /^https?:\/\//i.test(thumb) ? thumb : null);
    if (!prefer) return Promise.resolve(null);
    return probeHttpImageDimensions(prefer);
}

/** Veo Fast/Lite 等可走 HTTP 直链的参考图 URL（含阿里云 OSS，不要求路径带扩展名） */
export function isVeoFastHttpImageUrl(url: string | undefined): boolean {
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) return false;
    if (isOssPublicHttpUrl(u)) return true;
    return /\.(jpg|jpeg|png|webp|gif)(\?|#|$)/i.test(u.split('?')[0] || u);
}

/**
 * 火山方舟官方 API 服务端可拉取的参考图 URL。
 * 自定义 CDN 域名（如 qiaodoumayijiang.online）火山侧常 404，须用 aliyuncs.com / Cloudinary / 七牛公网链。
 */
export function isVolcArkOfficialFetchableImageUrl(url: string | undefined): boolean {
    const u = repairQiniuPublicUrl(String(url || '').trim());
    if (!/^https?:\/\//i.test(u)) return false;
    if (/aliyuncs\.com/i.test(u)) return true;
    if (/res\.cloudinary\.com/i.test(u)) return true;
    if (isPosHostedHttpUrl(u)) return true;
    return isQiniuPublicHttpUrl(u);
}

/** 将画布 OSS 展示链（含自定义域名）解析为火山官方可拉取的 images/ 原图 URL */
export function resolveVolcArkOfficialRefImageUrl(url: string): string | null {
    const raw = String(url || '').trim();
    if (!raw || !/^https?:\/\//i.test(raw)) return null;

    const tryFinalize = (candidate: string | null | undefined): string | null => {
        const c = String(candidate || '').trim();
        if (!c) return null;
        const original =
            resolveGlobalOssThumbnailToOriginalUrl(c) ||
            (/\/images\//i.test(c) ? c : null) ||
            c;
        const normalized = normalizeOssPublicHttpUrl(original) || original;
        return isVolcArkOfficialFetchableImageUrl(normalized) ? normalized : null;
    };

    const direct = tryFinalize(raw);
    if (direct) return direct;

    const fromDedup = lookupGlobalOssRemoteByDisplayUrl(raw);
    const dedupResolved = tryFinalize(fromDedup);
    if (dedupResolved) return dedupResolved;

    const fromStem = lookupGlobalOssRemoteByThumbnailStem(raw);
    const stemResolved = tryFinalize(fromStem);
    if (stemResolved) return stemResolved;

    // 自定义 CDN 域名：从 pathname 反推 bucket.endpoint 原生公网链
    try {
        const cfg = loadMediaHostingOssConfig();
        if (getMediaHostingProvider(cfg) === 'aliyun-oss' && cfg.bucket?.trim() && cfg.endpoint?.trim()) {
            const parsed = new URL(raw);
            const objectKey = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
            if (objectKey && /\/images\//i.test(objectKey)) {
                const native = buildMediaHostingOssPublicUrl(cfg, objectKey);
                const nativeResolved = tryFinalize(native);
                if (nativeResolved) return nativeResolved;
            }
        }
    } catch {
        /* ignore */
    }

    return null;
}

export function resolveVolcArkOfficialRefImageUrls(refImages: string[]): string[] {
    return refImages
        .map((raw) => resolveVolcArkOfficialRefImageUrl(raw))
        .filter((u): u is string => Boolean(u));
}

/**
 * Seedream 官 / 方舟图片 API：全局 OSS 且参考图均可解析为火山可拉取公网链时走 URL。
 * 与 Comfly API 判定分离（中转站对自定义 OSS 域名支持不同）。
 */
export function canUseVolcArkOfficialOssUrlRefs(
    refImages: string[],
    options: { useOssForApi: boolean; hasMask: boolean },
): boolean {
    if (!options.useOssForApi || options.hasMask) return false;
    const urls = resolveVolcArkOfficialRefImageUrls(refImages);
    return urls.length > 0 && urls.length === refImages.length;
}

/**
 * shop.comfly.chat（及 new.comfly.chat 文档站同系网关）服务端不拉取公网参考图 URL，
 * 图生图须走画布 multipart / 内联文件，不可发 generations JSON 的 image URL。
 */
export function isShopComflyChatGateway(baseUrl: string | undefined | null): boolean {
    const raw = String(baseUrl || '').trim();
    if (!raw) return false;
    try {
        const host = new URL(raw.startsWith('http') ? raw : `https://${raw}`).hostname.toLowerCase();
        return (
            host === 'shop.comfly.chat' ||
            host === 'www.shop.comfly.chat' ||
            host === 'new.comfly.chat' ||
            host === 'www.new.comfly.chat'
        );
    } catch {
        const lower = raw.toLowerCase();
        return (
            lower.includes('shop.comfly.chat') ||
            lower.includes('new.comfly.chat')
        );
    }
}

/** 规范化 Comfly `/v1/images/generations` JSON 图生图请求中的参考图 URL */
export function normalizeComflyGenerationsRefImageUrls(refImages: string[]): string[] {
    return refImages
        .map((raw) => normalizeOssPublicHttpUrl(String(raw || '').trim()) || String(raw || '').trim())
        .filter((u) => isVeoFastHttpImageUrl(u));
}

/**
 * Comfly 图生图（无蒙版）：勾选节点 OSS 或「全局素材上传」且参考图均为公网 URL 时，
 * 走 `POST /v1/images/generations` JSON（`image` 为 URL），勿对 `/v1/images/edits` 发 JSON（网关仅支持 multipart）。
 * shop.comfly.chat 网关不读 URL → 恒为 false，改走画布 multipart。
 */
export function canUseComflyOssUrlJsonGenerations(
    refImages: string[],
    options: { useOssForApi: boolean; hasMask: boolean; baseUrl?: string },
): boolean {
    if (!options.useOssForApi || options.hasMask) return false;
    if (isShopComflyChatGateway(options.baseUrl)) return false;
    const urls = normalizeComflyGenerationsRefImageUrls(refImages);
    return urls.length > 0 && urls.length === refImages.length;
}

/** Comfly generations 图生图 JSON：`image` 单图为字符串，多图为数组 */
export function comflyGenerationsImagePayloadField(urls: string[]): string | string[] {
    return urls.length === 1 ? urls[0]! : urls;
}

/** 生成历史完成时写入的 OSS 字段 */
export function buildHistoryItemPatchFromGlobalOss(
    ossPack: Pick<GenOssPack, 'displayUrls' | 'remoteUrls' | 'imageWidth' | 'imageHeight'>,
    extra?: Partial<HistoryItem>
): Partial<HistoryItem> {
    const pickAppUrl = (u: string | undefined | null): string => {
        const n = normalizeOssPublicHttpUrl(String(u || '').trim()) || String(u || '').trim();
        if (!n) return '';
        return n;
    };
    // 封面缩略图与远程原图必须同索引（仅取 [0]）配对：多图首图缩略图暂缺（七牛 displayUrls[0]=''）
    // 时不得回落到 displayUrls[1] 等其它索引，否则列表封面显示图1、灯箱打开图0 → 错乱。
    const posterOrThumb = pickAppUrl(ossPack.displayUrls[0]);
    // 禁止 remote 空时回落 posterOrThumb（会把 thumbnails/-list.webp 写进 _ossRemoteUrl）
    const remoteRaw = pickAppUrl(ossPack.remoteUrls[0]);
    const extraIsVideo = extra?.type === 'video';
    const remoteLooksLikeVideo =
        !!remoteRaw && /\/videos\//i.test(remoteRaw) && !/\/images\//i.test(remoteRaw);
    const isVideo = extraIsVideo || remoteLooksLikeVideo;
    // 视频 remote 不能是封面 JPEG / 截帧；图片 remote 本身就是 .jpg/.png，绝不能用 isLikelyImageDisplayUrl 丢掉
    const remote =
        remoteRaw &&
        !/\/thumbnails\//i.test(remoteRaw) &&
        !/-list\.webp(?:$|\?)/i.test(remoteRaw) &&
        !isOssVideoFrameProcessUrl(remoteRaw) &&
        !(isVideo && isLikelyImageDisplayUrl(remoteRaw))
            ? remoteRaw
            : '';
    const listThumb =
        (posterOrThumb && ensureHistoryOssListDisplayUrl(posterOrThumb)) ||
        (remote ? ensureHistoryOssListDisplayUrl(remote) : '');

    if (isVideo) {
        const poster =
            listThumb && listThumb !== remote
                ? pickOssVideoImagePosterUrl(listThumb) || undefined
                : undefined;
        const w = ossPack.imageWidth;
        const h = ossPack.imageHeight;
        return {
            ...extra,
            url: remote || listThumb,
            thumbnailUrl: poster,
            videoPosterUrl: poster,
            originalUrl: remote || undefined,
            ossUploaded: true,
            _globalOssUrlOnly: true,
            _ossRemoteUrl: remote || undefined,
            _ossThumbnailUrl: poster,
            _assetId: undefined,
            ...(typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0
                ? { width: w, height: h }
                : {}),
        };
    }

    const w = ossPack.imageWidth;
    const h = ossPack.imageHeight;

    const extraMjImages = Array.isArray(extra?.mjImages)
        ? extra.mjImages.map((u) => pickAppUrl(u))
        : undefined;
    const extraMjThumbnails = Array.isArray(extra?.mjThumbnails)
        ? extra.mjThumbnails.map((u) => pickAppUrl(u))
        : undefined;

    return {
        ...extra,
        ...(extraMjImages ? { mjImages: extraMjImages } : {}),
        ...(extraMjThumbnails ? { mjThumbnails: extraMjThumbnails } : {}),
        // 七牛缺 thumbnails/ 时 listThumb 为空：禁止用 images/ 原图兜底作列表封面（会被 acceptHistoryListDisplayUrl 拒掉致空白卡）；
        // 原图仅留在 originalUrl/_ossRemoteUrl，由 HistoryPanel 加载时的 rehost 补真缩略图。
        url: listThumb,
        thumbnailUrl: listThumb || undefined,
        originalUrl: remote || undefined,
        ossUploaded: true,
        _globalOssUrlOnly: true,
        _ossRemoteUrl: remote || undefined,
        _ossThumbnailUrl: listThumb || undefined,
        _assetId: undefined,
        ...(typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0 ? { width: w, height: h } : {}),
    };
}

export type GenImageCompletionResolved = {
    usedOss: boolean;
    ossPack: GenOssPack | null;
    displayUrls: string[];
    remoteUrls: string[];
    primaryDisplayUrl: string;
    generatedImages: GenOssPack['generatedImages'];
    contentAssetId?: string;
};

/**
 * 绘画模型完成：全局 OSS 开启时上传 images/thumbnails 并 URL-only 展示；
 * 未开启或上传失败时回退 persistGenImageResultForDownstream / 原始 URL。
 */
export async function resolveGenImageCompletion(
    resultUrls: string[],
    taskId: string,
    options?: { nodeId?: string; model?: string | null }
): Promise<GenImageCompletionResolved> {
    const urls = resultUrls.map((u) => String(u || '').trim()).filter(Boolean);
    if (urls.length === 0) {
        throw new Error('[resolveGenImageCompletion] empty resultUrls');
    }

    const ossPack = await tryResolveGenResultForGlobalOss(urls, taskId, false);
    if (ossPack) {
        const primaryDisplayUrl =
            ossPack.displayUrls.find(
                (u) =>
                    u &&
                    (/\/thumbnails\//i.test(u) || hasOssServerThumbProcess(u)),
            ) || '';
        // 转存结果仍无用户桶链时勿 usedOss+空 content（会把节点洗成灰壳）
        if (primaryDisplayUrl) {
            return {
                usedOss: true,
                ossPack,
                displayUrls: ossPack.displayUrls,
                remoteUrls: ossPack.remoteUrls,
                primaryDisplayUrl,
                generatedImages: ossPack.generatedImages,
                contentAssetId: undefined,
            };
        }
    }

    const {
        persistGenImageResultForDownstream,
        getFullBlobForDisplayUrl,
        resizeBlobForDisplay,
        PREVIEW_CALLBACK_MAX_DIM,
        PREVIEW_CALLBACK_QUALITY,
        registerDisplayUrlAssetId,
    } = await import('./helpers');
    const generatedImages: GenOssPack['generatedImages'] = [];
    const displayUrls: string[] = [];
    let primaryDisplayUrl = urls[0];
    let contentAssetId = taskId;

    if (urls.length === 1) {
        try {
            const persisted = await persistGenImageResultForDownstream(urls[0], {
                nodeId: options?.nodeId || taskId,
                taskId,
                model: options?.model,
            });
            primaryDisplayUrl = persisted.displayUrl || urls[0] || '';
            contentAssetId = persisted.assetId || taskId;
            displayUrls.push(persisted.displayUrl);
            generatedImages.push({
                id: taskId,
                thumbUrl: urls[0],
                fullUrl: persisted.fullUrl,
                assetId: persisted.assetId,
                createdAt: Date.now(),
            });
        } catch {
            displayUrls.push(urls[0]);
            generatedImages.push({
                id: taskId,
                thumbUrl: urls[0],
                fullUrl: urls[0],
                createdAt: Date.now(),
            });
        }
    } else {
        for (let i = 0; i < urls.length; i++) {
            const url = urls[i];
            const id = i === 0 ? taskId : `${taskId}_${i}`;
            const previewId = `${taskId}_mj_${i}`;
            let displayUrl = '';
            try {
                displayUrl = (await persistGenResultPreviewThumbnail(url, previewId, id)) || '';
            } catch {
                /* 继续客户端缩放 */
            }
            if (!displayUrl) {
                try {
                    const blob = await getFullBlobForDisplayUrl(url, id);
                    if (blob) {
                        const previewBlob = await resizeBlobForDisplay(
                            blob,
                            PREVIEW_CALLBACK_MAX_DIM,
                            PREVIEW_CALLBACK_QUALITY,
                        );
                        if (previewBlob) {
                            displayUrl = URL.createObjectURL(previewBlob);
                            registerDisplayUrlAssetId(displayUrl, id);
                        }
                    }
                } catch {
                    /* 非致命 */
                }
            }
            displayUrls.push(displayUrl);
            generatedImages.push({
                id,
                thumbUrl: displayUrl,
                fullUrl: url,
                assetId: id,
                createdAt: Date.now(),
            });
        }
        primaryDisplayUrl = displayUrls[0] || urls[0];
        contentAssetId = taskId;
    }

    return {
        usedOss: false,
        ossPack: null,
        displayUrls: displayUrls.length > 0 ? displayUrls : urls.map(() => ''),
        remoteUrls: urls,
        primaryDisplayUrl,
        generatedImages,
        contentAssetId,
    };
}

export function sanitizeNodeForGlobalOssExport(node: CanvasNode): CanvasNode {
    if (!isGlobalOssUrlOnlyNode(node)) return node;
    const next: CanvasNode = {
        ...node,
        _contentAssetId: undefined,
        content: getInputImageDisplayUrl(node) || node.content,
        settings: {
            ...node.settings,
            _assetId: undefined,
            _contentAssetId: undefined,
            [OSS_URL_ONLY_MODE_KEY]: true,
        },
    };
    return next;
}

function hashOssRecoveredHistoryId(input: string): string {
    let h = 0;
    for (let i = 0; i < input.length; i++) {
        h = (Math.imul(31, h) + input.charCodeAt(i)) | 0;
    }
    return Math.abs(h).toString(36);
}

function isRecoverableHistoryVideoKey(key: string): boolean {
    const lower = String(key || '').toLowerCase();
    if (!lower.includes('/videos/')) return false;
    if (lower.includes('/thumbnails/') || lower.includes('/images/')) return false;
    return /\.(mp4|webm|mov|m4v)(\?|$)/i.test(lower);
}

/** 全局 OSS 目录反扫产生的占位项（用于 UI 过滤非视频误恢复） */
export function isAutoRecoveredGlobalOssHistoryItem(
    item: Pick<HistoryItem, 'id' | 'prompt' | 'modelName' | '_globalOssUrlOnly' | 'type'>,
): boolean {
    if (String(item.id || '').startsWith('oss-recovered-')) return true;
    return Boolean(
        item._globalOssUrlOnly &&
            item.modelName === '全局 OSS' &&
            (item.prompt === 'OSS 云端恢复素材' || item.prompt === 'OSS 云端恢复视频'),
    );
}

/** 无 history_manifest.json 时：仅扫描全局素材 videos/ 原片目录 */
export async function recoverHistoryItemsFromGlobalMaterialOss(): Promise<HistoryItem[]> {
    if (!isTauriEnvironment()) return [];
    const cfg = loadMediaHostingOssConfig();
    if (
        !cfg.bucket?.trim() ||
        !cfg.endpoint?.trim() ||
        !cfg.accessKeyId?.trim() ||
        !cfg.accessKeySecret?.trim()
    ) {
        return [];
    }

    const { buildMediaHostingOssPublicUrl, getMaterialRootPrefix } = await import('./mediaHostingOss');
    const { mediaHostingListObjectKeys } = await import('./mediaHostingBackupStorage');
    const { filterDeletedHistoryItems, loadDeletedHistoryUrls } = await import('./historyPersistence');

    const root = getMaterialRootPrefix(cfg);
    const prefixes = [`${root}videos/`];
    const deletedUrls = loadDeletedHistoryUrls();
    const seenUrls = new Set<string>();
    const items: HistoryItem[] = [];

    for (const prefix of prefixes) {
        let res: { keys?: string[] };
        try {
            res = await mediaHostingListObjectKeys(prefix, cfg);
        } catch (e) {
            console.warn('[globalOssMaterial] recoverHistoryItemsFromGlobalMaterialOss list failed:', prefix, e);
            continue;
        }

        for (const key of res?.keys ?? []) {
            if (!isRecoverableHistoryVideoKey(key)) continue;
            const url = normalizeOssPublicHttpUrl(buildMediaHostingOssPublicUrl(cfg, key));
            if (!url || seenUrls.has(url) || deletedUrls.has(url)) continue;
            seenUrls.add(url);
            items.push({
                id: `oss-recovered-${hashOssRecoveredHistoryId(key)}`,
                type: 'video',
                url,
                originalUrl: url,
                _ossRemoteUrl: url,
                _globalOssUrlOnly: true,
                prompt: 'OSS 云端恢复视频',
                time: new Date().toLocaleTimeString(),
                status: 'completed',
                progress: 100,
                modelName: '全局 OSS',
                ossUploaded: true,
            });
        }
    }

    return filterDeletedHistoryItems(items);
}

/** 供堆内存深度探测 */
export function getGlobalOssMaterialCacheProbe(): {
    normalizeOssCache: number;
    httpImageDimensionCache: number;
} {
    return {
        normalizeOssCache: normalizeOssCache.size,
        httpImageDimensionCache: httpImageDimensionCache.size,
    };
}

/** 内存回收：清 OSS 模块级缓存，并裁剪 history cover ensure 集合 */
export function clearGlobalOssMaterialMemoryCaches(activeHistoryIds?: Set<string>): void {
    normalizeOssCache.clear();
    httpImageDimensionCache.clear();
    httpImageDimensionInflight.clear();

    // 常驻的 HISTORY 同步反序列化缓存：raw 全文字符串 + 解析列表 + id 索引。
    // 长会话内会钉住整份历史 JSON（巨型字符串是 DevTools 堆快照 Invalid string length 的
    // 常见来源），且此前从未被任何回收链清过；回收时一并清空，下次 render 再按需重建。
    cachedHistoryRaw = null;
    cachedHistoryList = [];
    cachedHistoryByIdIndex = null;
    liveHistoryListForOssLookup = null;
    extraHistoryItemsForOssLookup = [];
    authorityHistoryOssIndexReady = false;
    authorityHistoryOssIndexPromise = null;
    invalidateHistoryOssStemIndexes();

    // heal 探测记录：按会话累计且从不删除，长会话内会无限膨胀；回收时一并清空（重试是幂等的）
    fakeOssVideoPlaybackHealAttempted.clear();
    ossGenImageThumbHealAttempted.clear();
    ossGenImageThumbHealInFlight.clear();
    ossVideoPosterHealAttempted.clear();

    if (!activeHistoryIds || activeHistoryIds.size === 0) {
        historyImageCoverEnsureDoneIds.clear();
        historyImageCoverEnsureStartedIds.clear();
        historyImageCoverEnsureInflight.clear();
        return;
    }

    for (const id of [...historyImageCoverEnsureDoneIds]) {
        if (!activeHistoryIds.has(id)) historyImageCoverEnsureDoneIds.delete(id);
    }
    for (const id of [...historyImageCoverEnsureStartedIds]) {
        if (!activeHistoryIds.has(id)) historyImageCoverEnsureStartedIds.delete(id);
    }
    for (const key of [...historyImageCoverEnsureInflight.keys()]) {
        const baseId = key.split(':')[0];
        if (!activeHistoryIds.has(baseId)) historyImageCoverEnsureInflight.delete(key);
    }
}

/** 内存审计：OSS 材料模块常驻缓存体积（诊断 1GB+ 堆水位用） */
export function getGlobalOssMaterialMemoryAudit(): {
    normalizeCacheEntries: number;
    httpDimCacheEntries: number;
    healAttemptedSets: number;
    coverEnsureCount: number;
    cachedHistoryRawBytes: number;
} {
    const healSets = [
        fakeOssVideoPlaybackHealAttempted,
        ossGenImageThumbHealAttempted,
        ossGenImageThumbHealInFlight,
        ossVideoPosterHealAttempted,
    ];
    let healTotal = 0;
    for (const s of healSets) healTotal += s.size;
    return {
        normalizeCacheEntries: normalizeOssCache.size,
        httpDimCacheEntries: httpImageDimensionCache.size + httpImageDimensionInflight.size,
        healAttemptedSets: healTotal,
        coverEnsureCount:
            historyImageCoverEnsureDoneIds.size +
            historyImageCoverEnsureStartedIds.size +
            historyImageCoverEnsureInflight.size,
        cachedHistoryRawBytes: cachedHistoryRaw ? cachedHistoryRaw.length * 2 : 0,
    };
}
