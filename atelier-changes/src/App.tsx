import { resolveCanvasAgentCollisionAwarePosition } from './utils/canvasAgentAutoLayout';
import { LocalModelDownloadHost } from './components/UI/LocalModelDownloadHost';
import { registerStudioCanvasFileSender } from './stores/studioCanvasSendStore';
import { closeSharedCanvasPreview, setCanvasShareSourceProvider, useCanvasShareUiState } from './stores/canvasShareStore';
import { hydrateSharedCanvasSnapshot } from './utils/canvasShareSnapshot';
import { SharedCanvasSandboxBar } from './components/CanvasShare/SharedCanvasViewer';
import { buildScriptCanvasNodes } from './app/studioShell/scriptWriterCanvasSend';
import type { ScriptOutput } from './features/scriptWriter/scriptWriterTransfer';
import { getCanvasNodeLayoutFallback } from './app/nodeServices/canvasNodeIndex';
import { CanvasHelpProvider } from './app/CanvasHelpState';
import { insertSkillWorkflow } from './app/externalInput/insertSkillWorkflow';
import { useCanvasClipboardPromptInput } from './app/externalInput/useCanvasClipboardPromptInput';
import { useCanvasDisplayPrefs } from './app/canvasDisplay/useCanvasDisplayPrefs';
import { useCanvasViewportHeaderActions } from './app/sidebar/useCanvasViewportHeaderActions';
import { useWorkAxisCanvas } from './app/workAxis/useWorkAxisCanvas';
import { useCanvasViewportToolbarActions } from './app/sidebar/useCanvasViewportToolbarActions';
import { useCanvasPinActions } from './stores/canvasPinActionsStore';
import { useCanvasModelCatalog } from './app/canvasModels/useCanvasModelCatalog';
import { useProjectMemoryAutoCapture } from './app/projectMemory/useProjectMemoryAutoCapture';
import { useCanvasWorldViewSync } from './app/canvasNodes/useCanvasWorldViewSync';
import { useDeferredCanvasPanning } from './app/canvasNodes/useDeferredCanvasPanning';
import { useExtensionSkillsSync } from './app/externalInput/useExtensionSkillsSync';
import { useExtensionImageEvents } from './app/externalInput/useExtensionImageEvents';
import { useCanvasLibraryPersistence } from './hooks/useCanvasLibraryPersistence';
import { useCanvasMemoryRoots } from './app/canvasNodes/useCanvasMemoryRoots';
import { useCanvasDirectorSession } from './app/canvasNodes/useCanvasDirectorSession';
import { useCanvasStageSession } from './app/canvasNodes/useCanvasStageSession';
import { PREVIS_STAGE_OPEN_EVENT, PREVIS_STAGE_SETTING_KEY, parsePrevisStageDocument } from './features/previsStage/previsStagePersistence';
import { useCanvasOverlayVideoFreeze } from './app/canvasNodes/useCanvasOverlayVideoFreeze';
import { useCanvasGroupExecution, useCanvasHeldExecution } from './app/canvasNodes/useCanvasGroupExecution';
import { useCanvasGroupFrameCommands } from './app/canvasNodes/useCanvasGroupFrameCommands';
import { useCanvasArrangeCommands } from './app/canvasNodes/useCanvasArrangeCommands';
import { useCanvasGroupHover } from './app/canvasNodes/useCanvasGroupHover';
import { useCanvasGroupDrop } from './app/canvasNodes/useCanvasGroupDrop';
import { useCanvasGroupResize } from './app/canvasNodes/useCanvasGroupResize';
import { useCanvasFocusNavigation } from './app/viewportFocus/useCanvasFocusNavigation';
import { useCanvasNodeToolPanels } from './app/canvasNodes/useCanvasNodeToolPanels';
import { setCharactersOpen } from './stores/charactersPanelStore';
import { setKlingSubjectsOpen, setRhAppLibraryOpen } from './stores/libraryPanelStore';
import { useCanvasNodePresentation } from './app/canvasNodes/useCanvasNodePresentation';
import { useMinimapViewportController } from './app/useMinimapViewportController';
/// <reference types="vite/client" />
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { registerTeachingModeSaver } from './utils/teachingModeSwitch';
import { useConnectionBoundary } from './app/canvasTools/useConnectionBoundary';
import { useCanvasNodeCommands } from './app/nodeCommands/useCanvasNodeCommands';
import { defaultNodeCommandIO } from './app/nodeCommands/defaultNodeCommandIO';
import type { NodeCommandIO } from './app/nodeCommands/nodeCommandPorts';
import { useCanvasDocumentState } from './app/nodeCommands/useCanvasDocumentState';
import { useCanvasGraphDocument } from './app/nodeCommands/useCanvasGraphDocument';
import { useCanvasSelectionDocument } from './app/useCanvasSelectionDocument';
import {
    isCanvasMarqueeSelecting,
    useCanvasMarqueeSession,
} from './app/canvasInteraction/useCanvasMarqueeSession';
import {
    isCanvasPointerLooseningOverscan,
    isCanvasPointerNodeBusy,
    isCanvasPointerNodeDragForEdgePan,
    isCanvasPointerSessionHot,
    useCanvasPointerSession,
} from './app/canvasInteraction/useCanvasPointerSession';
import { useCanvasAgentBridge } from './app/canvasAgent/useCanvasAgentBridge';
import { useProductionRunUndo } from './app/productionUndo/useProductionRunUndo';
import { useHistoryState } from './app/history/useHistoryState';
import { historyPanelClientToWorld, mergeHistoryPanelContextItem } from './app/history/historyPanelContextMenu';
import { PhotoCraftPortal } from './features/photocraft/PhotoCraftPortal';
import { ProjectWorkspacePortal } from './features/projectWorkspace/ProjectWorkspacePortal';
import { useProjectWorkspaceBindings } from './features/projectWorkspace/useProjectWorkspaceBindings';
import { useGroupDrag } from './app/groupDrag/useGroupDrag';
import { useGroupEmptyAreaPointer } from './app/groupDrag/useGroupEmptyAreaPointer';
import { useHistoryLoading } from './app/history/useHistoryLoading';
import { useProjectRecovery } from './app/projectLifecycle/useProjectRecovery';
import { useProjectEmergencySave } from './app/projectLifecycle/useProjectEmergencySave';
import { commitProjectSession } from './app/projectLifecycle/useCommittedProjectSession';
import { useClearCanvasDocument } from './app/projectLifecycle/useClearCanvasDocument';
import { useProjectImportDocument } from './app/projectLifecycle/useProjectImportDocument';
import { useProjectIOProgress } from './app/projectLifecycle/useProjectIOProgress';
import { useProjectOpenActions } from './app/projectLifecycle/useProjectOpenActions';
import { useProjectPanelActions } from './app/projectPanel/useProjectPanelActions';
import { resetCanvasInteraction } from './app/projectLifecycle/canvasInteractionReset';
import { useCanvasFocusEdit } from './app/focusEdit/useCanvasFocusEdit';
import { useCanvasPickSession } from './app/canvasPicking/useCanvasPickSession';
import { useCanvasReferencePicking } from './app/canvasPicking/useCanvasReferencePicking';
import { useGenerationDocumentSession } from './app/generation/useGenerationDocumentSession';
import { useCanvasGenerationDispatch } from './app/generation/useCanvasGenerationDispatch';
import { useProductionOutputs } from './app/productionOutputs/useProductionOutputs';
import { useProductionRecipeExecution } from './app/productionRecipe/useProductionRecipeExecution';
import { getActiveProductionRun, publishProductionRun } from './stores/productionRunStore';


import { useLibraryNodeActions } from './app/sidebar/useLibraryNodeActions';
import { useIsProjectMemoryPanelOpen } from './stores/projectMemoryPanelStore';
import {
    setProductionRecipeCanvasContextProvider,
} from './stores/productionRecipeStore';
import {
    getProductionQueueJobs,
} from './stores/productionJobQueueStore';
import { updateProductionRunStatus } from './utils/productionRun';
import { useApiConfig } from './hooks/useApiConfig';
import { useLocalStorage } from './hooks/useLocalStorage';
import { useDeferredGeneration } from './app/useDeferredGeneration';
import { useVideoAnalysis } from './hooks/useVideoAnalysis';
import { useShotBreakdown } from './hooks/useShotBreakdown';
import { useScriptParse } from './hooks/useScriptParse';
import { useStoryboard } from './hooks/useStoryboard';
import { useCanvasEvents } from './hooks/useCanvasEvents';
import { useSelectionDrag } from './app/selectionDrag/useSelectionDrag';
import { useEdgeAutoPan } from './hooks/useEdgeAutoPan';
import { useChat } from './hooks/useChat';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { WorkbenchHistory } from './WorkbenchHistory';
import { useWorkbenchAgent } from './WorkbenchAgent';
import { arrangeWorkbench, ARRANGE_CANVAS_EVENT } from './workbenchArrange';
import { workbenchBlocked } from './hooks/workbenchShortcutGuard';
import { useCanvasGraphHistory } from './app/canvasHistory/useCanvasGraphHistory';
import { useDoodleKeyboard } from './app/keyboard/useDoodleKeyboard';
import { useProjectIO, type UseProjectIOParams } from './hooks/useProjectIO';
import { useHistoryMemoryLifecycle } from './hooks/useHistoryMemoryLifecycle';
import { getEditLayerHistoryMemoryRoots, reconcileEditLayerHistoryNodes } from './components/nodes/inputImage/layerHistory/editLayerHistoryStore';
import { useProjectSaveTracking } from './app/projectLifecycle/useProjectSaveTracking';
import { useFileDrop } from './hooks/useFileDrop';
import { getNodeSizeCache, updateEdgesDOM, updateNodePositionCache, restoreCurvedConnectionPaths, setNodeLayoutFallbackGetter } from './hooks/useEdgeSystem';
import { useLocalCache } from './hooks/useLocalCache';

import { useCanvasThumbnailVisibility } from './app/canvasNodes/useCanvasThumbnailVisibility';

import { beginCanvasProjectBoot } from './utils/canvasProjectBoot';

import { useCanvasPerformance } from './hooks/useCanvasPerformance';
import { useContextMenus } from './hooks/useContextMenus';
import { useModals } from './hooks/useModals';
import { openSettingsPanel, openStorageManagePanel } from './utils/settingsStorageModalStore';
import { toggleConsolePanel } from './utils/consolePanelStore';
import { setHoveredGroupId } from './utils/hoveredGroupStore';
import { updateToast, toastSuccess, toastProjectOpenSuccess, toastError, toastLoading, removeToast } from './utils/toastStore';
import { planGroupRun } from './utils/groupRunScope';
import { isSelectionRunning, setSelectionRunHandler } from './utils/runningGroupStore';
import { tUi } from './i18n/uiLanguage';
import { useDownload } from './hooks/useDownload';
import { useTaskRefresh } from './hooks/useTaskRefresh';
import { useCanvasDownloadOperations } from './app/download/useCanvasDownloadOperations';
import { useConnectionHandlers } from './hooks/useConnectionHandlers';
import { useCanvasNodeQueryServices } from './app/nodeServices/useCanvasNodeQueryServices';
import { useCanvasPromptLibraryServices } from './app/nodeServices/useCanvasPromptLibraryServices';
import { useNodeInteraction } from './hooks/useNodeInteraction';
import { useCanvasZoom } from './hooks/useCanvasZoom';
import { applyCanvasZoomViewFrame } from './app/canvasInteraction/canvasZoomPolicy';
import { toCanvasZoomHost } from './app/canvasInteraction/toCanvasZoomHostBindings';
import { toCanvasKeyboardHost } from './app/keyboard/toCanvasKeyboardHostBindings';
import { toCanvasMinimapHost } from './app/canvasStage/toCanvasMinimapHostBindings';
import { toCanvasPasteHost } from './app/canvasNodes/toCanvasPasteHostBindings';
import { usePasteHandler } from './hooks/usePasteHandler';
import { useApiTesting } from './hooks/useApiTesting';
import { useAssetCache } from './hooks/useAssetCache';
import { useNodeCallbacks } from './hooks/useNodeCallbacks';
import { useLightboxNavigation } from './hooks/useLightboxNavigation';
import { useFileDropHandler } from './hooks/useFileDropHandler';
import { useNodeLayout } from './hooks/useNodeLayout';
import { useFeatureVisibility } from './hooks/useFeatureVisibility';
import { useChartArtStyles } from './hooks/useChartArtStyles';
import { useExtensionImageInput } from './app/externalInput/useExtensionImageInput';
import { useDirectorScreenshotCommand } from './app/directorScreenshot/useDirectorScreenshotCommand';
import { usePoseInsertCommand } from './app/poseInput/usePoseInsertCommand';
import { routeCanvasIdlePointerMove } from './app/canvasTools/canvasIdlePointerMove';
import { routeCanvasToolPointerMove, routeCanvasToolPointerUp } from './app/canvasTools/canvasToolPointerContinuation';
import { routeCanvasToolPointerDown } from './app/canvasTools/canvasToolPointerDown';
import { useCanvasFocusAnimation } from './app/viewportFocus/useCanvasFocusAnimation';
import { createCanvasAgentViewportFlight } from './app/canvasAgent/canvasAgentViewportFlight';
import { isCanvasAgentDocumentLive } from './app/canvasAgent/canvasAgentWriteLock';
import { isUntitledCanvasName } from './app/canvasAgent/canvasAutoProjectName';
import { preparePoseImageForCanvas, resolvePoseImageForCanvasInsert } from './app/poseInput/defaultPoseImagePreparation';
import { useGroupOperations } from './hooks/useGroupOperations';
import { useBatchConnectionController } from './app/canvasConnection/useBatchConnectionController';
import { useCanvasEmptyStateSession } from './app/canvasStage/useCanvasEmptyStateSession';
import { toCanvasEmptyStateChrome } from './app/canvasStage/canvasEmptyStateSession';
import { createNewCanvasFromSwitcher } from './app/projectLifecycle/createNewCanvasFromSwitcher';
import { closeChatPanel, getIsChatOpen, openChatPanel, toggleChatPanel } from './utils/chatPanelOpenStore';
import { useStudioShellCanvasBridge } from './app/studioShell/useStudioShellCanvasBridge';
import { resolveStudioSidebarSurface, setStudioSidebarThemeMode, studioSidebarTone, useStudioSidebarTheme } from './app/studioShell/studioSidebarTheme';
import { studioDesignTheme } from './app/studioShell/studioDesignThemes';
import { StudioGenerationPortal } from './app/studioShell/StudioGenerationPortal';
import { StudioHarnessImageHost } from './app/studioShell/StudioHarnessImageHost';
import { StudioToolboxPortal } from './app/studioShell/StudioToolboxPortal';
import { createStudioCanvas, getStudioActiveCanvasId, setStudioActiveCanvasId } from './app/studioShell/studioShellStore';
import { setChatComposerFiles } from './utils/chatComposerStore';
import { collectCanvasAtMentionItems } from './utils/canvasAtMentionItems';

import {
    closeHistoryPanel,
} from './utils/historyPanelOpenStore';
import { useSidebarController } from './app/sidebar/useSidebarController';
import { useProjectPanelVisibility } from './app/sidebar/useProjectPanelVisibility';
import { useMaterialLibraryRuntime } from './app/materialLibrary/useMaterialLibraryRuntime';
import {
    matchFullPromptByPreviewPrefix,
} from './utils/historyListLoadPolicy';
import { collectDuplicateBlockedNodeIds } from './utils/connectionDuplicate';
import {
    EMPTY_CANVAS_NODE_CONNECTION_SIGNATURE,
} from './utils/canvasNodeConnectionSignature';
import { updateConnectingLineDOM } from './components/Canvas';
import { useRhLibraryNodeCommands } from './app/canvasNodes/useRhLibraryNodeCommands';
import { toCanvasNodeAppContent, toCanvasNodeAppHost, toCanvasNodeAppLayer } from './app/canvasNodes/toCanvasNodeAppBindings';
import { useCanvasNodeRuntimeAssembly } from './app/canvasNodes/useCanvasNodeRuntimeAssembly';
import { resolveCanvasNodeLayerCamera } from './app/canvasNodes/toCanvasNodeLayerBindings';
import {
    isCanvasLocalCacheNodeDragActive,
} from './app/canvasNodes/toCanvasNodeRendererShellGesture';
import {
    toCanvasStageBindingAnnotation,
    toCanvasStageBindingEvents,
    toCanvasStageBindingSession,
    toCanvasStageBindingVisual,
} from './app/canvasStage/toCanvasStageBindings';
import {
    toCanvasViewportHeaderDisplayActions,
    toCanvasViewportHeaderProjectActions,
    toCanvasViewportHeaderWireActions,
} from './app/sidebar/toCanvasViewportHeaderActions';
import {
    toCanvasViewportToolbarPanelActions,
    toCanvasViewportToolbarProjectIoActions,
    toCanvasViewportToolbarToolActions,
} from './app/sidebar/toCanvasViewportToolbarActions';
import { useCanvasOverlayVisibility } from './app/canvasNodes/useCanvasOverlayVisibility';
import { useVideoFreezeManager } from './hooks/useVideoFreezeManager';
import { useDoodleExport } from './app/doodleExport/useDoodleExport';
import { useDoodleSelection } from './app/doodleSelection/useDoodleSelection';
import { useCanvasDoodleTool } from './app/doodleTool/useCanvasDoodleTool';
import { useCanvasTextTool } from './app/textTool/useCanvasTextTool';
import { useLightboxPresentation } from './app/lightboxPresentation/useLightboxPresentation';
import { useKlingCallbackConnection } from './hooks/useKlingCallbackConnection';
import { useCanvasProjectPersistence } from './app/projectPersistence/useCanvasProjectPersistence';
import { useProjectOssBackup } from './hooks/useProjectOssBackup';
import {
    generateId,
    keepFirstById,
} from './utils/helpers';
import { testDesktopJimengSuperResConnection as onTestJimengSuperResConnection } from './services/jimengSuperResConnectionTest';
import { useNodeDragWindowSession } from './app/nodeDragWindow/useNodeDragWindowSession';
import { isCanvasLocalCacheMode } from './utils/canvasStorageMode';

import { attachCanvasStorageModeReconcileListener } from './utils/canvasStorageModeReconcile';
import {
    isGlobalOssUploadEnabled,
    isLocalVideoOriginalUrl,
    resolveGlobalOssThumbnailToOriginalUrl,
} from './utils/globalOssMaterial';
import {
    referenceStripIdentityKey,
} from './utils/connectedReferenceStripUtils';
import {
    persistHistoryToStorage,
    registerHistoryNodePromptLookup,
    registerHistoryPromptByPreviewLookup,
} from './utils/historyPersistence';
import { normalizeGenNodeDisplayNames } from './utils/projectAssetManifest';
import { useCanvasMediaDemo } from './app/mediaDemo/useCanvasMediaDemo';
import type { SkillToWorkflowResult } from './services/skillToWorkflow.service';
import type { AgentNodeIdContext } from './utils/canvasAgentNodeIdResolve';
import { 
    PERFORMANCE_CONFIG,
    getZoomClassName,
} from './config';
import { STORAGE_KEYS } from './config/nodeDefaults';
import { buildCollapsedGroupEndpointsAtAnchor } from './utils/groupHelpers';
import { isCollapsedStackCard, isCollapsedStackMember, pruneGroupsAfterNodeDeletion } from './utils/pileCascade';
import { syncMirroredCanvasSelectedNodeIds } from './utils/canvasSelectionGuard';
import { setCanvasAlignmentGuides } from './utils/canvasStore';
import {
    getCanvasPanning,
    getCanvasZooming,
    isCanvasViewInteracting,
    isCanvasNodeResizeActive,
    isCanvasPanPending,
    publishCanvasViewPanFrame,
    discardDeferredCanvasReactUpdates,
    resetCanvasInteracting,
    setCanvasPanning,
    setCanvasZooming,
    beginCanvasInteracting,
    endCanvasInteracting,
    setActiveNodeDragIds,
    clearActiveNodeDragIds,
} from './utils/canvasDragState'; // 【性能优化】拖动/缩放状态管理
import { isCanvasWindowResizing } from './utils/canvasWindowResize';
import {
    beginPileCollectionEdgeDrag,
    endPileCollectionEdgeDrag,
    isPileCollectionEdgeDragActive,
    movePileCollectionEdgeDrag,
} from './app/pileDrag/pileCollectionDragEdges';
import {
    getCanvasJsSuspendLevel,
    subscribeCanvasJsSuspend,
    type CanvasJsSuspendLevel,
} from './utils/canvasJsSuspend';
import {
    canvasPointerEventToWorld,
} from './utils/canvasRenderScale';
import { useCanvasViewportLifecycle } from './app/canvasNodes/useCanvasViewportLifecycle';
import {
    migrateLegacyCompactPerformancePanel,
    migrateCanvasMediaTileDebugPrefs,
} from './utils/performancePanelPrefs';

import { useCanvasQuerySnapshot } from './app/nodeServices/useCanvasQuerySnapshot';
import { useCanvasNodeDirtyVersions } from './app/nodeServices/useCanvasNodeDirtyVersions';
import { useCanvasGroupConnectionProjection } from './app/canvasConnection/useCanvasGroupConnectionProjection';
import { useCanvasConnectionPresentation } from './app/canvasConnection/useCanvasConnectionPresentation';
import { isDenseGraphPolicy } from './utils/graphFocusNodes';
import { formatViewportTransform, applyCanvasWorldViewTransform, applyCanvasWorldPanTransform } from './utils/viewportTransform';
import { applyCanvasGridPan } from './utils/canvasGridWorld';
import type { 
    Theme, 
    CanvasNode, 
    Connection, 
    NodeGroup,
    HistoryItem, 
    ViewState,
    AiRoleLibraryItem,
} from './types';
import type { CanvasDoodleStroke, CanvasTextBox } from './app/canvasDoodle';

// 顶层纯类型 + 纯函数已移到 src/app/canvasDoodle.ts，保持原行为不变
import { AppCanvasChrome } from './app/AppCanvasChrome';
import {
    toAppCanvasChatParams,
    toAppCanvasHeaderParams,
    toAppCanvasModalParams,
    toAppCanvasOverlayParams,
    toAppCanvasShellVisual,
    toAppCanvasViewportHosts,
    toAppCanvasWorldStage,
} from './app/toAppCanvasChromeBindings';
import { useAppGlobalEffects } from './app/useAppGlobalEffects';
import { useKlingO1AndDownloadEvents } from './app/useKlingO1AndDownloadEvents';
import { useRefreshMjImage } from './app/useRefreshMjImage';
import { useTauriWindowCloseWarning } from './app/useTauriWindowCloseWarning';
import { useCanvasPanelLayout } from './app/useCanvasPanelLayout';
import {
    useCanvasInteractionController,
    useCanvasViewportProjection,
} from './app/useCanvasInteractionController';
import { useCanvasNodeRenderStage } from './app/useCanvasNodeRenderStage';
import { useCanvasStageBindings } from './app/useCanvasStageBindings';
import {
    useCanvasSelectionGroupBindings,
} from './app/useCanvasSelectionGroupBindings';
import {
    toCanvasSelectionGroupDocument,
    toCanvasSelectionGroupSession,
} from './app/canvasNodes/toCanvasSelectionGroupHostBindings';
import { useCanvasAnnotationDocument } from './app/canvasAnnotation/useCanvasAnnotationDocument';
import { selectionBoundsForIds } from './app/doodleSelection/doodleSelectionGeometry';
import { useCanvasEventSelectionBindings } from './app/useCanvasEventSelectionBindings';
import {
    cancelCanvasConnectionGesture,
    useCanvasConnectionSession,
} from './app/canvasConnection/useCanvasConnectionSession';
import { isCanvasWireDragActive } from './app/canvasInteraction/canvasPointerMoveSession';
import { toCanvasEventsHost } from './app/canvasInteraction/toCanvasEventsHostBindings';
import { useCanvasConnectionStartActions } from './app/canvasConnection/useCanvasConnectionStartActions';
import { useCanvasConnectionDial } from './app/canvasConnection/useCanvasConnectionDial';
import { useCanvasNodeCreation } from './app/canvasNodes/useCanvasNodeCreation';
import type { CanvasAgentAction } from './app/canvasAgent/canvasAgentActionRuntime';
import { useCanvasAgentController } from './app/canvasAgent/useCanvasAgentController';
import { CanvasAgentBackgroundGeneration } from './app/canvasAgent/CanvasAgentBackgroundGeneration';
import { useCanvasAgentSnapshots } from './app/canvasAgent/useCanvasAgentSnapshots';
import { useCanvasAgentSession } from './app/canvasAgent/useCanvasAgentSession';
import { toCanvasAgentChatHookBindings } from './app/canvasAgent/canvasAgentSession';
import { useChatAgentCreativeProjectSync } from './app/canvasAgent/useChatAgentCreativeProjectSync';
import { useCanvasAssetDrop } from './app/assetDrop/useCanvasAssetDrop';
import { useMediaSendActions } from './app/mediaSend/useMediaSendActions';
import { registerWorkspaceBrowserCanvasSend } from './app/workspaceBrowser/workspaceBrowserCanvasSend';
import { useGenerationHistoryView } from './app/history/useGenerationHistoryView';
import { useCommonCreateMenuTypeIds } from './app/canvasNodes/useCommonCreateMenuTypeIds';
import { useCanvasSideLibraries } from './app/sidebar/useCanvasSideLibraries';
import { useProjectNameEditor } from './app/projectLifecycle/useProjectNameEditor';



