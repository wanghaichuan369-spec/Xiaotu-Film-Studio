/**
 * 画布存储模式总闸门：只决定素材长期保存在本地还是 OSS（展示 / 落盘 / 恢复）。
 * 与「某次任务如何把素材发给模型」无关 —— 后者见 `modelAssetTransport/apiAssetTransportMode.ts`
 *（ApiAssetTransportMode：auto | direct-file | temporary-oss | base64）。
 *
 * 兼容：仍由 isGlobalOssUploadEnabled() 推导，不破坏旧用户设置。
 * 本地存储模式下允许 API 临时上传 OSS，但临时 URL 不得当作节点主展示地址。
 */

import { workbenchMediaKind } from './workbenchFs';
import { isGlobalOssUploadEnabled } from './mediaHostingOss';
import { isOssPublicHttpUrl } from './globalOssMaterial';

export type CanvasStorageMode = 'local' | 'oss';

/** 供新媒体门面和旧布尔 API 共用的稳定模式值（仅存储/展示链）。 */
export function getCanvasStorageMode(): CanvasStorageMode {
    return isGlobalOssUploadEnabled() ? 'oss' : 'local';
}

/** 画布走本地缓存（assetStore + localCacheManager + blob），不触发 OSS 映射队列 */
export function isCanvasLocalCacheMode(): boolean {
    return getCanvasStorageMode() === 'local';
}

/** 画布走 OSS URL-only 展示链（映射队列、视口预载、轻壳 HTTPS 等） */
export function isCanvasOssDisplayMode(): boolean {
    return getCanvasStorageMode() === 'oss';
}

/** 本地模式可展示的 URL（blob / data / asset protocol / 非 OSS 本地句柄）；OSS HTTPS 不算本地 */
export function isLocalCanvasDisplayUrl(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    if (!u) return false;
    if (u.startsWith('/workbench/') || u.includes('/workbench/fs?')) return Boolean(workbenchMediaKind(u));
    if (u.startsWith('blob:') || u.startsWith('data:')) return true;
    // Tauri convertFileSrc：asset:// 或 http(s)://asset.localhost/...
    if (isTauriAssetProtocolUrl(u)) return true;
    if (isOssPublicHttpUrl(u)) return false;
    return !/^https?:\/\//i.test(u);
}

/** Tauri convertFileSrc 产生的本地资源协议（WebView 可直接作 media src） */
export function isTauriAssetProtocolUrl(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    if (!u) return false;
    if (u.startsWith('asset:')) return true;
    return /^https?:\/\/asset\.(localhost|tauri\.localhost)\b/i.test(u);
}

let currentLocalCacheRootNorm = '';

/** 缓存根变更时由 LocalCacheManager 同步，供判断 convertFileSrc 是否仍在 scope 内 */
export function setCurrentLocalCacheRoot(root: string | null | undefined): void {
    currentLocalCacheRootNorm = String(root || '')
        .trim()
        .replace(/\\/g, '/')
        .replace(/\/+/g, '/')
        .toLowerCase();
}

/** 当前本地缓存根。旧目录（如 Downloads）的 convertFileSrc 不在 scope 内会 403/500。 */
export function isTauriAssetUrlUnderCurrentCacheRoot(url: string | undefined | null): boolean {
    if (!isTauriAssetProtocolUrl(url)) return false;
    if (!currentLocalCacheRootNorm) return true;
    let decoded = String(url);
    try {
        decoded = decodeURIComponent(decoded);
    } catch {
        /* keep */
    }
    const norm = decoded.replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase();
    return norm.includes(currentLocalCacheRootNorm);
}

/** 磁盘绝对路径是否仍在当前 asset protocol 允许的缓存根下。 */
export function isLocalPathUnderCurrentCacheRoot(path: string | undefined | null): boolean {
    const raw = String(path || '').trim();
    if (!raw) return false;
    if (!currentLocalCacheRootNorm) return true;
    let decoded = raw;
    try {
        decoded = decodeURIComponent(raw);
    } catch {
        /* keep */
    }
    const norm = decoded.replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase();
    const root = currentLocalCacheRootNorm.replace(/\/+$/, '');
    return norm === root || norm.startsWith(`${root}/`);
}

