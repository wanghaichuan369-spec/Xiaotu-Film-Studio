import { useClassicLayout } from '../WorkbenchCanvas';
import { isStudioShellActive } from './studioShell/studioShellStore';
import React, { memo } from 'react';
import { createPortal } from 'react-dom';
import { ToastContainer, AlignPanel } from '../components/UI';
import { CanvasMinimap, CanvasViewportBar } from '../components/Canvas';
import { CanvasPinGroupBar } from '../components/Canvas/pin/CanvasPinGroupBar';
import { CanvasProductionTriggerRuntime } from '../components/Canvas/CanvasProductionTriggerPanel';
import { CanvasAgentRuntimeApproval } from '../components/Canvas/CanvasAgentRuntimeApproval';
import { CanvasProductionCenterPanel } from '../components/Canvas/CanvasProductionCenterPanel';
import { CanvasAiOrb } from '../components/Canvas/CanvasAiOrb';
import { DesktopPetOverlay } from '../features/desktopPet/DesktopPetOverlay';
import { ProjectMemoryPanelHost } from './ProjectMemoryPanelHost';
import { LightboxHost } from './LightboxHost';
import { PerformanceDebugPanel } from '../components/debug/PerformanceDebugPanel';
import type { LightboxItem } from '../components/UI';
import type { AlignMode } from '../utils/canvasAlignment';
import type { CanvasNode, Connection, HistoryItem, NodeGroup, Theme, ViewState } from '../types';
import type { RenderQuality } from '../hooks/useVisibleNodes';
import type { FrameBudgetPressure } from '../utils/frameBudgetScheduler';
import { CANVAS_BG_COLOR_DEFAULT_DARK, CANVAS_BG_COLOR_DEFAULT_LIGHT } from '../constants/canvasBackground';
import { useIsHistoryOpen } from '../utils/historyPanelOpenStore';
import { useBatchManageOpen } from '../utils/batchManageModalStore';
import {
    toastError,
    toastLoading,
    toastSuccess,
    removeToast,
} from '../utils/toastStore';

export type AppFloatingOverlaysProps = {
    enrichedLightboxItem: LightboxItem | null;
    onLightboxClose: () => void;
    onLightboxNavigate: (index: number) => void;
    onSendToCanvas: (imageUrls: string[]) => Promise<void>;
    isCanvasFullscreen: boolean;
    canvasContainerRef: React.RefObject<HTMLDivElement>;
    canvasSuspendedForOverlay: boolean;
    hideCanvasViewportBar?: boolean;
    sharePreviewMode?: boolean;
    isDark: boolean;
    theme: Theme;
    setTheme: React.Dispatch<React.SetStateAction<Theme>>;
    canvasViewportBarLeftPx: number;
    view: ViewState;
    setView: React.Dispatch<React.SetStateAction<ViewState>>;
    /** 视口条缩放控件统一入口（写 viewRef+DOM+setView 原子完成，避免 view/viewRef 失步） */
    onViewportZoomChange?: (newZoom: number) => void;
    isZoomLocked: boolean;
    setIsZoomLocked: React.Dispatch<React.SetStateAction<boolean>>;
    canvasBgColorDark: string;
    canvasBgColorLight: string;
    setCanvasBgColorDark: React.Dispatch<React.SetStateAction<string>>;
    setCanvasBgColorLight: React.Dispatch<React.SetStateAction<string>>;
    showCanvasHelpPanel: boolean;
    leftToolbarDock: 'side' | 'bottom';
    handleAlign: (mode: AlignMode) => void;
    alignPanelOpen: boolean;
    setAlignPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
    nodes: CanvasNode[];
    selectedNodeIds: Set<string>;
    visibleNodesCount: number;
    nodeQualityMap: Map<string, RenderQuality>;
    lightboxOpen: boolean;
    framePressure: FrameBudgetPressure;
    dragNodeId: string | null;
    resizingNodeId: string | null;
    connectingSource: string | null;
    connectingTarget: string | null;
    isDragging: boolean;
    isPanning: boolean;
    history: HistoryItem[];
    materialLibraryOpen?: boolean;
    onToggleMaterialLibrary?: (e?: React.MouseEvent) => void;
    hideConnections?: boolean;
    onToggleConnections?: () => void;
    /** 画布导航小窗：与左下素材库同坞，开生成历史时一起让位 */
    showCanvasMinimap?: boolean;
    onCanvasMinimapToggle?: () => void;
    canvasMinimapView?: ViewState;
    canvasMinimapViewportWidth?: number;
    canvasMinimapViewportHeight?: number;
    canvasMinimapConnections?: Connection[];
    canvasMinimapGroups?: NodeGroup[];
    onCanvasMinimapViewChange?: (view: ViewState) => void;
    onCanvasMinimapViewDragStart?: () => void;
    onCanvasMinimapViewDragEnd?: () => void;
    onCanvasMinimapNodeFocus?: (node: CanvasNode) => void;
    onCanvasMinimapGroupFocus?: (group: NodeGroup) => void;
    currentProjectId?: string | null;
    projectName?: string;
    currentChatId?: string;
};

