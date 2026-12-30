/**
 * 画布轻量节点壳 — 同步解析展示 URL（OSS / blob / data / content_ref 内存命中）
 */
import type { CanvasNode } from '../types';
import { lookupCanvasCardThumb } from './canvasCardThumbBridge';
import { contentStore } from './contentStore';
import { workbenchMediaKind, workbenchPosterUrl } from './workbenchFs';
import { localCacheManager } from '../hooks/useCacheDirectory';
import {
    isCanvasLocalCacheMode,
    isTauriAssetProtocolUrl,
    isTauriLocalOriginalImageUrl,
    isTauriLocalPreviewDisplayUrl,
} from './canvasStorageMode';
import {
    acceptCanvasLightShellDisplayUrl,
    isCanvasLightShellVideoFileUrl,
    pickSafeCanvasLightShellUrl,
} from './canvasDisplayLoadPolicy';
import { isInstantCanvasPreviewUrl } from './instantCanvasPreview';
import {
    ensureOssCanvasThumbDisplayUrl,
    getGenNodeOssDisplayUrl,
    isOssPublicHttpUrl,
    getInputImageDisplayUrl,
    OSS_REMOTE_URL_SETTING_KEY,
    OSS_THUMBNAIL_URL_SETTING_KEY,
    resolveInputImageUrlForDownstream,
} from './globalOssMaterial';
import { getRememberedCanvasNodeMediaSrc } from './canvasNodeMediaMemory';
import { isSameCanvasMediaSrc } from './canvasMediaReveal';
import { getVideoMetadata } from './image';
import { getAssetIdForDisplayBlobUrl } from './helpers';
import { isMediaUnavailablePlaceholderUrl } from './urlConverter';