/**
 * 远程公网/CDN HTTP(S)。
 * 注意：convertFileSrc 也是 `http://asset.localhost/...`，不得用 `startsWith('http')` 一刀切拒绝。
 */
export function isRemoteHttpUrl(url: string | undefined | null): boolean {
    const u = String(url || '').trim();
    if (!u) return false;
    if (isTauriAssetProtocolUrl(u)) return false;
    return /^https?:\/\//i.test(u);
}

/** 路径片段匹配：兼容 /seg/、\seg\、%5Cseg%5C（Windows convertFileSrc） */
function assetUrlPathIncludes(url: string, segment: string): boolean {
    return new RegExp(`(?:[/\\\\]|%5[cC])${segment}(?:[/\\\\]|%5[cC])`, 'i').test(url);
}

/** 本地磁盘 preview / thumbnails（可安全挂 <img>，解码体积小） */
export function isTauriLocalPreviewDisplayUrl(url: string | undefined | null): boolean {
    if (!isTauriAssetProtocolUrl(url)) return false;
    const u = String(url);
    if (assetUrlPathIncludes(u, 'thumbnails')) return true;
    // Rust / JS 落盘：preview_*.jpg|webp（含非 thumbnails 子目录的历史路径）
    if (/preview_[^/\\%?]+\.(?:webp|jpe?g|png)/i.test(u)) return true;
    return false;
}

/**
 * 本地磁盘 images/（或 local/ 非 webp）原图直链。
 * 挂到画布 <img> 会按原图像素解码，数张即可把 JS/渲染堆顶到数百 MB。
 */
export function isTauriLocalOriginalImageUrl(url: string | undefined | null): boolean {
    if (!isTauriAssetProtocolUrl(url)) return false;
    if (isTauriLocalPreviewDisplayUrl(url)) return false;
    const u = String(url);
    if (assetUrlPathIncludes(u, 'images')) return true;
    if (assetUrlPathIncludes(u, 'local') && !/\.webp(?:\?|#|$)/i.test(u)) return true;
    return false;
}

/**
 * 本地模式解析展示 URL：仅 assetStore / localCacheManager / blob。
 * OSS HTTPS 且无本地资产时返回 null（不降级直链）。
 * 禁止把 asset.localhost/.../images/ 原图直绑 DOM。
 */
export async function resolveCanvasLocalModeDisplayUrl(
    rawContent: string,
    assetIds?: (string | undefined | null)[],
): Promise<string | null> {
    const trimmed = String(rawContent || '').trim();
    if (!trimmed) return null;

    if (workbenchMediaKind(trimmed) === 'image') return trimmed;
    if (trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
        return trimmed;
    }

    if (isOssPublicHttpUrl(trimmed) && !assetIds?.some((id) => String(id || '').trim())) {
        return null;
    }

    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const raw of assetIds ?? []) {
        const id = String(raw || '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        ordered.push(id);
    }

    if (ordered.length > 0) {
        try {
            const { resolveLocalCachedDisplayUrls } = await import('./historyLocalAssetResolve');
            const { isCanvasLightShellVideoFileUrl } = await import('./canvasDisplayLoadPolicy');
            for (const assetId of ordered) {
                const urls = await resolveLocalCachedDisplayUrls(assetId, { fallbackCreateThumbMax: 256 });
                const display = urls?.displayUrl;
                // 预览没好就留空。不要再走 assetStore.getAssetUrl，它会把原文件读成 blob 挂上画布。
                if (
                    display &&
                    isLocalCanvasDisplayUrl(display) &&
                    !isTauriLocalOriginalImageUrl(display) &&
                    !isCanvasLightShellVideoFileUrl(display)
                ) {
                    return display;
                }
            }
        } catch {
            /* ignore */
        }
    }

    if (isOssPublicHttpUrl(trimmed)) {
        return null;
    }

    // convertFileSrc 原图：禁止直出；已有 preview 链时上面 assetIds 分支会返回
    if (isTauriLocalOriginalImageUrl(trimmed)) {
        return null;
    }

    if (isTauriLocalPreviewDisplayUrl(trimmed) || trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
        return trimmed;
    }

    return isLocalCanvasDisplayUrl(trimmed) && !isTauriAssetProtocolUrl(trimmed) ? trimmed : null;
}
