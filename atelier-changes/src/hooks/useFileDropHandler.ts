import { useCallback } from 'react';
import type { CanvasNode } from '../types';
import { assetStore } from '../utils/assetStore';
import { registerDisplayUrlAssetId } from '../utils/helpers';
import { isGlobalOssUploadEnabled } from '../utils/mediaHostingOss';
import { mergeInputImageLocalCacheAssetSettings, patchInputImageAssetSettings } from '../utils/editImageHistoryLocalCache';
import {
    applyUrlOnlyPatchToNode,
    flushPendingUrlOnlyPatches,
    buildUrlOnlyNodePatch,
    OSS_UPLOADING_SETTING_KEY,
    uploadGlobalMaterialFile,
} from '../utils/globalOssMaterial';
import { canvasPointerEventToWorld } from '../utils/canvasRenderScale';
import { INPUT_IMAGE_AUDIO_STRIP_SIZE } from '../utils/inputImageAudioStrip';
import { calcInputImageNodeDisplaySize } from '../utils/imageOptimizer';
import {
    createInstantCanvasPreviewUrl,
    createInstantVideoPosterPreview,
    scheduleReleaseInstantCanvasPreviewUrl,
} from '../utils/instantCanvasPreview';
import { extractNodeNameFromFileName, detectUploadFileMediaType, notifyInvalidCanvasUpload } from '../utils/uploadFileMetadata';
import { tUi } from '../i18n/uiLanguage';

export { extractNodeNameFromFileName, detectUploadFileMediaType } from '../utils/uploadFileMetadata';

interface UseFileDropHandlerProps {
    mousePosRef: React.RefObject<{ x: number; y: number }>;
    canvasRef: React.RefObject<HTMLDivElement>;
    viewRef: React.MutableRefObject<{ x: number; y: number; zoom: number }>;
    setNodes: React.Dispatch<React.SetStateAction<CanvasNode[]>>;
    generateId: () => string;
    /** 文件 DnD 可能吞掉上一手势的 pointerup；落盘前后都执行完整交互收尾。 */
    onForceEndInteraction?: () => void;
}

// 配置常量
const MAX_FILES_AT_ONCE = 15; // 一次最多处理15个文件（降低以提高稳定性）
const BATCH_SIZE = 3; // 每批处理3个文件（降低以减少内存峰值）
const BATCH_DELAY = 100; // 批次之间延迟100ms（降低延迟，提升响应速度）


/**
 * 文件拖放处理逻辑Hook
 * 
 * 处理拖放文件的业务逻辑，包括：
 * - 文件类型判断（图片/视频）
 * - 使用FileReader读取文件内容
 * - 节点创建（包含可预览的数据）
 * - 位置计算（避免重叠）
 * - 大文件优化处理
 */
export const useFileDropHandler = ({
    mousePosRef,
    canvasRef,
    viewRef,
    setNodes,
    generateId,
    onForceEndInteraction,
}: UseFileDropHandlerProps) => {
    const handleFileDrop = useCallback(async (files: File[], dropPosition?: { clientX: number; clientY: number }) => {
        // WebView2 进入原生拖放循环时可能吞掉上一轮 mouseup/pointerup。
        // 先清 React/ref/DOM 三层状态，避免占位节点一出现就被残留挡板盖住。
        onForceEndInteraction?.();
        // 检查文件数量
        if (files.length > MAX_FILES_AT_ONCE) {
            const proceed = confirm(
                tUi('您正在尝试导入 {0} 个文件，这可能会导致性能问题。\n\n建议一次导入不超过 {1} 个文件。\n\n是否继续？（只会处理前 {1} 个文件）', files.length, MAX_FILES_AT_ONCE)
            );
            if (!proceed) {
                return;
            }
            // 只处理前 MAX_FILES_AT_ONCE 个文件
            files = Array.from(files).slice(0, MAX_FILES_AT_ONCE);
        }
        
        if (files.length === 0) {
            return;
        }
        
        let dropX: number;
        let dropY: number;
        if (dropPosition && canvasRef.current) {
            const world = canvasPointerEventToWorld(
                dropPosition.clientX,
                dropPosition.clientY,
                viewRef.current,
                canvasRef.current,
            );
            dropX = world?.x ?? mousePosRef.current?.x ?? 100;
            dropY = world?.y ?? mousePosRef.current?.y ?? 100;
        } else {
            dropX = mousePosRef.current?.x || 100;
            dropY = mousePosRef.current?.y || 100;
        }
        
        // 分批处理文件，避免一次性加载过多数据到内存
        for (let batchStart = 0; batchStart < files.length; batchStart += BATCH_SIZE) {
            const batch = files.slice(batchStart, batchStart + BATCH_SIZE);
            
            // 串行处理当前批次的文件，避免内存峰值
            for (let i = 0; i < batch.length; i++) {
                try {
                    await processFile(batch[i], batchStart + i, dropX, dropY, setNodes, generateId);
                } catch (error) {
                    console.error(`[FileDropHandler] Failed to process file ${batch[i].name}:`, error);
                    // 继续处理下一个文件
                }
            }
            
            // 批次之间稍微延迟，让浏览器有时间处理其他任务和垃圾回收
            // 单文件时跳过延迟，提升响应速度
            if (batchStart + BATCH_SIZE < files.length) {
                const delay = files.length === 1 ? 0 : BATCH_DELAY;
                await new Promise(resolve => setTimeout(resolve, delay));
            }
        }

        // 与 addNode 同纪律：全部落库后拆掉可能残留的交互挡板
        // （WebView 拖入文件期间 mouseup/pointerup 可能被吞，留下 canvas-interacting /
        //   canvas-pan-pending / canvas-node-dragging 等 class → 节点全部点不中）
        // 【防误杀】上传批次可能耗时数秒，期间用户可能已开始新的拖拽/平移；
        // 若当前已有真实画布手势（isCanvasViewInteracting），跳过强杀，让手势自然收尾
        //（拖入残留挡板已在批次开头 forceEnd 清过；新手势自身的收尾会清理自己的状态）。
        const { isCanvasViewInteracting } = await import('../utils/canvasDragState');
        if (!isCanvasViewInteracting()) {
            if (onForceEndInteraction) {
                onForceEndInteraction();
            } else {
                const { resetCanvasInteracting } = await import('../utils/canvasDragState');
                resetCanvasInteracting({ force: true });
            }
        }
    }, [mousePosRef, canvasRef, viewRef, setNodes, generateId, onForceEndInteraction]);

    return {
        handleFileDrop,
    };
};

