import { WorkspaceShortcuts } from '../../WorkbenchCanvas';
import {
    PanelsTopLeft,
    ArrowDown,
    ArrowUp,
    ChevronDown,
    EyeOff,
    MoreHorizontal,
    SlidersHorizontal,
} from 'lucide-react';
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type CSSProperties,
    type PointerEvent as ReactPointerEvent,
    type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import windowIcon from '../../assets/window-icon.png';
import type { ProjectMeta } from '../../utils/projectStore';
import { StudioConversationList } from './StudioConversationList';
import { startStudioSidebarResize } from './studioSidebarResize';
import { StudioProfileMenu } from './StudioProfileMenu';
import { StudioSidebarNavPopover } from './StudioSidebarNavPopover';
import {
    STUDIO_NAV_META_BY_ID,
    STUDIO_SIDEBAR_NAV_CUSTOMIZE_EVENT,
    isStudioNavItemActive,
    moveStudioNavItem,
    splitStudioNavGroups,
    toggleStudioNavToolsCollapsed,
    toggleStudioNavVisible,
    useStudioSidebarNav,
    type StudioNavId,
} from './studioSidebarNavStore';
import {
    resolveStudioSidebarSurface,
    studioSidebarCssVars,
    studioSidebarTone,
    useStudioSidebarTheme,
} from './studioSidebarTheme';
import {
    STUDIO_SIDEBAR_W_DEFAULT,
    goStudioCanvas,
    goStudioHome,
    goStudioProjects,
    setStudioSidebarWidth,
    setStudioView,
    useStudioShellValue,
    type StudioView,
} from './studioShellStore';
import { openStudioToolboxHome } from './studioToolboxSession';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';

/** 叠放卡片，正面画上太阳和山线。线框图标缩到侧栏后，内置图片图标的画面会糊成空框。 */
function MaterialsNavIcon({ size = 16, strokeWidth = 1.65 }: { size?: number; strokeWidth?: number }) {
    useUiLanguage();
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path className="materials-nav-back" d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
            <rect className="materials-nav-front" x="8" y="8" width="14" height="14" rx="2" />
            <circle className="materials-nav-sun" cx="12.2" cy="12.15" r="1.35" fill="currentColor" stroke="none" />
            <path className="materials-nav-hill" d="M10.15 19.15 13.2 15.7a.85.85 0 0 1 1.25 0l2.85 3.45" />
        </svg>
    );
}

/** 创作台：一块台面上的灵感星芒，表示围绕项目资产做创作。 */
function CreateDeskNavIcon({ size = 16, strokeWidth = 1.65 }: { size?: number; strokeWidth?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect className="create-desk-nav-frame" x="2.75" y="2.75" width="18.5" height="18.5" rx="4.5" />
            <path className="create-desk-nav-star" d="M11 7.5c.5 2.6 1.6 3.7 4.2 4.2-2.6.5-3.7 1.6-4.2 4.2-.5-2.6-1.6-3.7-4.2-4.2 2.6-.5 3.7-1.6 4.2-4.2Z" />
            <circle className="create-desk-nav-dot" cx="16.6" cy="7.4" r="1.05" fill="currentColor" stroke="none" />
        </svg>
    );
}

function PaintbrushNavIcon({ size = 16, strokeWidth = 1.65 }: { size?: number; strokeWidth?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <g className="home-nav-brush">
                <path d="m14.622 17.897-10.68-2.913" />
                <path d="M18.376 2.622a1 1 0 1 1 3.002 3.002L17.36 9.643a.5.5 0 0 0 0 .707l.944.944a2.41 2.41 0 0 1 0 3.408l-.944.944a.5.5 0 0 1-.707 0L8.354 7.348a.5.5 0 0 1 0-.707l.944-.944a2.41 2.41 0 0 1 3.408 0l.944.944a.5.5 0 0 0 .707 0z" />
                <path d="M9 8c-1.804 2.71-3.97 3.46-6.583 3.948a.507.507 0 0 0-.302.819l7.32 8.883a1 1 0 0 0 1.185.204C12.735 20.405 16 16.792 16 15" />
            </g>
            <circle className="home-nav-spark" cx="5.2" cy="5.6" r="1" fill="currentColor" stroke="none" />
        </svg>
    );
}

