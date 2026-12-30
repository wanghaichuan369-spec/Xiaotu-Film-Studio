import React, { memo } from 'react';
import { Box } from 'lucide-react';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


export const AMBIENT_HALO = [
    'radial-gradient(ellipse 75% 92% at center,',
    'rgba(255,255,255,0.09) 0%,',
    'rgba(255,255,255,0.06) 24%,',
    'rgba(255,255,255,0.028) 52%,',
    'rgba(255,255,255,0.012) 72%,',
    'rgba(255,255,255,0.004) 88%,',
    'rgba(255,255,255,0) 100%)',
].join(' ');

export function AmbientHalo() {
    useUiLanguage();
    return (
        <div
            aria-hidden
            data-testid="three-d-node-ambient-halo"
            className="pointer-events-none absolute inset-0 rounded-[inherit]"
            style={{ background: AMBIENT_HALO }}
        />
    );
}

export interface ThreeDNodeSurfaceProps {
    hasContent: boolean;
    isObject: boolean;
    isDark?: boolean;
    renderedImageUrl?: string;
    thumbnailUrl?: string;
    thumbnailScale?: number;
    contentInset?: number;
    title?: string;
    onOpenPreview?: () => void;
}

export const ThreeDNodeSurface = memo(function ThreeDNodeSurface({
    hasContent,
    isObject,
    isDark = true,
    renderedImageUrl,
    thumbnailUrl,
    thumbnailScale = 1,
    contentInset = 12,
    title,
    onOpenPreview,
}: ThreeDNodeSurfaceProps) {
    useUiLanguage();
    const scale = thumbnailScale * 100;
    const inset = contentInset;

    return (
        <div
            data-three-d-node-surface=""
            data-compact-gen-preview
            className={[
                'relative h-full w-full overflow-hidden rounded-[inherit] text-left',
                hasContent ? 'bg-[#0D0D0D]' : 'bg-transparent',
                onOpenPreview && hasContent ? 'cursor-zoom-in' : 'cursor-default',
            ].join(' ')}
            onClick={() => {
                if (hasContent) onOpenPreview?.();
            }}
        >
            {hasContent && isObject ? (
                <>
                    <AmbientHalo />
                    {renderedImageUrl ? (
                        <img
                            src={renderedImageUrl}
                            alt={title || '3D Object'}
                            decoding="async"
                            className="pointer-events-none absolute inset-0 h-full w-full object-contain p-[10%] drop-shadow-[0_16px_26px_rgba(0,0,0,0.34)]"
                        />
                    ) : (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-zinc-200">
                            <Box size={38} strokeWidth={1.45} />
                            <span className="text-xs">{tUi('点击预览 3D 模型')}</span>
                        </div>
                    )}
                </>
            ) : hasContent ? (
                <>
                    <img
                        src={thumbnailUrl}
                        alt=""
                        aria-hidden
                        decoding="async"
                        className="absolute top-0 left-0 max-w-none"
                        style={{
                            width: `${scale}%`,
                            height: `${scale}%`,
                            transformOrigin: '0 0',
                            filter: 'blur(4px) brightness(1.8)',
                        }}
                    />
                    <div className="absolute overflow-hidden" style={{ inset, borderRadius: 'inherit' }}>
                        <img
                            src={thumbnailUrl}
                            alt={title || '3D World'}
                            decoding="async"
                            className="absolute max-w-none"
                            style={{
                                top: -inset,
                                left: -inset,
                                width: `calc(${scale}% + ${inset * 2}px)`,
                                height: `calc(${scale}% + ${inset * 2}px)`,
                                transformOrigin: '0 0',
                            }}
                        />
                        <div className="absolute inset-0 rounded-[inherit] backdrop-blur-[3px] backdrop-brightness-[0.8]" />
                    </div>
                </>
            ) : (
                <div className="flex h-full w-full items-center justify-center">
                    <Box size={44} className={isDark ? 'text-zinc-600' : 'text-zinc-400'} />
                </div>
            )}
        </div>
    );
});

export function StudioCoverSurface({
    entering = false,
    onEnterStudio,
    zoom,
    label = '进入片场',
}: {
    entering?: boolean;
    onEnterStudio?: () => void;
    zoom: number;
    label?: string;
}) {
    useUiLanguage();
    const iconSize = Math.max(12, Math.min(12 / Math.max(zoom, 0.01), 60));
    const factor = Math.min(iconSize / 12, 1.25);
    const buttonHeight = 32 * factor;
    const buttonRadius = 6 * factor;

    return (
        <div
            data-testid="three-d-studio-cover-surface"
            className="relative h-full w-full overflow-hidden rounded-[inherit] bg-[#0D0D0D]"
        >
            <div className="relative z-[1] flex h-full w-full items-center justify-center px-4">
                <AmbientHalo />
                <div className="relative z-[1] flex max-w-full flex-col items-center text-white/55" style={{ gap: 14 }}>
                    <div className="relative flex h-12 w-12 shrink-0 items-center justify-center">
                        <Box size={48} strokeWidth={1.4} />
                    </div>
                    <button
                        type="button"
                        aria-busy={entering}
                        disabled={!onEnterStudio || entering}
                        onClick={(event) => {
                            event.stopPropagation();
                            onEnterStudio?.();
                        }}
                        onMouseDown={(event) => event.stopPropagation()}
                        className="nodrag nopan relative z-[1] max-w-full shrink-0 overflow-hidden border border-white/10 bg-white/[0.06] text-white/80 hover:border-white/20 hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                        style={{
                            borderRadius: buttonRadius,
                            fontSize: 12 * factor,
                            height: buttonHeight,
                            paddingInline: 12 * factor,
                        }}
                    >
                        <span className="min-w-0 truncate">{entering ? tUi("正在打开…") : label}</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