/**
 * 处理单个文件
 */
async function processFile(
    file: File,
    index: number,
    dropX: number,
    dropY: number,
    setNodes: React.Dispatch<React.SetStateAction<CanvasNode[]>>,
    generateId: () => string
): Promise<string> {
    if (notifyInvalidCanvasUpload(file)) {
        return '';
    }
    const fileName = file.name;
    const fileSize = file.size;
    
    // 每个文件偏移一点位置，避免重叠
    const offsetX = (index % 5) * 20; // 每5个文件换行
    const offsetY = Math.floor(index / 5) * 20;
    
    // 判断文件类型（视频/音频拖入画布时创建 input-image 节点并显示对应媒体；图片则按原逻辑）
    // 注意：先判 video/audio，避免空 MIME 时误入图片分支；Windows/WebView2 常出现 file.type === ''
    const detected = detectUploadFileMediaType(file);
    const isVideo = detected === 'video';
    const isAudio = detected === 'audio';
    if (isVideo) {
        return processVideoFile(file, fileName, fileSize, dropX + offsetX, dropY + offsetY, setNodes, generateId);
    } else if (isAudio) {
        return processAudioFile(file, fileName, fileSize, dropX + offsetX, dropY + offsetY, setNodes, generateId);
    }
    return processImageFile(file, fileName, fileSize, dropX + offsetX, dropY + offsetY, setNodes, generateId);
}

/** 供文件夹触发器复用与拖放完全一致的媒体导入链路，并返回确定的节点 ID。 */
export function importCanvasMediaFile(input: {
    file: File;
    index?: number;
    x: number;
    y: number;
    setNodes: React.Dispatch<React.SetStateAction<CanvasNode[]>>;
    generateId: () => string;
}): Promise<string> {
    return processFile(
        input.file,
        input.index || 0,
        input.x,
        input.y,
        input.setNodes,
        input.generateId,
    );
}

/** 超过此大小的图片走 Rust 压缩并存入 contentStore，目标约 1MB（减轻 JS 堆、避免画板显示异常） */
const RUST_BATCH_IMAGE_THRESHOLD = 400 * 1024; // 400KB 以上即压缩

function isTauriRuntime(): boolean {
    return typeof window !== 'undefined' && '__TAURI__' in window;
}

/**
 * Tauri 从资源管理器拖入的 File 常带 `path`；用 convertFileSrc 让 WebView 按 URL 拉流显示，
 * 避免 `createObjectURL(File)` 在 WebView2 下把整文件搬进 renderer 导致明显卡顿（浏览器拖入无此差异）。
 */
async function resolveTauriDesktopFileDisplayUrl(file: File, localFilePath?: string): Promise<string> {
    if (isTauriRuntime() && localFilePath) {
        try {
            const { convertFileSrc } = await import('@tauri-apps/api/core');
            return convertFileSrc(localFilePath);
        } catch (e) {
            console.warn('[FileDropHandler] convertFileSrc failed, fallback to blob URL:', e);
        }
    }
    return URL.createObjectURL(file);
}