function pickHttpThumbUrl(url: string | undefined | null): string {
    const u = String(url || '').trim();
    if (!u || isMediaUnavailablePlaceholderUrl(u)) return '';
    if (workbenchMediaKind(u) === 'image') return u;
    if (!/^https?:\/\//i.test(u) && !u.startsWith('asset:')) return '';
    // Tauri convertFileSrc：只接受 preview/thumbnails，禁止 images/ 原图当轻壳
    if (isTauriAssetProtocolUrl(u)) {
        if (isTauriLocalPreviewDisplayUrl(u)) return u;
        if (isTauriLocalOriginalImageUrl(u)) return '';
        return '';
    }
    if (/\/thumbnails\//i.test(u)) return u;
    // 裸 images/ → 服务端缩放 URL（对象名与 thumbnails/ 不同，禁止路径替换）
    if (/\/images\//i.test(u)) return ensureOssCanvasThumbDisplayUrl(u);
    if (!/\/videos\//i.test(u)) return u;
    return '';
}

function pickInlineMediaUrl(url: string | undefined | null): string {
    const u = String(url || '').trim();
    if (!u || isMediaUnavailablePlaceholderUrl(u)) return '';
    if (contentStore.isContentRef(u)) {
        const cached = contentStore.getFromCacheSync(contentStore.extractId(u));
        if (cached && !contentStore.isContentRef(cached)) {
            return pickInlineMediaUrl(cached);
        }
        return u;
    }
    const httpThumb = pickHttpThumbUrl(u);
    if (httpThumb) {
        return isCanvasLocalCacheMode() ? pickSafeCanvasLightShellUrl(httpThumb) : httpThumb;
    }
    if (u.startsWith('blob:')) {
        // 本地 / OSS：未登记或已 revoke 的 blob 不能进轻壳（框选重挂会刷 ERR_FILE_NOT_FOUND）
        return pickSafeCanvasLightShellUrl(u);
    }
    // 本地 / OSS：超大 dataURL 不进轻壳（节点字段仍可保留原值给工具/持久化）
    if (u.startsWith('data:image') || u.startsWith('data:video')) {
        return pickSafeCanvasLightShellUrl(u);
    }
    return '';
}

function pickCurrentSessionMediaUrl(url: string | undefined | null): string {
    const u = String(url || '').trim();
    if (!u || isMediaUnavailablePlaceholderUrl(u)) return '';
    if (contentStore.isContentRef(u)) {
        const cached = contentStore.getFromCacheSync(contentStore.extractId(u));
        if (cached && !contentStore.isContentRef(cached)) {
            return pickCurrentSessionMediaUrl(cached);
        }
        return u;
    }
    const httpThumb = pickHttpThumbUrl(u);
    if (httpThumb) {
        return isCanvasLocalCacheMode() ? pickSafeCanvasLightShellUrl(httpThumb) : httpThumb;
    }
    if (u.startsWith('blob:')) {
        return pickSafeCanvasLightShellUrl(u);
    }
    if (u.startsWith('data:image') || u.startsWith('data:video')) {
        return pickSafeCanvasLightShellUrl(u);
    }
    return '';
}

export function resolveCanvasNodeThumbAssetIds(node: CanvasNode, displayUrl?: string): string[] {
    const st = node.settings as Record<string, unknown> | undefined;
    const candidates: unknown[] = [];
    const mappedDisplayAssetId = displayUrl?.startsWith('blob:')
        ? getAssetIdForDisplayBlobUrl(displayUrl)
        : undefined;
    if (mappedDisplayAssetId) candidates.push(mappedDisplayAssetId);

    if (node.type === 'gen-image' || node.type === 'gen-video') {
        const index = Math.max(0, Number(st?.selectedMjImageIndex ?? 0));
        const selectedFrom = (raw: unknown) =>
            Array.isArray(raw) ? raw[Math.min(index, Math.max(0, raw.length - 1))] : undefined;
        const generated = st?.generatedImages as Array<{ assetId?: string }> | undefined;
        const selectedGenerated = generated?.[Math.min(index, Math.max(0, (generated?.length || 1) - 1))];
        candidates.push(
            selectedFrom(st?._mjPreviewAssetIds),
            selectedFrom(st?._mjAssetIds),
            selectedGenerated?.assetId,
        );
    }

    if (node.type === 'preview' && st?._isStoryboardMosaic) {
        const previewRef =
            typeof st._stitchedPreviewUrl === 'string' ? String(st._stitchedPreviewUrl).trim() : '';
        if (previewRef && contentStore.isContentRef(previewRef)) {
            candidates.push(contentStore.extractId(previewRef));
        }
        const fullId = String(
            st._thumbnailAssetId ||
                st._contentAssetId ||
                (node as { _contentAssetId?: string })._contentAssetId ||
                '',
        ).trim();
        if (fullId) candidates.push(fullId.startsWith('preview_') ? fullId : `preview_${fullId}`);
    }

    if (node.type === 'input-image') {
        candidates.push(
            (node as { _contentAssetId?: string })._contentAssetId,
            st?._contentAssetId,
            st?._localCacheAssetId,
            st?._thumbnailAssetId,
            st?._assetId,
        );
    } else {
        candidates.push(
            st?._thumbnailAssetId,
            st?._localCacheAssetId,
            st?._contentAssetId,
            st?._assetId,
            (node as { _contentAssetId?: string })._contentAssetId,
        );
    }

    const seen = new Set<string>();
    const explicitIds = candidates.filter((value): value is string => {
        const id = typeof value === 'string' ? value.trim() : '';
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
    });
    // 未生成的绘画/视频/图片输入/预览空节点：不要用新 id 去本地缓存里撞上一节点成片或触发空查盘
    const isEmptyMedia =
        (node.type === 'gen-image' ||
            node.type === 'gen-video' ||
            node.type === 'input-image' ||
            node.type === 'preview') &&
        explicitIds.length === 0 &&
        !(typeof node.content === 'string' && node.content.trim()) &&
        !(typeof node.thumbnailUrl === 'string' && node.thumbnailUrl.trim());
    if (!isEmptyMedia) {
        const selfId = String(node.id || '').trim();
        if (selfId && !seen.has(selfId)) explicitIds.push(selfId);
    }
    return explicitIds;
}

export function resolveCanvasNodeThumbAssetId(node: CanvasNode, displayUrl?: string): string | null {
    return resolveCanvasNodeThumbAssetIds(node, displayUrl)[0] || null;
}

export function getInputImageNodeMediaType(
    node: CanvasNode,
): 'image' | 'video' | 'audio' | undefined {
    const st = (node.settings as Record<string, unknown> | undefined) || {};
    const raw = String(st.mediaType || '').toLowerCase();
    // 音频特征优先：分镜音乐节点的 content 是源视频 URL，raw 被旧纠偏写成 video 时会误判成视频
    const audioEvidence = Boolean(
        String(st.audioUrl || '').trim() || st.shotBreakdownRole === 'music',
    );
    if (audioEvidence && raw !== 'image') return 'audio';
    if (raw === 'video' || raw === 'audio') return raw;
    if (raw === '3d') return 'image';

    // settings 误标 image / 缺失时：用可播源与 content 纠偏（OSS 视频 content 常为封面）
    const ossRemote = String(st[OSS_REMOTE_URL_SETTING_KEY] || st._ossRemoteUrl || '').trim();
    if (
        ossRemote &&
        (/\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(ossRemote) || /\/videos\//i.test(ossRemote))
    ) {
        return 'video';
    }
    const content = typeof node.content === 'string' ? node.content.trim() : '';
    if (
        content.startsWith('data:video') ||
        /\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(content) ||
        /\/videos\//i.test(content)
    ) {
        return 'video';
    }
    if (
        content.startsWith('data:audio') ||
        /\.(mp3|wav|m4a|aac|flac|opus)(\?|#|$)/i.test(content)
    ) {
        return 'audio';
    }
    if (raw === 'image') return 'image';
    return undefined;
}

/** 图片输入视频：封面 WebP / OSS thumbnails（优先于视频直链） */
function pickInputImageVideoPosterUrl(node: CanvasNode): string {
    const st = node.settings as Record<string, unknown> | undefined;
    const candidates = [
        (node as { videoPosterUrl?: string }).videoPosterUrl,
        st?.videoPosterUrl,
        st?._canvasDisplayPreviewUrl,
        st?.[OSS_THUMBNAIL_URL_SETTING_KEY],
    ];
    for (const raw of candidates) {
        const u = pickInlineMediaUrl(typeof raw === 'string' ? raw : '');
        // 轻壳只认图片封面；旧项目可能把 mp4 误写入 _ossThumbnailUrl
        if (!u || contentStore.isContentRef(u) || isCanvasLightShellVideoFileUrl(u)) continue;
        if (/\/thumbnails\//i.test(u) || /\.(jpe?g|png|webp|gif|bmp)(\?|#|$)/i.test(u) || u.startsWith('data:image') || u.startsWith('blob:')) {
            return u;
        }
        // OSS 模式下非视频扩展名的 https 也可能是封面
        if (/^https?:\/\//i.test(u) && !/\/videos\//i.test(u)) return u;
    }
    const source = String(st?._localCacheAssetId || st?._assetId || node._contentAssetId || 'local_' + node.id);
    const thumbnail = localCacheManager.getCachedAssetUrlSync('preview_' + source);
    if (thumbnail && workbenchMediaKind(thumbnail) === 'image') return thumbnail;
    const direct = workbenchPosterUrl(String(node.content || ''));
    if (direct) return direct;
    const stored = localCacheManager.getCachedAssetUrlSync(source);
    if (stored) return workbenchPosterUrl(stored);
    return '';
}

/** 图片输入视频：轻壳用 metadata 首帧或封面；blob / OSS videos/ 直链 */
export function pickInputImageVideoPlayUrl(node: CanvasNode): string {
    const st = node.settings as Record<string, unknown> | undefined;
    const candidates = [
        typeof node.content === 'string' ? node.content : '',
        typeof st?._blobUrl === 'string' ? st._blobUrl : '',
        typeof st?.[OSS_REMOTE_URL_SETTING_KEY] === 'string' ? st[OSS_REMOTE_URL_SETTING_KEY] : '',
    ];
    for (const raw of candidates) {
        const u = String(raw || '').trim();
        if (!u || isMediaUnavailablePlaceholderUrl(u)) continue;
        if (contentStore.isContentRef(u)) continue;
        if (workbenchMediaKind(u) === 'video' || u.startsWith('blob:') || u.startsWith('data:video')) return u;
        if (
            /^https?:\/\//i.test(u) &&
            (/\/videos\//i.test(u) || /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(u))
        ) {
            return u;
        }
    }
    return '';
}

/** 图片输入音频：轻壳 / 播放器用可播放 URL（勿把封面图当音频 src） */
export function pickInputImageAudioPlayUrl(node: CanvasNode): string {
    const st = node.settings as Record<string, unknown> | undefined;
    const candidates = [
        typeof st?.audioUrl === 'string' ? st.audioUrl : '',
        typeof st?._blobUrl === 'string' ? st._blobUrl : '',
        typeof node.content === 'string' ? node.content : '',
        typeof st?.[OSS_REMOTE_URL_SETTING_KEY] === 'string' ? String(st[OSS_REMOTE_URL_SETTING_KEY]) : '',
    ];
    for (const raw of candidates) {
        const u = String(raw || '').trim();
        if (!u || contentStore.isContentRef(u)) continue;
        if (workbenchMediaKind(u) === 'audio' || u.startsWith('blob:') || u.startsWith('data:audio')) return u;
        if (/\.(mp3|wav|ogg|m4a|aac|flac|opus)(\?|#|$)/i.test(u)) return u;
        if (/^https?:\/\//i.test(u) && !/\.(jpg|jpeg|png|webp|gif|bmp)(\?|#|$)/i.test(u)) return u;
    }
    const key = String(st?._localCacheAssetId || st?._assetId || node._contentAssetId || 'local_' + node.id);
    const audio = localCacheManager.getCachedAssetUrlSync(key);
    if (audio && workbenchMediaKind(audio) === 'audio') return audio;
    return '';
}

function pickLocalAssetThumbSyncUrlById(assetId: string): string {
    const id = String(assetId || '').trim();
    if (!id) return '';
    if (localCacheManager.isAvailable()) {
        const cached = localCacheManager.getCachedAssetUrlSync(id);
        // 同步缓存可能是 images/ 原图或 videos/ 直链；轻壳只接受 preview
        if (cached) return acceptCanvasLightShellDisplayUrl(cached);
    }
    return '';
}

function isExplicitThumbAssetId(assetId: string): boolean {
    const id = String(assetId || '').trim();
    if (!id) return false;
    if (/^preview_[^_]+_(?:img\d+|selected|video\d+|selected_video)_\d+$/i.test(id)) return false;
    if (/^preview_[^_]+_\d+$/i.test(id)) return false;
    return id.startsWith('preview_') || id.startsWith('thumb_') || id.endsWith('_thumbnail');
}

function pickLocalAssetThumbSyncUrl(node: CanvasNode): string {
    const assetId = resolveCanvasNodeThumbAssetId(node);
    if (assetId && isExplicitThumbAssetId(assetId)) {
        const cached = pickLocalAssetThumbSyncUrlById(assetId);
        if (cached) return cached;
    }
    return '';
}

function normalizeCanvasMediaUrl(url: string | undefined | null): string {
    return String(url || '').trim();
}

/** 绘画/视频节点：收集 content 与 generatedImages 中的原图 URL（轻壳禁止直出） */
export function getGenNodeFullResolutionUrls(node: CanvasNode): string[] {
    const st = (node.settings || {}) as Record<string, unknown>;
    const idx = Math.max(0, Number(st.selectedMjImageIndex ?? 0));
    const urls: string[] = [];
    const content = normalizeCanvasMediaUrl(node.content);
    if (content) urls.push(content);
    const gi = st.generatedImages as Array<{ fullUrl?: string; url?: string }> | undefined;
    if (Array.isArray(gi)) {
        const item = gi[Math.min(idx, Math.max(0, gi.length - 1))];
        const full = normalizeCanvasMediaUrl(item?.fullUrl);
        const raw = normalizeCanvasMediaUrl(item?.url);
        if (full) urls.push(full);
        if (raw) urls.push(raw);
    }
    return [...new Set(urls)];
}

/** 本地轻壳：该 URL 是否为绘画/视频节点的全分辨率原图 */
export function isGenNodeFullResolutionThumbUrl(node: CanvasNode, url: string | undefined | null): boolean {
    if (node.type !== 'gen-image' && node.type !== 'gen-video') return false;
    const u = normalizeCanvasMediaUrl(url);
    if (!u) return false;
    if (workbenchMediaKind(u) === 'image') return false;
    if (isTauriLocalOriginalImageUrl(u)) return true;
    // A compact node stores its selected thumbnail in content in both storage modes.
    if (isTauriLocalPreviewDisplayUrl(u) || isOssThumbnailDisplayUrl(u)) return false;
    return getGenNodeFullResolutionUrls(node).includes(u);
}

function acceptGenNodeLightShellThumbUrl(node: CanvasNode, url: string | undefined | null): string {
    const u = normalizeCanvasMediaUrl(url);
    if (!u || isGenNodeFullResolutionThumbUrl(node, u)) return '';
    return acceptCanvasLightShellDisplayUrl(u);
}

function pickLocalInputImageThumbSyncUrl(node: CanvasNode): string {
    const st = node.settings as Record<string, unknown> | undefined;
    const nodeThumb = typeof node.thumbnailUrl === 'string' ? node.thumbnailUrl.trim() : '';
    const sourceId = String(st?._localCacheAssetId || st?._assetId || st?._contentAssetId || node._contentAssetId || '').trim();
    const previewUrl = sourceId ? localCacheManager.getCachedAssetUrlSync('preview_' + sourceId) : null;
    if (previewUrl && workbenchMediaKind(previewUrl) === 'image') return previewUrl;
    const fromNodeThumb = pickInlineMediaUrl(nodeThumb);
    if (fromNodeThumb) return fromNodeThumb;

    const hasLocalAsset = Boolean(
        (typeof st?._localCacheAssetId === 'string' && st._localCacheAssetId.trim()) ||
            (typeof st?._assetId === 'string' && st._assetId.trim()) ||
            (typeof st?._contentAssetId === 'string' && st._contentAssetId.trim()),
    );
    // 换图后若仍残留 _canvasDisplayPreviewUrl 但 assetId 已清，轻壳会卡旧图；仅在仍绑本地 asset 时信任预览 hint
    const previewHint =
        typeof st?._canvasDisplayPreviewUrl === 'string' ? st._canvasDisplayPreviewUrl.trim() : '';
    const fromPreview = hasLocalAsset ? pickInlineMediaUrl(previewHint) : '';
    if (fromPreview) return fromPreview;

    const thumbAssetId =
        typeof st?._thumbnailAssetId === 'string' ? st._thumbnailAssetId.trim() : '';
    const fromThumbAsset = pickLocalAssetThumbSyncUrlById(thumbAssetId);
    if (fromThumbAsset) return fromThumbAsset;

    const ossThumb =
        typeof st?.[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
            : '';
    const fromOssThumb = pickInlineMediaUrl(ossThumb);
    if (fromOssThumb) return fromOssThumb;

    const fromAsset = pickLocalAssetThumbSyncUrl(node);
    if (fromAsset) return fromAsset;

    return '';
}

/** 项目里已有缩略图时，用它代替七牛原图或 asset:// 编号，避免卡片停在灰色。 */
export function resolveProjectCardThumbUrl(node: CanvasNode): string {
    const st = (node.settings || {}) as Record<string, unknown>;
    const hints = [
        node.content,
        st[OSS_THUMBNAIL_URL_SETTING_KEY],
        st[OSS_REMOTE_URL_SETTING_KEY],
        st._assetId,
        st._contentAssetId,
        st._localCacheAssetId,
        node.thumbnailUrl,
    ];
    for (const raw of hints) {
        const found = lookupCanvasCardThumb(String(raw || ''));
        if (!found) continue;
        const accepted = acceptCanvasLightShellDisplayUrl(found);
        if (accepted) return accepted;
        if (/^https?:\/\//i.test(found)) return found;
    }
    return '';
}

export function getCanvasInputImageThumbSyncUrl(node: CanvasNode): string {
    if (getInputImageNodeMediaType(node) === 'audio') return '';

    const isVideo = getInputImageNodeMediaType(node) === 'video';

    if (isCanvasLocalCacheMode()) {
        // 视频轻壳优先封面，禁止 content/mp4 直挂（对齐生产历史列表封面策略）
        if (isVideo) {
            const poster = acceptCanvasLightShellDisplayUrl(pickInputImageVideoPosterUrl(node));
            if (poster) return poster;
        }

        const localFirst = acceptCanvasLightShellDisplayUrl(pickLocalInputImageThumbSyncUrl(node));
        if (localFirst) return localFirst;

        const st = node.settings as Record<string, unknown> | undefined;
        const content = typeof node.content === 'string' ? node.content.trim() : '';
        const fromContent = acceptCanvasLightShellDisplayUrl(pickInlineMediaUrl(content));
        if (fromContent) return fromContent;

        const ossRemote =
            typeof st?.[OSS_REMOTE_URL_SETTING_KEY] === 'string'
                ? String(st[OSS_REMOTE_URL_SETTING_KEY]).trim()
                : '';
        const fromOssRemote = acceptCanvasLightShellDisplayUrl(pickHttpThumbUrl(ossRemote));
        if (fromOssRemote) return fromOssRemote;

        const fromProject = resolveProjectCardThumbUrl(node);
        if (fromProject) return fromProject;

        return '';
    }

    if (isVideo) {
        const poster = pickInputImageVideoPosterUrl(node);
        if (poster) return poster;
    }

    const fromDisplay = getInputImageDisplayUrl(node);
    const inline = pickInlineMediaUrl(fromDisplay);
    if (inline && !contentStore.isContentRef(inline)) {
        const accepted = acceptCanvasLightShellDisplayUrl(inline);
        if (accepted) return accepted;
    }

    const st = node.settings as Record<string, unknown> | undefined;
    const blobHint = typeof st?._blobUrl === 'string' ? st._blobUrl.trim() : '';
    const fromBlob = pickInlineMediaUrl(blobHint);
    if (fromBlob && !contentStore.isContentRef(fromBlob)) {
        const accepted = acceptCanvasLightShellDisplayUrl(fromBlob);
        if (accepted) return accepted;
    }

    const content = typeof node.content === 'string' ? node.content.trim() : '';
    const fromContent = pickInlineMediaUrl(content);
    if (fromContent && !contentStore.isContentRef(fromContent)) {
        const accepted = acceptCanvasLightShellDisplayUrl(fromContent);
        if (accepted) return accepted;
    }

    if (isVideo) {
        const playUrl = pickInputImageVideoPlayUrl(node);
        if (playUrl) return playUrl;
    }

    const downstream = resolveInputImageUrlForDownstream(node);
    const fromDownstream = pickInlineMediaUrl(downstream);
    if (fromDownstream && !contentStore.isContentRef(fromDownstream)) {
        return acceptCanvasLightShellDisplayUrl(fromDownstream);
    }

    return resolveProjectCardThumbUrl(node);
}

/**
 * 轻壳 → 完整 InputImageNode 首帧展示源。
 * 与轻壳同源（同步 URL + 已解码记忆），避免升壳瞬间空态「选择文件」再闪原图。
 */
export function pickInputImageFullShellSeedDisplayUrl(node: CanvasNode): string {
    if (getInputImageNodeMediaType(node) === 'audio') return '';

    const remembered = getRememberedCanvasNodeMediaSrc(node.id);
    const rememberedSafe = acceptCanvasLightShellDisplayUrl(remembered);
    const sync = getCanvasInputImageThumbSyncUrl(node);
    const content = typeof node.content === 'string' ? node.content.trim() : '';
    // 点击升壳续用轻壳已解码 URL；换图后记忆与当前链不是同一张则走 sync。
    if (
        rememberedSafe &&
        (!sync ||
            isSameCanvasMediaSrc(rememberedSafe, sync) ||
            isSameCanvasMediaSrc(rememberedSafe, content))
    ) {
        return rememberedSafe;
    }

    const candidate = String(sync || '').trim();
    if (!candidate || contentStore.isContentRef(candidate)) return '';

    if (isCanvasLocalCacheMode()) {
        return acceptCanvasLightShellDisplayUrl(candidate);
    }

    if (/^https?:\/\//i.test(candidate)) {
        const ensured = ensureOssCanvasThumbDisplayUrl(candidate);
        if (ensured) return ensured;
        if (/\/images\//i.test(candidate) && !/\/thumbnails\//i.test(candidate)) {
            return '';
        }
        return candidate;
    }

    if (candidate.startsWith('blob:') || candidate.startsWith('data:image')) {
        return acceptCanvasLightShellDisplayUrl(candidate);
    }

    return acceptCanvasLightShellDisplayUrl(candidate);
}

export function getCanvasGenNodeThumbSyncUrl(node: CanvasNode): string {
    if (node.type !== 'gen-image' && node.type !== 'gen-video') return '';

    const st = (node.settings || {}) as Record<string, unknown>;
    const idx = Math.max(0, Number(st.selectedMjImageIndex ?? 0));

    const resolveMaybeRef = (raw: string | undefined): string => {
        const u = isCanvasLocalCacheMode() ? pickCurrentSessionMediaUrl(raw) : pickInlineMediaUrl(raw);
        if (!u) return '';
        if (contentStore.isContentRef(u)) {
            const inner = contentStore.getFromCacheSync(contentStore.extractId(u));
            if (inner && !contentStore.isContentRef(inner)) {
                return isCanvasLocalCacheMode()
                    ? pickCurrentSessionMediaUrl(inner)
                    : pickInlineMediaUrl(inner) || inner;
            }
            return '';
        }
        return u;
    };

    if (isCanvasLocalCacheMode()) {
        // 优先当前主图字段（selection 已更新），再回退节点级粘滞 thumbnailUrl，避免拖动画布闪回旧图
        const genImages =
            (st.generatedImages as Array<{ thumbUrl?: string; fullUrl?: string; url?: string }> | undefined) ||
            [];
        if (genImages.length > 0) {
            const item = genImages[Math.min(idx, genImages.length - 1)];
            const thumb = acceptGenNodeLightShellThumbUrl(node, resolveMaybeRef(item?.thumbUrl));
            if (thumb) return thumb;
        }

        const content = typeof node.content === 'string' ? node.content.trim() : '';
        const fromContentEarly = acceptGenNodeLightShellThumbUrl(node, resolveMaybeRef(content));
        if (fromContentEarly) return fromContentEarly;

        const canvasPreview =
            typeof st._canvasDisplayPreviewUrl === 'string' ? String(st._canvasDisplayPreviewUrl).trim() : '';
        const fromCanvasPreview = acceptGenNodeLightShellThumbUrl(node, resolveMaybeRef(canvasPreview));
        if (fromCanvasPreview) return fromCanvasPreview;

        const nodeThumb = typeof node.thumbnailUrl === 'string' ? node.thumbnailUrl.trim() : '';
        const fromNodeThumb = acceptGenNodeLightShellThumbUrl(node, resolveMaybeRef(nodeThumb));
        if (fromNodeThumb) return fromNodeThumb;

        const thumbSetting =
            typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
                ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
                : '';
        const fromThumbSetting = acceptGenNodeLightShellThumbUrl(node, resolveMaybeRef(thumbSetting));
        if (fromThumbSetting) return fromThumbSetting;

        // 本地缓存视频：JS 抽帧落盘后写在 videoPosterUrl，轻壳必须优先吃到
        if (node.type === 'gen-video') {
            const rootPoster =
                typeof (node as { videoPosterUrl?: string }).videoPosterUrl === 'string'
                    ? String((node as { videoPosterUrl?: string }).videoPosterUrl).trim()
                    : '';
            const settingsPoster =
                typeof st.videoPosterUrl === 'string' ? String(st.videoPosterUrl).trim() : '';
            for (const raw of [rootPoster, settingsPoster]) {
                const accepted = acceptGenNodeLightShellThumbUrl(node, resolveMaybeRef(raw));
                if (accepted) return accepted;
            }
        }

        const previewIds = Array.isArray(st._mjPreviewAssetIds)
            ? (st._mjPreviewAssetIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
            : [];
        const previewId = previewIds[Math.min(idx, Math.max(0, previewIds.length - 1))];
        if (previewId) {
            const fromPreviewAsset = pickLocalAssetThumbSyncUrlById(previewId);
            const accepted = acceptGenNodeLightShellThumbUrl(node, fromPreviewAsset);
            if (accepted) return accepted;
        }

        const fromAsset = pickLocalAssetThumbSyncUrl(node);
        const acceptedAsset = acceptGenNodeLightShellThumbUrl(node, fromAsset);
        if (acceptedAsset) return acceptedAsset;

        // 本地轻壳禁止回退 content 里的 blob / images/ 原图 / 视频文件（上文已试过 content 轻壳路径）
        return '';
    }

    const oss = getGenNodeOssDisplayUrl(node, idx);
    // 七牛/阿里云缩略图优先。fal 等非本应用图床链不能盖住已落盘的本地预览，
    // 否则并发回退本地缓存后节点和参考条仍指向打不开的远程地址。
    if (oss && isOssPublicHttpUrl(oss)) return oss;
    const localThumb = pickLocalAssetThumbSyncUrl(node);
    if (localThumb) return localThumb;
    if (oss) return oss;

    const asOssCanvasThumb = (raw: string | undefined | null): string => {
        const u = String(raw || '').trim();
        if (!u) return '';
        if (node.type === 'gen-video') {
            return acceptGenNodeLightShellThumbUrl(node, u);
        }
        return ensureOssCanvasThumbDisplayUrl(u);
    };

    const genImages =
        (st.generatedImages as Array<{ thumbUrl?: string; fullUrl?: string; url?: string }> | undefined) ||
        [];
    if (genImages.length > 0) {
        const item = genImages[Math.min(idx, genImages.length - 1)];
        // 视频节点：禁止把 fullUrl/url（常为 mp4）当轻壳缩略图，否则会跳过补封面
        if (node.type === 'gen-video') {
            const thumbOnly = resolveMaybeRef(item?.thumbUrl);
            const accepted = acceptGenNodeLightShellThumbUrl(node, thumbOnly);
            if (accepted) return accepted;
        } else {
            const thumb =
                asOssCanvasThumb(resolveMaybeRef(item?.thumbUrl)) ||
                asOssCanvasThumb(resolveMaybeRef(item?.fullUrl)) ||
                asOssCanvasThumb(resolveMaybeRef(item?.url));
            if (thumb) return thumb;
        }
    }

    const listKeys = ['previewMjImages', 'mjImages', 'batchImages'] as const;
    for (const key of listKeys) {
        const list = st[key];
        if (!Array.isArray(list)) continue;
        const raw = list[Math.min(idx, list.length - 1)];
        const u = resolveMaybeRef(typeof raw === 'string' ? raw : '');
        if (u) {
            if (node.type === 'gen-video') {
                const accepted = acceptGenNodeLightShellThumbUrl(node, u);
                if (accepted) return accepted;
                continue;
            }
            const ensured = asOssCanvasThumb(u);
            if (ensured) return ensured;
        }
    }

    const thumbSetting =
        typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
            : '';
    const fromSetting = pickInlineMediaUrl(thumbSetting);
    if (fromSetting) {
        if (node.type === 'gen-video') {
            const accepted = acceptGenNodeLightShellThumbUrl(node, fromSetting);
            if (accepted) return accepted;
        } else {
            const ensured = asOssCanvasThumb(fromSetting);
            if (ensured) return ensured;
        }
    }

    const rootPoster =
        typeof (node as { videoPosterUrl?: string }).videoPosterUrl === 'string'
            ? String((node as { videoPosterUrl?: string }).videoPosterUrl).trim()
            : '';
    const settingsPoster =
        typeof st.videoPosterUrl === 'string' ? String(st.videoPosterUrl).trim() : '';
    for (const raw of [rootPoster, settingsPoster]) {
        const accepted = acceptGenNodeLightShellThumbUrl(node, pickInlineMediaUrl(raw));
        if (accepted) return accepted;
    }

    const content = typeof node.content === 'string' ? node.content.trim() : '';
    const fromContent = resolveMaybeRef(content);
    if (fromContent) {
        if (node.type === 'gen-video') {
            return acceptGenNodeLightShellThumbUrl(node, fromContent);
        }
        return asOssCanvasThumb(fromContent);
    }

    const remote =
        typeof st[OSS_REMOTE_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_REMOTE_URL_SETTING_KEY]).trim()
            : '';
    if (node.type !== 'gen-video' && remote) {
        return asOssCanvasThumb(remote);
    }

    return '';
}

export function getCanvasPreviewThumbSyncUrl(node: CanvasNode): string {
    if (node.type !== 'preview') return '';

    const st = (node.settings || {}) as Record<string, unknown>;
    const idx = Math.max(0, Number(st.selectedPreviewImageIndex ?? 0));

    if (isCanvasLocalCacheMode()) {
        const fromAsset = pickLocalAssetThumbSyncUrl(node);
        if (fromAsset) return fromAsset;

        const genImages = (st.generatedImages as Array<{ thumbUrl?: string; fullUrl?: string; url?: string }> | undefined) || [];
        if (genImages.length > 0) {
            const item = genImages[Math.min(idx, genImages.length - 1)];
            const thumb =
                pickInlineMediaUrl(item?.thumbUrl) ||
                pickInlineMediaUrl(item?.fullUrl) ||
                pickInlineMediaUrl(item?.url);
            if (thumb && !/^https?:\/\//i.test(thumb) && !contentStore.isContentRef(thumb)) return thumb;
        }
    }

    const stitched =
        typeof st._stitchedFullUrl === 'string' ? String(st._stitchedFullUrl).trim() : '';
    if (st._isStoryboardMosaic) {
        const stitchedPreview =
            typeof st._stitchedPreviewUrl === 'string' ? String(st._stitchedPreviewUrl).trim() : '';
        if (stitchedPreview) {
            const fromPreview = pickInlineMediaUrl(stitchedPreview);
            if (fromPreview && !contentStore.isContentRef(fromPreview)) return fromPreview;
        }
        const thumbSetting =
            typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
                ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
                : '';
        const fromOssThumb = pickInlineMediaUrl(thumbSetting);
        if (fromOssThumb && !contentStore.isContentRef(fromOssThumb)) return fromOssThumb;
        const content = typeof node.content === 'string' ? node.content.trim() : '';
        const fromContent = pickInlineMediaUrl(content);
        if (fromContent && !contentStore.isContentRef(fromContent)) return fromContent;
        if (stitched) {
            const fromStitched = pickInlineMediaUrl(stitched);
            if (fromStitched && !contentStore.isContentRef(fromStitched)) return fromStitched;
        }
        return '';
    }

    const thumbSetting =
        typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
            : '';
    const fromSetting = pickInlineMediaUrl(thumbSetting);
    if (fromSetting) return fromSetting;

    const nodeMj = Array.isArray(node.previewMjImages) ? node.previewMjImages : [];
    if (nodeMj.length > 0) {
        const fromMj = pickInlineMediaUrl(
            typeof nodeMj[Math.min(idx, nodeMj.length - 1)] === 'string'
                ? nodeMj[Math.min(idx, nodeMj.length - 1)]
                : '',
        );
        if (fromMj) return fromMj;
    }

    const listKeys = ['previewMjImages', 'mjImages', 'batchImages'] as const;
    for (const key of listKeys) {
        const list = st[key];
        if (!Array.isArray(list)) continue;
        const raw = list[Math.min(idx, list.length - 1)];
        const u = pickInlineMediaUrl(typeof raw === 'string' ? raw : '');
        if (u) return u;
    }

    const previewOss =
        typeof st.previewOssRemoteUrl === 'string' ? String(st.previewOssRemoteUrl).trim() : '';
    const fromPreviewOss = pickInlineMediaUrl(previewOss);
    if (fromPreviewOss) return fromPreviewOss;

    const sel =
        typeof node.selectedPreviewImage === 'string' ? node.selectedPreviewImage.trim() : '';
    const fromSel = pickInlineMediaUrl(sel);
    if (fromSel) return fromSel;

    const content = typeof node.content === 'string' ? node.content.trim() : '';
    const fromContent = pickInlineMediaUrl(content);
    if (fromContent) return fromContent;

    return '';
}

function getCanvasRhAppThumbSyncUrl(node: CanvasNode): string {
    const mj = node.previewMjImages as string[] | undefined;
    if (Array.isArray(mj) && mj.length > 0) {
        const fromMj = pickInlineMediaUrl(typeof mj[0] === 'string' ? mj[0] : '');
        if (fromMj) return fromMj;
    }
    const gen = (node.settings?.generatedImages as Array<{ thumbUrl?: string; fullUrl?: string }> | undefined);
    if (Array.isArray(gen) && gen.length > 0) {
        const fromGen =
            pickInlineMediaUrl(gen[0]?.thumbUrl) || pickInlineMediaUrl(gen[0]?.fullUrl);
        if (fromGen) return fromGen;
    }
    const content = typeof node.content === 'string' ? node.content.trim() : '';
    return pickInlineMediaUrl(content);
}

function isExpandPreviewNode(node: CanvasNode): boolean {
    const st = (node.settings || {}) as Record<string, unknown>;
    return (
        typeof st.expandModelId === 'string' ||
        typeof st.expandModelName === 'string' ||
        typeof st.eraserModelId === 'string' ||
        typeof st.eraserModelName === 'string'
    );
}

function upstreamPreviewSourceHasThumb(node: CanvasNode): boolean {
    switch (node.type) {
        case 'input-image':
            return Boolean(typeof node.content === 'string' && node.content.trim());
        case 'gen-image':
        case 'gen-video':
            return Boolean(getCanvasGenNodeThumbSyncUrl(node).trim() || node.content);
        case 'gen-3d':
            return Boolean(getCanvasNodeThumbSyncUrl(node).trim() || node.content || node.thumbnailUrl);
        case 'rh-app':
        case 'rh-comfy':
            return Boolean(getCanvasRhAppThumbSyncUrl(node).trim());
        case 'topaz-upscale':
        case 'jimeng-super-resolution':
        case 'fal-rembg':
        case 'virtual-try-on':
        case 'motion-control':
        case 'video-relight':
            return Boolean(getCanvasNodeThumbSyncUrl(node).trim());
        default:
            return false;
    }
}

/** 预览节点入边上游（与 PreviewNodeInline 默认 input 一致） */
export function getPreviewIncomingNodes(
    previewId: string,
    nodes: CanvasNode[],
    connections: Array<{ from: string; to: string; inputType?: string }>,
): CanvasNode[] {
    const incoming = connections.filter(
        (c) =>
            c.to === previewId &&
            (!(c as { inputType?: string }).inputType ||
                (c as { inputType?: string }).inputType === 'default'),
    );
    return incoming
        .map((c) => nodes.find((n) => n.id === c.from))
        .filter((n): n is CanvasNode => n != null);
}

/**
 * 预览轻壳缩略图来源：优先本节点已存成片；否则按连线读上游（input-image 不写 preview.content）。
 */
export function resolvePreviewLightThumbSourceNode(
    previewNode: CanvasNode,
    nodes: CanvasNode[],
    connections: Array<{ from: string; to: string; inputType?: string }>,
): CanvasNode {
    if (previewNode.type !== 'preview') return previewNode;

    const previewSettings = (previewNode.settings || {}) as Record<string, unknown>;
    // 拼图完成态必须使用本预览节点自己的缩略图，禁止回退到上游首图。
    if (previewSettings._isStoryboardMosaic && previewSettings._stitchedFullUrl) {
        return previewNode;
    }

    const ownThumb = getCanvasPreviewThumbSyncUrl(previewNode);
    if (ownThumb.trim()) return previewNode;

    if ((previewNode as { _expandPending?: boolean })._expandPending) {
        return previewNode;
    }

    if (
        isExpandPreviewNode(previewNode) &&
        typeof previewNode.content === 'string' &&
        previewNode.content.trim()
    ) {
        return previewNode;
    }

    const upstream = getPreviewIncomingNodes(previewNode.id, nodes, connections);
    const priorityTypes = [
        'input-image',
        'gen-image',
        'gen-video',
        'topaz-upscale',
        'jimeng-super-resolution',
        'fal-rembg',
        'virtual-try-on',
        'rh-app',
        'rh-comfy',
    ] as const;

    for (const type of priorityTypes) {
        for (const src of upstream) {
            if (src.type !== type) continue;
            if (!upstreamPreviewSourceHasThumb(src)) continue;
            return src;
        }
    }

    return previewNode;
}

interface CanvasNodeThumbSyncMemoEntry {
    type: CanvasNode['type'];
    content: CanvasNode['content'];
    thumbnailUrl: CanvasNode['thumbnailUrl'];
    settingsRef: CanvasNode['settings'];
    result: string;
    at: number;
}

// 短 TTL memo：松手/批量 setNodes 同帧重渲染时，同一节点的同步解析结果复用，避免 1000 行候选链反复执行。
// 依赖 contentStore / localCacheManager 同步缓存等非常量，故用极短 TTL；最终一致性由 useCanvasNodeThumbSrc 异步补齐。
const canvasNodeThumbSyncMemo = new Map<string, CanvasNodeThumbSyncMemoEntry>();
const CANVAS_NODE_THUMB_SYNC_MEMO_MAX = 2048;
const CANVAS_NODE_THUMB_SYNC_MEMO_TTL_MS = 250;

export function getCanvasNodeThumbSyncUrl(node: CanvasNode): string {
    const now = Date.now();
    const cached = canvasNodeThumbSyncMemo.get(node.id);
    if (
        cached &&
        now - cached.at < CANVAS_NODE_THUMB_SYNC_MEMO_TTL_MS &&
        cached.type === node.type &&
        cached.content === node.content &&
        cached.thumbnailUrl === node.thumbnailUrl &&
        cached.settingsRef === node.settings
    ) {
        return cached.result;
    }

    const raw = (() => {
        switch (node.type) {
            case 'input-image':
                return getCanvasInputImageThumbSyncUrl(node);
            case 'gen-image':
            case 'gen-video':
                return getCanvasGenNodeThumbSyncUrl(node);
            case 'gen-3d': {
                const meta = (node.settings as { threedMeta?: { rendered_image_url?: string; src_thumbnail_url?: string } } | undefined)?.threedMeta;
                return (
                    pickInlineMediaUrl(node.thumbnailUrl) ||
                    pickInlineMediaUrl(meta?.src_thumbnail_url) ||
                    pickInlineMediaUrl(meta?.rendered_image_url) ||
                    pickInlineMediaUrl(node.content)
                );
            }
            case 'preview':
                return getCanvasPreviewThumbSyncUrl(node);
            case 'rh-app':
            case 'rh-comfy':
                return getCanvasRhAppThumbSyncUrl(node);
            case 'topaz-upscale':
            case 'jimeng-super-resolution':
            case 'fal-rembg':
            case 'virtual-try-on':
            case 'motion-control':
            case 'video-relight': {
                const st = (node.settings || {}) as Record<string, unknown>;
                const isTopazVideo =
                    node.type === 'topaz-upscale' && String(st.superResMode || '') === 'video';
                if (isTopazVideo || node.type === 'motion-control' || node.type === 'video-relight') {
                    // 对齐 gen-video：轻壳优先视频封面，禁止把 mp4 当缩略图
                    const rootPoster =
                        typeof (node as { videoPosterUrl?: string }).videoPosterUrl === 'string'
                            ? String((node as { videoPosterUrl?: string }).videoPosterUrl).trim()
                            : '';
                    const settingsPoster =
                        typeof st.videoPosterUrl === 'string'
                            ? String(st.videoPosterUrl).trim()
                            : '';
                    const canvasPreview =
                        typeof st._canvasDisplayPreviewUrl === 'string'
                            ? String(st._canvasDisplayPreviewUrl).trim()
                            : '';
                    const ossThumb =
                        typeof st[OSS_THUMBNAIL_URL_SETTING_KEY] === 'string'
                            ? String(st[OSS_THUMBNAIL_URL_SETTING_KEY]).trim()
                            : '';
                    for (const raw of [rootPoster, settingsPoster, canvasPreview, ossThumb]) {
                        const u = pickInlineMediaUrl(raw);
                        if (!u || isCanvasLightShellVideoFileUrl(u)) continue;
                        const accepted = acceptCanvasLightShellDisplayUrl(u);
                        if (accepted) return accepted;
                    }
                    const content = pickInlineMediaUrl(
                        typeof node.content === 'string' ? node.content : '',
                    );
                    if (content && !isCanvasLightShellVideoFileUrl(content)) {
                        const accepted = acceptCanvasLightShellDisplayUrl(content);
                        if (accepted) return accepted;
                    }
                    if (isCanvasLocalCacheMode()) {
                        const fromAsset = pickLocalAssetThumbSyncUrl(node);
                        if (fromAsset && !isCanvasLightShellVideoFileUrl(fromAsset)) {
                            return fromAsset;
                        }
                    }
                    return '';
                }
                if (isCanvasLocalCacheMode()) {
                    const fromAsset = pickLocalAssetThumbSyncUrl(node);
                    if (fromAsset) return fromAsset;
                }
                return pickInlineMediaUrl(typeof node.content === 'string' ? node.content : '');
            }
            default:
                return '';
        }
    })();
    // 本地 / OSS 均过滤死 blob；OSS 的 HTTPS 缩略图原样放行
    const result = acceptCanvasLightShellDisplayUrl(raw);

    canvasNodeThumbSyncMemo.delete(node.id);
    // 同样缓存空结果（短 TTL 不变），避免空节点/尚未就绪的本地节点每次渲染重跑候选链
    canvasNodeThumbSyncMemo.set(node.id, {
        type: node.type,
        content: node.content,
        thumbnailUrl: node.thumbnailUrl,
        settingsRef: node.settings,
        result,
        at: now,
    });
    while (canvasNodeThumbSyncMemo.size > CANVAS_NODE_THUMB_SYNC_MEMO_MAX) {
        const oldest = canvasNodeThumbSyncMemo.keys().next().value as string | undefined;
        if (!oldest) break;
        canvasNodeThumbSyncMemo.delete(oldest);
    }
    return result;
}

function probeImageElementDimensions(src: string): Promise<{ width: number; height: number } | null> {
    return new Promise((resolve) => {
        const u = String(src || '').trim();
        if (!u) {
            resolve(null);
            return;
        }
        const img = new Image();
        img.onload = () => {
            const w = img.naturalWidth;
            const h = img.naturalHeight;
            resolve(w > 0 && h > 0 ? { width: w, height: h } : null);
        };
        img.onerror = () => resolve(null);
        img.src = u;
    });
}

async function probeVideoElementDimensions(
    src: string,
): Promise<{ width: number; height: number } | null> {
    const url = String(src || '').trim();
    if (!url) return null;
    try {
        const meta = await getVideoMetadata(url);
        return meta.w > 0 && meta.h > 0 ? { width: meta.w, height: meta.h } : null;
    } catch {
        return null;
    }
}

/** 图片输入轻壳：探测原图像素（视频 metadata / 封面 / 图片），用于智适应包边 */
export async function probeInputImageNodeIntrinsicDimensions(
    node: CanvasNode,
    displaySrc?: string,
): Promise<{ width: number; height: number } | null> {
    const settings = node.settings as Record<string, unknown> | undefined;
    const sizeRaw = String(settings?.imageSize || '').trim();
    const preset = sizeRaw.match(/^(\d+)\s*[×xX]\s*(\d+)$/);
    if (preset) {
        const w = Number(preset[1]);
        const h = Number(preset[2]);
        if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
            return { width: w, height: h };
        }
    }

    const mediaType = getInputImageNodeMediaType(node);

    if (mediaType === 'video') {
        const poster = pickInputImageVideoPosterUrl(node);
        const playUrl = pickInputImageVideoPlayUrl(node);
        if (poster && poster !== playUrl) {
            const fromPoster = await probeImageElementDimensions(poster);
            if (fromPoster) return fromPoster;
        }
        if (playUrl) {
            const fromVideo = await probeVideoElementDimensions(playUrl);
            if (fromVideo) return fromVideo;
        }
        return null;
    }

    const src = String(displaySrc || node.content || '').trim();
    if (!src) return null;

    if (workbenchMediaKind(src) === 'image' || src.startsWith('blob:') || src.startsWith('data:image')) {
        return probeImageElementDimensions(src);
    }

    if (/^https?:\/\//i.test(src)) {
        // 轻壳布局只读当前展示 URL（通常为 thumbnails/），禁止优先拉 images/ 原图
        const { probeHttpImageDimensions } = await import('./globalOssMaterial');
        const dims = await probeHttpImageDimensions(src);
        if (dims && dims.width > 0 && dims.height > 0) return dims;
    }

    return null;
}

export function isCanvasVideoThumbUrl(url: string, nodeType: string, mediaType?: string): boolean {
    const inputImageVideo = nodeType === 'input-image' && mediaType === 'video';
    const topazVideo = nodeType === 'topaz-upscale' && mediaType === 'video';
    if (nodeType !== 'gen-video' && nodeType !== 'video-input' && !inputImageVideo && !topazVideo) return false;
    const u = String(url || '').trim();
    if (!u) return false;
    const media = workbenchMediaKind(u);
    if (media) return media === 'video';
    if (u.startsWith('data:video') || /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(u)) return true;
    if (/\/videos\//i.test(u)) return true;
    if (inputImageVideo && u.startsWith('blob:') && !isInstantCanvasPreviewUrl(u)) return true;
    return false;
}
import { isOssThumbnailDisplayUrl } from './ossThumbnailDisplayUrl';