function stopToolbarPointerEvent(event?: React.MouseEvent): void {
    if (!event) return;
    event.preventDefault();
    event.stopPropagation();
}

export default function App() {
    return <CanvasHelpProvider><AppCanvas /></CanvasHelpProvider>;
}

function AppCanvas() {
    const projectMemoryOpen = useIsProjectMemoryPanelOpen();
    // 空闲时预热 3D 导演台站立 FBX（~3.4MB）：首次打开即可直接显示完整模型
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number };
        const run = () => {
            void import('./app/preloadDirector3dAssets').then((m) => m.preloadDirector3dAssets());
        };
        if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(run, { timeout: 6000 });
        else setTimeout(run, 3000);
    }, []);

    const [, setStoredTheme] = useLocalStorage<Theme>(STORAGE_KEYS.THEME, 'dark');
    const sidebarTheme = useStudioSidebarTheme();
    const designTheme = studioDesignTheme(sidebarTheme.mode);
    const theme = studioSidebarTone(resolveStudioSidebarSurface(sidebarTheme));
    const setTheme = useCallback<React.Dispatch<React.SetStateAction<Theme>>>((next) => {
        const value = typeof next === 'function' ? next(theme) : next;
        setStudioSidebarThemeMode(value);
        setStoredTheme(value);
    }, [theme, setStoredTheme]);
    const {
        showCanvasGrid,
        setCanvasGridSpacing,
        setCanvasGridDotSize,
        effectiveCanvasGridSpacing,
        effectiveCanvasGridDotSize,
        showCanvasSnap,
        followDownstreamOnDrag,
        showCanvasMinimap,
        hideAllInputImagePreviews,
        showAllCanvasConnections,
        connectionHitWidth,
        setConnectionHitWidth,
        showAlignmentGuides,
        locateAnimationMaxNodes,
        setLocateAnimationMaxNodes,
        showCanvasBgGlow,
        showNodeDeleteButton,
        enableConnectWireTilt,
        enableConnectWireMarquee,
        enableGenerationConnectionFlow,
        generationConnectionFlowMode,
        connectionFlowSettings,
        setConnectionFlowSettings,
        enableGenerationNodeAnimation,
        generationNodeAnimationMode,
        showCanvasGenerationTimer,
        connectionLineStrokeWidth,
        setConnectionLineStrokeWidthRaw,
        connectionLineOpacityPercent,
        setConnectionLineOpacityPercentRaw,
        connectionLineColorDark,
        setConnectionLineColorDark,
        connectionLineColorLight,
        setConnectionLineColorLight,
        canvasBgColorLight: storedCanvasBgColorLight,
        setCanvasBgColorLight: setStoredCanvasBgColorLight,
        canvasBgColorDark: storedCanvasBgColorDark,
        setCanvasBgColorDark: setStoredCanvasBgColorDark,
        handleCanvasGridToggle,
        handleCanvasSnapToggle,
        handleFollowDownstreamOnDragToggle,
        handleCanvasMinimapToggle,
        handleShowAllCanvasConnectionsToggle,
        handleHideAllInputImagePreviewsToggle,
        handleAlignmentGuidesToggle,
        handleCanvasBgGlowToggle,
        handleNodeDeleteButtonToggle,
        handleEnableConnectWireTiltToggle,
        handleEnableConnectWireMarqueeToggle,
        handleEnableGenerationConnectionFlowToggle,
        handleGenerationConnectionFlowModeChange,
        handleEnableGenerationNodeAnimationToggle,
        handleGenerationNodeAnimationModeChange,
        handleCanvasGenerationTimerToggle,
    } = useCanvasDisplayPrefs();
    const globalCanvasBackground = designTheme?.background ?? (sidebarTheme.mode === 'custom' ? sidebarTheme.customColor : undefined);
    const canvasBgColorLight = globalCanvasBackground ?? storedCanvasBgColorLight;
    const canvasBgColorDark = globalCanvasBackground ?? storedCanvasBgColorDark;
    const setCanvasBgColorLight = useCallback<typeof setStoredCanvasBgColorLight>((next) => {
        const value = typeof next === 'function' ? next(canvasBgColorLight) : next;
        if (globalCanvasBackground) { setStudioSidebarThemeMode('light'); setStoredTheme('light'); }
        setStoredCanvasBgColorLight(value);
    }, [globalCanvasBackground, canvasBgColorLight, setStoredTheme, setStoredCanvasBgColorLight]);
    const setCanvasBgColorDark = useCallback<typeof setStoredCanvasBgColorDark>((next) => {
        const value = typeof next === 'function' ? next(canvasBgColorDark) : next;
        if (globalCanvasBackground) { setStudioSidebarThemeMode('dark'); setStoredTheme('dark'); }
        setStoredCanvasBgColorDark(value);
    }, [globalCanvasBackground, canvasBgColorDark, setStoredTheme, setStoredCanvasBgColorDark]);
    // 对齐线只由 CanvasConnectionLayer 内的 AlignmentGuidesOverlay 订阅 canvasStore：
    // 拖动中引导线变化不再触发 App 整树重渲染。
    const setAlignmentGuides = setCanvasAlignmentGuides;
    useEffect(() => {
        if (!showAlignmentGuides) setCanvasAlignmentGuides([]);
    }, [showAlignmentGuides]);
    const [canvasFadedIn, setCanvasFadedIn] = useState(false);
    // 【文本工具】需在 useCallback/useEffect 之前声明，避免 TDZ
    const [activeTool, setActiveTool] = useState('select');
    const canvasAnnotation = useCanvasAnnotationDocument(activeTool);
    const {
        canvasTextBoxes,
        setCanvasTextBoxes,
        canvasDoodleStrokes,
        setCanvasDoodleStrokes,
        canvasDoodleStrokesRef,
        canvasTextBoxesRef,
        lastPenPointerDownAtRef,
        doodleSubTool,
        setDoodleSubTool,
        doodleBrushColor,
        setDoodleBrushColor,
        doodleBrushWidth,
        setDoodleBrushWidth,
        doodleEraserWidth,
        setDoodleEraserWidth,
        selectedDoodleIds,
        setSelectedDoodleIds,
        canvasDoodleBrushOrEraserPassthrough,
        editingCanvasTextId,
        setEditingCanvasTextId,
        selectedCanvasTextId,
        setSelectedCanvasTextId,
        skipCanvasTextClearOnClickRef,
    } = canvasAnnotation;

    const {
        configs: apiConfigs,
        globalApiKey,
        globalBaseUrl, // 新增
        activeEndpoint,
        jimengSuperResUrl,
        jimengSuperResApiKey,
        getEndpoints,
        updateConfig,
        updateConfigs,
        setGlobalApiKey,
        setGlobalBaseUrl,
        applyGlobalBaseUrlFromPicker,
        switchEndpoint,
        setJimengSuperResUrl,
        setJimengSuperResApiKey,
    } = useApiConfig();

    useAppGlobalEffects({
        theme,
        enableGenerationNodeAnimation,
        generationNodeAnimationMode,
        setCanvasFadedIn,
        apiConfigs,
        globalApiKey,
        toastSuccess,
        toastError,
    });

    // 功能可见性管理
    const {
        showBaseUrl,
        showGeminiImageOfficialModels,
        filterModels,
    } = useFeatureVisibility();

    const {
        agentApiConfigs,
        genNodeApiConfigs,
        chatApiConfigs,
        visibleImageConfigs,
        expandImageConfigs,
        platformGroupTokens,
        platformPricing,
        isModelHiddenInList,
        setModelHiddenInList,
        clearHiddenModelsInList,
        showHiddenModelsInGenNodes,
        setShowHiddenModelsInGenNodes,
    } = useCanvasModelCatalog({
        apiConfigs,
        globalBaseUrl,
        filterModels,
    });

    // 【新增】初始化可灵 O1 Callback 连接
    useKlingCallbackConnection({ enabled: false });

    const [nodes, setNodes] = useCanvasDocumentState([]);
    const {
        connections,
        setConnections,
        connectionsRef,
        groups,
        setGroups,
        groupsRef,
        selectedGroupId,
        setSelectedGroupId,
        selectedGroupIdRef,
    } = useCanvasGraphDocument({
        preserveConnectionsRef: () => !isCanvasAgentDocumentLive(),
    });
    const didNormalizeGenNodeNamesRef = useRef(false);
    useEffect(() => {
        if (didNormalizeGenNodeNamesRef.current || nodes.length === 0) return;
        const next = normalizeGenNodeDisplayNames(nodes);
        didNormalizeGenNodeNamesRef.current = true;
        if (next.some((n, i) => n.nodeName !== nodes[i]?.nodeName)) {
            setNodes(next);
        }
    }, [nodes, setNodes]);
    
    const { nodesMap, nodeIndex, dataVersion, nodeDocument } = useCanvasQuerySnapshot(nodes, connections);

    // 【恢复 1-99 节点行为】不再按节点数量自动切换性能预设，保持用户手动选择
    
    const {
        view,
        setView,
        viewRef,
        canvasWorldRef,
        viewportSize,
        viewportResizeCommitRef,
        canvasInteractionActive,
        canvasViewPanning,
        isViewportZooming,
        commitCanvasViewImmediate,
        reconcileCanvasViewportFromRef,
    } = useCanvasInteractionController();
    const [isZoomLocked, setIsZoomLocked] = useState(false); // 【新增】缩放锁定状态
    const [hideConnections, setHideConnections] = useState(false); // 【新增】隐藏连接线状态
    
    const {
        selectedNodeId,
        setSelectedNodeId,
        selectedNodeIds,
        setSelectedNodeIds,
        selectedNodeIdRef,
        selectedNodeIdsRef,
        selectedConnectionId,
        setSelectedConnectionId,
        selectedConnectionIdRef,
        showCollectionForBoxSelect,
        setShowCollectionForBoxSelect,
        showBoxSelectBounds,
        setShowBoxSelectBounds,
    } = useCanvasSelectionDocument();

    // 定位节点时的余波呼吸动效（淡色环）
    const [focusRippleNodeId, setFocusRippleNodeId] = useState<string | null>(null);
    const [focusRippleNonce, setFocusRippleNonce] = useState(0);
    const director3DNodeIdRef = useRef<string | null>(null);
    const directorAgentHooksRef = useRef<{ open: (nodeId: string) => void; sendScreenshot: (dataUrl: string, cameraName: string) => Promise<string | undefined> }>({
        open: () => {}, sendScreenshot: async () => undefined,
    });
    const director3DJustClosedRef = useRef(false);
    const previsStageNodeIdRef = useRef<string | null>(null);
    const previsStageJustClosedRef = useRef(false);

    const { session: canvasPickSession, compactTargetId: compactRefCanvasPickTargetGenNodeId,
        storyboardTarget: storyboardShotCanvasPick } = useCanvasPickSession();
    const { compactTargetRef: compactRefPickTargetRef, storyboardTargetRef: storyboardShotPickRef,
        inputTypeRef: compactRefPickInputTypeRef,
        cancelStoryboard: dismissStoryboardShotCanvasPick } = canvasPickSession;
    const compactRefCanvasPickTargetNode = useMemo(
        () => compactRefCanvasPickTargetGenNodeId == null ? null : nodeIndex.firstById.get(compactRefCanvasPickTargetGenNodeId) ?? null,
        [nodeIndex, compactRefCanvasPickTargetGenNodeId],
    );
    /** Ctrl+C / Ctrl+V 从剪贴板写入绘画/视频节点提示词成功后，目标节点显示「麻衣已为你替换提示词」 */
    const [clipboardPromptReplaceTip, setClipboardPromptReplaceTip] = useState<{ nodeId: string; nonce: number } | null>(null);
    /** 画布点选参考图完成后，触发精简面板重新展开 */
    const [compactCanvasPickResumeSnap, setCompactCanvasPickResumeSnap] = useState<{ genNodeId: string; t: number } | null>(null);
    const canvasContentRef = useRef<HTMLDivElement>(null);

    useNodeLayout({
        nodes,
        connections,
        selectedNodeIds,
        setNodes,
    });

    const { handleAlign, handleArrangeSelected, handleArrangeGroup } = useCanvasArrangeCommands({
        nodes,
        groups,
        selectedNodeId,
        selectedNodeIds,
        setNodes,
    });

    // 【内存优化】延迟初始化历史记录，减少启动时内存占用
    // 先使用空数组，在首屏渲染后再加载历史记录
    const { history, historyRef, historyHydratedRef, setHistory, setHistoryFromStorage } = useHistoryState();
    const generationHistoryByNodeId = useGenerationHistoryView({ history, connections, setNodes });
    const generationDocument = useGenerationDocumentSession();
    useLayoutEffect(() => {
        reconcileEditLayerHistoryNodes(generationDocument, nodesMap);
    }, [generationDocument, nodesMap]);

    const { handleRefreshVideo, handleRefreshAudio, handleRefresh3d, handleRefreshFalImage, handleRefreshComfyTask, autoRefreshRhComfyOnMount, autoRefreshInFlightImageTasksOnMount } = useTaskRefresh({
        apiConfigs,
        globalApiKey,
        setHistory,
        setNodes,
        connections,
        documentSession: generationDocument,
    });

    useKlingO1AndDownloadEvents({
        history,
        setHistory,
        setNodes,
        handleRefreshVideo,
        autoRefreshRhComfyOnMount,
        autoRefreshInFlightImageTasksOnMount,
    });

    const handleRefreshMjImage = useRefreshMjImage({
        nodes,
        connections,
        setHistory,
        setNodes,
        generateId,
        toastError,
        toastLoading,
        updateToast,
        documentSession: generationDocument,
    });

    const canvasAgentSession = useCanvasAgentSession({
        platformGroupTokens,
        platformPricing,
    });
    // 当前画布项目 ID，供 Agent 会话记忆隔离使用。
    const currentProjectIdRef = useRef<string | null>(null);
    const {
        chatSessions,
        setChatSessions,
        currentChatId,
        setCurrentChatId,
        setIsChatOpen,
        chatWidth,
        chatFontSize,
        setChatFontSize,
        chatModel,
        setChatModel,
        chatPlatformGroup,
        setChatPlatformGroup,
        localSkillChatModel,
        setLocalSkillChatModel,
        localSkillPlatformGroup,
        setLocalSkillPlatformGroup,
        chatWebSearchEnabled,
        setChatWebSearchEnabled,
        chatApiProtocol,
        setChatApiProtocol,
        chatGeminiApiFormat,
        setChatGeminiApiFormat,
        chatReasoningEffort,
        setChatReasoningEffort,
        chatUseAliyunOss,
        setChatUseAliyunOss,
        chatOssImageBase64,
        setChatOssImageBase64,
        isChatSending,
        sendingChatSessionIds,
        isResizingChat,
        historyMessageCount,
        setHistoryMessageCount,
        chatPanelMode,
        setChatPanelMode,
        chatAgentGenPrefs,
        setChatAgentGenPrefs,
        resolveAgentChoice,
        patchChatMessage,
        bindLocalSkillRoot,
        addLocalSkillWorkspace,
        openLocalSkillWorkspace,
        removeLocalSkillWorkspace,
        localSkillWorkspaces,
        localSkillPermission,
        setLocalSkillPermission,
        undoLocalSkillEdit,
        reviewLocalSkillFile,
        deleteChatSession,
        deleteChatMessages,
        createNewChat,
        renameChatSession,
        sendChatMessage,
        startSkillCreatorFromChat,
        cancelChatSend,
        resendChatMessage,
        handleChatResizeStart,
        sessionsForCurrentMode,
        chatSessionsForHistory,
        chatSessionLastTsById,
        selectChatSession,
    } = useChat({
        apiConfigs: chatApiConfigs,
        globalApiKey,
        ...toCanvasAgentChatHookBindings(canvasAgentSession),
        canvasDocument: generationDocument,
    });
    canvasAgentSession.session.preferencesRef.current = chatAgentGenPrefs;

    const {
        lightboxItem,
        lightboxOpen,
        setLightboxItem,
        setLightboxOpen,
        setSettingsOpen,
        setHistoryOpen,
        setBatchManageOpen,
        createCharacterOpen,
        setCreateCharacterOpen,
        skillWorkflowSession,
    } = useModals();

    const { historyHasMore, handleLoadMoreHistory } = useHistoryLoading({
        readNodes: () => nodesRef.current, historyRef, hydratedRef: historyHydratedRef, setHistoryFromStorage,
    });

    const lightboxOpenRef = useRef(false);
    lightboxOpenRef.current = lightboxOpen;
    
    // 【从 Skill 生成工作流】打开弹窗时预填的文本（如从 Chat 传入）
    const handleOpenSkillToWorkflow = useCallback((initialSkillText = '') => {
        skillWorkflowSession.open(initialSkillText || '', generationDocument);
    }, [skillWorkflowSession, generationDocument]);
    const handleOpenEmptySkillToWorkflow = useCallback(() => {
        handleOpenSkillToWorkflow('');
    }, [handleOpenSkillToWorkflow]);

    // 常用节点配置仍由应用共享，弹窗开关由菜单宿主管理。
    const [commonCreateMenuTypeIds, setCommonCreateMenuTypeIds] = useCommonCreateMenuTypeIds();
    
    const {
        contextMenu,
        setContextMenu,
        frameContextMenu,
        setFrameContextMenu,
        historyContextMenu,
        setHistoryContextMenu,
        setSelectionContextMenu,
        previewContextMenu,
        setPreviewContextMenu,
        inputImageContextMenu,
        setInputImageContextMenu,
        setCroppingNodeId,
    } = useContextMenus();
    
    const {
        isDownloading,
        downloadProgress,
        setIsDownloading,
        setDownloadProgress,
        handleDownloadFile,
        getCancellationToken,
        startDownload,
        cancelDownload,
    } = useDownload();
    
    const [activeShot] = useState<{ nodeId: string | null; shotId: string | null }>({ nodeId: null, shotId: null });
    const frameSelectionRef = useRef<Record<string, number>>({});
    const projectIOProgress = useProjectIOProgress();
    
    // 【新增】画布全屏模式状态
    const [isCanvasFullscreen, setIsCanvasFullscreen] = useState(false);
    const canvasContainerRef = useRef<HTMLDivElement>(null);

    const {
        apiTestProgress,
        apiStatus,
        testApiConnection,
    } = useApiTesting({
        apiConfigs,
        globalApiKey,
    });

    // 【修复】立即从 localStorage 加载常用提示词库，避免刷新画布后丢失；与 Agent 节点共用同一存储
    const promptLibraryServices = useCanvasPromptLibraryServices();


    const {
        characterLibrary,
        setCharacterLibrary,
        characterLibraryLoaded,
        klingSubjectLibrary,
        setKlingSubjectLibrary,
        rhAppLibrary,
        setRhAppLibrary,
    } = useCanvasSideLibraries();
    const {
        projectNameComprehensive,
        setProjectNameComprehensive,
        setProjectNameCompact,
        isEditingProjectName,
        setIsEditingProjectName,
        showNewProjectSaveHint,
        setShowNewProjectSaveHint,
        projectNameInputRef,
        isEditingProjectNameRef,
        syncProjectNameToManagerRef,
        finishEditingProjectName,
    } = useProjectNameEditor();

    const {
        localCacheServerConnected,
        localServerConfig,
        setLocalServerConfig,
        localCacheSettingsOpen,
        setLocalCacheSettingsOpen,
    } = useLocalCache();

    const {
        isPanning,
        setIsPanning,
        isDragging,
        setIsDragging,
        dragNodeId,
        setDragNodeId,
        resizingNodeId,
        setResizingNodeId,
        resizeDirection,
        setResizeDirection,
    } = useCanvasPointerSession();
    /** Tab 隐藏 / 深度闲置挂起：驱动媒体轻壳与非必要轮询降载 */
    const [jsSuspendLevel, setJsSuspendLevel] = useState<CanvasJsSuspendLevel>(() => getCanvasJsSuspendLevel());
    useEffect(() => subscribeCanvasJsSuspend(setJsSuspendLevel), []);
    const {
        connectingSource,
        setConnectingSource,
        connectingTarget,
        setConnectingTarget,
        connectingInputType,
        setConnectingInputType,
        multiConnectingSourceIds,
        setMultiConnectingSourceIds,
        multiConnectingTargetIds,
        setMultiConnectingTargetIds,
    } = useCanvasConnectionSession();
    // 本地 Blob 大图拖动只移动 DOM transform，不切换完整节点树。
    const localCacheNodeDragActive = isCanvasLocalCacheNodeDragActive(
        isCanvasLocalCacheMode(),
        isDragging,
        dragNodeId,
    );
    const nodeRenderStage = useCanvasNodeRenderStage({
        nodeCount: nodes.length,
        localCacheNodeDragActive,
        isDragging,
        dragNodeId,
        resizingNodeId,
        connectingSource,
        connectingTarget,
    });
    /**
     * 拉线起手时的世界坐标已经由 mousePosRef 跟踪（热路径唯一真源），
     * 这里原来是一个被丢弃的 useState：每次从端口起手都会 set 一个新对象，
     * 在用户按下的同一帧额外触发一次 App 级重渲染。保留同名 no-op 以兼容下游 props。
     */
    const setMousePos = useCallback<React.Dispatch<React.SetStateAction<{ x: number; y: number }>>>(
        () => {},
        [],
    );
    const {
        isSelecting,
        setIsSelecting,
        selectionBox,
        setSelectionBox,
        isSelectingRef,
    } = useCanvasMarqueeSession();
    const [cropSelectModeNodeId, setCropSelectModeNodeId] = useState<string | null>(null);
    const [markerModeNodeId, setMarkerModeNodeId] = useState<string | null>(null);
    /** 涂鸦画板绘制中禁用节点边缘拉伸和拖拽。 */
    const [doodleDrawingNodeId, setDoodleDrawingNodeId] = useState<string | null>(null);
    const clearBatchConnectionPreview = useCallback(() => {
        setMultiConnectingSourceIds(null); setMultiConnectingTargetIds(null);
    }, [setMultiConnectingSourceIds, setMultiConnectingTargetIds]);
    const batchConnection = useBatchConnectionController({
        document: generationDocument, nodes, selectedNodeIds,
        selecting: isCanvasMarqueeSelecting(isSelecting, selectionBox), showBoxBounds: showBoxSelectBounds, menu: contextMenu,
        projectPointer: point => canvasPointerEventToWorld(
            point.x, point.y, viewRef.current, canvasRef.current, { allowLayoutRead: false },
        ),
        clearPreview: clearBatchConnectionPreview,
    });
    const {
        forwardSelection: multiImageSelection, reverseSelection: reverseBatchSelection,
        boxSourceIds: boxSelectBatchConnectSourceIds, reverseActive: reverseBatchConnectionActive,
        sync: syncBatchConnectionModeFromMouse, reset: clearBatchConnectionCandidate,
        pointer: batchConnectionPointer,
    } = batchConnection;

    useEffect(() => {
        const handler = (e: Event) => setCropSelectModeNodeId((e as CustomEvent<string | null>).detail);
        window.addEventListener('cropSelectModeChange', handler);
        return () => window.removeEventListener('cropSelectModeChange', handler);
    }, []);

    const [freeSplitModalOpen, setFreeSplitModalOpen] = useState(false);
    const [gridSplitModalOpen, setGridSplitModalOpen] = useState(false);
    useEffect(() => {
        const handler = (e: Event) => setFreeSplitModalOpen(Boolean((e as CustomEvent<boolean>).detail));
        window.addEventListener('freeSplitModalChange', handler);
        return () => window.removeEventListener('freeSplitModalChange', handler);
    }, []);
    useEffect(() => {
        const handler = (e: Event) => setGridSplitModalOpen(Boolean((e as CustomEvent<boolean>).detail));
        window.addEventListener('gridSplitModalChange', handler);
        return () => window.removeEventListener('gridSplitModalChange', handler);
    }, []);

    useEffect(() => {
        const handler = (e: Event) => setMarkerModeNodeId((e as CustomEvent<string | null>).detail);
        window.addEventListener('markerModeChange', handler);
        return () => window.removeEventListener('markerModeChange', handler);
    }, []);

    const canvasRef = useRef<HTMLDivElement>(null);
    const handleCloseHistoryPanel = useCallback(() => {
        closeHistoryPanel();
    }, []);
    const handleHistoryPanelContextMenu = useCallback((e: React.MouseEvent, item: HistoryItem) => {
        e.preventDefault();
        e.stopPropagation();
        const { worldX, worldY } = historyPanelClientToWorld(
            e.clientX,
            e.clientY,
            canvasRef.current?.getBoundingClientRect(),
            viewRef.current,
        );
        const fresh = historyRef.current.find((h) => String(h.id) === String(item.id)) ?? item;
        setHistoryContextMenu({
            visible: true,
            x: e.clientX,
            y: e.clientY,
            worldX,
            worldY,
            item: mergeHistoryPanelContextItem(fresh, item),
        });
    }, [setHistoryContextMenu]);
    /** client 坐标 → 画布世界坐标。热路径默认不读 layout：现场 getBoundingClientRect
     *  会在 canvas-panning / settle 脏窗口强制重排 2000+ 节点（拖动画布掉帧主因）。 */
    const clientToCanvasWorld = useCallback((
        clientX: number,
        clientY: number,
        options?: { allowLayoutRead?: boolean },
    ) => {
        return canvasPointerEventToWorld(
            clientX,
            clientY,
            viewRef.current,
            canvasRef.current,
            { allowLayoutRead: options?.allowLayoutRead ?? false },
        );
    }, []);
    const nodesRef = useRef(nodes);
    // 生成历史「当前项目」按画布节点反查；读 ref 避免拖动节点时重渲染侧栏
    const getHistoryCanvasNodes = useCallback(() => nodesRef.current, []);
    // 新节点提交的同一帧即可参与事件命中；不能等 useEffect，API 轮询繁忙时
    // effect 可能晚于用户的第一次按下，旧回调会把这次拖拽静默丢弃。
    // Agent 攒批期间 refs 领先 React，禁止用旧 nodes 盖回去（否则连线/提示词会丢）。
    if (isCanvasAgentDocumentLive()) {
        nodesRef.current = nodes;
    }
    useChatAgentCreativeProjectSync({
        nodes,
        nodesRef,
        chatSessions,
        currentChatId,
        setChatSessions,
    });
    useCanvasViewportLifecycle(nodes, nodesRef, canvasRef, commitCanvasViewImmediate);
    const getCanvasAtMentionItems = useCallback(
        () => collectCanvasAtMentionItems(nodesRef.current),
        [],
    );
    // 视窗外节点卸载后连线仍可能挂载：用 React 几何回退，避免对端无 cache/DOM 时拖动断线
    useEffect(() => {
        setNodeLayoutFallbackGetter((nodeId) => getCanvasNodeLayoutFallback(nodesRef.current, nodeId));
        return () => setNodeLayoutFallbackGetter(null);
    }, []);
    const cropSelectModeNodeIdRef = useRef<string | null>(null);
    const getCanvasRecipeContext = useCallback(() => ({
        nodes: nodesRef.current,
        connections: connectionsRef.current,
    }), []);
    useEffect(() => {
        setProductionRecipeCanvasContextProvider(getCanvasRecipeContext);
        return () => setProductionRecipeCanvasContextProvider(null);
    }, [getCanvasRecipeContext]);
    /** 与 ConnectionsLayer 实际挂载的连线一致；平移/缩放/DOM 刷新时只更新这些，避免全量 connections 卡顿 */
    const visibleConnectionsRef = useRef<Connection[]>([]);
    const savedProjectSignatureRef = useRef('');
    const multiNodeDragStartPos = useRef<{ nodes: Map<string, { x: number; y: number }> } | null>(null);
    const mousePosRef = useRef({ x: 0, y: 0 });
    // 【分组功能】跟踪是否正在拖动分组
    const isDraggingGroupRef = useRef(false);
    const isResizingGroupFrameRef = useRef(false);
    const isDraggingSelectionBoundsRef = useRef(false);
    const cancelConnectingWireStateRef = useRef<() => void>(() => {});
    /** 节点创建/素材拖入可早于下方 useCanvasEvents 声明，借 ref 调用完整异常收尾。 */
    const forceEndCanvasInteractionRef = useRef<() => void>(() => {
        resetCanvasInteracting({ force: true });
    });
    const forceEndCanvasInteraction = useCallback(
        () => forceEndCanvasInteractionRef.current(),
        [],
    );
    const connectingLineRef = useRef<SVGGElement>(null);
    const connectingLineReverseRef = useRef<SVGGElement>(null);
    
    const svgContainerRef = useRef<SVGSVGElement>(null);
    // 【框选性能】直接 DOM 更新用，避免 mousemove 时 setState 触发整树重渲染
    const selectionBoxDivRef = useRef<HTMLDivElement>(null);
    
    // 移除了 SelectionBoxOverlay 组件，框选功能已通过其他方式实现
    
    const { genInlineDirectorUiNodeIds, registerGenInlineDirectorUi, registerGenPromptPanelUi } = useCanvasNodeToolPanels();

    const canvasConnectionDial = useCanvasConnectionDial({
        selectedNodeId,
        selectedNodeIds,
        nodesRef,
        selectedNodeIdsRef,
        forceEndCanvasInteractionRef,
        setNodes,
        setConnections,
        setSelectedNodeId,
        setSelectedNodeIds,
        setConnectingSource,
        setConnectingTarget,
        setConnectingInputType,
        generateId,
    });
    const {
        connectionDial,
        handleShowConnectionDial,
        handleHideConnectionDial,
        handleConnectionDialSelect,
        clearConnectionDial,
    } = canvasConnectionDial;
    
    
    const generationTimers = useMemo(() => ({}), []);

    // 视觉「生成中」已下沉：CanvasNodeSlot 按 nodeId 订阅，
    // 连线层用 ConnectionsLayer 内的 useGlobalGeneratingVersion 订阅；不再镜像一份 App state，
    // 从而任务起/止不再依赖 App 扫描整份 history 再向下广播。
    
    const focusAnimation = useCanvasFocusAnimation({ document: generationDocument, viewRef, setView });
    const commitCanvasAgentView = useMemo(
        () => createCanvasAgentViewportFlight({
            getView: () => viewRef.current,
            start: (nextView, durationMs) => focusAnimation.start(nextView, durationMs),
            isInteracting: isCanvasViewInteracting,
            setTimer: (callback, delayMs) => window.setTimeout(callback, delayMs),
            clearTimer: (id) => window.clearTimeout(id),
        }),
        [focusAnimation],
    );
    const { centerViewToNode, centerViewToGroup } = useCanvasFocusNavigation({
        groups, nodesRef, viewRef, viewportSize,
        visibleViewport: {
            width: Math.max(1, viewportSize.width - (getIsChatOpen()
                ? Math.min(Math.max(0, chatWidth), Math.max(0, viewportSize.width - 1))
                : 0)),
            height: viewportSize.height,
        },
        focusAnimation,
        setSelectedGroupId, setSelectedNodeId, setSelectedNodeIds,
        setFocusRippleNodeId, setFocusRippleNonce,
        locateAnimationMaxNodes,
    });

    useEffect(() => {
        if (!focusRippleNodeId) return;
        const t = window.setTimeout(() => setFocusRippleNodeId(null), 2200);
        return () => window.clearTimeout(t);
    }, [focusRippleNodeId, focusRippleNonce]);

    useEffect(() => {
        const uniqueNodes = keepFirstById(nodes);
        if (uniqueNodes !== nodes) {
            if (import.meta.env.DEV) {
                console.warn('[App] 发现重复的画布节点ID，已自动过滤');
            }
            setNodes(uniqueNodes);
        }
        if (isCanvasAgentDocumentLive()) {
            nodesRef.current = uniqueNodes;
        }
        cropSelectModeNodeIdRef.current = cropSelectModeNodeId;
        // 【删除】原来这里会按 view 反向回写 viewRef.current。
        // ▶ 该回写的闭包里 view 可能是过期值（缩放刚 commit 但 React 还没 propagate），
        //   在 nodes/connections 等其它 state 触发本 effect 时会把 viewRef 覆盖成旧 zoom，
        //   导致下一次 useLayoutEffect 用旧 viewRef 写 DOM 一帧 → 缩放结束弹一下。
        // viewRef 已由 useCanvasZoom / pan / minimap / animate 直写，无需再从 view 反向同步。
    }, [nodes, cropSelectModeNodeId]);

    // 生成历史复制提示词：磁盘若曾被冷索引截断，回退到画布源节点 / 预览前缀匹配（兼容 @1 ↔ 图片1）
    useEffect(() => {
        registerHistoryNodePromptLookup((sourceNodeId) => {
            const node = nodesRef.current.find((n) => n.id === sourceNodeId);
            const prompt = node?.prompt;
            return typeof prompt === 'string' && prompt.trim() ? prompt : undefined;
        });
        registerHistoryPromptByPreviewLookup((preview) => {
            return matchFullPromptByPreviewPrefix(
                preview,
                nodesRef.current
                    .filter((n) => n.type === 'gen-image' || n.type === 'gen-video')
                    .map((n) => n.prompt),
            );
        });
        return () => {
            registerHistoryNodePromptLookup(null);
            registerHistoryPromptByPreviewLookup(null);
        };
    }, []);

    useEffect(() => {
        return attachCanvasStorageModeReconcileListener({
            setNodes,
            getNodes: () => nodesRef.current,
            toast: {
                loading: toastLoading,
                success: toastSuccess,
                error: toastError,
                remove: removeToast,
            },
        });
    }, [setNodes, toastLoading, toastSuccess, toastError, removeToast]);

    useCanvasClipboardPromptInput({
        document: generationDocument, nodes, nodesRef, selectedNodeIdsRef, setNodes,
        isBlocked: () => lightboxOpenRef.current || !!compactRefPickTargetRef.current ||
            !!storyboardShotPickRef.current || !!cropSelectModeNodeIdRef.current,
        applied: nodeId => setClipboardPromptReplaceTip({ nodeId, nonce: Date.now() }),
        error: toastError,
    });

    useEffect(() => {
        const handleAddConnection = (e: Event) => {
            const customEvent = e as CustomEvent;
            const { from, to, inputType } = customEvent.detail;
            
            if (from && to) {
                setConnections(prev => {
                    const port = !inputType || inputType === 'default' ? 'default' : inputType;
                    const exists = prev.some((c) => {
                        const cPort = !c.inputType || c.inputType === 'default' ? 'default' : c.inputType;
                        return c.from === from && c.to === to && cPort === port;
                    });
                    
                    if (exists) return prev;
                    
                    return [...prev, {
                        id: `conn-${Date.now()}`,
                        from,
                        to,
                        ...(port !== 'default' ? { inputType: port } : {}),
                    }];
                });
            }
        };
        
        window.addEventListener('addConnection', handleAddConnection);
        
        return () => {
            window.removeEventListener('addConnection', handleAddConnection);
        };
    }, []);



    const nodeCount = nodes.length;
    const {
        nodesVisibilityView,
        canvasViewportFrozen,
        zoomViewSettling,
        canvasInnerViewport,
        handleViewportBarZoomChange,
        isViewportTransforming,
    } = useCanvasViewportProjection({
        view,
        viewRef,
        viewportSize,
        chatWidth,
        isPanning,
        canvasViewPanning,
        isViewportZooming,
        commitCanvasViewImmediate,
    });
    useEffect(() => {
        migrateLegacyCompactPerformancePanel();
        migrateCanvasMediaTileDebugPrefs();
    }, []);
    const canvasEmptyState = useCanvasEmptyStateSession({
        activeTool,
    });

    const connectingNodeIds = useMemo(() => {
        const ids = new Set<string>();
        if (connectingSource) ids.add(connectingSource);
        if (connectingTarget) ids.add(connectingTarget);
        multiConnectingSourceIds?.forEach((id) => ids.add(id));
        multiConnectingTargetIds?.forEach((id) => ids.add(id));
        return ids;
    }, [connectingSource, connectingTarget, multiConnectingSourceIds, multiConnectingTargetIds]);

    /** 拉线中已同口连过、不可再叠边的节点（模糊 + 降亮度） */
    const duplicateBlockedNodeIds = useMemo(
        () =>
            collectDuplicateBlockedNodeIds({
                connections,
                connectingSource,
                connectingTarget,
                connectingInputType,
                multiConnectingSourceIds,
                multiConnectingTargetIds,
            }),
        [
            connections,
            connectingSource,
            connectingTarget,
            connectingInputType,
            multiConnectingSourceIds,
            multiConnectingTargetIds,
        ],
    );

    const notifyCanvas = useCallback(
        (message: string, kind: 'success' | 'error') => {
            if (kind === 'success') toastSuccess(message);
            else toastError(message);
        },
        [toastSuccess, toastError]
    );

    const canvasFocusEdit = useCanvasFocusEdit({
        document: generationDocument, nodes, setNodes, setConnections, apiConfigs: chatApiConfigs, globalApiKey,
        cancelPicking: canvasPickSession.cancel, notify: notifyCanvas, generateId,
        selectNode: setSelectedNodeId, resumePrompt: setCompactCanvasPickResumeSnap,
        registerPrompt: registerGenPromptPanelUi,
    });
    const {
        state: { targetId: focusEditTargetGenNodeId, activeSourceId: focusEditActiveSourceNodeId,
            analyzingId: focusEditAnalyzingNodeId, analyses: focusEditAnalysesByNodeId },
        focusEditPromptOpenSnap, modelId: focusEditVisionModelId, platformGroup: focusEditPlatformGroup,
        dismiss: dismissFocusEdit, toggle: toggleFocusEdit, cancelPending: cancelFocusEditAnalysis,
        selectSource: handleFocusEditSelectSourceNode, openTargetPrompt: handleFocusEditOpenTargetPrompt,
        pointPick: handleFocusEditPointPick, changeLevel: handleFocusEditLevelChange,
        remove: clearFocusEditAnalysis, setModel: handleFocusEditVisionModelChange,
        setPlatformGroup: handleFocusEditPlatformGroupChange,
    } = canvasFocusEdit;

    const {
        connectedNodeIds,
        connectionSignatures: canvasNodeConnectionSignatures,
        nodesLayoutSignature,
        nodesGeometryMap,
        forceIncludeNodeIds,
        visibleNodes,
        visibleNodeIds,
        nodeQualityMap,
        canvasProjectBootActive,
        denseMediaOverviewActive,
        denseMediaMicroActive,
        framePressure,
        collectedNodeIds,
        renderedNodes,
        previewCollapsedOrCompactNodeIds,
    } = useCanvasNodePresentation({
        nodes,
        connections,
        groups,
        view: nodesVisibilityView,
        viewportWidth: canvasInnerViewport.width,
        viewportHeight: canvasInnerViewport.height,
        loosenOverscan: isCanvasPointerLooseningOverscan(isPanning, isDragging),
        selectedNodeId,
        selectedNodeIds,
        connectingNodeIds,
        dragNodeId,
        resizingNodeId,
        focusEditActiveSourceNodeId,
        lightboxOpen,
        isPanning,
        isDragging,
        isDraggingSelectionBoundsRef,
        selectedNodeIdsRef,
        setSelectedNodeIds,
        setSelectedNodeId,
        setFocusRippleNodeId,
    });
    const isDenseGraph = isDenseGraphPolicy(nodeCount, connections.length);

    const { visibleCanvasTextBoxes, visibleCanvasDoodleStrokes } = useCanvasOverlayVisibility({
        canvasTextBoxes, canvasDoodleStrokes, view: nodesVisibilityView,
        width: canvasInnerViewport.width, height: canvasInnerViewport.height,
        selectedCanvasTextId, editingCanvasTextId, selectedDoodleIds,
    });

    const {
        collectionEndpoints,
        groupOutputNodeToGroupId,
        expandedGroupNodeToGroupId,
        mergedConnectionEndpoints,
        collectionEndpointsRef,
        intraGroupConnectionIds,
        intraGroupConnectionIdsRef,
        connectingGroupOutputId,
    } = useCanvasGroupConnectionProjection({
        groups,
        nodes,
        connections,
        setConnections,
        multiConnectingSourceIds,
    });

    // Resize ownership lives in the interaction controller; edge geometry stays
    // here because it depends on the latest App-level connection/group refs.
    viewportResizeCommitRef.current = () => {
        requestAnimationFrame(() => {
            if (isCanvasWindowResizing()) return;
            if (visibleConnectionsRef.current?.length && svgContainerRef.current) {
                updateEdgesDOM(
                    visibleConnectionsRef.current,
                    viewRef.current,
                    svgContainerRef.current,
                    undefined,
                    undefined,
                    undefined,
                    collectionEndpointsRef.current,
                    undefined,
                    intraGroupConnectionIdsRef.current,
                );
            }
        });
    };

    const {
        connectionRenderPlan,
        canvasDependencyConnections,
        setDragMountVersion: setBoxSelectDragMountTick,
    } = useCanvasConnectionPresentation({
        connections,
        groups,
        collectedNodeIds,
        collectionEndpoints,
        groupOutputNodeToGroupId,
        previewCollapsedOrCompactNodeIds,
        nodesVisibilityView,
        canvasInnerViewport,
        nodesGeometryMap,
        mergedConnectionEndpoints,
        intraGroupConnectionIds,
        selectedConnectionId,
        selectedNodeId,
        selectedNodeIds,
        connectingNodeIds,
        dragNodeId,
        nodesLayoutSignature,
        nodesMap,
        enableGenerationConnectionFlow,
        generationDocument,
        denseMediaOverviewActive,
        hideConnections,
        showAllCanvasConnections,
        showBoxSelectBounds,
        visibleConnectionsRef,
        svgContainerRef,
        viewRef,
        collectionEndpointsRef,
        connectionsRef,
        intraGroupConnectionIdsRef,
    });

    const nodeQueryServices = useCanvasNodeQueryServices({ connections, nodesMap, dataVersion });

    const { startCompactRefCanvasPick, startStoryboardShotCanvasPick,
        finalizeCompactRefCanvasPick, finalizeStoryboardShotCanvasPick,
        finishCompactRefCanvasPick: dismissCompactRefCanvasPick } = useCanvasReferencePicking({
        session: canvasPickSession, document: generationDocument, nodes, connections, setNodes, setConnections,
        canvasRef, focusEditActive: !!focusEditTargetGenNodeId, dismissFocusEdit,
        selectNode: setSelectedNodeId, resumePrompt: setCompactCanvasPickResumeSnap, generateId,
    });

    useAssetCache({
        history,
    });

    useCanvasLibraryPersistence(characterLibrary, klingSubjectLibrary, rhAppLibrary, characterLibraryLoaded);

    const {
        addNode,
        handleCreateNodeAtCanvasCenter,
        handleAddMemoryFileTextNode,
    } = useCanvasNodeCreation({
        canvasInnerViewport,
        viewRef,
        nodesRef,
        selectedNodeIdsRef,
        forceEndCanvasInteractionRef,
        setNodes,
        setConnections,
        setSelectedNodeId,
        setSelectedNodeIds,
        setContextMenu,
        setConnectingSource,
        setConnectingTarget,
        setConnectingInputType,
        setMultiConnectingSourceIds,
        setMultiConnectingTargetIds,
        generateId,
    });

    const handleCodexExtensionCreateGenImage = useExtensionImageInput({
        document: generationDocument, canvasRef, view, generateId, setNodes, setConnections, setSelectedNodeId,
    });

    useExtensionImageEvents(handleCodexExtensionCreateGenImage);

    useExtensionSkillsSync();

    const shareSandboxActiveRef = useRef(false);
    const nodeCommandIO = useMemo<NodeCommandIO>(() => ({
        ...defaultNodeCommandIO,
        // 分享沙盒内的删除/修改纯属本地内存操作，绝不写入查看者历史、清理资源或取消真实项目轮询
        cancelDeferred: (nodeId) => {
            if (shareSandboxActiveRef.current) return;
            defaultNodeCommandIO.cancelDeferred(nodeId);
        },
        cancelPolling: (detail) => {
            if (shareSandboxActiveRef.current) return;
            defaultNodeCommandIO.cancelPolling(detail);
        },
        preserveHistory: (deleted, all, history) => {
            if (shareSandboxActiveRef.current) return history;
            return defaultNodeCommandIO.preserveHistory(deleted, all, history);
        },
        persistHistory: (latest) => {
            if (shareSandboxActiveRef.current) return Promise.resolve();
            return defaultNodeCommandIO.persistHistory(latest);
        },
        cleanup: (deleted, current) => {
            if (shareSandboxActiveRef.current) return Promise.resolve();
            return defaultNodeCommandIO.cleanup(deleted, current);
        },
    }), []);
    const {
        updateNode, updateNodeSettings,
        deleteNode: deleteNodeRaw,
        deleteNodes: deleteNodesRaw,
        preserveHistory: preserveMjOssHistoryBeforeNodeDeletion,
    } = useCanvasNodeCommands({
        document: generationDocument, nodesRef, historyRef, setNodes, setConnections, setHistory,
        setSelectedNodeId, setSelectedNodeIds, io: nodeCommandIO,
    });

    const deleteNodes = useCallback((ids: string[]) => {
        const ok = deleteNodesRaw(ids);
        if (ok) setGroups((prev) => pruneGroupsAfterNodeDeletion(prev, new Set(ids)));
        return ok;
    }, [deleteNodesRaw, setGroups]);
    const deleteNode = useCallback((id: string) => {
        deleteNodes([id]);
    }, [deleteNodes]);

    /** Del / 工具栏：删除折叠叠卡及其组内全部节点 */
    const deleteCollapsedStackGroup = useCallback((groupId: string) => {
        const group = groupsRef.current.find((g) => g.id === groupId);
        if (!group || !isCollapsedStackCard(group)) return;
        deleteNodes([...group.nodeIds]);
        setGroups((prev) => prev.filter((g) => g.id !== groupId));
        setSelectedGroupId(null);
    }, [deleteNodes, setGroups, setSelectedGroupId]);

    const handleDeleteConnection = useCallback((connId: string) => {
        setConnections(prev => prev.filter(c => c.id !== connId));
    }, [setConnections]);


    const nodeDirtyVersionMap = useCanvasNodeDirtyVersions(nodes, connections, selectedNodeId, selectedNodeIds, nodeIndex);

    const {
        handleStartMultiConnection,
        handleStartBoxSelectBatchConnect,
        handleStartGroupConnect,
        handleStartReverseBatchConnection,
    } = useCanvasConnectionStartActions({
        groups,
        nodes,
        multiImageSelection,
        mousePosRef,
        forceEndCanvasInteractionRef,
        cancelConnectingWireStateRef,
        setMousePos,
        setConnectingSource,
        setConnectingTarget,
        setConnectingInputType,
        setMultiConnectingSourceIds,
        setMultiConnectingTargetIds,
    });

    useCanvasGroupHover({ groupsRef, nodesRef, clientToCanvasWorld });

    // ============================================
    // 节点组操作函数
    // ============================================
    const {
        generate: generateRaw,
        runExpandImage: runExpandImageRaw,
        runEditImage: runEditImageRaw,
        generateChartBatch: generateChartBatchRaw,
        generationRunner,
    } = useDeferredGeneration({
        apiConfigs,
        globalApiKey,
        liveNodesRef: nodesRef,
        liveConnectionsRef: connectionsRef,
        connections,
        nodes,
        nodesMap,
        updateNode,
        setNodes,
        setHistory,
        getConnectedInputImages: nodeQueryServices.connections.getConnectedInputImages,
        getConnectedInputItems: nodeQueryServices.connections.getConnectedInputItems,
        getConnectedImageForInput: nodeQueryServices.connections.getConnectedImageForInput,
        generateId,
    }, generationDocument);
    const { activePreview: activeSharePreview } = useCanvasShareUiState();
    const shareSandboxActive = Boolean(activeSharePreview);
    shareSandboxActiveRef.current = shareSandboxActive;
    const stashedBeforeShareRef = useRef<{
        nodes: CanvasNode[];
        connections: Connection[];
        groups: NodeGroup[];
        canvasTextBoxes: CanvasTextBox[];
        canvasDoodleStrokes: CanvasDoodleStroke[];
        view: ViewState;
        projectName: string;
    } | null>(null);
    const appliedSharePreviewRef = useRef<typeof activeSharePreview>(null);
    const projectNameForShareRef = useRef('');

    const SHARE_SANDBOX_BLOCKED_MSG = '分享预览模式下不消耗密钥生成，请点顶部「保存副本」后再继续生成';
    const blockInShareSandbox = useCallback(() => {
        toastError(SHARE_SANDBOX_BLOCKED_MSG);
    }, [toastError]);

    const generate = useCallback((
        ...args: Parameters<typeof generateRaw>
    ) => {
        if (shareSandboxActiveRef.current) {
            blockInShareSandbox();
            return;
        }
        const node = args[0];
        if (node && isCollapsedStackMember(groupsRef.current, node.id)) return;
        return generateRaw(...args);
    }, [blockInShareSandbox, generateRaw]);

    const runExpandImage = useCallback((
        ...args: Parameters<typeof runExpandImageRaw>
    ): ReturnType<typeof runExpandImageRaw> => {
        if (shareSandboxActiveRef.current) {
            blockInShareSandbox();
            return Promise.reject(new Error(SHARE_SANDBOX_BLOCKED_MSG));
        }
        return runExpandImageRaw(...args);
    }, [blockInShareSandbox, runExpandImageRaw]);

    const runEditImage = useCallback((
        ...args: Parameters<typeof runEditImageRaw>
    ): ReturnType<typeof runEditImageRaw> => {
        if (shareSandboxActiveRef.current) {
            blockInShareSandbox();
            return Promise.reject(new Error(SHARE_SANDBOX_BLOCKED_MSG));
        }
        return runEditImageRaw(...args);
    }, [blockInShareSandbox, runEditImageRaw]);

    const generateChartBatch = useCallback((
        ...args: Parameters<typeof generateChartBatchRaw>
    ): ReturnType<typeof generateChartBatchRaw> => {
        if (shareSandboxActiveRef.current) {
            blockInShareSandbox();
            return Promise.resolve() as ReturnType<typeof generateChartBatchRaw>;
        }
        return generateChartBatchRaw(...args);
    }, [blockInShareSandbox, generateChartBatchRaw]);

    const handleExecuteNode = useCanvasGenerationDispatch({
        document: generationDocument, nodesRef, setNodes, generate,
        dispatchRef: canvasAgentSession.dispatchRef, preferencesRef: canvasAgentSession.session.preferencesRef,
    });

    const handleCanvasAgentAction = useCanvasAgentController({
        document: {
            nodesRef, connectionsRef, setNodes, setConnections, generateId, deleteNodes,
            deferredNodeCommitQueuedRef: canvasAgentSession.flush.deferredNodeCommitQueuedRef,
            deferredConnectionCommitQueuedRef: canvasAgentSession.flush.deferredConnectionCommitQueuedRef,
            preserveHistoryBeforeDeletion: preserveMjOssHistoryBeforeNodeDeletion,
            undoCanvas: () => canvasAgentSession.undoRef.current(),
            redoCanvas: () => canvasAgentSession.redoRef.current(),
        },
        viewport: {
            canvasRef, viewRef, selectedNodeIdRef,
            commitView: commitCanvasAgentView,
            selectNode: setSelectedNodeId,
            selectNodes: setSelectedNodeIds,
        },
        session: canvasAgentSession.session,
        production: {
            dispatchRef: canvasAgentSession.dispatchRef,
            historyRef, generate, executeNode: handleExecuteNode,
        },
        flushStateRef: canvasAgentSession.flushStateRef,
        // Director commands are declared further down; the ref is filled once they exist.
        director: {
            nodes: () => nodesRef.current, generateId,
            openNodeId: () => director3DNodeIdRef.current,
            open: (nodeId) => directorAgentHooksRef.current.open(nodeId),
            sendScreenshot: (dataUrl, cameraName) => directorAgentHooksRef.current.sendScreenshot(dataUrl, cameraName),
        },
    });

    const {
        readSnapshot: buildCanvasAgentStateSnapshotForChat,
        readBackgroundSnapshot,
        invalidateSnapshot: invalidateCanvasAgentSnapshot,
    } = useCanvasAgentSnapshots({
        nodesRef, connectionsRef, nodes, connections, viewRef, canvasRef,
        projectIdRef: currentProjectIdRef,
        capabilitiesRef: canvasAgentSession.capabilitiesRef,
        flushStateRef: canvasAgentSession.flushStateRef,
        projectName: projectNameComprehensive,
        selectedNodeId, selectedNodeIds, visibleApiConfigs: agentApiConfigs,
        isDragging, dragNodeId, resizingNodeId,
        draggingSelectionRef: isDraggingSelectionBoundsRef,
    });




    useProductionRunUndo({
        document: generationDocument, nodesRef, connectionsRef, setNodes, setConnections,
        readRevision: () => buildCanvasAgentStateSnapshotForChat().stateVersion ?? 0,
        invalidate: invalidateCanvasAgentSnapshot, flushRef: canvasAgentSession.flushStateRef,
        success: toastSuccess, error: toastError,
    });
    
    // ============================================
    // 【分组功能】分组操作 Hooks
    // ============================================
    const {
        createGroup,
        createStackCard,
        expandCollection,
        updateCollectionPosition,
        deleteGroup,
        updateGroupName,
        updateGroupColor,
        toggleGroupPreviewCollapsed,
        addNodesToGroup,
        syncGroupMembershipByFrame,
        executeGroup: executeGroupBase,
        executeSelection,
    } = useGroupOperations({
        groups,
        setGroups,
        nodes,
        setNodes,
        connections,
        executeNode: handleExecuteNode,
    });

    /** 叠卡拖动起手：成员当被拖节点，连线从静态 Canvas 提升到 SVG 后走组拖跟手 */
    const handleCollectionDragStart = useCallback((groupId: string, anchorX: number, anchorY: number) => {
        const group = groupsRef.current.find((g) => g.id === groupId);
        if (!group?.collapsed || group.stackMode !== 'card') return;
        const memberIds = group.nodeIds;
        if (memberIds.length === 0) return;
        setActiveNodeDragIds(memberIds);
        beginCanvasInteracting();
        setBoxSelectDragMountTick((tick) => tick + 1);
        beginPileCollectionEdgeDrag({
            memberIds,
            origin: { x: anchorX, y: anchorY },
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            view: viewRef.current,
            svg: svgContainerRef.current,
            endpoints: collectionEndpointsRef.current,
            intraGroupIds: intraGroupConnectionIdsRef.current,
        });
    }, [setBoxSelectDragMountTick]);

    /** 拖动折叠组/叠卡：叠卡走组拖 delta；收纳夹仍用 live 虚拟端点 */
    const handleCollectionDragFrame = useCallback((groupId: string, anchorX: number, anchorY: number) => {
        const group = groupsRef.current.find((g) => g.id === groupId);
        if (!group?.collapsed) return;
        if (group.stackMode === 'card' && isPileCollectionEdgeDragActive()) {
            movePileCollectionEdgeDrag({
                anchorX,
                anchorY,
                connections: connectionsRef.current,
                view: viewRef.current,
                svg: svgContainerRef.current,
                endpoints: collectionEndpointsRef.current,
            });
            return;
        }
        const liveEndpoints = buildCollapsedGroupEndpointsAtAnchor(group, nodesRef.current, anchorX, anchorY);
        const merged = new Map(collectionEndpointsRef.current);
        liveEndpoints.forEach((v, k) => merged.set(k, v));
        collectionEndpointsRef.current = merged;
        if (!svgContainerRef.current || !visibleConnectionsRef.current?.length) return;
        updateEdgesDOM(
            visibleConnectionsRef.current,
            viewRef.current,
            svgContainerRef.current,
            undefined,
            undefined,
            undefined,
            merged,
            undefined,
            intraGroupConnectionIdsRef.current,
        );
    }, []);

    const handleCollectionDragEnd = useCallback((groupId: string, anchorX?: number, anchorY?: number) => {
        if (!isPileCollectionEdgeDragActive()) return;
        const group = groupsRef.current.find((item) => item.id === groupId);
        if (group && anchorX != null && anchorY != null) {
            const liveEndpoints = buildCollapsedGroupEndpointsAtAnchor(group, nodesRef.current, anchorX, anchorY);
            const merged = new Map(collectionEndpointsRef.current);
            liveEndpoints.forEach((value, key) => merged.set(key, value));
            collectionEndpointsRef.current = merged;
        }
        endPileCollectionEdgeDrag({
            connections: connectionsRef.current,
            view: viewRef.current,
            svg: svgContainerRef.current,
            endpoints: collectionEndpointsRef.current,
            intraGroupIds: intraGroupConnectionIdsRef.current,
        });
        clearActiveNodeDragIds();
        endCanvasInteracting();
    }, []);

    const handleDropNodeOntoGroup = useCanvasGroupDrop({
        groups, nodes, addNodesToGroup, syncGroupMembershipByFrame,
    });

    // ============================================
    // 【从 Skill 生成工作流】解析结果落画布：创建节点、连线、分组
    // ============================================
    const handleSkillToWorkflowCreate = useCallback((result: SkillToWorkflowResult, isCurrent: () => boolean) => insertSkillWorkflow(result, {
        document: generationDocument, view, readNodes: () => nodesRef.current,
        setNodes, setConnections, setGroups, generateId, success: toastSuccess,
        isCurrent, close: () => {},
    }), [generationDocument, view, setNodes, setConnections, setGroups, generateId, toastSuccess]);

    // ============================================
    // 【分组功能】分组拖拽处理
    // ============================================
    const { freezeGroupFrameIfNeeded, findGroupAtEmptyPoint } = useCanvasGroupFrameCommands({ nodes, groups, setGroups });

    const { startGroupDragAtPoint, cancelActiveGroupDrag } = useGroupDrag({
        nodesRef, groupsRef, setNodes, setGroups, viewRef, connectionsRef, visibleConnectionsRef,
        svgContainerRef, collectionEndpointsRef, intraGroupConnectionIdsRef, isDraggingGroupRef,
        document: generationDocument,
        stopPanning: () => { setIsPanning(false); isPanningRef.current = false; },
        setMountTick: setBoxSelectDragMountTick,
    });
    const onGroupEmptyAreaPointerDown = useGroupEmptyAreaPointer({
        setSelectedNodeId,
        setSelectedNodeIds,
        setSelectedGroupId,
        setShowCollectionForBoxSelect,
        setShowBoxSelectBounds,
        startGroupDragAtPoint,
    });

    const { startDrag: startBoxSelectGroupDrag, cancelDrag: cancelBoxSelectGroupDrag } = useSelectionDrag({
        document: generationDocument, nodesRef, connectionsRef, selectedNodeIdsRef,
        setNodes, setConnections, setSelectedNodeIds, setSelectedNodeId,
        setShowBoxSelectBounds, setShowCollectionForBoxSelect, generateId,
        viewRef, isDraggingRef: isDraggingSelectionBoundsRef,
        visibleConnectionsRef, svgContainerRef, collectionEndpointsRef, intraGroupConnectionIdsRef,
        setMountTick: setBoxSelectDragMountTick,
        snapToGrid: showCanvasSnap,
    });

    const videoAnalysisActions = useVideoAnalysis({
        nodesMap,
        apiConfigs,
        globalApiKey,
        getConnectedVideoInputNode: nodeQueryServices.videoAnalysis.getConnectedVideoInputNode,
        groupKeyframesByTime: nodeQueryServices.videoAnalysis.groupKeyframesByTime,
        setNodes,
        setConnections,
        setSettingsOpen
    });

    const shotBreakdownActions = useShotBreakdown({
        nodesMap,
        connections,
        apiConfigs,
        globalApiKey,
        getConnectedVideoInputNode: nodeQueryServices.videoAnalysis.getConnectedVideoInputNode,
        setNodes,
        setConnections,
        setGroups,
        generateId,
        deleteNodes,
        setSettingsOpen,
        notifyCanvas,
    });

    const scriptParseActions = useScriptParse({
        nodesMap,
        connections,
        apiConfigs,
        globalApiKey,
        setNodes,
        setConnections,
        setGroups,
        generateId,
        deleteNodes,
        setSettingsOpen,
        notifyCanvas,
    });

    const storyboardActions = useStoryboard({
        documentSession: generationDocument,
        nodesMap,
        apiConfigs,
        globalApiKey,
        getConnectedVideoAnalyzeNode: nodeQueryServices.connections.getConnectedVideoAnalyzeNode,
        updateNodeSettings,
        setNodes,
        setHistory
    });

    const { updateShot, splitImageToShots } = storyboardActions;

    const { freezeAllVideos, unfreezeVideos, acquireVideoFreeze } = useVideoFreezeManager({
        containerRef: canvasRef,
        enabled: true,
    });
    
    const executeGroup = useCanvasGroupExecution({
        document: generationDocument, executeGroup: executeGroupBase, acquireVideoFreeze,
    });
    const holdCanvasExecution = useCanvasHeldExecution({
        document: generationDocument, acquireVideoFreeze,
    });
    const runSelectedNodes = useCallback((nodeIds: string[]) => {
        if (isSelectionRunning()) {
            void executeSelection(nodeIds);
            return;
        }
        const { items } = planGroupRun(nodeIds, nodes, connections);
        if (items.length === 0) {
            toastError(tUi('框选内没有可运行的图片、视频、文本或 Agent 节点'));
            return;
        }
        void holdCanvasExecution(() => executeSelection(nodeIds));
    }, [connections, executeSelection, holdCanvasExecution, nodes, toastError]);
    useEffect(() => {
        setSelectionRunHandler(runSelectedNodes);
        return () => setSelectionRunHandler(null);
    }, [runSelectedNodes]);

    const { handleGroupResize, handleGroupResizeStart, handleGroupResizeEnd } = useCanvasGroupResize({
        nodes, groupsRef, selectedGroupIdRef, isResizingGroupFrameRef,
        setGroups, setSelectedGroupId, freezeGroupFrameIfNeeded, document: generationDocument,
    });

    const { handleDownloadSelected, handleDownloadUrlList, handleNodeDoubleClick, abortActiveDownloadUi } = useCanvasDownloadOperations({
        nodes, connections, selectedNodeId, selectedNodeIds, setNodes,
        setIsDownloading, setDownloadProgress, setLightboxItem, setLightboxOpen,
        getCancellationToken, startDownload, cancelDownload,
    });

    const handleDownloadGroup = useCallback(
        (groupId: string) => {
            const group = groups.find((g) => g.id === groupId);
            if (!group || group.nodeIds.length === 0) return;
            void handleDownloadSelected(group.nodeIds);
        },
        [groups, handleDownloadSelected],
    );

    const { handleDemoSelected, canDemoSelected, handleDemoGroup } = useCanvasMediaDemo({
        nodes, groups, selectedNodeIds, setLightboxItem, setLightboxOpen, toastError,
    });

    // 小窗拖视口结束回调转发 ref：forceEnd 异常收尾时可复位小窗拖态（定义在后，用 ref 间接调用）
    const minimapDragEndRef = useRef<() => void>(() => {});
    const canvasEventSelectionBindings = useCanvasEventSelectionBindings({
        selectedNodeIds,
        nodes,
        cancelConnectingWireStateRef,
        minimapDragEndRef,
        syncBatchConnectionModeFromMouse,
        startBoxSelectGroupDrag,
        cancelBoxSelectGroupDrag,
        cancelActiveGroupDrag,
        handleGroupResizeEnd,
        setShowBoxSelectBounds,
        setShowCollectionForBoxSelect,
        setSelectedGroupId,
    });
    const {
        handleCanvasContextMenu,
        handleCanvasMouseDown,
        handleCanvasDoubleClick,
        handleCanvasMouseMove,
        handleCanvasMouseUp,
        handleBackgroundClick,
        isPanningRef,
        dragStartPos,
        nodeStartPos,
        dragElementRef,
        dragNodeIdRef,
        clearConnectionDropMenuState,
        forceEndStuckInteraction,
    } = useCanvasEvents(toCanvasEventsHost({
        view,
        viewRef,
        canvasRef,
        mousePosRef,
        selectionBoxDivRef,
        setView,
        setMousePos,
        isZoomLocked,
        handleNodeDoubleClick,
        nodes,
        selectedNodeId,
        selectedNodeIds,
        selectedNodeIdsRef,
        selectedNodeIdRef,
        nodesRef,
        connectingLineRef,
        connectingLineReverseRef,
        updateConnectingLineDOM,
        svgContainerRef,
        connectionsRef,
        visibleConnectionsRef,
        freezeAllVideos,
        unfreezeVideos,
        collectionEndpointsRef,
        intraGroupConnectionIdsRef,
        groupsRef,
        setNodes,
        setConnections,
        setSelectedNodeId,
        setSelectedNodeIds,
        setSelectedConnectionId,
        generateId,
        isSelectingRef,
        multiNodeDragStartPos,
        isPanning,
        isSelecting,
        selectionBox,
        dragNodeId,
        resizingNodeId,
        resizeDirection,
        connectingSource,
        connectingTarget,
        connectingInputType,
        multiConnectingSourceIds,
        multiConnectingTargetIds,
        frameContextMenu,
        historyContextMenu,
        isDraggingGroupRef,
        isResizingGroupFrameRef,
        isDraggingSelectionBoundsRef,
        setIsPanning,
        setIsDragging,
        setDragNodeId,
        setResizingNodeId,
        setResizeDirection,
        setIsSelecting,
        setSelectionBox,
        setConnectingSource,
        setConnectingTarget,
        setConnectingInputType,
        setMultiConnectingSourceIds,
        setMultiConnectingTargetIds,
        setContextMenu,
        setSelectionContextMenu,
        setFrameContextMenu,
        setHistoryContextMenu,
        findGroupAtEmptyPoint,
        onGroupEmptyAreaPointerDown,
        canvasWorldRef,
        showCanvasSnap,
        showAlignmentGuides,
        effectiveCanvasGridSpacing,
        followDownstreamOnDrag,
        setAlignmentGuides,
        handleDropNodeOntoGroup,
        dismissCompactRefCanvasPick,
        compactRefCanvasPickTargetGenNodeId,
        canvasEventSelectionBindings,
    }));
    forceEndCanvasInteractionRef.current = forceEndStuckInteraction;

    /** 取消从「+」拉出的预览连线（移出画布/窗口时 mouseup 可能丢失） */
    const cancelConnectingWireState = useCallback(() => {
        cancelCanvasConnectionGesture({
            clearConnectionDropMenuState,
            setConnectingSource,
            setConnectingTarget,
            setConnectingInputType,
            setMultiConnectingSourceIds,
            setMultiConnectingTargetIds,
            setHoveredGroupId,
            setContextMenu,
        });
    }, [
        clearConnectionDropMenuState,
        setConnectingSource,
        setConnectingTarget,
        setConnectingInputType,
        setMultiConnectingSourceIds,
        setMultiConnectingTargetIds,
        setContextMenu,
    ]);
    cancelConnectingWireStateRef.current = cancelConnectingWireState;

    const isWireConnectingActive = isCanvasWireDragActive({
        connectingSource,
        connectingTarget,
        multiConnectingSourceIds,
        multiConnectingTargetIds,
    });

    useConnectionBoundary(isWireConnectingActive, canvasRef, contextMenu, cancelConnectingWireState);

    const nodeDragWindow = useNodeDragWindowSession({
        dragNodeId, dragNodeIdRef, document: generationDocument,
        move: handleCanvasMouseMove, release: handleCanvasMouseUp,
    });

    const handleCanvasIdleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
        routeCanvasIdlePointerMove(e, {
            windowDragging: nodeDragWindow.owns,
            panning: getCanvasPanning, panPending: isCanvasPanPending, move: handleCanvasMouseMove,
            hotInteraction: () =>
                isCanvasPointerSessionHot(isPanning, isDragging, dragNodeId, resizingNodeId) ||
                isCanvasViewInteracting() ||
                isDraggingSelectionBoundsRef.current ||
                isDraggingGroupRef.current,
            ...batchConnectionPointer,
            toWorld: clientToCanvasWorld, syncCandidate: syncBatchConnectionModeFromMouse,
        });
    }, [nodeDragWindow, handleCanvasMouseMove, clientToCanvasWorld, syncBatchConnectionModeFromMouse,
        batchConnectionPointer, isDragging, isPanning, dragNodeId, resizingNodeId]);

    const doodleSelection = useDoodleSelection({
        document: generationDocument, canvasRef, activeTool, subTool: doodleSubTool,
        strokes: canvasDoodleStrokes, selectedIds: selectedDoodleIds,
        setStrokes: setCanvasDoodleStrokes, setSelectedIds: setSelectedDoodleIds, toWorld: clientToCanvasWorld,
    });
    const canvasDoodleTool = useCanvasDoodleTool({
        document: generationDocument, canvasRef, activeTool, subTool: doodleSubTool,
        brushColor: doodleBrushColor, brushWidth: doodleBrushWidth, eraserWidth: doodleEraserWidth,
        zoom: () => viewRef.current.zoom, toWorld: clientToCanvasWorld,
        setStrokes: setCanvasDoodleStrokes, generateId,
    });
    const setDoodleEraserHudPos = canvasDoodleTool.store.setHud;

    const canvasTextTool = useCanvasTextTool({
        document: generationDocument, canvasRef, boxes: canvasTextBoxes, activeTool,
        dark: theme === 'dark', selectedId: selectedCanvasTextId, editingId: editingCanvasTextId,
        setBoxes: setCanvasTextBoxes, setSelectedId: setSelectedCanvasTextId,
        setEditingId: setEditingCanvasTextId, setActiveTool,
        skipClick: skipCanvasTextClearOnClickRef, generateId, toWorld: clientToCanvasWorld,
    });
    // Only start/end updates the stage cursor; draft coordinates are subscribed inside the overlay leaf.
    const isCanvasTextDragging = useSyncExternalStore(canvasTextTool.store.subscribe, canvasTextTool.store.getDraggingId, canvasTextTool.store.getDraggingId) !== null;

    const handleCanvasMouseDownWithTextTool = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
        routeCanvasToolPointerDown(e, {
            activeTool, subTool: doodleSubTool, lastPenDownAt: lastPenPointerDownAtRef.current, now: Date.now,
            editingProjectName: isEditingProjectNameRef.current, finishProjectName: finishEditingProjectName,
            focusEditing: Boolean(focusEditTargetGenNodeId), cancelFocusAnalysis: cancelFocusEditAnalysis,
            beginMarquee: doodleSelection.beginMarquee, beginDoodle: canvasDoodleTool.begin,
            dismissEmptyState: canvasEmptyState.dismissEmptyState, beginText: canvasTextTool.beginCreate,
            fallback: handleCanvasMouseDown,
        });
    }, [activeTool, finishEditingProjectName, handleCanvasMouseDown, doodleSubTool,
        focusEditTargetGenNodeId, cancelFocusEditAnalysis, canvasTextTool, canvasDoodleTool, doodleSelection,
        canvasEmptyState.dismissEmptyState]);

    const handleCanvasMouseMoveWithTextTool = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
        routeCanvasToolPointerMove(e, {
            selection: doodleSelection, doodle: canvasDoodleTool, text: canvasTextTool,
            wireConnecting: connectingSource != null || connectingTarget != null ||
                !!multiConnectingSourceIds?.length || !!multiConnectingTargetIds?.length,
            panning: getCanvasPanning, isPanning, panPending: isCanvasPanPending,
            viewInteracting: isCanvasViewInteracting, nodeResizing: isCanvasNodeResizeActive,
            isSelecting: () => isSelectingRef.current,
            erasing: activeTool === 'doodle' && doodleSubTool === 'eraser',
            setEraserHud: setDoodleEraserHudPos, fallback: handleCanvasIdleMouseMove,
        });
    }, [activeTool, doodleSubTool, handleCanvasIdleMouseMove, isPanning, connectingSource, connectingTarget, multiConnectingSourceIds, multiConnectingTargetIds, canvasTextTool, canvasDoodleTool, doodleSelection, setDoodleEraserHudPos]);

    const handleCanvasMouseUpWithTextTool = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
        routeCanvasToolPointerUp(e, { selection: doodleSelection, doodle: canvasDoodleTool,
            text: canvasTextTool, fallback: handleCanvasMouseUp });
    }, [handleCanvasMouseUp, canvasTextTool, canvasDoodleTool, doodleSelection]);

    // 【新增】画布边缘自动漫游
    // 当拖拽节点或连线时，鼠标靠近屏幕边缘会自动平移画布
    // 【分组功能】拖动分组时禁用自动漫游
    // 【修复】画布拖动时禁用自动漫游，避免冲突
    // 【性能修复】onPanDelta 必须是稳定引用（useCallback）：内联箭头函数每次渲染都是新引用，
    // 会令 useEdgeAutoPan 的 effect（deps 含 onPanDelta）在拖节点/连线期间每次 App 渲染都
    // cleanup + 重挂 mousemove 监听 + 重启 rAF 循环 → 拖动过程持续掉帧。
    const handleEdgeAutoPanDelta = useCallback((dx: number, dy: number) => {
        const v = viewRef.current;
        const nextX = v.x + dx;
        const nextY = v.y + dy;
        if (nextX === v.x && nextY === v.y) return;
        v.x = nextX;
        v.y = nextY;
        applyCanvasWorldPanTransform(canvasWorldRef.current, v.x, v.y, v.zoom);
        applyCanvasGridPan(v.x, v.y);
        publishCanvasViewPanFrame(v);
    }, []);
    useEdgeAutoPan({
        isDragging: isCanvasPointerNodeDragForEdgePan(
            isDragging,
            dragNodeId,
            isDraggingGroupRef.current,
            isDraggingSelectionBoundsRef.current,
        ),
        connectingSource,
        isPanning: isPanning || canvasViewPanning || getCanvasPanning(),
        view,
        setView,
        // 【边缘漫游修复】直写 viewRef + DOM transform + panFrame，与平移热路径同纪律：
        // - 拖动中改 view 由 useCanvasEvents 按 view 位移补偿节点 delta，节点保持跟手；
        // - 不再每帧 setView 触发 React 整树 commit（避免拖动期掉帧）；
        // - 松手收口（handleCanvasMouseUp 平移分支 / nodeDragRelease）会 publish+setView 对齐 React。
        onPanDelta: handleEdgeAutoPanDelta,
        enabled: true, // 可以通过设置面板控制是否启用
    });
    
    const {
        handleNodeMouseDown,
        handleNodeMouseUp,
        handleStartResize,
    } = useNodeInteraction({
        selectedNodeIds,
        connectingSource,
        connectingTarget,
        connectingInputType,
        multiConnectingSourceIds,
        multiConnectingTargetIds,
        viewRef,
        dragStartPos,
        nodeStartPos,
        dragElementRef,
        dragNodeIdRef,
        setSelectedNodeId,
        setSelectedNodeIds,
        onSelectionNotFromBoxSelect: () => {
            setShowCollectionForBoxSelect(false);
            setShowBoxSelectBounds(false);
        },
        onClearGroupSelection: () => setSelectedGroupId(null),
        setDragNodeId,
        setResizingNodeId,
        setResizeDirection,
        setConnections,
        setConnectingSource,
        setConnectingTarget,
        setConnectingInputType,
        setMultiConnectingSourceIds,
        setMultiConnectingTargetIds,
        generateId,
        setNodes,
        nodesRef,
        connectionsRef,
        onMultiSelectionDragStart: startBoxSelectGroupDrag,
        selectedNodeIdsRef,
        canvasDoodleBrushOrEraserPassthrough,
        onNodeDragGestureStart: nodeDragWindow.attach,
    });

    /** 单节点「+/-」拉线：未点空白时清掉先前选中，避免旧节点描边/工具栏残留 */
    const clearSelectionOnSingleNodeWireStart = useCallback(() => {
        if (
            selectedNodeIdRef.current == null &&
            selectedNodeIdsRef.current.size === 0 &&
            selectedGroupIdRef.current == null
        ) {
            return;
        }
        selectedNodeIdRef.current = null;
        selectedNodeIdsRef.current = new Set();
        syncMirroredCanvasSelectedNodeIds(selectedNodeIdsRef.current);
        selectedGroupIdRef.current = null;
        setSelectedNodeId(null);
        setSelectedNodeIds(new Set());
        setSelectedGroupId(null);
    }, []);

    const {
        handleStartConnectFromOutput,
        handleStartConnectFromInput,
        handleConnectToInput,
        handleConnectToOutput,
    } = useConnectionHandlers({
        view,
        canvasRef,
        connectingSource,
        connectingTarget,
        connectingInputType,
        setMousePos,
        setConnectingSource,
        setConnectingTarget,
        setConnectingInputType,
        setConnections,
        setNodes,
        nodes,
        generateId,
        onSingleNodeWireStart: clearSelectionOnSingleNodeWireStart,
    });

    const { getNodeCallbacks } = useNodeCallbacks({
        nodes,
        nodesRef,
        handleNodeMouseDown,
        handleNodeMouseUp,
        deleteNode,
        handleStartResize,
        handleStartConnectFromOutput,
        handleStartConnectFromInput,
        onBeginConnectGesture: clearSelectionOnSingleNodeWireStart,
        handleConnectToInput,
        handleConnectToOutput,
    });

    const { handleNavigate: handleLightboxNavigate } = useLightboxNavigation({
        lightboxItem,
        setLightboxItem,
        setHistory,
    });

    const {
        sendFromLightbox: handleSendToCanvas,
        sendFromChat: handleSendChatImagesToCanvas,
        sendHistoryItems: handleSendHistoryItemsToCanvas,
        closeLightbox: handleLightboxClose,
        openChatMedia: handleOpenChatMediaLightbox,
    } = useMediaSendActions({
        document: generationDocument, canvasRef, viewRef, nodesRef, setNodes,
        setSelectedNodeId, setSelectedNodeIds, generateId, lightboxItem,
        setLightboxItem, setLightboxOpen, setIsCanvasFullscreen,
    });

    useEffect(() => {
        registerWorkspaceBrowserCanvasSend((urls) => handleSendChatImagesToCanvas(urls));
        return () => registerWorkspaceBrowserCanvasSend(null);
    }, [handleSendChatImagesToCanvas]);

    const handleInsertPoseToCanvas = usePoseInsertCommand({
        document: generationDocument, view, generateId, setNodes,
        select: setSelectedNodeId, error: toastError,
    });

    const directorScreenshotCommand = useDirectorScreenshotCommand({
        document: generationDocument, directorIdRef: director3DNodeIdRef, nodesRef, view,
        prepareLocal: preparePoseImageForCanvas, generateId, setNodes,
        select: setSelectedNodeId, success: toastSuccess, error: toastError,
    });
    const handleDirector3DScreenshotToCanvas = useCallback(async (dataUrl: string, cameraName: string) => {
        await directorScreenshotCommand(dataUrl, cameraName);
    }, [directorScreenshotCommand]);

    const previsScreenshotCommand = useDirectorScreenshotCommand({
        document: generationDocument, directorIdRef: previsStageNodeIdRef, nodesRef, view,
        prepareLocal: preparePoseImageForCanvas, generateId, setNodes,
        select: setSelectedNodeId, success: toastSuccess, error: toastError,
    });

    /** 导演台与预演片场共用：素材先入历史再发送到画布，来源节点被删则中止。 */
    const sendStageMediaToCanvas = useCallback(async (stageIdRef: React.MutableRefObject<string | null>, url: string, kind: 'image' | 'video', name: string) => {
        const lease = generationDocument.lease();
        const directorId = stageIdRef.current;
        const check = () => {
            lease.assertCurrent();
            if (directorId && !nodesRef.current.some(node => node.id === directorId)) throw new Error('原导演台已关闭或删除，未发送素材');
        };
        check();
        const { getBlobFromUrl } = await import('./hooks/useGeneration/helpers');
        const { storeModelMedia, outputModelHistory } = await import('./features/hd2dOptimize/hd2dOptimizeRuntime');
        const blob = await getBlobFromUrl(url, { compressForApi: false });
        check();
        const id = `jimeng-director-${crypto.randomUUID()}`;
        // 视频要带封面：OSS 模式下画布节点只认远端封面，没有封面就一直停在“加载中”。
        let poster: Blob | undefined;
        if (kind === 'video') {
            const { captureVideoPosterFrame } = await import('./utils/image');
            const frame = await Promise.race([captureVideoPosterFrame(url, 0), new Promise<null>(resolve => window.setTimeout(() => resolve(null), 5000))]).catch(() => null);
            if (frame?.dataUrl) poster = await (await fetch(frame.dataUrl)).blob();
            check();
        }
        const extension = kind === 'image' ? 'png' : blob.type.includes('webm') ? 'webm' : 'mp4';
        const fileName = /\.(png|jpe?g|webp|mp4|webm|mov)$/i.test(name) ? name : `${name}.${extension}`;
        const media = await storeModelMedia(blob, fileName, id, poster);
        check();
        const item: HistoryItem = { ...outputModelHistory(media), id, type: kind, url: media.url, timestamp: Date.now(),
            time: new Date().toLocaleTimeString(), status: 'completed', progress: 100, modelName: '即梦导演台', prompt: name };
        const { persistHistoryToStorage } = await import('./utils/historyPersistence');
        check();
        await persistHistoryToStorage([item], { force: true });
        check();
        setHistory(previous => lease.isCurrent() ? [item, ...previous] : previous);
        if (!await handleSendHistoryItemsToCanvas([item])) throw new Error('素材已保存到历史，发送到画布未完成');
    }, [generationDocument, handleSendHistoryItemsToCanvas, setHistory]);
    const handleDirector3DMediaToCanvas = useCallback((url: string, kind: 'image' | 'video', name: string) =>
        sendStageMediaToCanvas(director3DNodeIdRef, url, kind, name), [sendStageMediaToCanvas]);
    const handlePrevisMediaToCanvas = useCallback((url: string, kind: 'image' | 'video', name: string) =>
        sendStageMediaToCanvas(previsStageNodeIdRef, url, kind, name), [sendStageMediaToCanvas]);

    const { handleFileDrop } = useFileDropHandler({
        mousePosRef,
        canvasRef,
        viewRef,
        setNodes,
        generateId,
        onForceEndInteraction: forceEndCanvasInteraction,
    });

    usePasteHandler(toCanvasPasteHost({
        selectedNodeIdRef,
        nodesRef,
        setNodes,
        onFilesPasted: (files) => handleFileDrop(files),
    }));

    const [materialLibraryOpen, setMaterialLibraryOpen] = useState(false);
    const [aiRoleLibraryOpen, setAiRoleLibraryOpen] = useState(false);
    const { director3DOpen, director3DInitialScene, director3DSmartBuild, handleDirector3DSceneChange,
        openDirector3DForNode, openDirector3DDetached, closeDirector3D } = useCanvasDirectorSession({
        document: generationDocument, nodes, nodesRef, setNodes,
        nodeIdRef: director3DNodeIdRef, justClosedRef: director3DJustClosedRef,
        cancelFocus: focusAnimation.cancel, viewportSize, commitView: commitCanvasViewImmediate,
    });
    const previsSession = useCanvasStageSession({
        document: generationDocument, nodes, nodesRef, setNodes,
        nodeIdRef: previsStageNodeIdRef, justClosedRef: previsStageJustClosedRef,
        cancelFocus: focusAnimation.cancel, viewportSize, commitView: commitCanvasViewImmediate,
        nodeType: 'previs-stage', settingKey: PREVIS_STAGE_SETTING_KEY, openEvent: PREVIS_STAGE_OPEN_EVENT, parse: parsePrevisStageDocument,
    });
    const previsStageNode = previsSession.nodeId ? nodes.find(node => node.id === previsSession.nodeId) : undefined;
    const previsStage = {
        open: previsSession.open,
        title: previsStageNode?.nodeName?.trim() || '预演片场',
        initialDocument: previsSession.initialDocument,
        onClose: previsSession.close,
        onDocumentChange: previsSession.handleDocumentChange,
        onRename: (name: string) => { if (previsSession.nodeId) updateNode(previsSession.nodeId, { nodeName: name }); },
        onSendImageToCanvas: (dataUrl: string, name: string) => previsScreenshotCommand(dataUrl, name),
        onSendMediaToCanvas: handlePrevisMediaToCanvas,
    };
    directorAgentHooksRef.current = {
        open: (nodeId) => { openDirector3DForNode(nodeId); },
        sendScreenshot: (dataUrl, cameraName) => directorScreenshotCommand(dataUrl, cameraName, true),
    };

    const [saveToMaterialLibraryOpen, setSaveToMaterialLibraryOpen] = useState(false);
    /** 资源库全屏 / 3D导演台 时卸载画布子树；批量素材管理保持画布挂载，仅冻结视频以免挡内容 */
    const canvasSuspendedForOverlay = director3DOpen || previsSession.open || projectMemoryOpen;

    const { materialLibrary, aiRoleLibrary, actions: materialLibraryActions } = useMaterialLibraryRuntime({
        nodes, setNodes, materialLibraryOpen, aiRoleLibraryOpen, saveToMaterialLibraryOpen,
        canvas: {
            view,
            viewportSize,
            commitCanvasViewImmediate,
            setNodes,
            setSelectedNodeId,
            setMaterialLibraryOpen,
            setAiRoleLibraryOpen,
            setSaveToMaterialLibraryOpen,
            generateId,
            toastSuccess,
            toastError,
        },
    });
    const {
        refreshMaterialLibraryAndSyncRoles,
        openSaveToMaterialLibrary,
        openSaveSelectedNodesToMaterialLibrary,
        closeSaveToMaterialLibraryModal,
        handleInsertMaterialAssetToCanvas,
        handleInsertMaterialAssetsToCanvas,
        resolveMaterialLibraryDrop,
        handleApplyAiRoleToCanvas,
        handleConfirmSaveToMaterialLibrary,
    } = materialLibraryActions;

    useFileDrop({
        onFileDrop: handleFileDrop,
        onExternalFileDragStart: forceEndCanvasInteraction,
        enabled: true
    });

    const { sendLocalSkillImageToCanvas: handleSendLocalSkillImageToCanvas } = useCanvasAssetDrop({
        document: generationDocument, canvasRef, viewRef, nodesRef,
        setNodes, setSelectedNodeId, setSelectedNodeIds, generateId,
        materialFolders: materialLibrary.allFolders,
        resolvePose: resolvePoseImageForCanvasInsert,
        reconcileViewport: reconcileCanvasViewportFromRef,
        endInteraction: () => forceEndCanvasInteractionRef.current(),
        suspended: canvasSuspendedForOverlay,
    });

    // Studio 首页文件面板没有挂在画布下，经模块级入口把工作区文件发到当前画布。
    useEffect(() => {
        registerStudioCanvasFileSender(payload => handleSendLocalSkillImageToCanvas(payload));
        return () => registerStudioCanvasFileSender(null);
    }, [handleSendLocalSkillImageToCanvas]);

    useCanvasZoom(toCanvasZoomHost({
        canvasRef,
        canvasContentRef: canvasWorldRef,
        viewRef,
        setView,
        isZoomLocked,
        nodeCount,
        canvasMounted: !canvasSuspendedForOverlay,
        onViewFrame: (v) => applyCanvasZoomViewFrame(
            v,
            canvasWorldRef.current,
            isPanningRef.current,
        ),
    }));


    const {
        start: handleMinimapViewDragStart, change: handleMinimapViewChange, end: handleMinimapViewDragEnd,
    } = useMinimapViewportController(toCanvasMinimapHost({
        canvasRef, worldRef: canvasWorldRef, viewRef, setView, document: generationDocument,
    }));
    minimapDragEndRef.current = handleMinimapViewDragEnd;

    // 工具栏侧栏互斥；Chat 通常共存，生产中心保留窄屏例外。
    // Chat 开合在 chatPanelOpenStore（App 不订阅，避免整树重渲染）
    // 【文本工具】activeTool / canvasTextBoxes 等已移至组件顶部声明
    
    const chartArtStyles = useChartArtStyles();
    const [projectPanelOpen, setProjectPanelOpen] = useProjectPanelVisibility();
    const {
        poseLibraryOpen,
        setPoseLibraryOpen,
        leftToolbarCollapsed,
        setLeftToolbarCollapsed,
        leftToolbarDock,
        setLeftToolbarDock,
        canvasLeftToolbarInsetPx,
        canvasSidePanelOpen,
        showCanvasHelpPanel,
        canvasViewportBarLeftPx,
    } = useCanvasPanelLayout({
        projectPanelOpen,
        aiRoleLibraryOpen,
    });
    const {
        history: handleToggleHistoryFromToolbar,
        characters: handleToggleCharactersFromToolbar,
        'kling-subjects': handleToggleKlingSubjectsFromToolbar,
        'rh-app-library': handleToggleRhAppLibraryFromToolbar,
        project: handleToggleProjectPanelFromToolbar,
        material: handleToggleMaterialLibraryFromOverlay,
        pose: handleTogglePoseLibraryFromToolbar,
        'production-center': handleToggleProductionCenterFromToolbar,
        'project-memory': handleToggleProjectMemoryFromToolbar,
    } = useSidebarController({
        setHistoryOpen, setCharactersOpen, setKlingSubjectsOpen, setRhAppLibraryOpen,
        setProjectPanelOpen, setMaterialLibraryOpen, setPoseLibraryOpen, setActiveTool,
    });

    useCanvasOverlayVideoFreeze(canvasSuspendedForOverlay || aiRoleLibraryOpen, acquireVideoFreeze);

    /** 3D 导演台关闭后：画布重新挂载时立即同步 transform，并进入短启动轻量期，避免首击平移错位 */
    useLayoutEffect(() => {
        if (director3DOpen || !director3DJustClosedRef.current) return;
        director3DJustClosedRef.current = false;
        const v = viewRef.current;
        if (canvasWorldRef.current) {
            applyCanvasWorldViewTransform(canvasWorldRef.current, v);
        }
        beginCanvasProjectBoot(nodesRef.current.length, { ossMode: isGlobalOssUploadEnabled() });
    }, [director3DOpen]);
    useLayoutEffect(() => {
        if (previsSession.open || !previsStageJustClosedRef.current) return;
        previsStageJustClosedRef.current = false;
        if (canvasWorldRef.current) applyCanvasWorldViewTransform(canvasWorldRef.current, viewRef.current);
        beginCanvasProjectBoot(nodesRef.current.length, { ossMode: isGlobalOssUploadEnabled() });
    }, [previsSession.open]);


    const projectName = projectNameComprehensive;
    projectNameForShareRef.current = projectName;
    const setProjectName = useCallback((value: React.SetStateAction<string>) => {
        const apply = (setter: React.Dispatch<React.SetStateAction<string>>) => {
            setter(value);
        };
        apply(setProjectNameComprehensive);
    }, []);
    const getCanvasNodesForToolbox = useCallback(() => nodesRef.current, []);
    const handleSendScriptToCanvas = useCallback((outputs: ScriptOutput[]) => {
        const v = viewRef.current;
        const origin = { x: (160 - v.x) / v.zoom, y: (140 - v.y) / v.zoom };
        const added = buildScriptCanvasNodes(outputs, nodesRef.current, generateId, origin);
        const incoming = new Set(added.nodes.map(node => node.id));
        const videoIds = new Set(added.nodes.filter(node => node.type === 'gen-video').map(node => node.id));
        setNodes(previous => [...previous.filter(node => !incoming.has(node.id)), ...added.nodes]);
        setConnections(previous => [...previous.filter(link => !videoIds.has(link.to)), ...added.connections]);
    }, [setNodes, setConnections]);

    const [createKlingSubjectOpen, setCreateKlingSubjectOpen] = useState(false); // 【新增】创建可灵主体弹窗状态

    const [categorizedExportOpen, setCategorizedExportOpen] = useState(false);
    const [alignPanelOpen, setAlignPanelOpen] = useState(false);

    const {
        projects,
        currentProjectId,
        currentProjectName,
        currentProjectSnapshotId,
        saveReceipt: projectSaveReceipt,
        isSaving: projectSaving,
        isLoading: projectLoading,
        refreshList: refreshProjectList,
        saveProject: saveProjectToManager,
        saveProjectIncremental: saveProjectIncrementalToManager,
        openProject: openProjectFromManager,
        insertProject: insertProjectFromManager,
        deleteProject: deleteProjectFromManager,
        clearCurrentProject: clearCurrentProjectFromManager,
        renameProject: renameProjectInManager,
        renameProjectById,
        projectProgressStore,
    } = useCanvasProjectPersistence({
        nodes,
        connections,
        view,
        groups,
        canvasTextBoxes,
        canvasDoodleStrokes,
        setNodes,
        setConnections,
        viewRef,
        commitView: commitCanvasViewImmediate,
        setGroups,
        setCanvasTextBoxes,
        setCanvasDoodleStrokes,
        viewportSize,
        historyRef,
        setHistory: setHistoryFromStorage,
        success: toastSuccess,
        onBeforeOpen: abortActiveDownloadUi,
    });

    // 从列表点开会立刻记下当前画布。直接开始生产时项目是自动存成的，这里跟着真实项目走，侧栏才能高亮。
    useEffect(() => {
        if (shareSandboxActive) return;
        setStudioActiveCanvasId(currentProjectId);
    }, [currentProjectId, shareSandboxActive]);

    useEffect(() => {
        if (shareSandboxActive) {
            setCanvasShareSourceProvider(null);
            return;
        }
        setCanvasShareSourceProvider(() => ({
            projectId: currentProjectIdRef.current,
            document: {
                projectName: currentProjectName || projectName || '未命名画布',
                nodes: nodesRef.current,
                connections: connectionsRef.current,
                groups: groupsRef.current,
                view: viewRef.current,
                canvasTextBoxes: canvasTextBoxesRef.current,
                canvasDoodleStrokes: canvasDoodleStrokesRef.current,
            },
        }));
        return () => setCanvasShareSourceProvider(null);
    }, [currentProjectName, projectName, shareSandboxActive]);

    const { markProjectClean, flushProjectAutosave, hasPendingProjectAutosaveChanges } =
        useProjectSaveTracking({
            currentProjectId, currentProjectName, currentProjectSnapshotId, saveReceipt: projectSaveReceipt,
            fallbackProjectName: projectName, isLoading: projectLoading, isSaving: projectSaving,
            enabled: !shareSandboxActive,
            saveProject: saveProjectToManager, saveProjectIncremental: saveProjectIncrementalToManager,
            source: { nodes, connections, groups, canvasTextBoxes, canvasDoodleStrokes, view },
            readDocument: () => ({
                nodes: nodesRef.current, connections: connectionsRef.current, groups: groupsRef.current,
                canvasTextBoxes: canvasTextBoxesRef.current, canvasDoodleStrokes: canvasDoodleStrokesRef.current,
            }),
            savedSignatureRef: savedProjectSignatureRef,
        });

    const handlePhotoCraftSendToCanvas = useCallback(async (items: HistoryItem[]) => {
        const lease = generationDocument.lease();
        if (!await handleSendHistoryItemsToCanvas(items)) return false;
        // Commit the inserted nodes before the existing autosave reads its document snapshot.
        flushSync(() => {});
        if (!lease.isCurrent()) return false;
        if (!await flushProjectAutosave()) throw new Error('图层工程已保存到编辑记录，画布尚未落盘，请重试保存画布');
        return true;
    }, [generationDocument, handleSendHistoryItemsToCanvas, flushProjectAutosave]);

    useLayoutEffect(() => {
        if (shareSandboxActive) {
            // 独立沙盒文档会话：快照已在内存中就绪，不再受原项目 projectLoading 影响；
            // projectId 与真实项目隔离且不修改 currentProjectIdRef，切入切出均轮换 token 防止串写。
            generationDocument.commit('__atelier_share_sandbox__', false);
            return;
        }
        commitProjectSession(generationDocument, currentProjectIdRef, currentProjectId, projectLoading);
    }, [generationDocument, currentProjectIdRef, currentProjectId, projectLoading, shareSandboxActive]);

    const runLocalImageUpscale = useCallback(async (
        payload: Record<string, unknown>,
        readCanvasImage: (nodeId: string) => Promise<{ data: string; mimeType: string }>,
        check: () => void,
    ) => {
        const { runLocalImageUpscaleViaBridge } = await import('./features/imageUpscale/imageUpscaleMcp');
        return runLocalImageUpscaleViaBridge(payload, { readCanvasImage, setHistory, check });
    }, [setHistory]);

    const renameCanvasProjectForMcp = useCallback(async (
        projectId: string | null,
        name: string,
        opts: { onlyIfUntitled?: boolean },
        check: () => void,
    ) => {
        const nextName = name.trim().slice(0, 80);
        const effectiveProjectId = projectId ?? currentProjectIdRef.current ?? null;
        if (effectiveProjectId) {
            const isForeground = currentProjectIdRef.current === effectiveProjectId;
            let previousName = isForeground
                ? (currentProjectName || projectName || '').trim()
                : (projects.find((p) => p.id === effectiveProjectId)?.name || '').trim();
            if (!previousName) {
                const { listProjects } = await import('./utils/projectStore');
                previousName = ((await listProjects()).find((p) => p.id === effectiveProjectId)?.name || '').trim();
            }
            if (opts.onlyIfUntitled && !isUntitledCanvasName(previousName)) {
                return { ok: true, projectId: effectiveProjectId, previousName, projectName: previousName, renamed: false };
            }
            check();
            let meta: { name: string } | null = null;
            for (let attempt = 0; attempt < 5; attempt += 1) {
                try {
                    meta = await renameProjectById(effectiveProjectId, nextName);
                    break;
                } catch (err) {
                    const msg = err instanceof Error ? err.message : String(err);
                    if (attempt < 4 && msg.includes('项目正在保存')) {
                        await new Promise((r) => window.setTimeout(r, 250));
                        continue;
                    }
                    throw err;
                }
            }
            const resolvedName = meta?.name || nextName;
            if (currentProjectIdRef.current === effectiveProjectId) {
                setProjectName(resolvedName);
            }
            invalidateCanvasAgentSnapshot();
            void refreshProjectList({ force: true }).catch(() => {});
            return { ok: true, projectId: effectiveProjectId, previousName, projectName: resolvedName, renamed: true };
        }
        const previousName = (currentProjectName || projectName || '').trim();
        if (opts.onlyIfUntitled && !isUntitledCanvasName(previousName)) {
            return { ok: true, projectId: null, previousName, projectName: previousName, renamed: false };
        }
        check();
        setProjectName(nextName);
        invalidateCanvasAgentSnapshot();
        return { ok: true, projectId: null, previousName, projectName: nextName, renamed: true };
    }, [currentProjectName, projectName, projects, renameProjectById, refreshProjectList, setProjectName, invalidateCanvasAgentSnapshot]);

    const { backgroundRuns, finishBackgroundRun } = useCanvasAgentBridge({
        nodesRef, connectionsRef, bridgeRef: canvasAgentSession.chat.bridgeRef,
        capabilitiesRef: canvasAgentSession.capabilitiesRef, redesignGateRef: canvasAgentSession.session.redesignGateRef,
        flushStateRef: canvasAgentSession.flushStateRef,
        projectIdRef: currentProjectIdRef, projectId: currentProjectId, projectLoading: projectLoading || shareSandboxActive,
        getState: buildCanvasAgentStateSnapshotForChat, execute: handleCanvasAgentAction,
        readBackgroundSnapshot, historyRef, setHistory, runEditImage,
        runLocalImageUpscale,
        renameProject: renameCanvasProjectForMcp,
    });

    useProductionOutputs({
        projectId: currentProjectId, projectLoading: projectLoading || shareSandboxActive, projectIdRef: currentProjectIdRef,
        nodes, connections, history, nodesRef, connectionsRef, historyRef,
        success: toastSuccess, error: toastError,
    });

    useProductionRecipeExecution({
        nodesRef, connectionsRef, setNodes, canvasRef, viewRef,
        projectIdRef: currentProjectIdRef, projectId: currentProjectId, projectLoading: projectLoading || shareSandboxActive,
        bridgeRef: canvasAgentSession.chat.bridgeRef,
        readState: buildCanvasAgentStateSnapshotForChat,
        generateId, toastSuccess, toastError,
    });

    useProjectMemoryAutoCapture({
        currentProjectId: shareSandboxActive ? null : currentProjectId,
        chatSessions,
        currentChatId,
    });

    useProjectRecovery(generationDocument, currentProjectId, projectLoading || shareSandboxActive, nodeCount, buildCanvasAgentStateSnapshotForChat);

    useEffect(() => {
        syncProjectNameToManagerRef.current = (name: string) => {
            if (shareSandboxActiveRef.current) return;
            void renameProjectInManager(name);
        };
    }, [renameProjectInManager]);

    const projectOss = useProjectOssBackup(projects);

    const canvasInteractionReset = {
        setSelectedNodeId, setSelectedNodeIds, setSelectedConnectionId, clearConnectionDial,
        setEditingCanvasTextId, setSelectedCanvasTextId, setSelectedDoodleIds,
        setMultiConnectingSourceIds, setMultiConnectingTargetIds, clearBatchConnectionCandidate,
        setCropSelectModeNodeId, setSelectionBox, setIsSelecting,
        setConnectingSource, setConnectingTarget, setConnectingInputType, setActiveTool,
        setAlignPanelOpen, setLightboxOpen, setLightboxItem,
    };
    const projectOpenActions = useProjectOpenActions({
        open: openProjectFromManager,
        flush: flushProjectAutosave,
        download: async (id) => { await projectOss.downloadFromCloud(id); },
        refreshList: refreshProjectList, cloudListFetched: projectOss.cloudListFetched,
        refreshCloudList: projectOss.refreshCloudList,
        resetInteraction: () => resetCanvasInteraction(canvasInteractionReset),
        syncName: setProjectName, dismissEmpty: canvasEmptyState.dismissEmptyState,
        closePanel: () => setProjectPanelOpen(false), markClean: markProjectClean,
        success: toastProjectOpenSuccess, error: toastError,
    });
    const projectPanelActions = useProjectPanelActions({
        projectId: currentProjectId, projectName: currentProjectName, projects,
        document: generationDocument,
        save: saveProjectToManager, refreshList: refreshProjectList,
        insert: insertProjectFromManager, deleteLocal: deleteProjectFromManager,
        cloudListFetched: projectOss.cloudListFetched, refreshCloudList: projectOss.refreshCloudList,
        upload: projectOss.uploadToCloud, download: projectOss.downloadFromCloud,
        deleteCloud: projectOss.deleteFromOss, open: projectOpenActions.open,
        close: () => setProjectPanelOpen(false),
        success: (message) => (message === '项目已保存' || message === '已另存为新项目' ? toastProjectOpenSuccess : toastSuccess)(message),
        error: toastError,
    });
    const canvasDocumentPorts = {
            nodes: { ref: nodesRef, set: setNodes }, connections: { ref: connectionsRef, set: setConnections },
            groups: { ref: groupsRef, set: setGroups },
            canvasTextBoxes: { ref: canvasTextBoxesRef, set: setCanvasTextBoxes },
            canvasDoodleStrokes: { ref: canvasDoodleStrokesRef, set: setCanvasDoodleStrokes },
        };
    const handleClearCanvas = useClearCanvasDocument({
        document: generationDocument, projectIdRef: currentProjectIdRef,
        clearProjectIdentity: clearCurrentProjectFromManager,
        collections: canvasDocumentPorts,
        viewport: canvasInnerViewport, commitView: commitCanvasViewImmediate,
        pendingNodeCommit: canvasAgentSession.flush.deferredNodeCommitQueuedRef,
        pendingConnectionCommit: canvasAgentSession.flush.deferredConnectionCommitQueuedRef,
        cancelOpen: () => { projectOpenActions.cancel(); abortActiveDownloadUi(); },
        setHistoryFromStorage, interaction: canvasInteractionReset,
        resetName: (focus) => {
            setProjectNameComprehensive(''); setProjectNameCompact('');
            canvasEmptyState.setEmptyStateDismissed(focus); setShowNewProjectSaveHint(focus); setIsEditingProjectName(focus);
        },
        focusName: () => projectNameInputRef.current?.focus(), markClean: markProjectClean,
        notify: (message) => { try { toastSuccess?.(message); } catch { /* existing optional notification */ } },
    });

    const commitImportedProject = useProjectImportDocument({
        document: generationDocument, clear: handleClearCanvas, collections: canvasDocumentPorts,
        commitView: commitCanvasViewImmediate, readView: () => viewRef.current,
        setHistoryFromStorage, setChatSessions, setName: setProjectName,
        dismissEmpty: canvasEmptyState.dismissEmptyState,
    });
    const projectIOParams: UseProjectIOParams = {
        importDocument: { session: generationDocument, commit: commitImportedProject },
        projectName,
        nodes,
        connections,
        view,
        history,
        chatSessions,
        characterLibrary,
        klingSubjectLibrary,
        selectedNodeId,
        selectedNodeIds,
        groups, // 【新增】传递分组数据
        canvasTextBoxes,
        canvasDoodleStrokes,
        setNodes,
        setConnections,
        setCharacterLibrary,
        setKlingSubjectLibrary,
        setGroups, // 【新增】传递设置分组函数
        setSelectionContextMenu,
        viewportSize,
        onProgress: projectIOProgress.report,
    };
    const { handleLoadProject, handleImportWorkflow } = useProjectIO(projectIOParams);

    useProjectEmergencySave({
        document: generationDocument, projectId: currentProjectId, projectName: currentProjectName,
        fallbackName: projectName, flushAutosave: flushProjectAutosave,
        save: saveProjectToManager,
    });

    useHistoryMemoryLifecycle(history, setHistory, setHistoryFromStorage);

    useEffect(() => registerTeachingModeSaver(async () => {
        if (projectLoading) throw new Error('请等待画布加载完成后再切换教学模式。');
        if (!nodesRef.current.length && !groupsRef.current.length && !canvasTextBoxesRef.current.length && !canvasDoodleStrokesRef.current.length && !currentProjectId) return;
        const saved = await (window as import('./app/projectLifecycle/projectEmergencySave').ProjectSaveHost).__qdmEmergencySave?.('teaching-mode');
        if (!saved) throw new Error('当前画布尚未保存成功，已保留当前模式。请检查本地存储后重试。');
    }), [projectLoading, currentProjectId]);

    const { tryConsumeUndoForDoodle, tryConsumeDoodleSubToolKey } = useDoodleKeyboard({
        activeTool, subTool: doodleSubTool, strokesRef: canvasDoodleStrokesRef,
        setStrokes: setCanvasDoodleStrokes, setSelectedIds: setSelectedDoodleIds,
        setSubTool: setDoodleSubTool, setBrushWidth: setDoodleBrushWidth, setEraserWidth: setDoodleEraserWidth,
    });
    const saveProjectFromShortcut = useCallback(async () => {
        await projectPanelActions.saveFromShortcut(projectName);
    }, [projectPanelActions, projectName]);
    const canvasGraphHistory = useCanvasGraphHistory({
        nodes, connections, groups, canvasTextBoxes,
        setNodes, setConnections, setGroups, setCanvasTextBoxes,
        nodesRef, connectionsRef, groupsRef, canvasTextBoxesRef,
        enabled: !projectLoading,
        revision: currentProjectId,
    });
    const historyEnabled = !(projectLoading || shareSandboxActive || canvasSuspendedForOverlay ||
        lightboxOpen || freeSplitModalOpen || gridSplitModalOpen || aiRoleLibraryOpen || materialLibraryOpen ||
        projectPanelOpen || saveToMaterialLibraryOpen || categorizedExportOpen || createCharacterOpen ||
        createKlingSubjectOpen || editingCanvasTextId || contextMenu.visible || frameContextMenu.visible ||
        historyContextMenu.visible || inputImageContextMenu.visible || previewContextMenu.visible ||
        isDragging || isSelecting || isPanning || dragNodeId || resizingNodeId || isWireConnectingActive);
    const workbenchHistory = useMemo(() => ({
        enabled: historyEnabled,
        canUndo: canvasGraphHistory.canUndo || (activeTool === 'doodle' && canvasDoodleStrokes.length > 0),
        canRedo: canvasGraphHistory.canRedo,
        undo: () => { if (!tryConsumeUndoForDoodle()) canvasGraphHistory.undo(); },
        redo: canvasGraphHistory.redo,
    }), [historyEnabled, canvasGraphHistory.canUndo, canvasGraphHistory.canRedo, canvasGraphHistory.undo,
        canvasGraphHistory.redo, activeTool, canvasDoodleStrokes.length, tryConsumeUndoForDoodle]);
    canvasAgentSession.undoRef.current = canvasGraphHistory.undo;
    canvasAgentSession.redoRef.current = canvasGraphHistory.redo;

    useWorkAxisCanvas({
        enabled: !projectLoading && !canvasSuspendedForOverlay,
        zoomLocked: isZoomLocked, viewRef, nodesRef, viewport: canvasInnerViewport,
        save: saveProjectFromShortcut,
        undo: () => { if (!tryConsumeUndoForDoodle()) canvasGraphHistory.undo(); },
        redo: canvasGraphHistory.redo, zoom: handleViewportBarZoomChange, commitView: commitCanvasViewImmediate,
    });

    useKeyboardShortcuts(toCanvasKeyboardHost({
        nodesRef,
        connectionsRef,
        mousePosRef,
        deleteNode,
        deleteNodes,
        setNodes,
        setConnections,
        setGroups,
        onSave: saveProjectFromShortcut,
        selectedNodeIdRef,
        selectedNodeIdsRef,
        selectedConnectionIdRef,
        setSelectedNodeId,
        setSelectedNodeIds,
        setSelectedConnectionId,
        selectedGroupIdRef,
        groupsRef,
        onDeleteCollapsedStackGroup: deleteCollapsedStackGroup,
        onClearGroupSelection: () => setSelectedGroupId(null),
        setSelectedGroupId,
        tryConsumeUndoForDoodle,
        tryConsumeDoodleSubToolKey,
        onUndo: canvasGraphHistory.undo,
        onRedo: canvasGraphHistory.redo,
    }), {
        enabled: historyEnabled, revision: currentProjectId,
        canDelete: !selectedCanvasTextId && !selectedDoodleIds.length && activeTool !== 'doodle',
    });

    useTauriWindowCloseWarning({
        nodesRef,
        connectionsRef,
        groupsRef,
        canvasTextBoxesRef,
        canvasDoodleStrokesRef,
        savedProjectSignatureRef,
        hasPendingProjectChanges: hasPendingProjectAutosaveChanges,
        hasSavedProjectRef: currentProjectIdRef,
        flushProjectAutosave,
    });

    const isDark = theme === 'dark';
    const projectWorkspace = useProjectWorkspaceBindings({
        projectId: currentProjectId, projectName: currentProjectName || projectName, document: generationDocument,
        openProject: projectOpenActions.open, flushAutosave: flushProjectAutosave, hasPendingChanges: hasPendingProjectAutosaveChanges,
        nodes, groups, nodesRef, connectionsRef, setNodes, setConnections, generateId,
        canvasBridgeRef: canvasAgentSession.chat.bridgeRef,
        updateNode, setSelectedNodeId, setSelectedNodeIds, centerViewToNode, isDark,
        sendLocalSkillImageToCanvas: handleSendLocalSkillImageToCanvas,
    });
    const connectionLineColor = isDark ? connectionLineColorDark : connectionLineColorLight;
    const handleConnectionLineColorChange = useCallback((value: string) => {
        if (isDark) setConnectionLineColorDark(value);
        else setConnectionLineColorLight(value);
    }, [isDark, setConnectionLineColorDark, setConnectionLineColorLight]);
    const isPerfMode = nodes.length > PERFORMANCE_CONFIG.PERF_MODE_THRESHOLD;
    const isInteracting =
        isCanvasPointerNodeBusy(isDragging, dragNodeId, resizingNodeId) ||
        isSelecting ||
        canvasInteractionActive;
    // 根容器 .interacting 会经 `.interacting .node-wrapper *:not(...)` 让整棵节点 DOM 重算样式（实测每次开关约 100ms）。
    // 平移/缩放/节点拖动/节点改尺寸/组拖动各有命中挡板和 #canvas-bg / body 局部类，只有框选仍依赖它屏蔽节点命中。
    const isInteractingChrome = isSelecting;

    // 【P1性能】接入 useCanvasPerformance：缩放变化时预加载可见区域缩略图，交互时降级
    useCanvasPerformance({
        nodes,
        view,
        isInteracting,
        canvasWidth: canvasInnerViewport.width,
        canvasHeight: canvasInnerViewport.height,
    });
    // 拖拽/缩放期间使用 viewRef 作为画布视觉位置，避免节点更新触发的重渲染用旧 view 覆盖导致跳动
    const isViewRefPending =
        Math.abs(view.x - viewRef.current.x) > 0.5 ||
        Math.abs(view.y - viewRef.current.y) > 0.5 ||
        Math.abs(view.zoom - viewRef.current.zoom) > 0.0001;
    const effectiveView =
        isPanning ||
        canvasViewPanning ||
        getCanvasPanning() ||
        isPanningRef.current ||
        isCanvasViewInteracting() ||
        isViewRefPending
            ? viewRef.current
            : view;
    // 缩放停手后 view 要等 settle 才提交；按已提交的 view 算档位，放大到 2x 仍挂着 zoom-oss-lod-tiny，
    // 收尾期的 tiny 规则会把所有图片藏掉再放出来，整屏闪一下。
    const zoomClassName = getZoomClassName(effectiveView.zoom);
    // 仅 React 平移 state：skipNotify 热路径里 getCanvasPanning() 已是 true，
    // 写进 className / 节点 props 会在生成计时重渲染时突然给整树挂 canvas-panning。
    const isCanvasPanningActive = isPanning || canvasViewPanning;
    const deferredCanvasPanning = useDeferredCanvasPanning(isCanvasPanningActive);
    const formattedViewportTransform = formatViewportTransform(effectiveView);
    const canvasWorldTransform = formattedViewportTransform.transform;
    const layerCamera = resolveCanvasNodeLayerCamera({
        frozen: canvasViewportFrozen,
        visibilityView: nodesVisibilityView,
        liveView: effectiveView,
        transforming: isViewportTransforming,
    });

    useCanvasWorldViewSync({ canvasWorldRef, effectiveView, isPanningRef, isViewRefPending });
    /** 全局 OSS：可视区挂 thumb、近屏预加载、远距仅占位；平移/拖拽中不增新加载任务 */
    const ossThumbZoneMap = useCanvasThumbnailVisibility({
        nodes: visibleNodes,
        view: layerCamera.view,
        viewportWidth: canvasInnerViewport.width,
        viewportHeight: canvasInnerViewport.height,
        isCanvasInteracting:
            isCanvasPointerNodeBusy(isDragging, dragNodeId, resizingNodeId) ||
            isDraggingSelectionBoundsRef.current ||
            canvasViewPanning ||
            getCanvasPanning(),
        forceIncludeNodeIds, dragNodeId, selectedNodeIds, resizingNodeId,
    });

    const doodleSelectionBounds = useMemo(
        () => selectionBoundsForIds(canvasDoodleStrokes, selectedDoodleIds),
        [canvasDoodleStrokes, selectedDoodleIds],
    );

    const handleDoodleCreateArtboard = useDoodleExport({
        document: generationDocument, strokes: canvasDoodleStrokes, selectedIds: selectedDoodleIds,
        nodesRef, setNodes, setSelectedNodeId, generateId,
    });

    const enrichedLightboxItem = useLightboxPresentation({
        document: generationDocument, item: lightboxItem, open: lightboxOpen,
        nodes, history, setItem: setLightboxItem, setHistory,
    });

    useCanvasMemoryRoots({
        nodes, connections, history,
        lightbox: [lightboxItem, enrichedLightboxItem],
        readEditLayerHistory: () => getEditLayerHistoryMemoryRoots(generationDocument),
    });

    // 顶栏与浮层均已 memo；保持对象/回调引用稳定，避免无关的 App 状态更新击穿边界。
    const topNavbarFocusEditBanner = useMemo(
        () =>
            focusEditTargetGenNodeId
                ? {
                      onExit: dismissFocusEdit,
                      isDark,
                      chatApiConfigs,
                      modelId: focusEditVisionModelId,
                      platformGroup: focusEditPlatformGroup,
                      onModelIdChange: handleFocusEditVisionModelChange,
                      onPlatformGroupChange: handleFocusEditPlatformGroupChange,
                  }
                : null,
        [
            focusEditTargetGenNodeId,
            dismissFocusEdit,
            isDark,
            chatApiConfigs,
            focusEditVisionModelId,
            focusEditPlatformGroup,
            handleFocusEditVisionModelChange,
            handleFocusEditPlatformGroupChange,
        ],
    );
    const handleEditProjectNameStart = useCallback(() => {
        setIsEditingProjectName(true);
        setTimeout(() => projectNameInputRef.current?.focus(), 0);
    }, []);
    const handleOpenProjectFromSwitcher = projectOpenActions.open;
    const fitShareSandboxNodes = useCallback((targetNodes: CanvasNode[]) => {
        const el = canvasRef.current;
        const vw = el?.clientWidth || Math.max(320, window.innerWidth - 222);
        const vh = el?.clientHeight || Math.max(320, window.innerHeight - 40);
        if (!targetNodes.length || vw <= 0 || vh <= 0) {
            commitCanvasViewImmediate({ x: 0, y: 0, zoom: 1 });
            return;
        }
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const n of targetNodes) {
            minX = Math.min(minX, n.x);
            minY = Math.min(minY, n.y - 36);
            maxX = Math.max(maxX, n.x + (n.width || 320));
            maxY = Math.max(maxY, n.y + (n.height || 240));
        }
        const cw = Math.max(120, maxX - minX);
        const ch = Math.max(120, maxY - minY);
        const padX = 72;
        const padTop = 78;
        const padBottom = 64;
        const availW = Math.max(120, vw - padX * 2);
        const availH = Math.max(120, vh - padTop - padBottom);
        const zoom = Math.max(0.12, Math.min(1, Math.min(availW / cw, availH / ch)));
        commitCanvasViewImmediate({
            x: vw / 2 - (minX + cw / 2) * zoom,
            y: padTop + availH / 2 - (minY + ch / 2) * zoom,
            zoom,
        });
    }, [canvasRef, commitCanvasViewImmediate]);

    useWorkbenchAgent({
        document: generationDocument, projectId: currentProjectId,
        ready: !projectLoading && !shareSandboxActive && !canvasSuspendedForOverlay,
        editable: historyEnabled,
        area: canvasRef, view: viewRef, nodes, connections, history: canvasGraphHistory,
        addNode, setNodes, setConnections, clearConnection: () => setSelectedConnectionId(null),
        deleteNodes, generateId, fit: fitShareSandboxNodes,
    });

    useLayoutEffect(() => {
        const arrange = (event: Event) => {
            const expected = (event as CustomEvent<{expectedProjectId?: string}>).detail?.expectedProjectId;
            const lease = generationDocument.lease();
            if (!lease.isCurrent() || lease.projectId !== currentProjectId || (expected && expected !== currentProjectId) ||
                !canvasRef.current || document.documentElement.dataset.studioView !== 'canvas') return;
            if (!historyEnabled || workbenchBlocked()) {
                toastError('请先完成当前编辑或关闭弹窗，再整理画布。'); return;
            }
            if (!nodes.length) { toastError('画布还是空的，请先添加节点。'); return; }
            const result = arrangeWorkbench(nodes, connections, groups, getNodeSizeCache);
            if (result.changed) {
                // Separate any pending drag or text edit from this single undoable change.
                flushSync(() => canvasGraphHistory.flush());
                if (!lease.isCurrent()) return;
                flushSync(() => {
                    setNodes(result.nodes);
                    setGroups(result.groups);
                    if (activeTool === 'doodle') setActiveTool('select');
                });
                flushSync(() => canvasGraphHistory.flush());
            }
            if (!lease.isCurrent()) return;
            fitShareSandboxNodes(result.nodes);
            event.preventDefault();
            toastSuccess(result.changed ? '已整理并标注 ' + nodes.length + ' 个节点，可撤销。' : '节点已排列整齐。');
        };
        window.addEventListener(ARRANGE_CANVAS_EVENT, arrange);
        return () => window.removeEventListener(ARRANGE_CANVAS_EVENT, arrange);
    }, [generationDocument,currentProjectId,canvasRef,historyEnabled,nodes,connections,groups,
        canvasGraphHistory.flush,setNodes,setGroups,activeTool,setActiveTool,fitShareSandboxNodes]);

    useEffect(() => {
        const workbench = window as Window & { workbenchAddFiles?: (files: File[]) => Promise<void> };
        const add = async (files: File[]) => {
            const element = canvasRef.current;
            if (!element) throw Error('画布正在加载，请稍候。');
            const {x,y,zoom} = viewRef.current;
            const area = element.getBoundingClientRect();
            const position = resolveCanvasAgentCollisionAwarePosition({
                preferred: { x: (area.width/2-x)/zoom-200, y: (area.height/2-y)/zoom-125 },
                nodeWidth: 480, nodeHeight: 330, nodes: nodesRef.current,
            });
            const before = new Set(nodesRef.current.map(n=>n.id));
            await handleFileDrop(files, {
                clientX: area.left+x+position.x*zoom,
                clientY: area.top+y+position.y*zoom,
            });
            for(let i=0; i<15 && !nodesRef.current.some(n=>!before.has(n.id)); i++) {
                await new Promise(resolve=>setTimeout(resolve,40));
            }
            const added = nodesRef.current.filter(n=>!before.has(n.id));
            if (!added.length) throw Error('未能加入此文件，请检查媒体格式。');
            if (nodesRef.current.length<=12) fitShareSandboxNodes(nodesRef.current);
            else fitShareSandboxNodes(added);
        };
        workbench.workbenchAddFiles=add;
        return ()=>{ if(workbench.workbenchAddFiles===add)delete workbench.workbenchAddFiles; };
    },[handleFileDrop,fitShareSandboxNodes]);

    useEffect(() => {
        function dispatchCanvasAction(event:Event) {
            const {kind,text,x,y}=(event as CustomEvent).detail;
            const area=canvasRef.current;
            if(!area || shareSandboxActive || projectLoading)return;
            if(kind==='fit'){fitShareSandboxNodes(nodesRef.current);return;}
            const details=(event as CustomEvent).detail;
            if(kind==='list-nodes'){
                const sequence:Record<string,number>={};
                const names:Record<string,string>={'gen-image':'图片','gen-video':'视频','gen-music':'音频','text-node':'文本','input-image':'素材','gen-3d':'3D 模型','script-parse':'剧本','video-timeline':'时间线'};
                details.items=nodesRef.current.map(n=>{
                    const title=String(names[n.type]||n.type),num=sequence[title]=(sequence[title]||0)+1;
                    const info=String(n.prompt||(n.type==='text-node'?n.content:'')||'').slice(0,160);
                    return {id:n.id,title:n.nodeName?.trim()||title+' '+num,info};
                });
                return;
            }
            if(kind==='focus-item'){
                const target=nodesRef.current.find(n=>n.id===details.id);
                if(target){setSelectedNodeIds(new Set([target.id]));setSelectedNodeId(target.id);centerViewToNode(target)}
                return;
            }
            if(kind==='map'){handleCanvasMinimapToggle();return;}
            if(kind==='zoom-in'||kind==='zoom-out'||kind==='zoom-reset'){
                if(!isZoomLocked)handleViewportBarZoomChange(kind==='zoom-reset'?1:viewRef.current.zoom*(kind==='zoom-in'?1.2:1/1.2));
                return;
            }
            if(kind==='stack'){
                const ids=Array.from(selectedNodeIdsRef.current);
                if(ids.length<2){toastError('请先选中至少两个节点');return}
                const group=createStackCard(ids);
                if(group){
                    setSelectedNodeIds(new Set());setSelectedNodeId(null);setSelectedGroupId(group.id);
                    setShowBoxSelectBounds(false);setShowCollectionForBoxSelect(false);
                }
                return;
            }
            if(kind==='annotate'||kind==='edit'){
                const id=selectedNodeIdRef.current;
                if(id&&!window.dispatchEvent(new CustomEvent('workbench-media-tool',{cancelable:true,detail:{id,kind}})))return;
                if(kind==='annotate'){setActiveTool(prev=>prev==='doodle'?'select':'doodle');return}
                toastError('请选择已载入图片或视频的素材节点');return;
            }
            if(kind==='chat'||kind==='talk'){
                if(kind==='talk')toggleChatPanel();
                else {openChatPanel();createNewChat();}
                return;
            }
            const view=viewRef.current;
            const position=resolveCanvasAgentCollisionAwarePosition({
                preferred:{x:(area.clientWidth/2-view.x)/view.zoom-180,y:((area.clientHeight-60)/2-view.y)/view.zoom-152},
                nodeWidth:430,nodeHeight:365,nodes:nodesRef.current
            });
            if(kind==='menu'){
                setContextMenu({visible:true,fromBlankRightClick:true,x,y,worldX:position.x,worldY:position.y});
                return;
            }
            if(!['text-node','gen-image','gen-video','gen-music'].includes(kind))return;
            if(!details.shortcut&&(typeof text!=='string'||!text.trim()))return;
            const refs=Array.isArray(details.refs)?nodesRef.current.filter(n=>details.refs.includes(n.id)).map(n=>n.id):[];
            const id=addNode(kind,position.x,position.y,undefined,undefined,refs.length?refs:undefined);
            if(!id)return;
            if(text)setNodes(prev=>prev.map(n=>n.id!==id?n:{
                ...n,prompt:text,...(kind==='text-node'?{
                    content:text,settings:{...n.settings,text,textNodeComposerOpen:false,textNodeUserFormatted:true}
                }:{})
            }));
            event.preventDefault();
            const project=currentProjectIdRef.current;
            requestAnimationFrame(()=>requestAnimationFrame(()=>{
                if(currentProjectIdRef.current!==project)return;
                const created=nodesRef.current.find(n=>n.id===id);
                if(!created)return;
                const px=created.x*view.zoom+view.x,py=created.y*view.zoom+view.y;
                if(px<0||py<0||px+created.width*view.zoom>area.clientWidth||py+created.height*view.zoom>area.clientHeight-70)
                    fitShareSandboxNodes(nodesRef.current.length<=10?nodesRef.current:[created]);
            }));
        }
        window.addEventListener('workbench-canvas-action',dispatchCanvasAction);
        return ()=>window.removeEventListener('workbench-canvas-action',dispatchCanvasAction);
    },[projectLoading,shareSandboxActive,addNode,setNodes,setContextMenu,createNewChat,fitShareSandboxNodes,handleCanvasMinimapToggle,handleViewportBarZoomChange,isZoomLocked,createStackCard,toastError,centerViewToNode]);

    const canvasInteractionResetRef = useRef(canvasInteractionReset);
    canvasInteractionResetRef.current = canvasInteractionReset;

    const applyShareSnapshotToCanvas = useCallback((snapshot: NonNullable<typeof activeSharePreview>['snapshot']) => {
        const hydrated = hydrateSharedCanvasSnapshot(snapshot);
        resetCanvasInteraction(canvasInteractionResetRef.current);
        nodesRef.current = hydrated.nodes;
        connectionsRef.current = hydrated.connections;
        groupsRef.current = hydrated.groups;
        canvasTextBoxesRef.current = hydrated.canvasTextBoxes;
        canvasDoodleStrokesRef.current = hydrated.canvasDoodleStrokes;
        setNodes(hydrated.nodes);
        setConnections(hydrated.connections);
        setGroups(hydrated.groups);
        setCanvasTextBoxes(hydrated.canvasTextBoxes);
        setCanvasDoodleStrokes(hydrated.canvasDoodleStrokes);
        setProjectName(snapshot.projectName);
        canvasEmptyState.dismissEmptyState();
        requestAnimationFrame(() => {
            requestAnimationFrame(() => fitShareSandboxNodes(hydrated.nodes));
        });
    }, [
        canvasEmptyState,
        fitShareSandboxNodes,
        setCanvasDoodleStrokes,
        setCanvasTextBoxes,
        setConnections,
        setGroups,
        setNodes,
        setProjectName,
    ]);

    useEffect(() => {
        if (activeSharePreview) {
            if (appliedSharePreviewRef.current === activeSharePreview) return;
            // 仅在首次进入分享沙盒时暂存查看者自己的实时画布，连续切换分享时保留最初暂存
            if (!stashedBeforeShareRef.current) {
                stashedBeforeShareRef.current = {
                    nodes: nodesRef.current,
                    connections: connectionsRef.current,
                    groups: groupsRef.current,
                    canvasTextBoxes: canvasTextBoxesRef.current,
                    canvasDoodleStrokes: canvasDoodleStrokesRef.current,
                    view: viewRef.current,
                    projectName: projectNameForShareRef.current,
                };
            }
            appliedSharePreviewRef.current = activeSharePreview;
            applyShareSnapshotToCanvas(activeSharePreview.snapshot);
            return;
        }
        appliedSharePreviewRef.current = null;
        const stashed = stashedBeforeShareRef.current;
        if (!stashed) return;
        stashedBeforeShareRef.current = null;
        resetCanvasInteraction(canvasInteractionResetRef.current);
        nodesRef.current = stashed.nodes;
        connectionsRef.current = stashed.connections;
        groupsRef.current = stashed.groups;
        canvasTextBoxesRef.current = stashed.canvasTextBoxes;
        canvasDoodleStrokesRef.current = stashed.canvasDoodleStrokes;
        setNodes(stashed.nodes);
        setConnections(stashed.connections);
        setGroups(stashed.groups);
        setCanvasTextBoxes(stashed.canvasTextBoxes);
        setCanvasDoodleStrokes(stashed.canvasDoodleStrokes);
        setProjectName(stashed.projectName);
        commitCanvasViewImmediate(stashed.view);
    }, [
        activeSharePreview,
        applyShareSnapshotToCanvas,
        commitCanvasViewImmediate,
        setCanvasDoodleStrokes,
        setCanvasTextBoxes,
        setConnections,
        setGroups,
        setNodes,
        setProjectName,
    ]);

    const openProjectExitingShare = useCallback(
        (id: string, name?: string, source?: 'switcher' | 'panel' | 'cloud') => {
            if (shareSandboxActiveRef.current) {
                stashedBeforeShareRef.current = null;
                appliedSharePreviewRef.current = null;
                closeSharedCanvasPreview();
            }
            return handleOpenProjectFromSwitcher(id, name, source);
        },
        [handleOpenProjectFromSwitcher],
    );
    const handleCreateNewCanvasFromSwitcher = useCallback(() => {
        abortActiveDownloadUi();
        void createStudioCanvas();
    }, [abortActiveDownloadUi]);
    const handleBlankCanvasFallback = useCallback(() => {
        createNewCanvasFromSwitcher({
            abortActiveDownloadUi,
            refreshProjectList,
            clearCanvas: handleClearCanvas,
        });
    }, [abortActiveDownloadUi, refreshProjectList, handleClearCanvas]);
    useStudioShellCanvasBridge({
        isAgentMode: chatPanelMode === 'agent',
        projectActions: {
            rename: async (id, name) => {
                if (!await flushProjectAutosave()) throw new Error('画布保存尚未完成，请稍后重试');
                const meta = await renameProjectById(id, name);
                if (currentProjectIdRef.current === id) setProjectName(meta.name);
                return meta;
            },
            delete: async (id) => {
                if (!await flushProjectAutosave()) throw new Error('画布保存尚未完成，请稍后重试');
                const deletingCurrent = currentProjectIdRef.current === id || getStudioActiveCanvasId() === id;
                await deleteProjectFromManager(id);
                if (deletingCurrent && (!currentProjectIdRef.current || currentProjectIdRef.current === id)) {
                    handleClearCanvas({ toastMessage: null });
                }
            },
            onDeletedFallback: (id) => {
                if (currentProjectIdRef.current === id || currentProjectId === id) {
                    handleClearCanvas({ toastMessage: null });
                }
                void refreshProjectList({ force: true });
            },
            close: async (id) => {
                if (currentProjectIdRef.current !== id) return;
                if (!await flushProjectAutosave()) throw new Error('画布保存尚未完成，请稍后重试');
                handleClearCanvas({ toastMessage: null });
            },
        },
        openProject: openProjectExitingShare,
        createNewCanvas: handleBlankCanvasFallback,
        setAgentMode: () => {
            openChatPanel();
            setChatPanelMode('agent');
        },
        sendAgentPrompt: (text) => {
            openChatPanel();
            setChatPanelMode('agent');
            void sendChatMessage(text);
        },
    });
    const handleFloatingLightboxNavigate = useCallback(
        (index: number) => handleLightboxNavigate(index),
        [handleLightboxNavigate],
    );
    const libraryNodeActions = useLibraryNodeActions({
        nodes, selectedNodeId, klingSubjectLibrary, updateNode, viewRef, canvasInnerViewport,
        generateId, setNodes, setSelectedNodeId, setSelectedNodeIds, selectedNodeIdsRef, toastSuccess, toastError,
    });
    const handleToggleConnections = useCallback(
        () => setHideConnections((previous) => !previous),
        [],
    );
    const handleToggleLeftToolbarCollapsed = useCallback(
        () => setLeftToolbarCollapsed(!leftToolbarCollapsed),
        [setLeftToolbarCollapsed, leftToolbarCollapsed],
    );
    const handleToggleTextToolFromToolbar = useCallback((event?: React.MouseEvent) => {
        stopToolbarPointerEvent(event);
        setActiveTool((previous) => (previous === 'text-create' ? 'select' : 'text-create'));
    }, []);
    const handleToggleDoodleToolFromToolbar = useCallback((event?: React.MouseEvent) => {
        stopToolbarPointerEvent(event);
        canvasTextTool.cancel();
        setActiveTool((previous) => (previous === 'doodle' ? 'select' : 'doodle'));
    }, [canvasTextTool]);
    const handleOpenCategorizedExport = useCallback(() => setCategorizedExportOpen(true), []);
    const handleToggleAlignPanel = useCallback(
        () => setAlignPanelOpen((previous) => !previous),
        [],
    );

    const rhLibraryNodeCommands = useRhLibraryNodeCommands(setRhAppLibrary, toastSuccess);
    const {
        canvasNodeRendererRuntimeRef,
        canvasNodeLayerGraphIndex,
        canvasNodeLayerInvalidation,
        canvasNodeLayerViewport,
        canvasNodeLayerPromptLibrary,
        canvasNodeLayerSession,
    } = useCanvasNodeRuntimeAssembly({
        content: toCanvasNodeAppContent({
            document: {
                generationDocument,
                nodes,
                connections,
                dataVersion,
                updateNode,
                setNodes,
                setConnections,
                setHistory,
                generateId,
                deleteNode,
            },
            connections: nodeQueryServices.connections,
            generation: {
                chatApiConfigs,
                genNodeApiConfigs,
                isModelHiddenInList,
                globalApiKey,
                jimengSuperResUrl,
                jimengSuperResApiKey,
                apiStatus,
                generationTimers,
                runEditImage,
                runExpandImage,
                visibleImageConfigs,
                expandImageConfigs,
                generate,
            },
            storyboard: {
                videoAnalysis: videoAnalysisActions,
                shotBreakdown: shotBreakdownActions,
                scriptParse: scriptParseActions,
                storyboard: storyboardActions,
                generateChartBatch,
                chartArtStyles,
            },
            libraries: {
                rh: rhLibraryNodeCommands,
                materialLibrary,
                resolveMaterialLibraryDrop,
                characterLibrary,
                setCharacterLibrary,
                setCharactersOpen,
                klingSubjectLibrary,
                setKlingSubjectsOpen,
                prompt: promptLibraryServices,
            },
            media: {
                setCroppingNodeId,
                frameSelectionRef,
                setFrameContextMenu,
                setInputImageContextMenu,
                setPreviewContextMenu,
                setLightboxItem,
                setLightboxOpen,
                setChatComposerFiles,
                setIsChatOpen,
                handleDownloadFile,
                handleDownloadSelected,
                isDownloading,
                downloadProgress,
                handleDownloadUrlList,
                openDirector3DForNode,
                openPrevisStageForNode: previsSession.openForNode,
            },
            presentation: {
                isDark,
                effectiveView,
                enableGenerationNodeAnimation,
                hideAllInputImagePreviews,
                canvasRef,
                canvasContentRef,
                setIsCanvasFullscreen,
                notifyCanvas,
            },
            interaction: {
                connectingSource,
                connectingTarget,
                connectingInputType,
                setConnectingSource,
                setConnectingTarget,
                setConnectingInputType,
                selectedNodeId,
                selectedNodeIds,
                setSelectedNodeId,
                setSelectedNodeIds,
                setMousePos,
                startCompactRefCanvasPick,
                compactRefCanvasPickTargetGenNodeId,
                dismissCompactRefCanvasPick,
                compactCanvasPickResumeSnap,
                storyboardShotCanvasPick,
                startStoryboardShotCanvasPick,
                focusEditPromptOpenSnap,
                registerGenInlineDirectorUi,
                registerGenPromptPanelUi,
                setDoodleDrawingNodeId,
            },
        }),
        host: toCanvasNodeAppHost({
            callbacks: {
                getNodeCallbacks,
                nodeDirtyVersionMap,
                updateNodeSettings,
            },
            pick: {
                compactRefCanvasPickTargetNode,
                compactRefPickInputType: compactRefPickInputTypeRef.current,
                clipboardPromptReplaceTip,
                finalizeCompactRefCanvasPick,
                finalizeStoryboardShotCanvasPick,
                dismissStoryboardShotCanvasPick,
            },
            canvasConnectionDial,
            canvasFocusEdit,
            shell: {
                marquee: {
                    isSelecting,
                    selectionBox,
                    isSelectingLive: isSelectingRef.current,
                },
                showBoxSelectBounds,
                cropSelectModeNodeId,
                markerModeNodeId,
                doodleDrawingNodeId,
                canvasDoodleBrushOrEraserPassthrough,
                isCanvasPanningActive,
                localCacheMode: isCanvasLocalCacheMode(),
                isDragging,
                dragNodeId,
            },
            session: {
                canvasProjectBootActive,
                jsSuspendLevel,
                nodeRenderStage,
                multiConnectingSourceIds,
                multiConnectingTargetIds,
                showNodeDeleteButton,
                showCanvasGenerationTimer,
                enableConnectWireTilt,
                enableConnectWireMarquee,
            },
        }),
        graph: {
            connectionSignatures: canvasNodeConnectionSignatures,
            generationHistoryByNodeId,
            connectedNodeIds,
            duplicateBlockedNodeIds,
            groupOutputNodeToGroupId,
            expandedGroupNodeToGroupId,
            previewCollapsedOrCompactNodeIds,
            genInlineDirectorUiNodeIds,
        },
        layer: toCanvasNodeAppLayer({
            renderedNodes,
            layerCamera,
            canvasInnerViewport,
            denseMediaOverviewActive,
            dragNodeId,
            resizingNodeId,
            selectedNodeId,
            selectedNodeIds,
            isDragging,
            selectionBoundsDragging: isDraggingSelectionBoundsRef.current,
            nodeQualityMap,
            visibleNodeIds,
            nodeDocument,
            promptLibrary: promptLibraryServices,
            session: {
                nodeDirtyVersionMap,
                selectedNodeId,
                selectedNodeIds,
                connectionDial,
                clipboardPromptReplaceTip,
                focusEditAnalysesByNodeId,
            },
        }),
    });

    const {
        visualState: canvasStageVisualState,
        eventHandlers: canvasStageEventHandlers,
    } = useCanvasStageBindings({
        ...toCanvasStageBindingEvents({
            handleCanvasMouseDownWithTextTool,
            handleCanvasMouseMoveWithTextTool,
            handleCanvasMouseUp,
            handleCanvasMouseUpWithTextTool,
            handleCanvasDoubleClick,
            handleBackgroundClick,
            handleCanvasContextMenu,
        }),
        ...toCanvasStageBindingAnnotation({
            activeTool,
            doodleSubTool,
            lastPenPointerDownAtRef,
            finishEditingProjectName,
            skipCanvasTextClearOnClickRef,
            editingCanvasTextId,
            setEditingCanvasTextId,
            setSelectedCanvasTextId,
            setDoodleEraserHudPos,
            setEmptyStateDismissed: canvasEmptyState.setEmptyStateDismissed,
        }),
        ...toCanvasStageBindingSession({
            connectingSource,
            connectingTarget,
            multiConnectingSourceIds,
            multiConnectingTargetIds,
            contextMenu,
            cancelConnectingWireState,
            dragNodeId,
            dragNodeIdRef,
            isPanning,
            isPanningRef,
            setIsPanning,
            setIsDragging,
            setDragNodeId,
            setResizingNodeId,
            setConnectingSource,
            setConnectingTarget,
            setConnectingInputType,
            setMultiConnectingSourceIds,
            setMultiConnectingTargetIds,
            multiNodeDragStartPos,
        }),
        ...toCanvasStageBindingVisual({
            compactRefCanvasPickTargetGenNodeId,
            storyboardShotCanvasPick,
            focusEditTargetGenNodeId,
            isViewportTransforming,
            deferredCanvasPanning,
            localCacheMode: isCanvasLocalCacheMode(),
            isCanvasTextDragging,
            denseMediaOverviewActive,
            denseMediaMicroActive,
            showBoxSelectBounds,
            selectedNodeIdsSize: selectedNodeIds.size,
            zoomClassName,
        }),
    });

    const canvasSelectionGroupBindings = useCanvasSelectionGroupBindings({
        ...toCanvasSelectionGroupSession({
            connectingSource,
            connectingTarget,
            multiConnectingSourceIds,
            multiConnectingTargetIds,
            reverseBatchConnectionActive,
            isCanvasPanningActive,
        }),
        ...toCanvasSelectionGroupDocument({
            selectedNodeIds,
            nodes,
            connections,
            createGroup,
            createStackCard,
            setSelectedNodeIds,
            setSelectedNodeId,
            setSelectedGroupId,
            setShowCollectionForBoxSelect,
            setShowBoxSelectBounds,
            openSaveSelectedNodesToMaterialLibrary,
        }),
    });

    useCanvasViewportHeaderActions({
        ...toCanvasViewportHeaderProjectActions({
            setProjectName,
            handleEditProjectNameStart,
            finishEditingProjectName,
            setLeftToolbarDock,
            refreshProjectList,
            handleOpenProjectFromSwitcher,
            handleCreateNewCanvasFromSwitcher,
            openSettingsPanel,
            toggleConsolePanel,
            openStorageManagePanel,
            handleDownloadSelected,
        }),
        ...toCanvasViewportHeaderDisplayActions({
            handleCanvasGridToggle,
            setCanvasGridSpacing,
            setCanvasGridDotSize,
            handleCanvasSnapToggle,
            handleFollowDownstreamOnDragToggle,
            handleCanvasMinimapToggle,
            handleShowAllCanvasConnectionsToggle,
            setConnectionHitWidth,
            handleHideAllInputImagePreviewsToggle,
            handleAlignmentGuidesToggle,
            setLocateAnimationMaxNodes,
            handleCanvasBgGlowToggle,
            handleNodeDeleteButtonToggle,
        }),
        ...toCanvasViewportHeaderWireActions({
            handleEnableConnectWireTiltToggle,
            handleEnableConnectWireMarqueeToggle,
            handleEnableGenerationConnectionFlowToggle,
            handleGenerationConnectionFlowModeChange,
            setConnectionFlowSettings,
            handleEnableGenerationNodeAnimationToggle,
            handleGenerationNodeAnimationModeChange,
            handleCanvasGenerationTimerToggle,
            setConnectionLineStrokeWidthRaw,
            setConnectionLineOpacityPercentRaw,
            onConnectionLineColorChange: handleConnectionLineColorChange,
        }),
    });

    useCanvasViewportToolbarActions({
        ...toCanvasViewportToolbarPanelActions({
            handleToggleHistoryFromToolbar,
            handleToggleCharactersFromToolbar,
            handleToggleKlingSubjectsFromToolbar,
            handleToggleRhAppLibraryFromToolbar,
            handleToggleProjectPanelFromToolbar,
            handleTogglePoseLibraryFromToolbar,
            handleToggleProductionCenterFromToolbar,
            handleToggleProjectMemoryFromToolbar,
            toggleChatPanel,
        }),
        ...toCanvasViewportToolbarToolActions({
            handleToggleLeftToolbarCollapsed,
            setActiveTool,
            handleToggleTextToolFromToolbar,
            handleToggleDoodleToolFromToolbar,
            handleToggleAlignPanel,
            handleCreateNodeAtCanvasCenter,
        }),
        ...toCanvasViewportToolbarProjectIoActions({
            handleOpenCategorizedExport,
            handleLoadProject,
            handleImportWorkflow,
            handleOpenEmptySkillToWorkflow,
        }),
    });

    useCanvasPinActions({
        setNodes,
        downloadNodes: handleDownloadSelected,
    });

    return (<>
        <LocalModelDownloadHost />
        {activeSharePreview ? (
            <SharedCanvasSandboxBar
                isDark={isDark}
                snapshot={activeSharePreview.snapshot}
                liveNodeCount={nodes.length}
                readLiveDocument={() => ({
                    projectName: activeSharePreview.snapshot.projectName,
                    nodes: nodesRef.current,
                    connections: connectionsRef.current,
                    groups: groupsRef.current,
                    view: viewRef.current,
                    canvasTextBoxes: canvasTextBoxesRef.current,
                    canvasDoodleStrokes: canvasDoodleStrokesRef.current,
                })}
                onReset={() => applyShareSnapshotToCanvas(activeSharePreview.snapshot)}
                onFit={() => fitShareSandboxNodes(nodesRef.current)}
                onBeforeOpenSavedProject={() => {
                    stashedBeforeShareRef.current = null;
                    appliedSharePreviewRef.current = null;
                }}
            />
        ) : null}
        <WorkbenchHistory.Provider value={workbenchHistory}>
        <AppCanvasChrome
            shell={toAppCanvasShellVisual({
                zoneMap: ossThumbZoneMap,
                progress: {
                    isDark,
                    ioProgressSource: projectIOProgress,
                    projectSaving,
                    projectLoading,
                    projectReceipt: projectSaveReceipt,
                    projectProgressStore,
                },
                isDark,
                isPerfMode,
                isInteracting: isInteractingChrome,
                zoomClassName,
                canvasBgColorDark,
                canvasBgColorLight,
                sharePreviewMode: shareSandboxActive,
                generationRunner: <>{generationRunner}
                    {backgroundRuns.map(run => <CanvasAgentBackgroundGeneration key={run.id} run={run}
                        ports={{ apiConfigs, globalApiKey, setHistory }} done={() => finishBackgroundRun(run)} />)}
                    <StudioHarnessImageHost history={history} setHistory={setHistory} apiConfigs={apiConfigs} globalApiKey={globalApiKey} /><StudioGenerationPortal
                    onSendToCanvas={handleSendHistoryItemsToCanvas}
                    history={history} setHistory={setHistory} models={genNodeApiConfigs}
                    apiConfigs={apiConfigs} globalApiKey={globalApiKey}
                /><ProjectWorkspacePortal {...projectWorkspace} /><PhotoCraftPortal history={history} setHistory={setHistory} getCanvasNodes={getCanvasNodesForToolbox} onSendToCanvas={handlePhotoCraftSendToCanvas} /><StudioToolboxPortal setHistoryFromStorage={setHistoryFromStorage} projectId={currentProjectId} onSendMediaToCanvas={handleSendHistoryItemsToCanvas} scriptApiConfigs={chatApiConfigs} onSendScriptToCanvas={handleSendScriptToCanvas} getCanvasNodes={getCanvasNodesForToolbox} apiConfigs={apiConfigs} globalApiKey={globalApiKey} history={history} setHistory={setHistory} /></>,
            })}
            header={toAppCanvasHeaderParams({
                focusEditBanner: topNavbarFocusEditBanner,
                isDark,
                projectName,
                isEditingProjectName,
                isDownloading,
                downloadProgress,
                canvasSidePanelOpen,
                canvasLeftToolbarInsetPx,
                showCanvasHelpPanel,
                showCanvasGrid,
                effectiveCanvasGridSpacing,
                effectiveCanvasGridDotSize,
                showCanvasSnap,
                followDownstreamOnDrag,
                showCanvasMinimap,
                hideAllInputImagePreviews,
                showAllCanvasConnections,
                connectionHitWidth,
                showAlignmentGuides,
                locateAnimationMaxNodes,
                showCanvasBgGlow,
                showNodeDeleteButton,
                projectNameInputRef,
                showNewProjectSaveHint,
                leftToolbarDock,
                enableConnectWireTilt,
                enableConnectWireMarquee,
                enableGenerationConnectionFlow,
                generationConnectionFlowMode,
                connectionFlowSettings,
                enableGenerationNodeAnimation,
                generationNodeAnimationMode,
                showCanvasGenerationTimer,
                connectionLineStrokeWidth,
                connectionLineOpacityPercent,
                connectionLineColor,
                projects,
                currentProjectId,
                projectLoading,
            })}

            hosts={toAppCanvasViewportHosts({
                fadedIn: canvasFadedIn,
                isDark,
                history: {
                    handleCloseHistoryPanel,
                    getCanvasNodes: getHistoryCanvasNodes,
                    isDark,
                    history,
                    localCacheServerConnected,
                    localCacheSettingsOpen,
                    localServerConfig,
                    setLocalCacheSettingsOpen,
                    setLocalServerConfig,
                    setHistory,
                    setHistoryFromStorage,
                    setLightboxItem,
                    setLightboxOpen,
                    setBatchManageOpen,
                    handleHistoryPanelContextMenu,
                    handleRefreshVideo,
                    handleRefreshAudio,
                    handleRefresh3d,
                    handleRefreshFalImage,
                    handleRefreshMjImage,
                    handleRefreshComfyTask,
                    historyHasMore,
                    handleLoadMoreHistory,
                },
                characterLibrary,
                setCreateCharacterOpen,
                setCharacterLibrary,
                poseLibraryOpen,
                setPoseLibraryOpen,
                handleInsertPoseToCanvas,
                toastSuccess,
                toastError,
                material: {
                    open: materialLibraryOpen,
                    library: materialLibrary,
                    setOpen: setMaterialLibraryOpen,
                    setRolesOpen: setAiRoleLibraryOpen,
                    refresh: refreshMaterialLibraryAndSyncRoles,
                    insert: handleInsertMaterialAssetToCanvas,
                    insertMany: handleInsertMaterialAssetsToCanvas,
                },
                project: {
                    open: projectPanelOpen,
                    projects,
                    currentProjectId,
                    currentProjectName,
                    isSaving: projectSaving,
                    isLoading: projectLoading,
                    progressStore: projectProgressStore,
                    projectName,
                    cloud: projectOss,
                    actions: projectPanelActions,
                },
                rhAppLibrary,
                setRhAppLibrary,
                fillRhNode: libraryNodeActions.fillRhNode,
                klingSubjectLibrary,
                setCreateKlingSubjectOpen,
                setKlingSubjectLibrary,
                sendKlingSubject: libraryNodeActions.sendKlingSubject,
                toolChrome: {
                    layout: {
                        dock: leftToolbarDock,
                        aiRoleLibraryOpen,
                        canvasViewportBarLeftPx,
                        collapsed: leftToolbarCollapsed,
                    },
                    toolbar: {
                        leftToolbarDock,
                        leftToolbarCollapsed,
                        isDark,
                        activeTool,
                        projectPanelOpen,
                        poseLibraryOpen,
                        projectMemoryOpen,
                    },
                    doodle: {
                        visible: activeTool === 'doodle',
                        isDark,
                        subTool: doodleSubTool,
                        setSubTool: setDoodleSubTool,
                        brushColor: doodleBrushColor,
                        setBrushColor: setDoodleBrushColor,
                        brushWidth: doodleBrushWidth,
                        setBrushWidth: setDoodleBrushWidth,
                        eraserWidth: doodleEraserWidth,
                        setEraserWidth: setDoodleEraserWidth,
                        store: canvasDoodleTool.store,
                        zoom: effectiveView.zoom,
                    },
                },
            })}
            stage={toAppCanvasWorldStage({
                shell: {
                    canvasSuspendedForOverlay,
                    freeSplitModalOpen,
                    gridSplitModalOpen,
                    canvasContainerRef,
                    canvasRef,
                    canvasWorldRef,
                    isDark,
                    isPanning,
                    canvasBgColorDark,
                    canvasBgColorLight,
                    showCanvasBgGlow,
                },
                visualState: canvasStageVisualState,
                eventHandlers: canvasStageEventHandlers,
                grid: {
                    showCanvasGrid,
                    isDark,
                    view,
                    effectiveCanvasGridSpacing,
                    effectiveCanvasGridDotSize,
                },
                ...toCanvasEmptyStateChrome(canvasEmptyState, {
                    nodeCount: nodes.length + canvasTextBoxes.length + canvasDoodleStrokes.length + groups.length + (activeTool === 'doodle' ? 1 : 0),
                    projectBar: {
                        isDark,
                        projects,
                        projectLoading,
                        refreshProjectList,
                        handleOpenProjectFromSwitcher,
                        handleCreateNewCanvasFromSwitcher,
                    },
                }),
                referencePick: {
                    compactRefCanvasPickTargetGenNodeId,
                    dismissCompactRefCanvasPick,
                    selectedCount: compactRefCanvasPickTargetGenNodeId ? connections.reduce((count, c) => count + Number(
                        c.to === compactRefCanvasPickTargetGenNodeId && (c.inputType || 'default') === compactRefPickInputTypeRef.current), 0) : 0,
                },
                textDraft: {
                    store: canvasTextTool.store,
                    effectiveView,
                    isDark,
                },
                batchDials: {
                    multiImageSelection,
                    reverseBatchSelection,
                    effectiveView,
                    isDark,
                    handleStartMultiConnection,
                    handleStartReverseBatchConnection,
                },
                canvasContentRef,
                groupAtmosphere: {
                    groups,
                    nodes,
                    isDark,
                    selectedGroupId,
                },
                connections: {
                    plan: connectionRenderPlan,
                    chrome: {
                        hideConnections,
                        showAllCanvasConnections,
                        nodes,
                        nodesGeometryMap,
                        groups,
                        effectiveView,
                        canvasInnerViewport,
                        isDark,
                        isCanvasPanningActive,
                        isDenseGraph,
                        selectedNodeId,
                        selectedNodeIds,
                        selectedConnectionId,
                        connectionLineStrokeWidth,
                        connectionLineOpacityPercent,
                        connectionLineColor,
                        connectionHitWidth,
                        mergedConnectionEndpoints,
                        intraGroupConnectionIds,
                        enableGenerationConnectionFlow,
                        generationConnectionFlowMode,
                        connectionFlowSettings,
                        connectingSource,
                        connectingTarget,
                        connectingGroupOutputId,
                        multiConnectingSourceIds,
                        multiConnectingTargetIds,
                        svgContainerRef,
                        connectingLineRef,
                        connectingLineReverseRef,
                    },
                    commands: {
                        setSelectedConnectionId,
                        handleDeleteConnection,
                    },
                },
                doodleLayer: {
                    activeTool,
                    annotation: canvasAnnotation,
                    visibleStrokes: visibleCanvasDoodleStrokes,
                    draftStore: canvasDoodleTool.store,
                    selectionStore: doodleSelection.store,
                    selectionBounds: doodleSelectionBounds,
                    isDark,
                    onBeginMove: doodleSelection.beginMove,
                    onBeginResize: doodleSelection.beginResize,
                    onCreateArtboard: handleDoodleCreateArtboard,
                },
                selectionOverlay: {
                    nodes,
                    nodesGeometryMap,
                    groups,
                    selectedNodeIds,
                    isSelecting,
                    showBoxSelectBounds,
                    showCollectionForBoxSelect,
                    isDark,
                    effectiveView,
                    boxSelectBatchConnectSourceIds,
                    connectingGroupOutputId,
                    focusRippleNodeId,
                    focusRippleNonce,
                    collectedNodeIds,
                    isDownloading,
                    canDemoSelected,
                    bindings: canvasSelectionGroupBindings,
                    startBoxSelectGroupDrag,
                    handleStartBoxSelectBatchConnect,
                    handleArrangeSelected,
                    expandCollection,
                    updateCollectionPosition,
                    handleCollectionDragFrame,
                    handleStartGroupConnect,
                    handleDownloadSelected,
                    handleDemoSelected,
                    onCollectionDragStart: handleCollectionDragStart,
                    onCollectionDragEnd: handleCollectionDragEnd,
                    onDeleteStack: deleteCollapsedStackGroup,
                    onRunSelected: runSelectedNodes,
                    onUpdateNode: updateNode,
                },
                textLayer: {
                    annotation: canvasAnnotation,
                    visibleTextBoxes: visibleCanvasTextBoxes,
                    isDark,
                    textTool: canvasTextTool,
                },
                nodeLayer: {
                    invalidation: canvasNodeLayerInvalidation,
                    viewport: canvasNodeLayerViewport,
                    session: canvasNodeLayerSession,
                    graphIndex: canvasNodeLayerGraphIndex,
                    promptLibrary: canvasNodeLayerPromptLibrary,
                    rendererRuntimeRef: canvasNodeRendererRuntimeRef,
                },
                groupChrome: {
                    groups,
                    nodes,
                    effectiveView,
                    selectedGroupId,
                    isDark,
                    isDownloading,
                    connectingGroupOutputId,
                    selectionBox,
                    selectionBoxDivRef,
                    isSelecting,
                    bindings: canvasSelectionGroupBindings,
                    setSelectedGroupId,
                    handleGroupResize,
                    updateGroupName,
                    handleGroupResizeStart,
                    handleGroupResizeEnd,
                    handleStartGroupConnect,
                    updateGroupColor,
                    deleteGroup,
                    executeGroup,
                    handleArrangeGroup,
                    handleDownloadGroup,
                    handleDemoGroup,
                },
            })}

            chat={toAppCanvasChatParams({
                chrome: {
                    closeChatPanel,
                    isDark,
                    canvasBgColorDark,
                    canvasBgColorLight,
                    chatWidth,
                    chatFontSize,
                    setChatFontSize,
                    handleChatResizeStart,
                    isResizingChat,
                },
                session: {
                    chatPanelMode,
                    setChatPanelMode,
                    chatModel,
                    localSkillChatModel,
                    setChatModel,
                    setLocalSkillChatModel,
                    chatPlatformGroup,
                    localSkillPlatformGroup,
                    setChatPlatformGroup,
                    setLocalSkillPlatformGroup,
                    chatApiConfigs,
                    chatWebSearchEnabled,
                    chatApiProtocol,
                    chatGeminiApiFormat,
                    chatReasoningEffort,
                    chatUseAliyunOss,
                    chatOssImageBase64,
                    setChatWebSearchEnabled,
                    setChatApiProtocol,
                    setChatGeminiApiFormat,
                    setChatReasoningEffort,
                    setChatUseAliyunOss,
                    setChatOssImageBase64,
                    chatSessions,
                    currentChatId,
                    isChatSending,
                    sendingChatSessionIds,
                    historyMessageCount,
                    setCurrentChatId,
                    setHistoryMessageCount,
                    createNewChat,
                    deleteChatSession,
                    deleteChatMessages,
                    renameChatSession,
                    sendChatMessage,
                    startSkillCreatorFromChat,
                    cancelChatSend,
                    resendChatMessage,
                    sessionsForCurrentMode,
                    chatSessionsForHistory,
                    chatSessionLastTsById,
                    selectChatSession,
                },
                canvasBridge: {
                    chatAgentGenPrefs,
                    setChatAgentGenPrefs,
                    resolveAgentChoice,
                    patchChatMessage,
                    bindLocalSkillRoot,
                    addLocalSkillWorkspace,
                    openLocalSkillWorkspace,
                    removeLocalSkillWorkspace,
                    localSkillWorkspaces,
                    localSkillPermission,
                    setLocalSkillPermission,
                    undoLocalSkillEdit,
                    reviewLocalSkillFile,
                    handleOpenChatMediaLightbox,
                    getCanvasAtMentionItems,
                    handleAddMemoryFileTextNode,
                    handleSendChatImagesToCanvas,
                    handleSendLocalSkillImageToCanvas,
                    handleOpenSkillToWorkflow,
                },
            })}
            modals={toAppCanvasModalParams({
                aliases: {
                    canvasContentRef,
                    setChatComposerFiles,
                    projectImportDocument: projectIOParams.importDocument,
                },
                document: {
                    documentSession: generationDocument,
                    isDark,
                    nodes,
                    view,
                    selectedNodeIds,
                    history,
                    setHistory,
                    setNodes,
                    setConnections,
                    generateId,
                    toastError,
                    toastSuccess,
                    canvasRef,
                    setLightboxItem,
                    setLightboxOpen,
                    onSendHistoryItemsToCanvas: handleSendHistoryItemsToCanvas,
                },
                menus: {
                    contextMenu,
                    setContextMenu,
                    addNode,
                    cancelConnectingWireState,
                    commonCreateMenuTypeIds,
                    setCommonCreateMenuTypeIds,
                    setActiveTool,
                    openDirector3DDetached,
                    previewContextMenu,
                    setPreviewContextMenu,
                    setCroppingNodeId,
                    setIsChatOpen,
                    splitImageToShots,
                    runExpandImage,
                    visibleImageConfigs,
                    expandImageConfigs,
                    openSaveToMaterialLibrary,
                    inputImageContextMenu,
                    setInputImageContextMenu,
                    historyContextMenu,
                    setHistoryContextMenu,
                    activeShot,
                    updateShot,
                    frameContextMenu,
                    setFrameContextMenu,
                    updateNode,
                },
                settings: {
                    apiConfigs,
                    chatModel,
                    chatPlatformGroup,
                    globalApiKey,
                    globalBaseUrl,
                    activeEndpoint,
                    apiTestProgress,
                    apiStatus,
                    showBaseUrl,
                    isModelHiddenInList,
                    setModelHiddenInList,
                    clearHiddenModelsInList,
                    showHiddenModelsInGenNodes,
                    setShowHiddenModelsInGenNodes,
                    setGlobalApiKey,
                    setGlobalBaseUrl,
                    applyGlobalBaseUrlFromPicker,
                    jimengSuperResUrl,
                    jimengSuperResApiKey,
                    setJimengSuperResUrl,
                    setJimengSuperResApiKey,
                    onTestJimengSuperResConnection,
                    updateConfig,
                    updateConfigs,
                    testApiConnection,
                    switchEndpoint,
                    getEndpoints,
                    filterModels,
                },
                libraries: {
                    createCharacterOpen,
                    setCreateCharacterOpen,
                    setCharacterLibrary,
                    characterLibrary,
                    createKlingSubjectOpen,
                    setCreateKlingSubjectOpen,
                    setChatModel,
                    setKlingSubjectLibrary,
                    klingSubjectLibrary,
                    aiRoleLibraryOpen,
                    setAiRoleLibraryOpen,
                    aiRoleLibrary,
                    refreshMaterialLibraryAndSyncRoles,
                    materialLibrary,
                    handleApplyAiRoleToCanvas,
                    saveToMaterialLibraryOpen,
                    setSaveToMaterialLibraryOpen,
                    closeSaveToMaterialLibraryModal,
                    handleConfirmSaveToMaterialLibrary,
                },
                workspace: {
                    closeDirector3D,
                    director3DInitialScene,
                    director3DSmartBuild,
                    handleDirector3DSceneChange,
                    director3DOpen,
                    handleDirector3DScreenshotToCanvas,
                    handleDirector3DMediaToCanvas,
                    previsStage,
                    skillWorkflowSession,
                    handleSkillToWorkflowCreate,
                    categorizedExportOpen,
                    setCategorizedExportOpen,
                    connections,
                    groups,
                    canvasTextBoxes,
                    canvasDoodleStrokes,
                    projectName,
                    chatSessions,
                    viewportSize,
                    setChatSessions,
                    setGroups,
                    setView,
                    setProjectName,
                    setCanvasTextBoxes,
                    setCanvasDoodleStrokes,
                },
            })}
            overlays={toAppCanvasOverlayParams({
                lightbox: {
                    enrichedLightboxItem,
                    handleLightboxClose,
                    handleFloatingLightboxNavigate,
                    handleSendToCanvas,
                    isCanvasFullscreen,
                    canvasContainerRef,
                    lightboxOpen,
                },
                minimap: {
                    showCanvasMinimap,
                    handleCanvasMinimapToggle,
                    effectiveView,
                    viewportSize,
                    canvasDependencyConnections,
                    groups,
                    handleMinimapViewChange,
                    handleMinimapViewDragStart,
                    handleMinimapViewDragEnd,
                    centerViewToNode,
                    centerViewToGroup,
                },
                viewport: {
                    freeSplitModalOpen,
                    gridSplitModalOpen,
                    isDark,
                    theme,
                    setTheme,
                    canvasViewportBarLeftPx,
                    view,
                    setView,
                    handleViewportBarZoomChange,
                    isZoomLocked,
                    setIsZoomLocked,
                    canvasBgColorDark,
                    canvasBgColorLight,
                    setCanvasBgColorDark,
                    setCanvasBgColorLight,
                    showCanvasHelpPanel,
                    leftToolbarDock,
                    handleAlign,
                    alignPanelOpen,
                    setAlignPanelOpen,
                    materialLibraryOpen,
                    handleToggleMaterialLibraryFromOverlay,
                    hideConnections,
                    handleToggleConnections,
                    canvasSuspendedForOverlay,
                    currentProjectId,
                    currentProjectName,
                    projectName,
                    currentChatId,
                },
                session: {
                    nodes,
                    selectedNodeIds,
                    visibleNodes,
                    nodeQualityMap,
                    framePressure,
                    dragNodeId,
                    resizingNodeId,
                    connectingSource,
                    connectingTarget,
                    isDragging,
                    isPanning,
                    history,
                },
            })}
        />
        </WorkbenchHistory.Provider>
    </>);
}