/**
 * Tauri(WebView2) 下拖入后立刻 await 写磁盘 + 指纹会与首帧解码抢主线程，体感「卡一下」。
 * 浏览器无此路径或较轻，故仅 Tauri 推迟到空闲再持久化；首帧仍仅用 blob URL 显示。
 */
const pendingImports = new Set<Promise<void>>();
export async function finishWorkbenchImports(): Promise<void> {
    while (pendingImports.size) await Promise.all(pendingImports);
}
function scheduleAssetPersistAfterDrop(run: () => Promise<void>): void {
    const job = run();
    pendingImports.add(job);
    void job.then(() => pendingImports.delete(job), () => pendingImports.delete(job));
}

/** 拖入即时预览：≤512 边 JPEG，大图走 Worker，避免原图 File 钉进 <img>。 */

/** 获取图片尺寸（供标签栏与节点尺寸计算）
 * 【性能】优先用 createImageBitmap(异步、尽量离主线程解码)取宽高，避免大图/4K
 * 用 <img> 全尺寸解析+栅格化卡死主线程（prod 本地模式下拖大图卡死的场景）。
 * fetch 或 createImageBitmap 不可用时回退原 <img> 路径，保证不改变原有行为。 */
function getImageDimensions(
    url: string
): Promise<{ imageSize: string; width: number; height: number } | null> {
    return new Promise((resolve) => {
        let settled = false;
        const done = (r: { imageSize: string; width: number; height: number } | null) => {
            if (settled) return;
            settled = true;
            resolve(r);
        };
        const timeout = setTimeout(() => done(null), 5000);

        const fallbackToImage = () => {
            const img = new Image();
            img.onload = () => {
                clearTimeout(timeout);
                const w = img.naturalWidth;
                const h = img.naturalHeight;
                done({ imageSize: `${w}×${h}`, width: w, height: h });
            };
            img.onerror = () => {
                clearTimeout(timeout);
                done(null);
            };
            img.src = url;
        };

        void (async () => {
            try {
                if (typeof createImageBitmap !== 'function') {
                    fallbackToImage();
                    return;
                }
                const res = await fetch(url);
                const blob = await res.blob();
                if (!blob || blob.size === 0) {
                    fallbackToImage();
                    return;
                }
                const bitmap = await createImageBitmap(blob);
                clearTimeout(timeout);
                const w = bitmap.width;
                const h = bitmap.height;
                bitmap.close();
                done({ imageSize: `${w}×${h}`, width: w, height: h });
            } catch {
                fallbackToImage();
            }
        })();
    });
}

/** @deprecated 使用 getImageDimensions */
function getImageDimensionsAsString(url: string): Promise<string | null> {
    return getImageDimensions(url).then((r) => r?.imageSize ?? null);
}

