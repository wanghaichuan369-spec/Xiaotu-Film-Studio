/**
 * 画布本地缓存 · 展示层加载闸门（对齐生产历史 historyListLoadPolicy）。
 * 
 * 原则（「路径 + media-preview」）
 * - 轻壳 / 常态只绑 preview（convertFileSrc WebP）或视频封面；
 * - 图片与视频原文件不在展示层解析进 JS 堆；
 * - 仅音频可在展示层解析可播放原文件；
 * - 原图 / 原片留给工具态、灯箱、发 API、选中播放。
 */

import {
    isCanvasLocalCacheMode,
    isTauriAssetProtocolUrl,
    isTauriAssetUrlUnderCurrentCacheRoot,
    isTauriLocalOriginalImageUrl,
    isTauriLocalPreviewDisplayUrl,
} from './canvasStorageMode';
import { isTrustedSessionBlobUrl } from './helpers';
import { workbenchMediaKind } from './workbenchFs';

const MAX_INLINE_DISPLAY_DATA_URL = 96 * 1024;

export type CanvasDisplayMediaKind = 'image' | 'video' | 'audio';

/**
 * 画布展示层是否允许解析「原文件」。
 * 与 shouldResolveHistoryListOriginal 同语义：仅音频。
 */
export function shouldResolveCanvasDisplayOriginal(kind: CanvasDisplayMediaKind): boolean {
    return kind === 'audio';
}

/** 轻壳异步 ensureLocalPreview：禁止回退到视频原片（mp4 convertFileSrc） */
export function shouldAllowVideoFileOnCanvasLightShell(): boolean {
    return false;
}

/** 是否为视频文件直链（mp4 / videos/ 等），轻壳不应挂载为展示 src */
export function isCanvasLightShellVideoFileUrl(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    if (!u) return false;
    const media = workbenchMediaKind(u);
    if (media) return media === 'video';
    if (u.startsWith('data:video')) return true;
    if (/\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(u)) return true;
    if (/\/videos\//i.test(u)) return true;
    if (isTauriAssetProtocolUrl(u) && /(?:[/\\]|%5[cC])videos(?:[/\\]|%5[cC])/i.test(u)) {
        return true;
    }
    return false;
}

/**
 * 本地缓存轻壳安全展示 URL。
 * 对齐 pickSafeLegacyHistoryListThumbnail：只接受明确缩略图形或体积受控的内联图。
 */
export function pickSafeCanvasLightShellUrl(url: string | undefined | null): string {
    const u = String(url || '').trim();
    if (!u) return '';

    if (u.startsWith('/workbench/') || u.includes('/workbench/fs?')) return workbenchMediaKind(u) === 'image' ? u : '';
    if (isCanvasLightShellVideoFileUrl(u)) return '';
    if (isTauriLocalOriginalImageUrl(u)) return '';
    if (isTauriAssetProtocolUrl(u) && !isTauriAssetUrlUnderCurrentCacheRoot(u)) return '';
    if (isTauriLocalPreviewDisplayUrl(u)) return u;
    if (/\/thumbnails\//i.test(u)) return u;

    if (u.startsWith('data:image') && u.length <= MAX_INLINE_DISPLAY_DATA_URL) return u;
    if (u.startsWith('data:')) return '';

    if (u.startsWith('blob:')) {
        // 本地 / OSS：仅当前会话已登记的 blob；项目残留或已 revoke 的死链一律拒绝，避免 ERR_FILE_NOT_FOUND
        return isTrustedSessionBlobUrl(u) ? u : '';
    }

    if (isTauriAssetProtocolUrl(u)) {
        // 非 preview 的 asset.localhost（含 images/）一律拒绝
        return '';
    }

    if (/^https?:\/\//i.test(u)) {
        if (/\/thumbnails\//i.test(u)) return u;
        // 本地模式禁止任意 CDN 原图挂轻壳（盘外 HTTPS 非本地 preview）
        if (isCanvasLocalCacheMode()) return '';
        // 误放到 images/ 的 *-list.* 列表封面：对象名对称，可改回 thumbnails/
        if (/\/images\//i.test(u) && /-list\.(webp|jpe?g|png)(?:$|\?|#)/i.test(u)) {
            return u.replace(/\/images\//i, '/thumbnails/');
        }
        // 服务端缩放封面允许挂在 images/ 路径（对齐历史列表；不解码原图像素）
        if (
            /(?:\?|&)x-oss-process=image\/resize/i.test(u) ||
            /(?:\?|&)imageView2\/2\/w\/\d+/i.test(u)
        ) {
            return u;
        }
        // 裸 images/ 原图：禁止路径盲替换（images/ 与 thumbnails/ 对象名常不同 → 404）；拒绝上屏
        if (/\/images\//i.test(u)) return '';
        return u;
    }

    return '';
}

/**
 * 将候选 URL 收成轻壳可用 src。
 * 本地与 OSS 均走 pickSafeCanvasLightShellUrl：拒裸 images/、超大 dataURL、视频直链、未信任 blob；
 * 动图请用 acceptAnimatedImageCanvasDisplayUrl。
 */
export function acceptCanvasLightShellDisplayUrl(url: string | undefined | null): string {
    const u = String(url || '').trim();
    if (!u) return '';
    return pickSafeCanvasLightShellUrl(u);
}

/**
 * 本地缓存：content_ref 解出来的地址能不能直接当轻壳缩略图。
 * 抽帧会把整张 JPEG 原图收成 dataURL；轻壳拒掉超大 dataURL / images/ 原图后若仍拿它当结果，
 * 节点会停在「图片加载中」，灯箱却能按 assetId 读到原图。
 */
export function isUsableLocalCacheContentRefThumb(
    url: string | undefined | null,
    preserveAnimation = false,
): boolean {
    const trimmed = String(url || '').trim();
    if (!trimmed) return false;
    if (preserveAnimation) return Boolean(acceptAnimatedImageCanvasDisplayUrl(trimmed));
    return Boolean(acceptCanvasLightShellDisplayUrl(trimmed));
}

/** GIF / 动态 WebP：轻壳也必须绑原文件，缩略图会抽成首帧。 */
export function acceptAnimatedImageCanvasDisplayUrl(url: string | undefined | null): string {
    const u = String(url || '').trim();
    if (!u) return '';
    if (u.startsWith('/workbench/') || u.includes('/workbench/fs?')) return workbenchMediaKind(u) === 'image' ? u : '';
    if (isCanvasLightShellVideoFileUrl(u)) return '';
    if (u.startsWith('blob:')) return isTrustedSessionBlobUrl(u) ? u : '';
    if (u.startsWith('data:image/gif') || u.startsWith('data:image/webp') || u.startsWith('data:image/svg+xml')) return u;
    if (u.startsWith('data:')) return '';
    if (isTauriAssetProtocolUrl(u) && !isTauriAssetUrlUnderCurrentCacheRoot(u)) return '';
    return u;
}
