import { lazy, memo, startTransition, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { WorkbenchTools } from '../../WorkbenchTools';
import { DesktopTitlebar } from '../../components/Header/DesktopTitlebar';
import { TitlebarHelpMenu } from '../../components/Header/TitlebarHelpMenu';
import { AgentConnectionMenu } from '../../components/Header/AgentConnectionMenu';
import { CanvasShareMenu } from '../../components/Header/CanvasShareMenu';
import { closeChatPanel } from '../../utils/chatPanelOpenStore';
import { CACHE_DIRECTORY_READY_EVENT } from '../../utils/nodeCustomization';
import { closeSettingsPanel, openSettingsPanel, useSettingsOpen, useSettingsPanelAlive } from '../../utils/settingsStorageModalStore';
import { prefetchSettingsAndStoragePanels, SettingsWorkspaceLoadingShell } from '../lazyDeferredUi';
import { toggleConsolePanel } from '../../utils/consolePanelStore';
import { listProjects, PROJECTS_CHANGED_EVENT, type ProjectMeta } from '../../utils/projectStore';
import { StudioHomePage } from './StudioHomePage';
import { StudioHarnessPluginsPage } from './StudioHarnessPluginsPage';
import { Lightbulb, Link2, Plug, Wrench } from 'lucide-react';
import { StudioConnectorsPage } from './StudioConnectorsPage';
import { StudioProjectsPage } from './StudioProjectsPage';
import { StudioContentLibraryDialog } from './StudioContentLibraryDialog';
import { StudioSidebar } from './StudioSidebar';
import { StudioSearch } from './StudioSearch';
import { StudioProjectPanelContext, type StudioProjectCloud, type StudioProjectUpload } from './StudioProjectPanelContext';
import { STUDIO_PROJECTS_CHANGED_EVENT } from './studioProjectTreeStore';
import './studioShell.css';
import './studioToolbox.css';
import './studioMaterials.css';
import './studioContentTheme.css';
import './studioPaperTheme.css';
import './studioOverlayTheme.css';
import './studioSidebar.css';
import { studioDesignTheme, type StudioDesignThemeId } from './studioDesignThemes';
import { StudioThemeMark } from './StudioThemeMark';
import { useStudioContentTheme } from './studioContentTheme';
import {
    resolveStudioSidebarSurface,
    studioSidebarTone,
    useStudioSidebarTheme,
} from './studioSidebarTheme';
import { useCanvasChrome } from '../canvasDisplay/canvasChromeStore';
import { applyDocumentColorScheme, syncNativeWindowTheme } from '../windowTheme';
import { StudioHomeWorkspaceSwitch } from './StudioHomeWorkspaceSwitch';
import { StudioToolSwitch } from './StudioToolSwitch';
import { foldStudioSidebar, markStudioShellMounted, setStudioView, toggleStudioSidebar, useStudioShellValue } from './studioShellStore';
import { closeSharedCanvasPreview, useCanvasShareUiState } from '../../stores/canvasShareStore';
import { goStudioHome } from './studioShellStore';
import { useDesktopAppClose } from '../useTauriWindowCloseWarning';
import { useStudioSystemTray } from './useStudioSystemTray';
import { HARNESS_IMAGE_RUNTIME } from './studioHarnessImages';
import { useWorkAxisShortcuts } from '../workAxis/useWorkAxisShortcuts';

import { CanvasAgentRuntimeApproval } from '../../components/Canvas/CanvasAgentRuntimeApproval';
import { ToastContainer } from '../../components/UI/Toast';
import { CanvasBootPlaceholder } from '../../components/UI/CanvasBootSplash';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


const loadCanvasApp = () => import('../../App');
const CanvasApp = memo(lazy(loadCanvasApp));
const StudioCreatorPage = lazy(() => import('./StudioCreatorPage'));
const StudioBotsPage = lazy(() => import('./StudioBotsPage'));
const StudioMemoryPage = lazy(() => import('./StudioMemoryPage'));

function SettingsOpenPlaceholder() {
    useUiLanguage();
    const open = useSettingsOpen();
    const alive = useSettingsPanelAlive();
    const chrome = useStudioContentTheme();
    if (!open || alive) return null;
    return <SettingsWorkspaceLoadingShell isDark={chrome.isDark} onClose={closeSettingsPanel} />;
}

function SidebarFoldMark({ mode }: { mode: 'open' | 'rail' | 'hidden' }) {
    useUiLanguage();
    const split = mode === 'open' ? 11 : mode === 'rail' ? 7 : 6.5;
    return (
        <svg className="studio-fold-mark" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="5" />
            <path d={`M${split} 6.5V17.5`} />
        </svg>
    );
}

function GenerationWorkspaceSwitch({ projects }: { projects: ProjectMeta[] }) {
    useUiLanguage();
    const view = useStudioShellValue('view');
    const [slot, setSlot] = useState<HTMLElement | null>(null);
    useEffect(() => {
        if (view !== 'generation') {
            setSlot(null);
            return;
        }
        const host = document.getElementById('studio-generation-host');
        const find = () => document.getElementById('studio-generation-switch-slot');
        setSlot(find());
        if (!host) return;
        const observer = new MutationObserver(() => {
            const next = find();
            setSlot((current) => (current === next ? current : next));
        });
        observer.observe(host, { childList: true, subtree: true });
        return () => observer.disconnect();
    }, [view]);
    if (!slot) return null;
    return createPortal(<StudioHomeWorkspaceSwitch projects={projects} origin="generation" />, slot);
}

export function StudioRoot() {
    useUiLanguage();
    useDesktopAppClose();
    useWorkAxisShortcuts();
    const view = useStudioShellValue('view');
    const activeCanvasId = useStudioShellValue('activeCanvasId');
    const homeLanding = useStudioShellValue('homeLanding');
    const { activePreview } = useCanvasShareUiState();
    const sidebarCollapsed = useStudioShellValue('sidebarCollapsed');
    const sidebarHidden = useStudioShellValue('sidebarHidden') ?? false;
    const previewOriginRef = useRef<{
        preview: typeof activePreview;
        returnView: typeof view;
        returnHomeLanding: boolean;
        enteredCanvas: boolean;
        activeCanvasId: typeof activeCanvasId;
        homeLanding: boolean;
    } | null>(null);
    useEffect(() => {
        if (!activePreview) {
            const origin = previewOriginRef.current;
            previewOriginRef.current = null;
            // 退出分享预览时若仍在画布页且未切换到其他项目，自动回到打开分享前的页面
            if (origin && origin.enteredCanvas && view === 'canvas' && origin.returnView !== 'canvas' && origin.activeCanvasId === activeCanvasId) {
                if (origin.returnView === 'home') goStudioHome(origin.returnHomeLanding);
                else setStudioView(origin.returnView);
            }
            return;
        }
        const origin = previewOriginRef.current;
        if (!origin || origin.preview !== activePreview) {
            const needEnterCanvas = view !== 'canvas';
            previewOriginRef.current = {
                preview: activePreview,
                returnView: origin ? origin.returnView : view,
                returnHomeLanding: origin ? origin.returnHomeLanding : homeLanding,
                enteredCanvas: origin ? origin.enteredCanvas : needEnterCanvas,
                activeCanvasId,
                homeLanding,
            };
            if (needEnterCanvas) {
                setCanvasMounted(true);
                setStudioView('canvas');
            }
            return;
        }
        if (view !== 'canvas' || origin.activeCanvasId !== activeCanvasId) {
            previewOriginRef.current = null;
            closeSharedCanvasPreview();
        }
    }, [activePreview, view, activeCanvasId, homeLanding]);
    const settingsOpen = useSettingsOpen();
    const sidebarTheme = useStudioSidebarTheme();
    const chromeSurface = resolveStudioSidebarSurface(sidebarTheme);
    const chromeDark = studioSidebarTone(chromeSurface) === 'dark';
    const canvasChrome = useCanvasChrome();
    const contentTheme = useStudioContentTheme();
    useLayoutEffect(() => {
        const theme = contentTheme.isDark ? 'dark' : 'light';
        applyDocumentColorScheme(theme, document.documentElement, document.body);
        void syncNativeWindowTheme(theme);
    }, [contentTheme.isDark]);
    useLayoutEffect(() => {
        document.documentElement.dataset.studioDesign = sidebarTheme.mode;
        document.documentElement.dataset.studioFrame = studioDesignTheme(sidebarTheme.mode)?.frame ?? '';
        document.documentElement.toggleAttribute('data-studio-preset', !!studioDesignTheme(sidebarTheme.mode));
        return () => { delete document.documentElement.dataset.studioDesign; delete document.documentElement.dataset.studioFrame; document.documentElement.removeAttribute('data-studio-preset'); };
    }, [sidebarTheme.mode]);
    useLayoutEffect(() => {
        const style = document.documentElement.style;
        Object.entries(contentTheme.vars).forEach(([key, value]) => style.setProperty(key, value));
        document.documentElement.dataset.studioScheme = contentTheme.isDark ? 'dark' : 'light';
        return () => {
            Object.keys(contentTheme.vars).forEach(key => style.removeProperty(key));
            delete document.documentElement.dataset.studioScheme;
        };
    }, [contentTheme]);
    const [projects, setProjects] = useState<ProjectMeta[]>([]);
    useStudioSystemTray(projects, contentTheme.vars);
    const [projectRevision, setProjectRevision] = useState(0);
    const [canvasMounted, setCanvasMounted] = useState(view === 'canvas' || view === 'projects' || view === 'generation' || view === 'toolbox' || view === 'inspiration' || view === 'materials' || view === 'photocraft' || view === 'workspace');
    useEffect(() => {
        if (!canvasMounted) return;
        let disposed = false;
        let stop: (() => void) | undefined;
        void import('../projectMemory/projectMemoryEvolution').then(module => {
            if (!disposed) stop = module.startProjectMemoryEvolution();
        });
        return () => { disposed = true; stop?.(); };
    }, [canvasMounted]);
    useEffect(() => {
        let disposed = false;
        let flush: (() => Promise<void>) | undefined;
        let sync: (() => Promise<unknown>) | undefined;
        let cacheReadyEvent: string | undefined;
        const onFlush = () => { void flush?.(); };
        const onVisibility = () => { if (document.visibilityState === 'hidden') void flush?.(); };
        const onCacheReady = () => { void sync?.(); };
        void Promise.all([
            import('../../stores/projectMemoryStore'),
            import('../../utils/nodeCustomization'),
        ]).then(([memory, nodeCustomization]) => {
            if (disposed) return;
            flush = memory.flushProjectMemoryPersistence;
            sync = memory.syncProjectMemoryWithLocalCache;
            cacheReadyEvent = nodeCustomization.CACHE_DIRECTORY_READY_EVENT;
            void memory.ensureProjectMemoryHydrated().then(() => {
                if (!disposed) memory.governProjectMemoryLifecycle();
            });
            window.addEventListener(cacheReadyEvent, onCacheReady);
            window.addEventListener('pagehide', onFlush);
            window.addEventListener('beforeunload', onFlush);
            document.addEventListener('visibilitychange', onVisibility);
        });
        return () => {
            disposed = true;
            if (cacheReadyEvent) window.removeEventListener(cacheReadyEvent, onCacheReady);
            window.removeEventListener('pagehide', onFlush);
            window.removeEventListener('beforeunload', onFlush);
            document.removeEventListener('visibilitychange', onVisibility);
            void flush?.();
        };
    }, []);
    useEffect(() => {
        if (canvasMounted) return;
        // Wake the background runtime on demand without navigating away from home.
        let disposed = false;
        let unlisten: (() => void) | undefined;
        const receive = ({ rpcId }: { rpcId: string }) => {
            if (disposed) return;
            setCanvasMounted(true);
            void invoke('canvas_external_reply', { rpcId,
                result: { ok: false, error: 'canvas_starting: 正在启动后台画布服务，本次请求尚未执行。请稍后用相同参数重试；写入复用原 requestId，无需打开目标画布。' },
            }).catch(error => console.warn('[CanvasMCP] home reply failed', error));
        };
        const listener = (event: Event) => receive((event as CustomEvent).detail);
        window.addEventListener('canvas-external-request', listener);
        if ('__TAURI_INTERNALS__' in window || '__TAURI__' in window) {
            void import('@tauri-apps/api/event').then(({ listen }) => listen<{ rpcId: string }>(
                'canvas-external-request', event => receive(event.payload),
            )).then(stop => { if (disposed) stop(); else unlisten = stop; })
                .catch(error => console.warn('[CanvasMCP] home listener failed', error));
        }
        return () => { disposed = true; unlisten?.(); window.removeEventListener('canvas-external-request', listener); };
    }, [canvasMounted]);
    const [upload, setUpload] = useState<StudioProjectUpload | null>(null);
    const [cloud, setCloud] = useState<StudioProjectCloud | null>(null);
    const onProjectsChanged = useCallback(() => setProjectRevision(value => value + 1), []);
    const projectPanelSlot = useMemo(() => ({ upload, setUpload, cloud, setCloud, onProjectsChanged }), [upload, cloud, onProjectsChanged]);
    const sidebarRef = useRef<HTMLDivElement>(null);
    const sidebarOpen = !sidebarCollapsed && !sidebarHidden;
    const sidebarRail = sidebarCollapsed && !sidebarHidden;
    // 折叠态悬停滑出完整预览；所有图标尺寸与行高在展开/收起态严格锁定一致，零抖动零偏移。
    const setSidebarHovered = (hovered: boolean) => {
        sidebarRef.current?.classList.toggle('is-sidebar-preview', sidebarRail && hovered);
    };
    useEffect(() => {
        sidebarRef.current?.classList.remove('is-sidebar-preview');
    }, [sidebarRail, view]);
    const foldMode = sidebarHidden ? 'hidden' : sidebarRail ? 'rail' : 'open';
    const onToggleSidebar = () => {
        setSidebarHovered(false);
        toggleStudioSidebar();
    };
    const onFoldSidebar = () => {
        setSidebarHovered(false);
        foldStudioSidebar();
    };
    const foldLabel = sidebarHidden ? '展开图标栏' : sidebarRail ? '展开侧栏' : '收起侧栏';

    useEffect(() => {
        prefetchSettingsAndStoragePanels();
        // 设置面板挂在画布应用里：首页空闲时预取画布代码块，首次打开设置不再等下载和解析
        const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number; cancelIdleCallback?: (id: number) => void };
        // 仅在空闲时预取画布代码块，避免首页停留 1.5s 就提前挂载整棵 App 树及上百个全局 hooks/timers；
        // 真正进入画布、打开设置/画布菜单或触发生图运行时再挂载 AppCanvas。
        const prefetch = () => { void loadCanvasApp().catch(() => {}); };
        if (w.requestIdleCallback) {
            const id = w.requestIdleCallback(prefetch, { timeout: 3000 });
            return () => w.cancelIdleCallback?.(id);
        }
        const timer = window.setTimeout(prefetch, 1500);
        return () => window.clearTimeout(timer);
    }, []);

    useEffect(() => {
        const prepareImages = () => setCanvasMounted(true);
        window.addEventListener(HARNESS_IMAGE_RUNTIME, prepareImages);
        return () => window.removeEventListener(HARNESS_IMAGE_RUNTIME, prepareImages);
    }, []);

    useEffect(() => {
        markStudioShellMounted();
        const sidebar = sidebarRef.current;
        if (!sidebar) return;
        // 菜单只观察侧栏；在画布祖先上用 :has 会让每次节点 DOM 变化重算整树样式。
        const syncMenuOpen = () => {
            if (sidebar.querySelector('[data-canvas-menu-open]')) setCanvasMounted(true);
            const open = !!sidebar.querySelector('[data-project-menu-open], [data-canvas-menu-open], [data-profile-menu-open], [data-nav-menu-open]');
            if (sidebar.hasAttribute('data-sidebar-menu-open') !== open) {
                sidebar.toggleAttribute('data-sidebar-menu-open', open);
                if (!open) sidebar.classList.remove('is-sidebar-preview');
            }
        };
        const observer = new MutationObserver(syncMenuOpen);
        observer.observe(sidebar, {
            subtree: true, childList: true, attributes: true,
            attributeFilter: ['data-project-menu-open', 'data-canvas-menu-open', 'data-profile-menu-open', 'data-nav-menu-open'],
        });
        syncMenuOpen();
        return () => {
            observer.disconnect();
            sidebar.removeAttribute('data-sidebar-menu-open');
        };
    }, []);

    useEffect(() => {
        if (settingsOpen || view === 'canvas' || view === 'projects' || view === 'generation' || view === 'toolbox' || view === 'inspiration' || view === 'materials' || view === 'photocraft' || view === 'workspace') setCanvasMounted(true);
        if (view !== 'canvas') closeChatPanel();
    }, [view, settingsOpen]);

    useEffect(() => {
        let cancelled = false;
        let revision = 0;
        const load = async () => {
            const request = ++revision;
            try {
                const rows = await listProjects();
                if (!cancelled && request === revision) {
                    setProjects([...rows].sort((a, b) => b.updatedAt - a.updatedAt));
                }
            } catch {
                if (!cancelled && request === revision) setProjects([]);
            }
        };
        void load();
        const onFocus = () => void load();
        window.addEventListener('focus', onFocus);
        window.addEventListener(CACHE_DIRECTORY_READY_EVENT, onFocus);
        window.addEventListener(STUDIO_PROJECTS_CHANGED_EVENT, onFocus);
        window.addEventListener(PROJECTS_CHANGED_EVENT, onFocus);
        return () => {
            cancelled = true;
            window.removeEventListener('focus', onFocus);
            window.removeEventListener(CACHE_DIRECTORY_READY_EVENT, onFocus);
            window.removeEventListener(STUDIO_PROJECTS_CHANGED_EVENT, onFocus);
            window.removeEventListener(PROJECTS_CHANGED_EVENT, onFocus);
        };
    }, [view, projectRevision]);

    return (
        <StudioProjectPanelContext.Provider value={projectPanelSlot}>
        <SettingsOpenPlaceholder />
        <StudioSearch projects={projects} />
        <div
            className={`studio-root${sidebarOpen ? ' is-sidebar-open' : ''}${sidebarHidden ? ' is-sidebar-hidden' : ''}`}
            data-chrome-tone={chromeDark ? 'dark' : 'light'}
            data-canvas-chrome={canvasChrome.isDark ? 'dark' : 'light'}
            data-studio-view={view}
            data-settings-open={settingsOpen || undefined}
            style={{
                ['--studio-shell-bg' as string]: chromeSurface,
                ['--desktop-titlebar-background' as string]: chromeSurface,
                ['--studio-workspace-bg' as string]: canvasChrome.background,
            }}
        >
            {view !== 'home' && view !== 'workspace' ? <CanvasAgentRuntimeApproval isDark={canvasChrome.isDark} /> : null}
            <StudioContentLibraryDialog />
            {view !== 'canvas' ? <ToastContainer isDark={chromeDark} /> : null}
            <DesktopTitlebar isDark={chromeDark} title="Atelier" hideLogo leading={
                <button type="button" className={`studio-titlebar-fold is-${foldMode}`} aria-label={tUi(foldLabel)} aria-expanded={!sidebarHidden} title={tUi(foldLabel)} onClick={onFoldSidebar} onDoubleClick={(event) => event.stopPropagation()}>
                    <SidebarFoldMark mode={foldMode} />
                </button>
            } menus={<TitlebarHelpMenu isDark={chromeDark} />}
                actions={<WorkbenchTools canvas={view==='canvas'} />} />
            <div className="studio-body">
                <div
                    ref={sidebarRef}
                    className="studio-sidebar-slot"
                    onPointerEnter={(event) => {
                        if (event.pointerType !== 'touch' && sidebarRail) setSidebarHovered(true);
                    }}
                    onPointerLeave={() => setSidebarHovered(false)}
                >
                    <StudioSidebar
                        view={view}
                        projects={projects}
                        sidebarOpen={sidebarOpen}
                        onToggleSidebar={onToggleSidebar}
                        onProjectsChanged={() => setProjectRevision(value => value + 1)}
                        onOpenSettings={() => { setCanvasMounted(true); openSettingsPanel(); }}
                        onOpenLogs={() => { setCanvasMounted(true); toggleConsolePanel(); }}
                    />
                </div>
                <div className="studio-main" data-studio-content={sidebarTheme.mode}>
                    {studioDesignTheme(sidebarTheme.mode) && (view === 'home' || view === 'projects') ? <StudioThemeMark theme={sidebarTheme.mode as StudioDesignThemeId} /> : null}
                    {view === 'home' ? <StudioHomePage projects={projects} /> : null}
                    {view === 'bots' ? <Suspense fallback={<div className="studio-page" />}><StudioBotsPage /></Suspense> : null}
                    {view === 'profile' ? <Suspense fallback={<div className="studio-page" />}><StudioCreatorPage /></Suspense> : null}
                    {view === 'memory' ? <Suspense fallback={<div className="studio-page" />}><StudioMemoryPage /></Suspense> : null}
                    {view === 'projects' ? <StudioProjectsPage projects={projects} onProjectsChanged={onProjectsChanged} /> : null}
                    {view === 'generation' ? (
                        <div className="studio-page studio-page--generation">
                            <GenerationWorkspaceSwitch projects={projects} />
                            <div className="studio-generation-host" id="studio-generation-host" />
                        </div>
                    ) : null}
                    {/* 容器需先于 Portal 的 effect 就绪；工具内容仍在首次进入时懒加载。 */}
                    <div className="studio-page studio-tools-page" hidden={view !== 'toolbox' && view !== 'plugins' && view !== 'connectors' && view !== 'inspiration'}>
                        <div className="studio-tools-nav">
                            <StudioToolSwitch variant="tools" />
                            <div className="studio-tools-tabs" role="tablist" aria-label={tUi("工具、插件、连接器与灵感")} onKeyDown={event => {
                            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                            const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
                            const index = tabs.indexOf(event.target as HTMLButtonElement);
                            if (index < 0) return;
                            event.preventDefault();
                            const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                            tabs[next].focus(); tabs[next].click();
                        }}>
                            <button type="button" role="tab" id="studio-tools-tab" aria-selected={view === 'toolbox'} aria-controls="studio-toolbox-host" onClick={() => setStudioView('toolbox')}><Wrench size={15} />{tUi("工具")}</button>
                            <button type="button" role="tab" id="studio-plugins-tab" aria-selected={view === 'plugins'} aria-controls="studio-plugins-panel" onClick={() => setStudioView('plugins')}><Link2 size={15} />{tUi("插件")}</button>
                            <button type="button" role="tab" id="studio-connectors-tab" aria-selected={view === 'connectors'} aria-controls="studio-connectors-panel" onClick={() => setStudioView('connectors')}><Plug size={15} />{tUi("连接器")}</button>
                            <button type="button" role="tab" id="studio-inspiration-tab" aria-selected={view === 'inspiration'} aria-controls="studio-inspiration-host" onClick={() => setStudioView('inspiration')}><Lightbulb size={15} />{tUi("灵感")}</button>
                            </div>
                            <div id="studio-tools-nav-slot" className="studio-tools-nav-slot" />
                        </div>
                        <div className="studio-tools-content">
                            <div className="studio-page studio-page--toolbox" id="studio-toolbox-host" role="tabpanel" aria-labelledby="studio-tools-tab" hidden={view !== 'toolbox'} />
                            <div id="studio-inspiration-host" role="tabpanel" aria-labelledby="studio-inspiration-tab" hidden={view !== 'inspiration'} />
                            {view === 'plugins' ? <div id="studio-plugins-panel" role="tabpanel" aria-labelledby="studio-plugins-tab"><StudioHarnessPluginsPage /></div> : null}
                            {view === 'connectors' ? <div id="studio-connectors-panel" role="tabpanel" aria-labelledby="studio-connectors-tab"><StudioConnectorsPage /></div> : null}
                        </div>
                    </div>
                    <div className="studio-page studio-page--materials" id="studio-materials-host" hidden={view !== 'materials'} />
                    <div className="studio-page" id="studio-photocraft-host" hidden={view !== 'photocraft'} />
                    <div className="studio-page studio-page--workspace" id="studio-workspace-host" hidden={view !== 'workspace'} />
                    {canvasMounted ? (
                        <div className="studio-page studio-page--canvas" hidden={view !== 'canvas'}>
                            <div className="studio-canvas-host">
                                {/* 画布代码块下载/解析期间先铺启动底图，启动动画挂上后无缝接手，画布框不再先黑一下 */}
                                <Suspense fallback={view === 'canvas' ? <CanvasBootPlaceholder isDark={chromeDark} /> : null}>
                                    <CanvasApp />
                                </Suspense>
                            </div>
                        </div>
                    ) : null}
                </div>
                <div id="studio-console-slot" className="studio-console-slot" />
            </div>
        </div>
        </StudioProjectPanelContext.Provider>
    );
}