function FolderNavIcon({ size = 16, strokeWidth = 1.65 }: { size?: number; strokeWidth?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path className="projects-nav-sheet" d="M11.6 6.8V5.5a1 1 0 0 1 1-1h4.2a1 1 0 0 1 1 1v1.3" fill="none" />
            <path className="projects-nav-body" d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
        </svg>
    );
}

function CanvasGridNavIcon({ size = 16, strokeWidth = 1.65 }: { size?: number; strokeWidth?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect className="canvas-nav-tile is-t1" width="7" height="7" x="3" y="3" rx="1" />
            <rect className="canvas-nav-tile is-t2" width="7" height="7" x="14" y="3" rx="1" />
            <rect className="canvas-nav-tile is-t3" width="7" height="7" x="14" y="14" rx="1" />
            <rect className="canvas-nav-tile is-t4" width="7" height="7" x="3" y="14" rx="1" />
        </svg>
    );
}

function PenLineNavIcon({ size = 16, strokeWidth = 1.65 }: { size?: number; strokeWidth?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path className="pen-nav-line" pathLength={1} d="M12 20h9" />
            <path className="pen-nav-nib" d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" />
        </svg>
    );
}

function WrenchNavIcon({ size = 16, strokeWidth = 1.65 }: { size?: number; strokeWidth?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path className="wrench-nav-body" d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
        </svg>
    );
}

function BotNavIcon({ size = 16, strokeWidth = 1.65 }: { size?: number; strokeWidth?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <g className="bot-nav-head">
                <path className="bot-nav-antenna" d="M12 8V4H8" />
                <rect width="16" height="12" x="4" y="8" rx="2" />
                <path className="bot-nav-ear" d="M2 14h2" />
                <path className="bot-nav-ear" d="M20 14h2" />
                <path className="bot-nav-eye" d="M15 13v2" />
                <path className="bot-nav-eye" d="M9 13v2" />
            </g>
        </svg>
    );
}

function PhotoCraftNavIcon({ size = 16 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect className="photocraft-nav-plate" x="2" y="2" width="20" height="20" rx="4.5" fill="none" stroke="currentColor" strokeWidth="1.55" />
            <text className="photocraft-nav-label" x="5.2" y="16" fill="currentColor" fontSize="10.5" fontFamily="system-ui, sans-serif" fontWeight="600">PS</text>
        </svg>
    );
}

function renderNavIcon(id: StudioNavId, size = 18): ReactNode {
    const strokeWidth = 1.65;
    switch (id) {
        case 'home': return <PaintbrushNavIcon size={size} strokeWidth={strokeWidth} />;
        case 'projects': return <FolderNavIcon size={size} strokeWidth={strokeWidth} />;
        case 'canvas': return <CanvasGridNavIcon size={size} strokeWidth={strokeWidth} />;
        case 'generation': return <PenLineNavIcon size={size} strokeWidth={strokeWidth} />;
        case 'toolbox': return <WrenchNavIcon size={size} strokeWidth={strokeWidth} />;
        case 'bots': return <BotNavIcon size={size} strokeWidth={strokeWidth} />;
        case 'photocraft': return <PhotoCraftNavIcon size={size} />;
        case 'workspace': return <CreateDeskNavIcon size={size} strokeWidth={strokeWidth} />;
        case 'materials': return <MaterialsNavIcon size={size} strokeWidth={strokeWidth} />;
    }
}

function navigateStudioNav(id: StudioNavId): void {
    if (id === 'home') goStudioHome();
    else if (id === 'projects') goStudioProjects();
    else if (id === 'toolbox') openStudioToolboxHome();
    else if (id === 'generation') setStudioView('generation');
    else if (id === 'materials') setStudioView('materials');
    else if (id === 'bots') setStudioView('bots');
    else if (id === 'photocraft') setStudioView('photocraft');
    else if (id === 'workspace') setStudioView('workspace');
    else goStudioCanvas();
}