/** 全局 OSS URL-only：不上传本地 blob / assetStore / content_ref */
async function processMediaFileGlobalOssUrlOnly(
    file: File,
    fileName: string,
    fileSize: number,
    x: number,
    y: number,
    setNodes: React.Dispatch<React.SetStateAction<CanvasNode[]>>,
    generateId: () => string
): Promise<string> {
    const nodeId = generateId();
    const nodeName = extractNodeNameFromFileName(fileName);
    const detectedMedia = detectUploadFileMediaType(file);
    const isImageFile = detectedMedia === 'image';
    const isVideoFile = detectedMedia === 'video';
    const dropPreviewAssetId = `drop_preview_${nodeId}`;
    const placeholder: CanvasNode = {
        id: nodeId,
        type: 'input-image',
        x,
        y,
        width: 250,
        height: isVideoFile ? 160 : 250,
        content: '',
        prompt: fileName,
        nodeName,
        settings: {
            mediaType: detectedMedia,
            disableThumbnailCreationOnImport: true,
            _originalSize: fileSize,
            _useCanvasPreviewDisplay: isImageFile || isVideoFile,
            _dropPreviewPending: isImageFile || isVideoFile,
            ...(isVideoFile ? { videoFileName: fileName } : {}),
            [OSS_UPLOADING_SETTING_KEY]: true,
        },
    };
    setNodes((prev) => [...prev, placeholder]);

    // 上传与本地预览并行：图出缩略图，视频抽首帧封面，不跟 OSS 回传绑死
    const previewPromise = isImageFile
        ? createInstantCanvasPreviewUrl(file, dropPreviewAssetId).then((url) =>
              url ? { url, width: 0, height: 0, asPoster: false } : null,
          )
        : isVideoFile
          ? createInstantVideoPosterPreview(file, dropPreviewAssetId).then((poster) =>
                poster ? { ...poster, asPoster: true } : null,
            )
          : Promise.resolve(null);
    void previewPromise.then((preview) => {
        if (!preview?.url) return;
        setNodes((prev) =>
            prev.map((n) => {
                if (n.id !== nodeId) return n;
                const hasRemote =
                    typeof n.content === 'string' &&
                    (/^https?:\/\//i.test(n.content) || n.content.length > 0) &&
                    !n.content.startsWith('blob:');
                if (hasRemote && !(n.settings as Record<string, unknown>)?._dropPreviewPending) {
                    scheduleReleaseInstantCanvasPreviewUrl(preview.url);
                    return n;
                }
                const size =
                    preview.asPoster && preview.width > 0 && preview.height > 0
                        ? calcInputImageNodeDisplaySize(preview.width, preview.height)
                        : null;
                return {
                    ...n,
                    ...(preview.asPoster
                        ? { videoPosterUrl: preview.url }
                        : { content: n.content || preview.url }),
                    ...(size ? { width: size.width, height: size.height } : {}),
                    settings: {
                        ...n.settings,
                        _canvasDisplayPreviewUrl: preview.url,
                        _useCanvasPreviewDisplay: true,
                        _dropPreviewPending: false,
                        ...(preview.asPoster
                            ? {
                                  videoPosterUrl: preview.url,
                                  ...(preview.width > 0 && preview.height > 0
                                      ? { imageSize: `${preview.width}×${preview.height}` }
                                      : {}),
                              }
                            : {}),
                    },
                };
            })
        );
    });

    try {
        const result = await uploadGlobalMaterialFile(file);
        const preview = await previewPromise.catch(() => null);
        const previewUrl = preview?.url || '';

        applyUrlOnlyPatchToNode(
            nodeId,
            setNodes,
            buildUrlOnlyNodePatch(result, {
                _originalSize: fileSize,
                videoFileName: result.mediaType === 'video' ? fileName : undefined,
                musicTitle: result.mediaType === 'audio' ? nodeName : undefined,
                _dropPreviewPending: false,
                ...(previewUrl
                    ? {
                          _canvasDisplayPreviewUrl: previewUrl,
                          _useCanvasPreviewDisplay: true,
                          ...(preview?.asPoster ? { videoPosterUrl: previewUrl } : {}),
                      }
                    : { _canvasDisplayPreviewUrl: undefined }),
            })
        );
        // 下面还要按真实像素改同一节点的尺寸：先写回 URL patch，保持原有先后顺序
        flushPendingUrlOnlyPatches();

        if (result.mediaType === 'image') {
            try {
                const bmp = await createImageBitmap(file);
                const iw = bmp.width;
                const ih = bmp.height;
                bmp.close();
                const size = calcInputImageNodeDisplaySize(iw, ih);
                setNodes((prev) =>
                    prev.map((n) =>
                        n.id === nodeId
                            ? {
                                  ...n,
                                  width: size.width,
                                  height: size.height,
                                  settings: {
                                      ...n.settings,
                                      imageSize: `${iw}×${ih}`,
                                  },
                              }
                            : n
                    )
                );
            } catch {
                /* ignore */
            }
        } else if (result.mediaType === 'video') {
            const iw = result.imageWidth;
            const ih = result.imageHeight;
            if (
                typeof iw === 'number' &&
                typeof ih === 'number' &&
                iw > 0 &&
                ih > 0 &&
                Number.isFinite(iw) &&
                Number.isFinite(ih)
            ) {
                const size = calcInputImageNodeDisplaySize(iw, ih);
                setNodes((prev) =>
                    prev.map((n) =>
                        n.id === nodeId
                            ? {
                                  ...n,
                                  width: size.width,
                                  height: size.height,
                                  settings: {
                                      ...n.settings,
                                      imageSize: `${Math.round(iw)}×${Math.round(ih)}`,
                                  },
                              }
                            : n
                    )
                );
            }
        } else if (result.mediaType === 'audio') {
            setNodes((prev) =>
                prev.map((n) =>
                    n.id === nodeId
                        ? {
                              ...n,
                              width: INPUT_IMAGE_AUDIO_STRIP_SIZE.width,
                              height: INPUT_IMAGE_AUDIO_STRIP_SIZE.height,
                          }
                        : n
                )
            );
        }
    } catch (e) {
        console.warn('[FileDropHandler] 全局 OSS URL-only 上传失败:', e);
        setNodes((prev) => prev.filter((n) => n.id !== nodeId));
        throw e;
    }
    return nodeId;
}

/**
 * 处理图片文件
 * media-preview：先占位 → createImageBitmap(resize) 出 ≤512 预览上屏 →
 * 原图只挂 _blobUrl / content（展示层由 InputImageNode 在 _useCanvasPreviewDisplay 下拒绝绑原图）。
 */
async function processImageFile(
    file: File,
    fileName: string,
    fileSize: number,
    x: number,
    y: number,
    setNodes: React.Dispatch<React.SetStateAction<CanvasNode[]>>,
    generateId: () => string
): Promise<string> {
    if (isGlobalOssUploadEnabled()) {
        return processMediaFileGlobalOssUrlOnly(file, fileName, fileSize, x, y, setNodes, generateId);
    }

    const nodeId = generateId();
    const nodeName = extractNodeNameFromFileName(fileName);
    const isLargeImage = fileSize > RUST_BATCH_IMAGE_THRESHOLD;
    const localFilePath = typeof (file as any).path === 'string' && (file as any).path ? (file as any).path as string : undefined;
    const persistLocalAssetId = `local_${nodeId}`;

    // ① 同帧占位：松手即见节点，不把原图绑进 content
    const shellNode: CanvasNode = {
        id: nodeId,
        type: 'input-image',
        x,
        y,
        width: 250,
        height: 250,
        content: '',
        prompt: fileName,
        nodeName: nodeName,
        _contentAssetId: persistLocalAssetId,
        ...(localFilePath ? { _localFilePath: localFilePath } : {}),
        settings: {
            mediaType: 'image',
            disableThumbnailCreationOnImport: true,
            _originalSize: fileSize,
            _isLargeFile: isLargeImage,
            _localCacheAssetId: persistLocalAssetId,
            _assetId: persistLocalAssetId,
            _useCanvasPreviewDisplay: true,
            _dropPreviewPending: true,
        },
    };
    setNodes((prev) => [...prev, shellNode]);

    // ② 预览与原图路径并行；预览先好立刻上屏（不等 convertFileSrc / blob）
    const previewPromise = createInstantCanvasPreviewUrl(file, persistLocalAssetId);
    const originalPromise = resolveTauriDesktopFileDisplayUrl(file, localFilePath);
    void previewPromise.then((previewUrl) => {
        if (!previewUrl) return;
        setNodes((prev) =>
            prev.map((n) =>
                n.id === nodeId
                    ? {
                          ...n,
                          settings: {
                              ...n.settings,
                              _canvasDisplayPreviewUrl: previewUrl,
                              _useCanvasPreviewDisplay: true,
                              _dropPreviewPending: false,
                          },
                      }
                    : n
            )
        );
    });

    const [previewUrl, content] = await Promise.all([previewPromise, originalPromise]);
    const blobUrlForSettings = content.startsWith('blob:') ? content : undefined;

    setNodes((prev) =>
        prev.map((n) =>
            n.id === nodeId
                ? {
                      ...n,
                      // content 仍挂原图路径供工具/落盘；展示层靠 _canvasDisplayPreviewUrl
                      content,
                      settings: {
                          ...n.settings,
                          _dropPreviewPending: false,
                          _useCanvasPreviewDisplay: true,
                          ...(previewUrl
                              ? { _canvasDisplayPreviewUrl: previewUrl }
                              : {}),
                          ...(blobUrlForSettings ? { _blobUrl: blobUrlForSettings } : {}),
                      },
                  }
                : n
        )
    );

    // ③ 原图尺寸 idle 补齐（禁止用 preview 像素写 imageSize）
    const applyDimsWhenReady = () => {
        void (async () => {
            try {
                const dims = await getImageDimensions(content);
                if (!dims) return;
                const size = calcInputImageNodeDisplaySize(dims.width, dims.height);
                setNodes((prev) =>
                    prev.map((n) =>
                        n.id === nodeId
                            ? {
                                  ...n,
                                  width: size.width,
                                  height: size.height,
                                  settings: {
                                      ...n.settings,
                                      imageSize: dims.imageSize,
                                  },
                              }
                            : n
                    )
                );
            } catch {
                /* ignore */
            }
        })();
    };
    if (typeof requestIdleCallback !== 'undefined') {
        requestIdleCallback(() => applyDimsWhenReady(), { timeout: 1200 });
    } else {
        setTimeout(applyDimsWhenReady, 0);
    }

    // 【资源缓存】/assets：Tauri 有本地缓存目录时落盘 + convertFileSrc
    // 禁止仅 IDB→blob:http://localhost 作双击主路径。dev 仍 silent 以免二次落盘监听卡顿。
    scheduleAssetPersistAfterDrop(() => {
        return (async () => {
            try {
                await assetStore.init();
                let writeToDisk = true;
                if (isTauriRuntime()) {
                    try {
                        const { localCacheManager } = await import('../hooks/useCacheDirectory');
                        await localCacheManager.ensureRestored();
                        writeToDisk = Boolean(
                            localCacheManager.isAvailable() &&
                                localCacheManager.getDirectoryPathTauri()?.trim()
                        );
                    } catch {
                        writeToDisk = true;
                    }
                }
                // dev 与打包后一致：缓存目录不可用时才只写 IndexedDB
                const persistOpts = isTauriRuntime() && !writeToDisk
                    ? ({ idbOnly: true, silent: true } as const)
                    : undefined;
                const ok = await assetStore.saveBlobAsset(
                    persistLocalAssetId,
                    file,
                    `file://canvas-import/${encodeURIComponent(fileName)}`,
                    'local',
                    persistOpts
                );
                if (ok) {
                    try {
                        const { persistHistoryListThumbnailLocal } = await import(
                            '../utils/globalOssMaterial'
                        );
                        await persistHistoryListThumbnailLocal(persistLocalAssetId, file, {
                            forceReplace: true,
                        });
                    } catch {
                        /* 非致命 */
                    }

                    let durableContent: string | undefined;
                    if (writeToDisk) {
                        try {
                            const { localCacheManager } = await import('../hooks/useCacheDirectory');
                            const convertSrc =
                                await localCacheManager.getConvertFileSrcForAsset(persistLocalAssetId);
                            if (convertSrc) durableContent = convertSrc;
                        } catch {
                            /* keep blob content until disk ready */
                        }
                    }

                    setNodes((prev) =>
                        prev.map((n) => {
                            if (n.id !== nodeId) return n;
                            const nextContent = durableContent || n.content;
                            const nextSettings = patchInputImageAssetSettings(
                                n.settings,
                                persistLocalAssetId,
                                nextContent,
                            ) as Record<string, unknown>;
                            // 已升为 asset.localhost 时清掉会话 blob，避免双击/重开仍挂 Vite blob
                            if (durableContent) {
                                delete nextSettings._blobUrl;
                            }
                            return {
                                ...n,
                                content: nextContent,
                                _contentAssetId: persistLocalAssetId,
                                settings: nextSettings,
                            };
                        })
                    );
                }
            } catch (e) {
                console.warn('[FileDropHandler] local cache for dropped file failed:', e);
            }
        })();
    });

    // 正式包不要再把原图 FileReader 成 data URL 写进 contentStore。
    // 那条路径会覆盖上面的 preview / convertFileSrc，useLazyContent 二次解码 4K 原图，
    // 正是「tauri dev 流畅、tauri:build:prod 本地模式卡顿」的主因。
    // Agent 引用 / 自由裁切走 _contentAssetId + assetStore / 磁盘 preview。
    return nodeId;
}

/**
 * 视频文件拖入画布：创建 input-image 节点并直接使用视频素材（Blob URL），
 * 本地缓存下立刻 JS 抽约 1s 封面写入 videoPosterUrl。
 */
async function processVideoFile(
    file: File,
    fileName: string,
    fileSize: number,
    x: number,
    y: number,
    setNodes: React.Dispatch<React.SetStateAction<CanvasNode[]>>,
    generateId: () => string
): Promise<string> {
    if (isGlobalOssUploadEnabled()) {
        return processMediaFileGlobalOssUrlOnly(file, fileName, fileSize, x, y, setNodes, generateId);
    }

    const nodeName = extractNodeNameFromFileName(fileName);
    const nodeId = generateId();
    const localFilePath = typeof (file as any).path === 'string' && (file as any).path ? (file as any).path as string : undefined;
    const persistLocalAssetId = `local_${nodeId}`;
    const videoUrl = await resolveTauriDesktopFileDisplayUrl(file, localFilePath);
    const blobUrlForSettings = videoUrl.startsWith('blob:') ? videoUrl : undefined;

    const newNode: CanvasNode = {
        id: nodeId,
        type: 'input-image',
        x,
        y,
        width: 250,
        height: 250,
        content: videoUrl,
        prompt: fileName,
        nodeName: nodeName,
        _contentAssetId: persistLocalAssetId,
        ...(localFilePath ? { _localFilePath: localFilePath } : {}),
        settings: {
            mediaType: 'video',
            _originalSize: fileSize,
            videoFileName: fileName,
            _localCacheAssetId: persistLocalAssetId,
            _assetId: persistLocalAssetId,
            _dropPreviewPending: true,
            ...(blobUrlForSettings ? { _blobUrl: blobUrlForSettings } : {}),
        },
    };

    setNodes(prev => [...prev, newNode]);

    // Tauri 桌面拖入：playback 用 convertFileSrc(asset.localhost)，canvas 无法 toDataURL；
    // File 已在拖入事件中，用短寿命 blob: 抽约 1s 帧作封面（勿对 asset 协议抽帧）。
    let capturedPosterDataUrl: string | undefined;
    void (async () => {
        let posterCaptureUrl = videoUrl;
        let revokePosterCapture = false;
        try {
            const { captureVideoPosterFrame, captureVideoPosterFromLocalAssetFile } = await import(
                '../utils/image'
            );
            const isAssetProtocol =
                /^https?:\/\/asset\.(localhost|tauri\.localhost)\b/i.test(videoUrl) ||
                videoUrl.startsWith('asset:');
            if (isAssetProtocol) {
                posterCaptureUrl = URL.createObjectURL(file);
                revokePosterCapture = true;
            }

            let frame: Awaited<ReturnType<typeof captureVideoPosterFrame>> | null = null;
            try {
                frame = await captureVideoPosterFrame(posterCaptureUrl);
            } catch (firstErr) {
                if (localFilePath) {
                    frame = await captureVideoPosterFromLocalAssetFile(localFilePath);
                }
                if (!frame?.dataUrl) throw firstErr;
            }

            if (!frame?.dataUrl) {
                setNodes((prev) =>
                    prev.map((n) =>
                        n.id === nodeId
                            ? {
                                  ...n,
                                  settings: {
                                      ...n.settings,
                                      _dropPreviewPending: false,
                                  },
                              }
                            : n
                    )
                );
                return;
            }
            capturedPosterDataUrl = frame.dataUrl;
            let posterUrl = frame.dataUrl;
            try {
                const blob = await (await fetch(frame.dataUrl)).blob();
                if (blob.size > 0) {
                    posterUrl = URL.createObjectURL(blob);
                    registerDisplayUrlAssetId(posterUrl, persistLocalAssetId);
                }
            } catch {
                /* dataUrl 也可作 poster */
            }
            const size = calcInputImageNodeDisplaySize(frame.width, frame.height);
            setNodes((prev) =>
                prev.map((n) =>
                    n.id === nodeId
                        ? {
                              ...n,
                              videoPosterUrl: posterUrl,
                              width: size.width,
                              height: size.height,
                              settings: {
                                  ...n.settings,
                                  videoPosterUrl: posterUrl,
                                  _canvasDisplayPreviewUrl: posterUrl,
                                  imageSize: `${frame.width}×${frame.height}`,
                                  _dropPreviewPending: false,
                              },
                          }
                        : n
                )
            );
        } catch (e) {
            console.warn('[FileDropHandler] video poster capture failed:', e);
            setNodes((prev) =>
                prev.map((n) =>
                    n.id === nodeId
                        ? {
                              ...n,
                              settings: {
                                  ...n.settings,
                                  _dropPreviewPending: false,
                              },
                          }
                        : n
                )
            );
        } finally {
            if (revokePosterCapture) {
                try {
                    URL.revokeObjectURL(posterCaptureUrl);
                } catch {
                    /* ignore */
                }
            }
        }
    })();

    // dev 与打包后一致：不再在 tauri dev 下强制 idbOnly
    const videoPersistOpts = undefined;
    scheduleAssetPersistAfterDrop(() => {
        return (async () => {
            try {
                await assetStore.init();
                const ok = await assetStore.saveBlobAsset(
                    persistLocalAssetId,
                    file,
                    `file://canvas-import/${encodeURIComponent(fileName)}`,
                    'local',
                    videoPersistOpts
                );
                if (ok) {
                    setNodes((prev) =>
                        prev.map((n) =>
                            n.id === nodeId
                                ? {
                                      ...n,
                                      _contentAssetId: persistLocalAssetId,
                                      settings: mergeInputImageLocalCacheAssetSettings(n.settings, persistLocalAssetId),
                                  }
                                : n
                        )
                    );
                    // 落盘封面：优先复用拖入时 JS 抽帧（不依赖 ffmpeg；避免 asset.localhost 抽帧失败）
                    try {
                        let posterBlob: Blob | null = null;
                        if (capturedPosterDataUrl) {
                            try {
                                const b = await (await fetch(capturedPosterDataUrl)).blob();
                                if (b.size > 0) posterBlob = b;
                            } catch {
                                /* ignore */
                            }
                        }
                        if (!posterBlob?.size) {
                            const { captureVideoPosterFrame } = await import('../utils/image');
                            const captureUrl = URL.createObjectURL(file);
                            try {
                                const frame = await captureVideoPosterFrame(captureUrl);
                                if (frame?.dataUrl) {
                                    capturedPosterDataUrl = frame.dataUrl;
                                    const b = await (await fetch(frame.dataUrl)).blob();
                                    if (b.size > 0) posterBlob = b;
                                }
                            } finally {
                                try {
                                    URL.revokeObjectURL(captureUrl);
                                } catch {
                                    /* ignore */
                                }
                            }
                        }
                        if (posterBlob?.size) {
                            const { persistHistoryListThumbnailLocal } = await import(
                                '../utils/globalOssMaterial'
                            );
                            await persistHistoryListThumbnailLocal(persistLocalAssetId, posterBlob, {
                                forceReplace: true,
                            });
                        } else {
                            const { ensureHistoryVideoPreviewThumbnailForAssetId } = await import(
                                '../utils/historyOssBackup'
                            );
                            await ensureHistoryVideoPreviewThumbnailForAssetId(persistLocalAssetId);
                        }
                        const { readLocalPreviewThumbnailAsUrl } = await import(
                            '../utils/historyLocalAssetResolve'
                        );
                        const diskPoster = await readLocalPreviewThumbnailAsUrl(persistLocalAssetId);
                        if (diskPoster) {
                            setNodes((prev) =>
                                prev.map((n) =>
                                    n.id === nodeId
                                        ? {
                                              ...n,
                                              videoPosterUrl: diskPoster,
                                              settings: {
                                                  ...n.settings,
                                                  videoPosterUrl: diskPoster,
                                                  _canvasDisplayPreviewUrl: diskPoster,
                                              },
                                          }
                                        : n
                                )
                            );
                        } else if (capturedPosterDataUrl && !diskPoster) {
                            // 盘上 preview 未就绪时仍保证节点有封面
                            setNodes((prev) =>
                                prev.map((n) => {
                                    if (n.id !== nodeId) return n;
                                    const existing = String(
                                        n.videoPosterUrl ||
                                            (n.settings as Record<string, unknown> | undefined)
                                                ?.videoPosterUrl ||
                                            ''
                                    ).trim();
                                    if (existing) return n;
                                    return {
                                        ...n,
                                        videoPosterUrl: capturedPosterDataUrl,
                                        settings: {
                                            ...n.settings,
                                            videoPosterUrl: capturedPosterDataUrl,
                                            _canvasDisplayPreviewUrl: capturedPosterDataUrl,
                                            _dropPreviewPending: false,
                                        },
                                    };
                                })
                            );
                        }
                    } catch (e) {
                        console.warn('[FileDropHandler] video disk poster persist failed:', e);
                    }
                }
            } catch (e) {
                console.warn('[FileDropHandler] local cache for dropped video failed:', e);
            }
        })();
    });
    return nodeId;
}

/**
 * 音频文件拖入画布：创建 input-image 节点，mediaType 为 audio，内嵌播放器展示。
 */
async function processAudioFile(
    file: File,
    fileName: string,
    fileSize: number,
    x: number,
    y: number,
    setNodes: React.Dispatch<React.SetStateAction<CanvasNode[]>>,
    generateId: () => string
): Promise<string> {
    if (isGlobalOssUploadEnabled()) {
        return processMediaFileGlobalOssUrlOnly(file, fileName, fileSize, x, y, setNodes, generateId);
    }

    const nodeName = extractNodeNameFromFileName(fileName);
    const nodeId = generateId();
    const localFilePath = typeof (file as any).path === 'string' && (file as any).path ? (file as any).path as string : undefined;
    const audioUrl = await resolveTauriDesktopFileDisplayUrl(file, localFilePath);
    const blobUrlForSettings = audioUrl.startsWith('blob:') ? audioUrl : undefined;

    const persistLocalAssetId = `local_${nodeId}`;
    const newNode: CanvasNode = {
        id: nodeId,
        type: 'input-image',
        x,
        y,
        width: INPUT_IMAGE_AUDIO_STRIP_SIZE.width,
        height: INPUT_IMAGE_AUDIO_STRIP_SIZE.height,
        content: audioUrl,
        _contentAssetId: persistLocalAssetId,
        prompt: fileName,
        nodeName: nodeName,
        ...(localFilePath ? { _localFilePath: localFilePath } : {}),
        settings: {
            mediaType: 'audio',
            _localCacheAssetId: persistLocalAssetId,
            _assetId: persistLocalAssetId,
            musicTitle: nodeName,
            _originalSize: fileSize,
            ...(blobUrlForSettings ? { _blobUrl: blobUrlForSettings } : {}),
        },
    };

    setNodes((prev) => [...prev, newNode]);

    // dev 与打包后一致：不再在 tauri dev 下强制 idbOnly
    const audioPersistOpts = undefined;
    scheduleAssetPersistAfterDrop(() => {
        return (async () => {
            try {
                await assetStore.init();
                const ok = await assetStore.saveBlobAsset(
                    persistLocalAssetId,
                    file,
                    `file://canvas-import/${encodeURIComponent(fileName)}`,
                    'local',
                    audioPersistOpts
                );
                if (ok) {
                    setNodes((prev) =>
                        prev.map((n) =>
                            n.id === nodeId
                                ? {
                                      ...n,
                                      _contentAssetId: persistLocalAssetId,
                                      settings: mergeInputImageLocalCacheAssetSettings(n.settings, persistLocalAssetId),
                                  }
                                : n
                        )
                    );
                }
            } catch (e) {
                console.warn('[FileDropHandler] local cache for dropped audio failed:', e);
            }
        })();
    });
    return nodeId;
}