function AppFloatingOverlaysComponent({
    enrichedLightboxItem,
    onLightboxClose,
    onLightboxNavigate,
    onSendToCanvas,
    isCanvasFullscreen,
    canvasContainerRef,
    canvasSuspendedForOverlay,
    hideCanvasViewportBar = false,
    sharePreviewMode = false,
    isDark,
    theme,
    setTheme,
    canvasViewportBarLeftPx,
    view,
    setView,
    onViewportZoomChange,
    isZoomLocked,
    setIsZoomLocked,
    canvasBgColorDark,
    canvasBgColorLight,
    setCanvasBgColorDark,
    setCanvasBgColorLight,
    showCanvasHelpPanel: _showCanvasHelpPanel,
    leftToolbarDock: _leftToolbarDock,
    handleAlign,
    alignPanelOpen,
    setAlignPanelOpen,
    nodes,
    selectedNodeIds,
    visibleNodesCount,
    nodeQualityMap,
    lightboxOpen,
    framePressure,
    dragNodeId,
    resizingNodeId,
    connectingSource,
    connectingTarget,
    isDragging,
    isPanning,
    history,
    materialLibraryOpen = false,
    onToggleMaterialLibrary,
    hideConnections = false,
    onToggleConnections,
    showCanvasMinimap = false,
    onCanvasMinimapToggle,
    canvasMinimapView,
    canvasMinimapViewportWidth = 0,
    canvasMinimapViewportHeight = 0,
    canvasMinimapConnections = [],
    canvasMinimapGroups = [],
    onCanvasMinimapViewChange,
    onCanvasMinimapViewDragStart,
    onCanvasMinimapViewDragEnd,
    onCanvasMinimapNodeFocus,
    onCanvasMinimapGroupFocus,
    currentProjectId = null,
    projectName = '未命名项目',
    currentChatId,
}: AppFloatingOverlaysProps) {
    const historyOpen = useIsHistoryOpen();
    const batchManageOpen = useBatchManageOpen();
    /** 批量素材管理不卸画布，但需隐藏视口条（z 高于弹窗），避免压在弹窗上 */
    const hideCanvasChrome = canvasSuspendedForOverlay || batchManageOpen;
    /** 与左侧工具栏 240+16=256 对齐；勿再 +16，否则左下角会比工具栏更靠右 */
    const viewportBarLeftPx = historyOpen ? Math.max(canvasViewportBarLeftPx, 256) : canvasViewportBarLeftPx;

    const viewportBar = (
        <CanvasViewportBar
            isDark={isDark}
            theme={theme}
            leftOffsetPx={viewportBarLeftPx}
            embedded
            zoom={view.zoom}
            onZoomChange={(newZoom) => {
                if (onViewportZoomChange) {
                    onViewportZoomChange(newZoom);
                } else {
                    // 兜底：无统一入口时至少同步 React view（不写 DOM，正常路径不会走到）
                    setView((prev) => ({ ...prev, zoom: newZoom }));
                }
            }}
            isZoomLocked={isZoomLocked}
            onZoomLockChange={setIsZoomLocked}
            onThemeToggle={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            canvasBackgroundColor={isDark ? canvasBgColorDark : canvasBgColorLight}
            canvasBackgroundDefaultHex={isDark ? CANVAS_BG_COLOR_DEFAULT_DARK : CANVAS_BG_COLOR_DEFAULT_LIGHT}
            onCanvasBackgroundColorChange={(hex) =>
                isDark ? setCanvasBgColorDark(hex) : setCanvasBgColorLight(hex)
            }
            materialLibraryOpen={materialLibraryOpen}
            onToggleMaterialLibrary={onToggleMaterialLibrary}
            hideConnections={hideConnections}
            onToggleConnections={onToggleConnections}
            showCanvasMinimap={showCanvasMinimap}
            onToggleCanvasMinimap={onCanvasMinimapToggle}
        />
    );

    const showMinimap =
        showCanvasMinimap &&
        !!canvasMinimapView &&
        !!onCanvasMinimapViewChange &&
        canvasMinimapViewportWidth > 0 &&
        canvasMinimapViewportHeight > 0;

    const minimapEl = showMinimap ? (
        <CanvasMinimap
            view={canvasMinimapView!}
            viewportWidth={canvasMinimapViewportWidth}
            viewportHeight={canvasMinimapViewportHeight}
            nodes={nodes}
            connections={canvasMinimapConnections}
            groups={canvasMinimapGroups}
            onViewChange={onCanvasMinimapViewChange!}
            onViewDragStart={onCanvasMinimapViewDragStart}
            onViewDragEnd={onCanvasMinimapViewDragEnd}
            onNodeFocus={onCanvasMinimapNodeFocus}
            onGroupFocus={onCanvasMinimapGroupFocus}
            isDark={isDark}
            docked
            dockAccessory={viewportBar}
        />
    ) : null;

    const classicLayout=useClassicLayout();
    return (
        <>
            {enrichedLightboxItem && createPortal(
                <LightboxHost
                    key={`${enrichedLightboxItem.id || 'lb'}:${enrichedLightboxItem._assetId || ''}:${enrichedLightboxItem.url || ''}`}
                    item={enrichedLightboxItem}
                    onClose={onLightboxClose}
                    onNavigate={onLightboxNavigate}
                    onSendToCanvas={onSendToCanvas}
                    isCanvasFullscreen={isCanvasFullscreen}
                    canvasContainerRef={canvasContainerRef}
                    toastLoading={toastLoading}
                    toastSuccess={toastSuccess}
                    toastError={toastError}
                    removeToast={removeToast}
                />,
                document.body
            )}

            <ToastContainer isDark={theme === 'dark'} />

            {!hideCanvasChrome && !sharePreviewMode && (
                <CanvasPinGroupBar
                    nodes={nodes}
                    isDark={isDark}
                    projectId={currentProjectId}
                />
            )}

            <ProjectMemoryPanelHost
                isDark={isDark}
                projectId={currentProjectId}
                projectName={projectName}
                currentChatId={currentChatId}
                nodes={nodes}
                history={history}
                selectedNodeIds={selectedNodeIds}
                onFocusCanvasNode={onCanvasMinimapNodeFocus}
            />

            {!hideCanvasChrome && !hideCanvasViewportBar && !sharePreviewMode && (
                <>
                    <div
                        className="fixed bottom-4 z-[120] pointer-events-auto transition-[left] duration-300"
                        style={{ left: viewportBarLeftPx }}
                        data-canvas-bottom-left-dock="true"
                    >
                        {showMinimap ? minimapEl : viewportBar}
                    </div>
                </>
            )}

            {classicLayout && <CanvasAiOrb
                isDark={isDark}
                hidden={hideCanvasChrome || hideCanvasViewportBar || sharePreviewMode}
            />}

            {classicLayout && <DesktopPetOverlay
                isDark={isDark}
                hidden={hideCanvasChrome || sharePreviewMode}
            />}

            {!isStudioShellActive() && <CanvasAgentRuntimeApproval isDark={isDark} />}

            <CanvasProductionCenterPanel
                isDark={isDark}
                projectId={currentProjectId}
                nodes={nodes}
                selectedNodeIds={selectedNodeIds}
            />

            <CanvasProductionTriggerRuntime />

            <AlignPanel
                isDark={theme === 'dark'}
                onAlign={handleAlign}
                visible={alignPanelOpen}
                onVisibleChange={setAlignPanelOpen}
            />

            <PerformanceDebugPanel
                totalNodes={nodes.length}
                visibleNodesCount={visibleNodesCount}
                nodeQualityMap={nodeQualityMap}
                isDark={theme === 'dark'}
                lightboxOpen={lightboxOpen}
                framePressure={framePressure}
                activeSampling={
                    !!dragNodeId ||
                    !!resizingNodeId ||
                    !!connectingSource ||
                    !!connectingTarget ||
                    isDragging ||
                    isPanning ||
                    nodes.some((n) => !!n.isGenerating) ||
                    history.some((h) => h.status === 'generating')
                }
            />
        </>
    );
}

/** 浮层只在自身输入变化时更新，隔离无关的 App 根状态提交。 */
export const AppFloatingOverlays = memo(AppFloatingOverlaysComponent);
