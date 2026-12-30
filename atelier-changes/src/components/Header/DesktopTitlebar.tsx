import { useEffect, useState, type ReactNode } from 'react';
import {
    TITLEBAR_HEIGHT_PX,
    canSyncNativeWindowTheme,
    toTitlebarBackground,
} from '../../app/windowTheme';
import windowIcon from '../../assets/window-icon.png';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';
import { CANVAS_WINDOW_RESIZE_SETTLE_MS } from '../../utils/canvasWindowResize';
import { TitlebarDownloadStatus } from './TitlebarDownloadStatus';
import { WindowResizeEdges } from './WindowResizeEdges';


type DesktopTitlebarProps = {
    isDark: boolean;
    leading?: ReactNode;
    menus?: ReactNode;
    actions?: ReactNode;
    title?: string;
    hideLogo?: boolean;
};

export function DesktopTitlebar({ isDark, leading, menus, actions, title = '桥豆麻衣酱', hideLogo = false }: DesktopTitlebarProps) {
    useUiLanguage();
    const visible = true;
    const [maximized, setMaximized] = useState(false);

    useEffect(() => {
        if (!visible) return;
        const root = document.documentElement;
        root.dataset.desktopTitlebar = 'true';
        root.style.setProperty('--desktop-titlebar-height', `${TITLEBAR_HEIGHT_PX}px`);

        let resizeTimer: ReturnType<typeof setTimeout> | undefined;
        let cancelled = false;
        const syncMaximized = async () => {
            try {
                const { getCurrentWindow } = await import('@tauri-apps/api/window');
                const current = getCurrentWindow();
                const nextMaximized = await current.isMaximized();
                if (!cancelled) setMaximized(nextMaximized);
            } catch {
                // 浏览器预览没有窗口控制
            }
        };
        const onResize = () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => void syncMaximized(), CANVAS_WINDOW_RESIZE_SETTLE_MS);
        };
        void syncMaximized();
        window.addEventListener('resize', onResize, { passive: true });

        return () => {
            cancelled = true;
            clearTimeout(resizeTimer);
            window.removeEventListener('resize', onResize);
            delete root.dataset.desktopTitlebar;
            root.style.removeProperty('--desktop-titlebar-height');
        };
    }, [visible]);

    if (!visible) return null;

    const background = toTitlebarBackground(isDark ? 'dark' : 'light');
    const muted = isDark ? 'rgba(224, 224, 224, 0.72)' : 'rgba(24, 24, 27, 0.62)';
    const hover = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)';
    const border = isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.18)';

    const runWindow = async (action: 'minimize' | 'toggleMaximize' | 'close') => {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const current = getCurrentWindow();
        if (action === 'minimize') await current.minimize();
        else if (action === 'toggleMaximize') await current.toggleMaximize();
        else await current.close();
    };

    return (
        <div
            className="desktop-titlebar"
            data-tauri-drag-region
            style={{
                height: TITLEBAR_HEIGHT_PX,
                background: `var(--desktop-titlebar-background, ${background})`,
                borderBottom: `1px solid var(--desktop-titlebar-border, ${border})`,
                color: muted,
            }}
            onDoubleClick={() => void runWindow('toggleMaximize')}
        >

            <div className="desktop-titlebar-brand" data-tauri-drag-region>
                {leading ? <div className="desktop-titlebar-leading">{leading}</div> : null}
                {hideLogo ? null : (
                    <span className="desktop-titlebar-logo">
                        <img
                            src={windowIcon}
                            width={18}
                            height={18}
                            alt=""
                            draggable={false}
                            aria-hidden
                        />
                    </span>
                )}
                <span className="desktop-titlebar-title">{title}</span>
                {menus ? <div className="desktop-titlebar-menus">{menus}</div> : null}
            </div>
            <TitlebarDownloadStatus />
            <div className="desktop-titlebar-controls">
                {actions}
                <button
                    type="button"
                    className="desktop-titlebar-btn"
                    style={{ ['--titlebar-btn-hover' as string]: hover }}
                    aria-label={tUi("最小化")}
                    onClick={() => void runWindow('minimize')}
                >
                    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                        <path d="M1 5h8" fill="none" stroke="currentColor" strokeWidth="1.1" />
                    </svg>
                </button>
                <button
                    type="button"
                    className="desktop-titlebar-btn"
                    style={{ ['--titlebar-btn-hover' as string]: hover }}
                    aria-label={maximized ? tUi("还原") : tUi("最大化")}
                    onClick={() => void runWindow('toggleMaximize')}
                    onDoubleClick={(event) => event.stopPropagation()}
                >
                    {maximized ? (
                        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                            <path d="M2.4 3.2h4.4v4.4H2.4zM3.2 2.4h4.4v4.4" fill="none" stroke="currentColor" strokeWidth="1.1" />
                        </svg>
                    ) : (
                        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                            <rect x="1.6" y="1.6" width="6.8" height="6.8" fill="none" stroke="currentColor" strokeWidth="1.1" />
                        </svg>
                    )}
                </button>
                <button
                    type="button"
                    className="desktop-titlebar-btn desktop-titlebar-btn--close"
                    aria-label={tUi("关闭")}
                    onClick={() => void runWindow('close')}
                >
                    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                        <path d="M2 2l6 6M8 2L2 8" fill="none" stroke="currentColor" strokeWidth="1.1" />
                    </svg>
                </button>
            </div>
        </div>
    );
}