export function StudioSidebar({
    view,
    projects,
    sidebarOpen,
    onToggleSidebar,
    onProjectsChanged,
    onOpenSettings,
    onOpenLogs,
}: {
    view: StudioView;
    projects: ProjectMeta[];
    sidebarOpen: boolean;
    onToggleSidebar: () => void;
    onProjectsChanged: () => void;
    onOpenSettings: () => void;
    onOpenLogs: () => void;
}) {
    useUiLanguage();
    const [pinnedHost, setPinnedHost] = useState<HTMLDivElement | null>(null);
    const [customizerOpen, setCustomizerOpen] = useState(false);
    const [contextMenu, setContextMenu] = useState<{ id: StudioNavId; left: number; top: number } | null>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const customizeAnchorRef = useRef<HTMLButtonElement>(null);
    const contextPanelRef = useRef<HTMLDivElement>(null);
    const finishResize = useRef<(() => void) | null>(null);
    const homeLanding = useStudioShellValue('homeLanding');
    const sidebarTheme = useStudioSidebarTheme();
    const sidebarTone = studioSidebarTone(resolveStudioSidebarSurface(sidebarTheme));
    const navPrefs = useStudioSidebarNav();
    const navGroups = splitStudioNavGroups(navPrefs);
    const visibleCount = navPrefs.order.length - navPrefs.hidden.length;

    const closeCustomizer = useCallback(() => {
        setCustomizerOpen(false);
    }, []);

    useEffect(() => () => finishResize.current?.(), []);

    useEffect(() => {
        const openFromMenu = () => {
            setContextMenu(null);
            setCustomizerOpen(true);
        };
        window.addEventListener(STUDIO_SIDEBAR_NAV_CUSTOMIZE_EVENT, openFromMenu);
        return () => window.removeEventListener(STUDIO_SIDEBAR_NAV_CUSTOMIZE_EVENT, openFromMenu);
    }, []);

    useEffect(() => {
        if (!contextMenu) return;
        const onPointerDown = (event: PointerEvent) => {
            if (!contextPanelRef.current?.contains(event.target as Node)) setContextMenu(null);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                setContextMenu(null);
            }
        };
        const onResize = () => setContextMenu(null);
        window.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('resize', onResize);
        return () => {
            window.removeEventListener('pointerdown', onPointerDown);
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('resize', onResize);
        };
    }, [contextMenu]);

    useEffect(() => {
        const content = contentRef.current!;
        let frame = 0;
        let idleTimer = 0;
        const updateFade = () => {
            frame = 0;
            content.toggleAttribute('data-scrolled', content.scrollTop > 0);
            content.toggleAttribute('data-can-scroll-down', content.scrollHeight - content.clientHeight - content.scrollTop > 1);
        };
        const scheduleFade = () => { if (!frame) frame = requestAnimationFrame(updateFade); };
        // 滚动期间关闭行内 hover 命中，避免滚轮经过每一行都触发 hover 样式和详情卡片渲染
        const onScroll = () => {
            scheduleFade();
            if (!idleTimer) content.setAttribute('data-scrolling', '');
            window.clearTimeout(idleTimer);
            idleTimer = window.setTimeout(() => { idleTimer = 0; content.removeAttribute('data-scrolling'); }, 150);
        };
        const observer = new ResizeObserver(scheduleFade);
        observer.observe(content);
        Array.from(content.children).forEach(child => observer.observe(child));
        content.addEventListener('scroll', onScroll, { passive: true });
        updateFade();
        return () => {
            observer.disconnect();
            content.removeEventListener('scroll', onScroll);
            cancelAnimationFrame(frame);
            window.clearTimeout(idleTimer);
        };
    }, []);

    const onResizePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        finishResize.current?.();
        finishResize.current = startStudioSidebarResize(event.clientX, event.pointerId);
    };

    const renderNavButton = (id: StudioNavId, compact = false) => {
        const meta = STUDIO_NAV_META_BY_ID[id];
        const active = isStudioNavItemActive(id, view, homeLanding);
        return (
            <button
                key={id}
                type="button"
                className={`studio-nav-item${compact ? ' is-tool' : ''}${active ? ' is-active' : ''}`}
                data-nav={id}
                data-nav-menu-open={contextMenu?.id === id ? '' : undefined}
                onClick={() => navigateStudioNav(id)}
                onContextMenu={(event) => {
                    event.preventDefault();
                    setCustomizerOpen(false);
                    setContextMenu({
                        id,
                        left: Math.max(8, Math.min(event.clientX, window.innerWidth - 196)),
                        top: Math.max(8, Math.min(event.clientY, window.innerHeight - 210)),
                    });
                }}
                title={tUi(meta.label)}
                aria-label={tUi(meta.label)}
                aria-current={active ? 'page' : undefined}
            >
                <span className="studio-nav-ic">
                    {renderNavIcon(id, 18)}
                </span>
                <span className="studio-nav-label">{tUi(meta.label)}</span>
            </button>
        );
    };

    const ctxMeta = contextMenu ? STUDIO_NAV_META_BY_ID[contextMenu.id] : null;
    const ctxGroupIds = contextMenu ? (ctxMeta!.group === 'core' ? navGroups.core : navGroups.tools) : [];
    const ctxIndex = contextMenu ? ctxGroupIds.indexOf(contextMenu.id) : -1;
    const ctxCanHide = visibleCount > 1;

    return (
        <>
        <aside
            className="studio-sidebar"
            data-sidebar-theme={sidebarTheme.mode}
            data-sidebar-tone={sidebarTone}
            style={studioSidebarCssVars(sidebarTheme) as CSSProperties}
        >
            <div className="studio-sidebar-header">
                <button type="button" className="studio-sidebar-logo" aria-label={tUi("切换侧栏")} aria-expanded={sidebarOpen} title={tUi("切换侧栏")} onClick={onToggleSidebar}>
                    {view==='canvas' ? <PanelsTopLeft size={19} strokeWidth={1.6}/> : <img src={windowIcon} width={26} height={26} alt="" draggable={false} />}
                </button>
                <span className="studio-sidebar-brand-name" title="Qiaodoumayi Atelier 1.4">
                    <span className="studio-sidebar-brand-word">Atelier</span>
                    <span className="studio-sidebar-brand-version">1.4</span>
                </span>
            </div>
            <nav className="studio-nav" aria-label={tUi("工作室导航")}>
                {view==='canvas' && <WorkspaceShortcuts/>}
                {navGroups.visibleCore.length > 0 && (
                    <div className="studio-nav-group is-core">
                        {navGroups.visibleCore.map((id) => renderNavButton(id, false))}
                    </div>
                )}

                <div className={`studio-nav-section-head${navGroups.visibleCore.length > 0 && !navPrefs.toolsCollapsed && navGroups.visibleTools.length > 0 ? ' has-rail-divider' : ''}${navGroups.visibleCore.length === 0 ? ' is-first' : ''}`}>
                    <button
                        type="button"
                        className="studio-nav-section-toggle"
                        aria-expanded={!navPrefs.toolsCollapsed}
                        onClick={toggleStudioNavToolsCollapsed}
                        title={navPrefs.toolsCollapsed ? tUi('展开更多入口') : tUi('收起更多入口')}
                    >
                        <span>{tUi('更多')}</span>
                        <ChevronDown className="studio-nav-section-chevron" size={11} strokeWidth={1.85} aria-hidden="true" />
                    </button>
                    <button
                        ref={customizeAnchorRef}
                        type="button"
                        className="studio-nav-customize-btn"
                        data-nav-customize-trigger
                        data-nav-menu-open={customizerOpen ? '' : undefined}
                        aria-label={tUi('自定义导航')}
                        aria-haspopup="dialog"
                        aria-expanded={customizerOpen}
                        title={tUi('自定义侧栏导航')}
                        onClick={() => setCustomizerOpen((open) => !open)}
                    >
                        <SlidersHorizontal size={12.5} strokeWidth={1.7} />
                    </button>
                </div>

                {navGroups.visibleTools.length > 0 && (
                    <div
                        className={`studio-nav-collapse${navPrefs.toolsCollapsed ? ' is-collapsed' : ''}`}
                        aria-hidden={navPrefs.toolsCollapsed || undefined}
                    >
                        <div className="studio-nav-collapse-inner">
                            <div className="studio-nav-group is-tools">
                                {navGroups.visibleTools.map((id) => renderNavButton(id, true))}
                            </div>
                        </div>
                    </div>
                )}

                {navGroups.hiddenIds.length > 0 && (
                    <button
                        type="button"
                        className={`studio-nav-more-btn${customizerOpen ? ' is-open' : ''}`}
                        data-nav-customize-trigger
                        aria-haspopup="dialog"
                        aria-expanded={customizerOpen}
                        aria-label={tUi('已隐藏入口（{0} 项）', navGroups.hiddenIds.length)}
                        title={tUi('查看隐藏入口或调整显示')}
                        onClick={() => setCustomizerOpen((open) => !open)}
                    >
                        <span className="studio-nav-ic">
                            <MoreHorizontal size={18} strokeWidth={1.75} />
                        </span>
                        <span className="studio-nav-label studio-nav-more-label">
                            <span>{tUi('已隐藏')}</span>
                            <em>{navGroups.hiddenIds.length}</em>
                        </span>
                    </button>
                )}
            </nav>

            <div ref={contentRef} className="studio-sidebar-content">
                <div ref={setPinnedHost} className="studio-pinned-host" />
                <StudioConversationList canvases={projects} onChanged={onProjectsChanged} pinnedHost={pinnedHost} />
            </div>
            <div className="studio-sidebar-footer">
                <StudioProfileMenu onOpenSettings={onOpenSettings} onOpenLogs={onOpenLogs} />
            </div>
        </aside>
        <StudioSidebarNavPopover
            open={customizerOpen}
            anchorEl={customizeAnchorRef.current}
            view={view}
            homeLanding={homeLanding}
            renderIcon={renderNavIcon}
            onNavigate={navigateStudioNav}
            onClose={closeCustomizer}
        />
        {contextMenu && ctxMeta && createPortal(
            <div
                ref={contextPanelRef}
                role="menu"
                aria-label={tUi('导航操作')}
                className="studio-project-menu studio-nav-context-menu"
                style={{ ...studioSidebarCssVars(sidebarTheme), left: contextMenu.left, top: contextMenu.top } as CSSProperties}
                data-nav-menu-open=""
            >
                <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                        const target = contextMenu.id;
                        setContextMenu(null);
                        navigateStudioNav(target);
                    }}
                >
                    <span className="studio-nav-ctx-ic">{renderNavIcon(contextMenu.id, 14)}</span>
                    {tUi('打开 {0}', tUi(ctxMeta.label))}
                </button>
                <div role="separator" />
                <button
                    type="button"
                    role="menuitem"
                    disabled={ctxIndex <= 0}
                    onClick={() => {
                        moveStudioNavItem(contextMenu.id, -1);
                        setContextMenu(null);
                    }}
                >
                    <ArrowUp size={14} strokeWidth={1.7} />
                    {tUi('上移')}
                </button>
                <button
                    type="button"
                    role="menuitem"
                    disabled={ctxIndex < 0 || ctxIndex >= ctxGroupIds.length - 1}
                    onClick={() => {
                        moveStudioNavItem(contextMenu.id, 1);
                        setContextMenu(null);
                    }}
                >
                    <ArrowDown size={14} strokeWidth={1.7} />
                    {tUi('下移')}
                </button>
                <button
                    type="button"
                    role="menuitem"
                    disabled={!ctxCanHide}
                    title={!ctxCanHide ? tUi('至少保留一个导航入口') : undefined}
                    onClick={() => {
                        toggleStudioNavVisible(contextMenu.id);
                        setContextMenu(null);
                    }}
                >
                    <EyeOff size={14} strokeWidth={1.7} />
                    {tUi('从侧栏隐藏')}
                </button>
                <div role="separator" />
                <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                        setContextMenu(null);
                        setCustomizerOpen(true);
                    }}
                >
                    <SlidersHorizontal size={14} strokeWidth={1.7} />
                    {tUi('自定义导航…')}
                </button>
            </div>,
            document.body,
        )}
        <button
            type="button"
            className="studio-sidebar-resizer"
            aria-label={tUi("拖动调整侧栏宽度")}
            title={tUi("拖动调整宽度")}
            onPointerDown={onResizePointerDown}
            onDoubleClick={() => setStudioSidebarWidth(STUDIO_SIDEBAR_W_DEFAULT)}
        />
        </>
    );
}
