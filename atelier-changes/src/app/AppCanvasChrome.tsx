import { WorkbenchCanvasControls, CanvasWelcome } from '../WorkbenchCanvas';
import type { AppCanvasChromeProps } from './toAppCanvasChromeBindings';
import { toAppCanvasShellClassName } from './toAppCanvasChromeBindings';
import { OssThumbViewportProvider } from '../contexts/OssThumbViewportContext';
import { AppTopProgressOverlays } from './AppTopProgressOverlays';
import { DesktopTitlebar } from '../components/Header/DesktopTitlebar';
import { TopNavbar } from '../components/Header';
import { CanvasViewportFrame } from '../components/Canvas/CanvasViewportFrame';
import { HistoryPanelHost } from './HistoryPanelHost';
import { CharactersPanelHost } from './CharactersPanelHost';
import { MaterialLibraryPanelHost } from './materialLibrary/MaterialLibraryPanelHost';
import { ProjectPanelHost } from './projectPanel/ProjectPanelHost';
import { RhAppLibraryPanelHost } from './RhAppLibraryPanelHost';
import { KlingSubjectsPanelHost } from './KlingSubjectsPanelHost';
import {
    MountWhen,
    LazyPoseReferenceHost,
    LazyWorkspaceBrowserHost,
} from './lazyDeferredUi';
import { ChatPanelHost } from './ChatPanelHost';
import { LeftToolbar } from '../components/Sidebar/LeftToolbar';
import { Suspense, useCallback, useEffect, useState, type ComponentProps } from 'react';
import { useWorkspaceSurface } from './workspaceBrowser/workspaceSurfaceStore';
import {
    CanvasViewportToolChrome,
    toCanvasViewportDoodleChrome,
} from './sidebar/CanvasViewportToolChrome';
import { CanvasStage } from '../components/Canvas/CanvasStage';
import { CanvasBootSplash, CanvasEmptyState } from '../components/UI';
import { CanvasOffscreenHint } from '../components/UI/CanvasOffscreenHint';
import { CanvasReferencePickBanner } from '../components/Canvas/CanvasReferencePickBanner';
import { CanvasTextDraftOverlay } from '../components/Canvas/CanvasTextDraftOverlay';
import { CanvasBatchConnectionDials } from '../components/Canvas/CanvasBatchConnectionDials';
import { CanvasWorldStack } from '../components/Canvas/CanvasWorldStack';
import { GroupFrameBackgroundLayer } from '../components/Canvas';
import { CanvasWorldConnections } from '../components/Canvas/CanvasWorldConnections';
import { CanvasDoodleLayer } from '../components/Canvas/CanvasDoodleLayer';
import {
    CanvasGroupChromeLayer,
    CanvasSelectionOverlayLayer,
} from '../components/Canvas/CanvasSelectionGroupLayer';
import { CanvasTextLayer } from '../components/Canvas/CanvasTextLayer';
import { CanvasNodeLayer } from '../components/Canvas/CanvasNodeLayer';
import { AppModalStack } from './AppModalStack';
import { AppFloatingOverlays } from './AppFloatingOverlays';
import { toCanvasViewportHeaderVisual } from './sidebar/toCanvasViewportHeaderVisual';
import {
    toHistoryPanelHostActions,
    toHistoryPanelHostChrome,
} from './history/toHistoryPanelHostBindings';
import {
    toCanvasViewportToolChromeLayout,
    toCanvasViewportToolbarVisual,
} from './sidebar/toCanvasViewportToolbarVisual';
import {
    isCanvasEmptyStateVisible,
    toCanvasBatchConnectionDialsProps,
    toCanvasReferencePickBannerProps,
    toCanvasStageGrid,
    toCanvasStageShell,
    toCanvasTextDraftOverlayProps,
} from './canvasStage/toCanvasStageViewport';
import {
    toCanvasWorldConnectionChrome,
    toCanvasWorldConnectionCommands,
} from './canvasConnection/toCanvasWorldConnectionChrome';
import {
    toCanvasGroupChromeCommands,
    toCanvasGroupChromeVisual,
    toGroupFrameAtmosphere,
} from './canvasNodes/toCanvasGroupChromeBindings';
import {
    toCanvasSelectionOverlayCommands,
    toCanvasSelectionOverlayDocument,
} from './canvasNodes/toCanvasSelectionOverlayBindings';
import {
    toGroupChromeBindingProps,
    toSelectionOverlayBindingProps,
} from './useCanvasSelectionGroupBindings';
import {
    toCanvasDoodleLayerProps,
    toCanvasTextLayerProps,
} from './canvasAnnotation/toCanvasAnnotationLayerProps';
import {
    toChatPanelHostCanvasBridge,
    toChatPanelHostChrome,
    toChatPanelHostSession,
} from './chat/toChatPanelHostBindings';
import { toAppModalStackAliases } from './overlays/toAppModalStackAliases';
import {
    toAppModalCanvasMenus,
    toAppModalDocumentChrome,
    toAppModalLibraries,
    toAppModalSettings,
    toAppModalWorkspace,
} from './overlays/toAppModalStackBindings';
import {
    toAppFloatingLightbox,
    toAppFloatingMinimap,
    toAppFloatingOverlaySession,
    toAppFloatingViewportChrome,
} from './overlays/toAppFloatingOverlayBindings';

