import { workbenchMediaKind } from './workbenchFs';
/**
 * qiaodomayi ImageRender 轻壳揭开：生成中 blur(14px) scale(1.1)；
 * 回传后旧图垫底，idle → priming → revealing。
 * 仅生成中的会话按 nodeId 续接；已完成节点切壳/重入视口时直接显示成片。
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { acceptCanvasLightShellDisplayUrl } from './canvasDisplayLoadPolicy';
import { getRememberedCanvasNodeMediaSrc } from './canvasNodeMediaMemory';
import { getLatestCanvasView } from './canvasDragState';
import { isCanvasProjectBootActive } from './canvasProjectBoot';
import {
    isDenseMediaOverviewActive,
    shouldUseDenseMediaMicroThumb,
} from './denseMediaOverview';
import { isLikelyVideoDisplayUrl } from './globalOssMaterial';
import { isOssThumbLodTinyZoom, stripOssImageProcessParams } from './ossThumbLodUrl';
import {
    acquireCanvasImageDecodeSlot,
    CANVAS_IMAGE_DECODE_CONCURRENCY,
} from './canvasImageDecodeGate';

export const CANVAS_MEDIA_REVEAL_MS = 2000;
export const CANVAS_MEDIA_REVEAL_SETTLE_MS = CANVAS_MEDIA_REVEAL_MS + 100;
export const CANVAS_MEDIA_GENERATE_BLUR_MS = 1600;
export const CANVAS_MEDIA_REVEAL_EASING = 'cubic-bezier(0.16, 1, 0.3, 1)';
export const CANVAS_MEDIA_PROMOTE_MS = 50;
/** qiaodomayi 切片 17：遮罩进场 1600 / 退场 1400 / 最多再撑 12s */
export const QIAODOUMAYI_OVERLAY_IN_MS = 1600;
export const QIAODOUMAYI_OVERLAY_OUT_MS = 1400;
export const QIAODOUMAYI_OVERLAY_HOLD_MS = 12000;

export type CanvasMediaRevealPhase = 'idle' | 'priming' | 'revealing';

export function canvasMediaSrcIdentity(url: string | undefined | null): string {
    let u = String(url || '').trim();
    if (workbenchMediaKind(u)) return u.slice(u.indexOf('/workbench/fs?'));
    if (!u) return '';
    try {
        u = decodeURI(u);
    } catch {
        /* keep raw */
    }
    u = stripOssImageProcessParams(u) || u;
    const hash = u.indexOf('#');
    if (hash >= 0) u = u.slice(0, hash);
    const q = u.indexOf('?');
    const path = q >= 0 ? u.slice(0, q) : u;
    return path.replace(/\/images\//i, '/thumbnails/').toLowerCase();
}

/** 本趟生成是否已写入与开跑时不同的成片（LOD / thumbnails 变体不算新结果） */
export function hasCanvasGenerationResultArrived(
    startSrc: string | undefined | null,
    currentSrc: string | undefined | null,
): boolean {
    const current = String(currentSrc || '').trim();
    if (!current) return false;
    const start = String(startSrc || '').trim();
    if (!start) return true;
    return current !== start && !isSameCanvasMediaSrc(current, start);
}

export function isSameCanvasMediaSrc(
    a: string | undefined | null,
    b: string | undefined | null,
): boolean {
    const left = String(a || '').trim();
    const right = String(b || '').trim();
    if (!left || !right) return false;
    if (left === right) return true;
    const idA = canvasMediaSrcIdentity(left);
    const idB = canvasMediaSrcIdentity(right);
    return Boolean(idA && idB && idA === idB);
}

/** 任务遮罩底图优先轻壳缩略图，避免生成中再解码原图。视频节点只用封面，绝不拿 mp4 当装饰底。 */
export function pickCanvasGenerationOverlaySrc(node: {
    id?: string;
    content?: string;
    thumbnailUrl?: string;
    videoPosterUrl?: string;
    settings?: Record<string, unknown>;
}): string | undefined {
    const remembered = node.id ? getRememberedCanvasNodeMediaSrc(node.id) : '';
    const settings = (node.settings || {}) as Record<string, unknown>;
    const candidates = [
        remembered,
        typeof node.videoPosterUrl === 'string' ? node.videoPosterUrl : '',
        settings.videoPosterUrl,
        typeof node.thumbnailUrl === 'string' ? node.thumbnailUrl : '',
        settings._canvasDisplayPreviewUrl,
        settings._ossThumbnailUrl,
        settings.generatedImageUrl,
        typeof node.content === 'string' ? node.content : '',
    ];
    for (const raw of candidates) {
        const url = acceptCanvasLightShellDisplayUrl(String(raw || '').trim());
        if (!url || isLikelyVideoDisplayUrl(url)) continue;
        return url;
    }
    return undefined;
}

export function getCanvasMediaRevealStyle(args: {
    phase: CanvasMediaRevealPhase;
    replacing: boolean;
    generatingShell: boolean;
    hidden?: boolean;
}): { opacity: number; filter: string; transform: string; transition: string } {
    const { phase, replacing, generatingShell, hidden } = args;
    if (phase === 'revealing') {
        return {
            opacity: 1,
            filter: 'blur(0px)',
            transform: 'scale(1)',
            transition: `opacity 0.7s ${CANVAS_MEDIA_REVEAL_EASING}, filter ${CANVAS_MEDIA_REVEAL_MS}ms ${CANVAS_MEDIA_REVEAL_EASING}, transform ${CANVAS_MEDIA_REVEAL_MS}ms ${CANVAS_MEDIA_REVEAL_EASING}`,
        };
    }
    if (replacing) {
        return {
            opacity: 0,
            filter: 'blur(36px)',
            transform: 'scale(1.06)',
            transition: 'none',
        };
    }
    if (generatingShell) {
        return {
            opacity: 1,
            filter: 'blur(14px)',
            transform: 'scale(1.1)',
            transition: `filter ${CANVAS_MEDIA_GENERATE_BLUR_MS}ms ${CANVAS_MEDIA_REVEAL_EASING}, transform ${CANVAS_MEDIA_GENERATE_BLUR_MS}ms ${CANVAS_MEDIA_REVEAL_EASING}`,
        };
    }
    return {
        opacity: hidden ? 0 : 1,
        filter: 'blur(0px)',
        transform: 'scale(1)',
        transition: `opacity 150ms ${CANVAS_MEDIA_REVEAL_EASING}`,
    };
}

type RevealSession = {
    shownOnce: boolean;
    primed: boolean;
    baseline: string;
    lastDisplay: string;
    phase: CanvasMediaRevealPhase;
    underlay: string;
    replacing: boolean;
};

const revealSessions = new Map<string, RevealSession>();
const MAX_REVEAL_SESSIONS = 512;

function readSession(nodeId: string | undefined, src: string, generating: boolean): RevealSession {
    const id = String(nodeId || '').trim();
    if (generating && id && revealSessions.has(id)) {
        return revealSessions.get(id) as RevealSession;
    }
    return {
        shownOnce: false,
        primed: false,
        baseline: src,
        lastDisplay: src,
        phase: 'idle',
        underlay: '',
        replacing: false,
    };
}

function writeSession(nodeId: string | undefined, session: RevealSession): void {
    const id = String(nodeId || '').trim();
    if (!id) return;
    // 空闲非生成态不再长期滞留内存；活跃态按 LRU 上限淘汰防长会话膨胀。
    if (!session.shownOnce && !session.replacing && session.phase === 'idle') {
        revealSessions.delete(id);
        return;
    }
    revealSessions.delete(id);
    revealSessions.set(id, session);
    while (revealSessions.size > MAX_REVEAL_SESSIONS) {
        const oldest = revealSessions.keys().next().value as string | undefined;
        if (!oldest) break;
        revealSessions.delete(oldest);
    }
}

/** 远距 / 微缩略图 / boot / tiny LOD：可跳过双缓冲直接换源，减轻双倍解码。 */
export function shouldSkipCanvasLazyDualBuffer(zoom?: number): boolean {
    if (isCanvasProjectBootActive()) return true;
    const z =
        typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0
            ? zoom
            : getLatestCanvasView().zoom;
    if (isOssThumbLodTinyZoom(z)) return true;
    if (shouldUseDenseMediaMicroThumb(z)) return true;
    if (isDenseMediaOverviewActive(z)) return true;
    return false;
}

/**
 * 换图晋级前等 decode，避免已下载未解码时切出白帧。
 * 经全局限流（默认并发 3，见 CANVAS_IMAGE_DECODE_CONCURRENCY）；超额排队，取消即释放槽位。
 * 无 decode 则立刻继续。
 */
export function runAfterCanvasImageDecoded(
    image: Pick<HTMLImageElement, 'decode'>,
    then: () => void,
): () => void {
    let cancelled = false;
    const slot = acquireCanvasImageDecodeSlot();
    const finish = () => {
        slot.release();
        if (!cancelled) then();
    };
    const startDecode = () => {
        if (cancelled) {
            slot.release();
            return;
        }
        if (typeof image.decode === 'function') {
            void image.decode().then(finish, finish);
        } else {
            finish();
        }
    };
    if (slot.immediate) {
        startDecode();
    } else {
        void slot.ready.then(startDecode, () => {
            slot.release();
            if (!cancelled) then();
        });
    }
    return () => {
        cancelled = true;
        slot.cancel();
    };
}

export { CANVAS_IMAGE_DECODE_CONCURRENCY };

type OverlayStoreListener = () => void;

const overlayActiveByNode = new Map<string, boolean>();
const overlayActiveListeners = new Map<string, Set<OverlayStoreListener>>();
const overlayDismissTickByNode = new Map<string, number>();
const overlayDismissListeners = new Map<string, Set<OverlayStoreListener>>();
const overlayThumbReadyByNode = new Map<string, boolean>();
const overlayThumbReadyListeners = new Map<string, Set<OverlayStoreListener>>();

function subscribeNodeStore(
    bag: Map<string, Set<OverlayStoreListener>>,
    nodeId: string,
    onStoreChange: OverlayStoreListener,
): () => void {
    let listeners = bag.get(nodeId);
    if (!listeners) {
        listeners = new Set();
        bag.set(nodeId, listeners);
    }
    listeners.add(onStoreChange);
    return () => {
        listeners!.delete(onStoreChange);
        if (listeners!.size === 0) bag.delete(nodeId);
    };
}

function publishQiaodoumayiOverlayActive(nodeId: string | undefined, active: boolean): void {
    const id = String(nodeId || '').trim();
    if (!id || overlayActiveByNode.get(id) === active) return;
    overlayActiveByNode.set(id, active);
    overlayActiveListeners.get(id)?.forEach((listener) => listener());
}

function publishQiaodoumayiOverlayThumbReady(nodeId: string | undefined, ready: boolean): void {
    const id = String(nodeId || '').trim();
    if (!id || overlayThumbReadyByNode.get(id) === ready) return;
    overlayThumbReadyByNode.set(id, ready);
    // 勿在节点壳 render 里同步 notify：会触发另一颗 CanvasNodeWrapper setState-in-render
    queueMicrotask(() => {
        overlayThumbReadyListeners.get(id)?.forEach((listener) => listener());
    });
}

/** 新开一趟任务：黑底遮罩重新挂上，等缩略图解码再关。 */
export function beginQiaodoumayiOverlayRun(nodeId?: string): void {
    publishQiaodoumayiOverlayThumbReady(nodeId, false);
}

/** 缩略图解码完成后再关遮罩，避免节点已有图时生产动画还在播。 */
export function requestQiaodoumayiOverlayDismiss(nodeId?: string): void {
    const id = String(nodeId || '').trim();
    if (!id) return;
    publishQiaodoumayiOverlayThumbReady(id, true);
    overlayDismissTickByNode.set(id, (overlayDismissTickByNode.get(id) || 0) + 1);
    overlayDismissListeners.get(id)?.forEach((listener) => listener());
}

export function useQiaodoumayiOverlayThumbReady(nodeId: string | undefined): boolean {
    const id = String(nodeId || '').trim();
    return useSyncExternalStore(
        (onStoreChange) => (id ? subscribeNodeStore(overlayThumbReadyListeners, id, onStoreChange) : () => {}),
        () => (id ? overlayThumbReadyByNode.get(id) === true : false),
        () => false,
    );
}

function useSharedQiaodoumayiOverlayActive(nodeId: string | undefined): boolean {
    const id = String(nodeId || '').trim();
    return useSyncExternalStore(
        (onStoreChange) => (id ? subscribeNodeStore(overlayActiveListeners, id, onStoreChange) : () => {}),
        () => (id ? overlayActiveByNode.get(id) === true : false),
        () => false,
    );
}

function useSharedQiaodoumayiOverlayDismissTick(nodeId: string | undefined): number {
    const id = String(nodeId || '').trim();
    return useSyncExternalStore(
        (onStoreChange) => (id ? subscribeNodeStore(overlayDismissListeners, id, onStoreChange) : () => {}),
        () => (id ? overlayDismissTickByNode.get(id) || 0 : 0),
        () => 0,
    );
}

export type QiaodoumayiOverlayRuntimeStatus = 'idle' | 'generating' | 'completed' | 'failed';

/**
 * 任务已完成或失败就卸遮罩。完成后再等缩略图解码，通知已经弹出，节点仍播生产动画。
 * 进行中的任务继续盖住；没有成片的失败也不能把滤镜留在节点上。
 */
export function shouldReleaseQiaodoumayiOverlayAfterStop(input: {
    running: boolean;
    runtimeStatus: QiaodoumayiOverlayRuntimeStatus;
    hasNodeError: boolean;
}): boolean {
    if (input.running) return false;
    if (input.runtimeStatus === 'generating') return false;
    if (input.runtimeStatus === 'completed' || input.runtimeStatus === 'failed') return true;
    return input.hasNodeError;
}

export function useQiaodoumayiOverlayPresence(
    running: boolean,
    dismissNonce = 0,
    options?: { instantIn?: boolean; nodeId?: string; releaseImmediately?: boolean },
) {
    const instantIn = Boolean(options?.instantIn);
    const releaseImmediately = Boolean(options?.releaseImmediately);
    const nodeId = options?.nodeId;
    const thumbReady = useQiaodoumayiOverlayThumbReady(nodeId);
    const effectiveRunning = running && !thumbReady;
    const sharedDismissTick = useSharedQiaodoumayiOverlayDismissTick(nodeId);
    const combinedDismiss = dismissNonce + sharedDismissTick;
    const [held, setHeld] = useState(false);
    const [mounted, setMounted] = useState(effectiveRunning);
    const [opaque, setOpaque] = useState(effectiveRunning || instantIn);
    const seenDismissRef = useRef(combinedDismiss);
    const prevRunningRef = useRef(running);

    if (releaseImmediately) {
        if (held) setHeld(false);
        if (mounted) setMounted(false);
        if (opaque) setOpaque(false);
    }

    useEffect(() => {
        if (running && !prevRunningRef.current && !releaseImmediately) {
            beginQiaodoumayiOverlayRun(nodeId);
            seenDismissRef.current = combinedDismiss;
            setHeld(true);
        }
        prevRunningRef.current = running;
        if (!running && combinedDismiss > seenDismissRef.current) {
            seenDismissRef.current = combinedDismiss;
            setHeld(false);
        }
        if (thumbReady) setHeld(false);
    }, [running, combinedDismiss, nodeId, thumbReady, releaseImmediately]);

    useEffect(() => {
        if (releaseImmediately || !held || effectiveRunning) return undefined;
        const timer = window.setTimeout(() => setHeld(false), QIAODOUMAYI_OVERLAY_HOLD_MS);
        return () => window.clearTimeout(timer);
    }, [held, effectiveRunning, releaseImmediately]);

    const active = effectiveRunning || held;

    useEffect(() => {
        publishQiaodoumayiOverlayActive(nodeId, active);
        return () => publishQiaodoumayiOverlayActive(nodeId, false);
    }, [active, nodeId]);

    useEffect(() => {
        if (releaseImmediately) return undefined;
        if (active) {
            setMounted(true);
            return undefined;
        }
        if (!mounted) return undefined;
        const timer = window.setTimeout(() => setMounted(false), QIAODOUMAYI_OVERLAY_OUT_MS);
        return () => window.clearTimeout(timer);
    }, [active, mounted, releaseImmediately]);

    useEffect(() => {
        if (releaseImmediately) return undefined;
        if (active && mounted) {
            if (instantIn) {
                setOpaque(true);
                return undefined;
            }
            const frame = requestAnimationFrame(() => setOpaque(true));
            return () => cancelAnimationFrame(frame);
        }
        if (!active) setOpaque(false);
        return undefined;
    }, [active, mounted, instantIn, releaseImmediately]);

    return {
        mounted,
        loadingOverlayActive: active,
        style: {
            opacity: opaque ? 1 : 0,
            transition:
                instantIn && active
                    ? 'none'
                    : `opacity ${active ? QIAODOUMAYI_OVERLAY_IN_MS : QIAODOUMAYI_OVERLAY_OUT_MS}ms ${CANVAS_MEDIA_REVEAL_EASING}`,
            pointerEvents: 'none' as const,
        },
    };
}

export function useCanvasMediaReveal(
    src: string,
    generating: boolean,
    nodeId?: string,
    options?: { loadingOverlayActive?: boolean; onNewImageReady?: () => void },
) {
    const trimmed = String(src || '').trim();
    const sharedOverlayActive = useSharedQiaodoumayiOverlayActive(nodeId);
    const overlayActive = options?.loadingOverlayActive ?? sharedOverlayActive;
    const boot = readSession(nodeId, trimmed, generating);
    const [phase, setPhase] = useState<CanvasMediaRevealPhase>(boot.phase);
    const [underlaySrc, setUnderlaySrc] = useState(boot.underlay);
    const [replacing, setReplacing] = useState(boot.replacing);
    const [readySrc, setReadySrc] = useState('');
    const shownOnceRef = useRef(boot.shownOnce || generating);
    const baselineRef = useRef(boot.baseline);
    const primedRef = useRef(boot.primed);
    const lastDisplayRef = useRef(boot.lastDisplay || trimmed);
    const prevSrcRef = useRef(trimmed);
    const prevGeneratingRef = useRef(generating);
    const onReadyRef = useRef(options?.onNewImageReady);
    onReadyRef.current = options?.onNewImageReady;

    const persist = useCallback(() => {
        writeSession(nodeId, {
            shownOnce: shownOnceRef.current,
            primed: primedRef.current,
            baseline: baselineRef.current,
            lastDisplay: lastDisplayRef.current,
            phase,
            underlay: underlaySrc,
            replacing,
        });
    }, [nodeId, phase, underlaySrc, replacing]);

    useEffect(() => {
        persist();
    }, [persist]);

    useEffect(() => {
        if (generating && !prevGeneratingRef.current) {
            shownOnceRef.current = true;
            primedRef.current = false;
            baselineRef.current = trimmed;
            setPhase('idle');
            setUnderlaySrc('');
            setReplacing(true);
        }
        if (generating) shownOnceRef.current = true;
        prevGeneratingRef.current = generating;
    }, [generating, trimmed]);

    useEffect(() => {
        if (phase === 'idle' && trimmed) lastDisplayRef.current = trimmed;
    }, [phase, trimmed]);

    useEffect(() => {
        const prev = prevSrcRef.current;
        if (!isSameCanvasMediaSrc(trimmed, prev) && trimmed !== prev) {
            prevSrcRef.current = trimmed;
            if (shownOnceRef.current && ((prev && !isSameCanvasMediaSrc(prev, trimmed)) || (!prev && trimmed))) {
                setUnderlaySrc('');
                setReplacing(true);
                primedRef.current = false;
            }
        }
    }, [trimmed]);

    const newImageReady =
        Boolean(trimmed) &&
        Boolean(readySrc) &&
        !isSameCanvasMediaSrc(trimmed, baselineRef.current) &&
        (isSameCanvasMediaSrc(readySrc, trimmed) || readySrc === trimmed);

    useEffect(() => {
        if (!shownOnceRef.current || primedRef.current) return;
        if (!newImageReady) return;
        primedRef.current = true;
        setPhase('priming');
        requestQiaodoumayiOverlayDismiss(nodeId);
        onReadyRef.current?.();
    }, [newImageReady, nodeId]);

    useEffect(() => {
        if (phase !== 'priming' || overlayActive) return undefined;
        let second = 0;
        const first = requestAnimationFrame(() => {
            second = requestAnimationFrame(() => setPhase('revealing'));
        });
        return () => {
            cancelAnimationFrame(first);
            cancelAnimationFrame(second);
        };
    }, [phase, overlayActive]);

    useEffect(() => {
        if (phase !== 'revealing') return undefined;
        const timer = window.setTimeout(() => {
            setPhase('idle');
            setUnderlaySrc('');
            setReplacing(false);
            shownOnceRef.current = false;
            primedRef.current = false;
            baselineRef.current = trimmed;
            writeSession(nodeId, {
                shownOnce: false,
                primed: false,
                baseline: trimmed,
                lastDisplay: trimmed,
                phase: 'idle',
                underlay: '',
                replacing: false,
            });
        }, CANVAS_MEDIA_REVEAL_SETTLE_MS);
        return () => window.clearTimeout(timer);
    }, [phase, trimmed, nodeId]);

    // 遮罩还在时保持 blur(14px) scale(1.1)；priming 仍沿用 replacing，避免先清晰再揭开。
    const generatingShell = overlayActive && phase === 'idle' && !replacing;
    const style = getCanvasMediaRevealStyle({
        phase,
        replacing,
        generatingShell,
    });

    return {
        phase,
        underlaySrc,
        replacing,
        generatingShell,
        style,
        markReady: (next: string) => {
            const url = String(next || '').trim();
            if (url) setReadySrc(url);
        },
    };
}