/**
 * Infinite-canvas visual tree. AppCanvas remains the document/session composition root.
 * Chrome does not own nodes/connections and does not call generate().
 */
function WorkspaceBrowserLayer({ isDark }: { isDark: boolean }) {
    const surface = useWorkspaceSurface();
    const [visited, setVisited] = useState(surface === 'browser');
    if (surface === 'browser' && !visited) setVisited(true);
    if (!visited) return null;
    return (
        <Suspense fallback={null}>
            <LazyWorkspaceBrowserHost isDark={isDark} />
        </Suspense>
    );
}

export function AppCanvasChrome({
    shell,
    header,
    hosts,
    stage,
    chat,
    modals,
    overlays,
}: AppCanvasChromeProps) {
    const { history, material, project, toolChrome } = hosts;
    const { connections, selectionOverlay, nodeLayer, groupChrome } = stage;
    const [eagleLibraryOpen, setEagleLibraryOpen] = useState(false);
    useEffect(() => {
        if (!hosts.poseLibraryOpen) setEagleLibraryOpen(false);
    }, [hosts.poseLibraryOpen]);

    // 下面三个面板 Host 都是 memo；内联箭头每次新建会让它们随 App 每次渲染一起重渲染。
    // 依赖只有 useState setter（引用稳定），所以回调也稳定。
    const { setCreateCharacterOpen, setCharacterLibrary, setRhAppLibrary, setCreateKlingSubjectOpen, setKlingSubjectLibrary } = hosts;
    const handleCreateCharacter = useCallback(() => setCreateCharacterOpen(true), [setCreateCharacterOpen]);
    const handleDeleteCharacter = useCallback(
        (id: string) => setCharacterLibrary((prev) => prev.filter((item) => item.id !== id)),
        [setCharacterLibrary],
    );
    const handleDeleteRhAppItem = useCallback(
        (id: string) => setRhAppLibrary((prev) => prev.filter((item) => item.id !== id)),
        [setRhAppLibrary],
    );
    const handleUpdateRhAppItem = useCallback(
        (id: string, updates: Parameters<ComponentProps<typeof RhAppLibraryPanelHost>['onUpdateItem']>[1]) =>
            setRhAppLibrary((prev) => prev.map((item) => (item.id === id ? { ...item, ...updates } : item))),
        [setRhAppLibrary],
    );
    const handleCreateKlingSubject = useCallback(() => setCreateKlingSubjectOpen(true), [setCreateKlingSubjectOpen]);
    const handleDeleteKlingSubject = useCallback(
        (id: string) => setKlingSubjectLibrary((prev) => prev.filter((item) => item.id !== id)),
        [setKlingSubjectLibrary],
    );

    return (
        <OssThumbViewportProvider zoneMap={shell.zoneMap}>
            <AppTopProgressOverlays {...shell.progress} />
            <div
                className={toAppCanvasShellClassName(shell)}
                style={{ backgroundColor: shell.isDark ? shell.canvasBgColorDark : shell.canvasBgColorLight }}
            >
                <DesktopTitlebar isDark={shell.isDark} />
                <div className="relative flex-1 min-h-0 w-full">
                {!shell.sharePreviewMode && <TopNavbar {...toCanvasViewportHeaderVisual(header)} />}
                <WorkspaceBrowserLayer isDark={shell.isDark} />

                {/* 画布容器 - 全屏铺满，TopNavbar 现在是透明悬浮的；开屏淡入；裁切超出视口的浮层避免撑出滚动条；Chat 侧栏是兄弟节点，右缘由 data-chat-sidebar-open / CSS 变量让位 */}
                <CanvasViewportFrame fadedIn={hosts.fadedIn} isDark={hosts.isDark}>
                    {/* 历史记录面板 - HistoryPanelHost 订阅开合；App 不因开关重渲染 */}
                    <HistoryPanelHost
                        {...toHistoryPanelHostChrome(history)}
                        {...toHistoryPanelHostActions(history)}
                    />

                    {/* 角色库面板 - 覆盖在画布上 */}
                    <CharactersPanelHost
                        isDark={hosts.isDark}
                        characterLibrary={hosts.characterLibrary}
                        onCreateCharacter={handleCreateCharacter}
                        onDeleteCharacter={handleDeleteCharacter}
                    />

                    {/* 姿势参考库：打开时才挂载 hook + 侧栏 */}
                    <MountWhen show={hosts.poseLibraryOpen}>
                        <LazyPoseReferenceHost
                            isOpen
                            isDark={hosts.isDark}
                            initialDataSource={eagleLibraryOpen ? 'eagle' : 'local'}
                            onClose={() => {
                                hosts.setPoseLibraryOpen(false);
                                setEagleLibraryOpen(false);
                                if (eagleLibraryOpen) material.setOpen(true);
                            }}
                            onInsertPose={hosts.handleInsertPoseToCanvas}
                            toastSuccess={hosts.toastSuccess}
                            toastError={hosts.toastError}
                        />
                    </MountWhen>

                    <MaterialLibraryPanelHost
                        open={material.open}
                        isDark={hosts.isDark}
                        library={material.library}
                        setOpen={material.setOpen}
                        setRolesOpen={material.setRolesOpen}
                        refresh={material.refresh}
                        insert={material.insert}
                        insertMany={material.insertMany}
                        onOpenEagleLibrary={() => { setEagleLibraryOpen(true); hosts.setPoseLibraryOpen(true); }}
                    />

                    {/* 项目管理面板 - 仅工作流+画布素材，不保存生成历史 */}
                    <ProjectPanelHost isDark={hosts.isDark} {...project} />

                    <RhAppLibraryPanelHost
                        isDark={hosts.isDark}
                        rhAppLibrary={hosts.rhAppLibrary}
                        onDeleteItem={handleDeleteRhAppItem}
                        onUpdateItem={handleUpdateRhAppItem}
                        onFillToNode={hosts.fillRhNode}
                    />
                    <KlingSubjectsPanelHost
                        isDark={hosts.isDark}
                        klingSubjectLibrary={hosts.klingSubjectLibrary}
                        onCreateSubject={handleCreateKlingSubject}
                        onDeleteSubject={handleDeleteKlingSubject}
                        onSendToNode={hosts.sendKlingSubject}
                    />

                    <CanvasViewportToolChrome
                        {...toCanvasViewportToolChromeLayout(toolChrome.layout)}
                        toolbar={<LeftToolbar {...toCanvasViewportToolbarVisual(toolChrome.toolbar)} />}
                        doodle={toCanvasViewportDoodleChrome(toolChrome.doodle)}
                    />
                    {/* 画布主容器 - 3D导演台打开时不挂载子树；素材窗口保持画布内容作为背景 */}
                    <CanvasStage
                        {...toCanvasStageShell(stage.shell)}
                        nodes={selectionOverlay.nodes}
                        visualState={stage.visualState}
                        eventHandlers={stage.eventHandlers}
                        grid={toCanvasStageGrid(stage.grid)}
                        emptyState={stage.emptyState.nodeCount===0 && !shell.sharePreviewMode ? <CanvasWelcome dark={hosts.isDark}/> : isCanvasEmptyStateVisible(stage.emptyState.nodeCount, stage.emptyState.emptyStateDismissed) ? (
                            <CanvasEmptyState isDark={hosts.isDark} />
                        ) : undefined}
                        referencePickBanner={(
                            <CanvasReferencePickBanner {...toCanvasReferencePickBannerProps(stage.referencePick)} />
                        )}
                        viewportOverlay={(
                            <CanvasTextDraftOverlay {...toCanvasTextDraftOverlayProps(stage.textDraft)} />
                        )}
                        floatingControls={(
                            <>
                                <CanvasBatchConnectionDials {...toCanvasBatchConnectionDialsProps(stage.batchDials)} />
                                <CanvasOffscreenHint isDark={hosts.isDark} />
                            </>
                        )}
                        worldChildren={
                            <CanvasWorldStack
                                canvasContentRef={stage.canvasContentRef}
                                groupBackground={(
                                    <GroupFrameBackgroundLayer {...toGroupFrameAtmosphere(stage.groupAtmosphere)} />
                                )}
                                connections={(
                                    <CanvasWorldConnections
                                        plan={connections.plan}
                                        {...toCanvasWorldConnectionChrome(connections.chrome)}
                                        {...toCanvasWorldConnectionCommands(connections.commands)}
                                    />
                                )}
                            >
                                <CanvasDoodleLayer {...toCanvasDoodleLayerProps(stage.doodleLayer)} />
                                <CanvasSelectionOverlayLayer
                                    {...toCanvasSelectionOverlayDocument(selectionOverlay)}
                                    {...toSelectionOverlayBindingProps(selectionOverlay.bindings)}
                                    {...toCanvasSelectionOverlayCommands(selectionOverlay)}
                                    onCollectionDragStart={selectionOverlay.onCollectionDragStart}
                                    onCollectionDragEnd={selectionOverlay.onCollectionDragEnd}
                                    onDeleteStack={selectionOverlay.onDeleteStack}
                                    onRunSelected={selectionOverlay.onRunSelected}
                                    onUpdateNode={selectionOverlay.onUpdateNode}
                                />

                                <CanvasTextLayer {...toCanvasTextLayerProps(stage.textLayer)} />

                                <CanvasNodeLayer
                                    {...nodeLayer.invalidation}
                                    {...nodeLayer.viewport}
                                    {...nodeLayer.session}
                                    {...nodeLayer.graphIndex}
                                    {...nodeLayer.promptLibrary}
                                    rendererRuntimeRef={nodeLayer.rendererRuntimeRef}
                                />

                                <CanvasGroupChromeLayer
                                    {...toCanvasGroupChromeVisual(groupChrome)}
                                    {...toGroupChromeBindingProps(groupChrome.bindings)}
                                    {...toCanvasGroupChromeCommands(groupChrome)}
                                />
                            </CanvasWorldStack>
                        }
                    />
                    {!shell.sharePreviewMode && <WorkbenchCanvasControls/>}
                </CanvasViewportFrame>

                <ChatPanelHost
                    {...toChatPanelHostChrome(chat.chrome)}
                    {...toChatPanelHostSession(chat.session)}
                    {...toChatPanelHostCanvasBridge(chat.canvasBridge)}
                />

                <AppModalStack
                    {...toAppModalStackAliases(modals.aliases)}
                    {...toAppModalDocumentChrome(modals.document)}
                    {...toAppModalCanvasMenus(modals.menus)}
                    {...toAppModalSettings(modals.settings)}
                    {...toAppModalLibraries(modals.libraries)}
                    {...toAppModalWorkspace(modals.workspace)}
                />

                <AppFloatingOverlays
                    {...toAppFloatingLightbox(overlays.lightbox)}
                    {...toAppFloatingMinimap(overlays.minimap)}
                    {...toAppFloatingViewportChrome(overlays.viewport)}
                    {...toAppFloatingOverlaySession(overlays.session)}
                    sharePreviewMode={shell.sharePreviewMode}
                />
                <CanvasBootSplash isDark={hosts.isDark} />
                {shell.generationRunner}
                </div>
            </div>
        </OssThumbViewportProvider>
    );
}
