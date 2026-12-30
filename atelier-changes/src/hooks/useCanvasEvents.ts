import { useCallback, useRef, useEffect, useMemo, startTransition } from 'react';
import { flushSync } from 'react-dom';
import type { CanvasNode, Connection, HistoryItem, NodeGroup, ViewState } from '../types';
import { pointInsideSplitBoard, readSplitLayerOrigin, reattachSplitBoardLayer } from '../utils/layerSplitBoard';
import { absorbNodeIntoFusionBoard, findFusionBoardAt, fusionContentFromNode, isFusionDropCandidate } from '../utils/imageFusionBoard';
import { getGenImageVideoOutputUrlAndAssetId, resolveSourceNodeOssOriginalUrlForGenApi } from '../utils/genNodeOutputUrl';
import { isGlobalOssUploadEnabled } from '../utils/mediaHostingOss';

import { isNodeShellSideToolHit } from '../components/Canvas/canvasNodeWrapperHitTest';
import { getNodeIdsInCollapsedStorage } from '../utils/collectionGroupUtils';
import { wasCompactLightboxJustHandled } from '../utils/compactGenVersions';
import {
    updateEdgesDOM,
    updateEdgesForNode,
    updateEdgesForNodes,
    updateNodePositionCache,
    updateNodeSizeCache,
    syncNodeElementsViewportOpacity,
    clearConnectionDomCache,
    markDragRelatedConnectionGroups,
    clearDragRelatedConnectionGroups,
    beginGroupEdgeDrag,
    updateEdgesForGroupDrag,
    finalizeGroupEdgeDrag,
    isGroupEdgeDragActive,
    restoreCurvedConnectionPaths,
} from './useEdgeSystem';
import { finalizeConnectionMountAnimations } from '../components/Canvas/ConnectionsLayerDirect';
import { getStaticConnectionsHitApi } from '../components/Canvas/StaticConnectionsCanvas';
import { setActiveDropdown as closeCanvasNodeDropdown } from '../utils/nodeDropdownStore';
import type { CollectionEndpoints } from './useEdgeSystem';
import { createLogger } from '../utils/logger';
import { getEdgeUpdateThrottle, getNodePositionCommitDelay } from '../config/performanceFeatures';
import { adaptThrottleToDisplay } from '../utils/displayRefreshRate';
import { connectionLineOptimizer } from '../utils/connectionLineOptimizer';
import { isCanvasReleaseSettling } from '../utils/canvasReleaseSettle';
import {
    setOssThumbPreloadPaused,
} from '../utils/ossThumbViewport';
import { positionPool } from '../utils/objectPool'; // 【第三阶段优化】对象池
import { snapSingleNode, snapMultiNode, type AlignmentGuide } from '../utils/snapToGrid';
import { useCanvasConnectionPreviewController } from './useCanvasConnectionPreviewController';
import { useCanvasConnectionDropController } from './useCanvasConnectionDropController';
import { applyConnectingWirePreview } from '../app/canvasConnection/applyConnectingWirePreview';
import { applyConnectingWireTargetHover } from '../app/canvasConnection/applyConnectingWireTargetHover';
import {
    getCanvasPanning,
    getCanvasZooming,
    isCanvasViewInteracting,
    isCanvasPanPending,
    isCanvasPanClassRemovalPending,
    markCanvasPanClassRemovalPending,
    clearCanvasPanClassRemovalPending,
    notifyCanvasInteractionEnded,
    publishCanvasView,
    publishCanvasViewPanFrame,
    flushCanvasViewPanFrame,
    publishCanvasMinimapPan,
    setCanvasPanning,
    setCanvasZooming,
    setCanvasPanPending,
    freezeCanvasViewportCull,
    beginCanvasInteracting,
    endCanvasInteracting,
    resetCanvasInteracting,
    setActiveNodeDragIds,
    clearActiveNodeDragIds,
    getActiveNodeDragIds,
    setCanvasNodeResizeActive,
} from '../utils/canvasDragState';
import {
    isCanvasWindowResizing,
    noteCanvasWindowResize,
    subscribeCanvasWindowResizeSettle,
} from '../utils/canvasWindowResize';
import {
    collectCanvasBlockingClassState,
    isMatchingRecoveredPointerDown,
    nextReleasedPointerRecover,
    shouldRecoverCanvasWatchdog,
    type CanvasRecoveredPointerDown,
} from '../utils/canvasStuckInteraction';
import {
    interruptZoomSettleForGesture,
    pauseZoomSettleForPointerDown,
    resumeZoomSettleAfterCancelledPan,
} from './useCanvasZoom';
import {
    applyNodeResizeLiveDom,
    captureNodeResizeGrabState,
    planNodeResizeLiveFrame,
    readNodeResizeDomBox,
    type NodeResizeGrabState,
} from '../app/canvasInteraction/nodeResizeGeometry';
import {
    isCurrentNodeElement,
    isFullscreenToolModalOpen,
    isGenPromptPanelDoubleClickTarget,
    isOverFullscreenToolModal,
} from '../app/canvasInteraction/canvasEventHitTest';
import {
    CANVAS_BLANK_FORM_SELECTOR,
    CANVAS_BLANK_GROUP_EMPTY_BLOCK_SELECTOR,
    CANVAS_BLANK_GROUP_UI_SELECTOR,
    CANVAS_BLANK_INTERACTIVE_SELECTOR,
    CANVAS_BLANK_REF_PICK_BLOCK_SELECTOR,
    hasLeftoverCanvasNodeHitBlockers,
    isCanvasPanHitShieldTarget,
    resolveCanvasBlankPointerDown,
    shouldIgnoreCanvasBlankPointerEarly,
    shouldProbeMissedNodeUnderBlankPointer,
    shouldRedispatchRecoveredBlankPointer,
} from '../app/canvasInteraction/canvasBlankPointerDown';
import {
    decideCanvasPointerMoveSession,
    isCanvasWireDragActive,
} from '../app/canvasInteraction/canvasPointerMoveSession';
import {
    collectMarqueeSelectedNodeIds,
    connectionIdsInternalToReleasedNodes,
    isBoxSelectGroupDragActiveOnRelease,
    isCanvasNodeDragActiveOnRelease,
    marqueePrimaryNodeIdDecision,
    nodeIdsForGroupDrop,
    resolveMarqueeWorldRect,
    shouldComputeGroupDropOnNodeRelease,
    shouldSyncStaleTransformsOnRelease,
} from '../app/canvasInteraction/canvasPointerRelease';
import { expandShotBreakdownMarqueeSelection } from '../utils/shotBreakdownChat';
import {
    createCanvasPanOrigin,
    decidePanWindowMove,
    getSnappedViewForCoords,
    isReactViewBehindViewRef,
    nextLivePanPosition,
    CANVAS_PAN_GAIN,
    shouldBeginCanvasPan,
    shouldCancelPendingPanOnRelease,
    shouldEndLivePanOnWindowRelease,
    shouldPrimeCanvasWorldCompositorOnPan,
} from '../app/canvasInteraction/canvasPanPolicy';
import {
    isTouchLike,
    shouldAcceptCanvasPanButton,
    shouldIgnoreCanvasMouseWhileTouchGesture,
} from '../app/canvasInteraction/canvasPointerKind';
import { getCanvasInteractionBindings } from '../app/canvasInteraction/canvasInteractionProfile';
import {
    canvasPinchPair,
    decideCanvasTouchPointerDown,
    decideCanvasTouchPointerMove,
    decideCanvasTouchPointerUp,
    isCanvasPinchAnchorReady,
    resolveCanvasPinchView,
} from '../app/canvasInteraction/canvasTouchPinchSession';
import {
    bindWindowCaptureReleases,
    createCanvasMarqueeWindowSession,
    createCanvasPanWindowSession,
} from '../app/canvasInteraction/canvasGestureWindowSession';
import {
    applySelectionBoxDivStyle,
    applyVisiblePositionsToNodes,
    collectVisibleDragPositionUpdates,
    sameAlignmentGuides,
} from '../app/canvasInteraction/selectionBoxDom';
import {
    applyPendingBlankDeselectChrome,
    clearMarqueeLiveNodeSelection,
    commitMarqueeLiveSelection,
    forgetHiddenCanvasNodeSelectionChrome,
    restoreLiveCanvasNodeSelectionChrome,
} from '../utils/immediateCanvasNodeSelection';
import {
    writeMultiNodeDragLiveDom,
    collectMultiNodeDragStartPositions,
    applyMultiNodeDragWillChange,
    applyNodeDragLiveDom,
    chromeDeltaFromSnappedPositions,
    dragMarkKeyFromIds,
    followPositionsWithSnapOffset,
    mapPositionsByDelta,
    shouldSetDownstreamFollowWillChange,
    shouldSkipMultiNodeWillChange,
    viewCompensatedScreenDelta,
    zoomedNodeDragWorldDelta,
    nodeDragVisibilityIds,
    pickConnectionsPreferNonEmpty,
    resolveMultiNodeWorldDelta,
} from '../app/canvasInteraction/nodeDragGeometry';
import { isCanvasLocalCacheMode } from '../utils/canvasStorageMode';
import {
    setCanvasNodeSizeLive,
    settleCanvasNodeSizeLive,
} from '../utils/canvasNodeSizeLive';
import {
    canvasClientToInner,
    canvasClientToWorld,
    canvasScreenDeltaToWorld,
    getCachedCanvasClientRect,
    invalidateCachedCanvasClientRect,
    measureFreshCanvasWorldPerScreen,
    setCachedCanvasClientRect,
} from '../utils/canvasRenderScale';
import { cancelNodeDragLift, stopNodeDragLift, syncNodeDragLift } from '../utils/nodeDragLift';
import {
    captureBoxSelectDragChrome,
    applyBoxSelectDragChromeOffset,
    computeBoxSelectFrameBounds,
    clearBoxSelectDragChromeOffset,
    revertBoxSelectDragChrome,
    queryNodeElementById,
    readNodeWorldPositionFromDom,
    doesVisibleNodeIntersectWorldRect,
    syncNodesTransformToPositions,
    syncDraggingNodesTransformToState,
    syncStaleNodeTransformsToState,
    type BoxSelectDragChrome,
} from '../utils/boxSelectDragChrome';
import {
    clearCanvasNodeDragLivePositions,
    settleCanvasNodeDragLivePositions,
    setCanvasNodeDragLivePosition,
    getCanvasNodeDragLivePosition,
} from '../utils/canvasNodeDragLive';
import { applyCanvasWorldPanTransform, applyCanvasWorldZoomTransform, primeCanvasWorldCompositor } from '../utils/viewportTransform';
import { getDenseMediaVisibleNodeCount } from '../utils/denseMediaOverview';
import { applyCanvasGridPan } from '../utils/canvasGridWorld';
import {
    syncConnectWireTargetHover,
    type ConnectWireDragState,
} from '../utils/connectWireTargetHover';
import { CANVAS_CONFIG } from '../config/canvas';
import { cropSelectModeNodeIdRef } from '../utils/canvasStore';
import { CANVAS_SNAP_GRID_SIZE } from '../config/canvasGrid';
import {
    clearCanvasTouchGesture,
    clearCanvasTouchNodeGesture,
    findCanvasTouchNodeId,
    isAnyCanvasTouchGestureActive,
    isCanvasTouchGestureTarget,
    isCanvasTouchNodeOrConnectorTarget,
    isCanvasTouchPassthroughTarget,
    isTouchCompatibilityMouseEvent,
    markCanvasTouchGesture,
    markCanvasTouchNodeGesture,
    shouldEndNodeDragFromReleasedButtons,
} from '../utils/canvasTouchTarget';
import {
    clearCanvasNodeSelectionGuard,
    getCanvasNodeSelectionGuard,
    syncMirroredCanvasSelectedNodeIds,
} from '../utils/canvasSelectionGuard';

/** 绘画节点取当前出图（本地缓存下是 local-asset 句柄），其它图片节点取原图 */
const fusionDropContent = (node: CanvasNode) => {
    if (node.type !== 'gen-image') return fusionContentFromNode(node);
    // OSS 模式优先 OSS 原图：会话 blob 地址刷新后就失效
    if (isGlobalOssUploadEnabled()) {
        const oss = resolveSourceNodeOssOriginalUrlForGenApi(node);
        if (oss) return oss;
    }
    return getGenImageVideoOutputUrlAndAssetId(node)?.url || '';
};

const logger = createLogger('CanvasEvents');

function isCropToolBlockingBlankDeselect(): boolean {
    if (cropSelectModeNodeIdRef.current) return true;
    if (typeof document === 'undefined') return false;
    return Boolean(
        document.querySelector(
            '[data-crop-select-mode="true"], [data-video-aspect-crop-panel], [data-image-aspect-crop-panel]',
        ),
    );
}

/** 平移热路径：只写 transform，避免 formatViewportTransform 每帧分配 */
const applyViewportTransform = (
    view: { x: number; y: number; zoom: number },
    worldEl?: HTMLElement | null,
): void => {
    applyCanvasWorldPanTransform(worldEl, view.x, view.y, view.zoom);
};

// 性能优化：缓存的DOMRect类型
interface CachedRect {
    left: number;
    top: number;
    width: number;
    height: number;
    /** 测量来源元素：overlay 开合等重挂 #canvas-bg 后 isConnected=false，缓存视为失效需重测 */
    el?: HTMLElement | null;
}

interface ContextMenuState {
    visible: boolean;
    x: number;
    y: number;
    worldX?: number;
    worldY?: number;
    sourceNodeId?: string;
    // 【多选图片连接功能】批量连接的源节点 IDs
    sourceNodeIds?: string[];
    targetNodeId?: string;
    inputType?: string;
    stickyConnectionMenu?: boolean;
}

interface SelectionContextMenuState {
    visible: boolean;
    x: number;
    y: number;
}

interface FrameContextMenuState {
    visible: boolean;
    x: number;
    y: number;
    nodeId: string | null;
    frame: { url: string; time: number } | null;
}

interface HistoryContextMenuState {
    visible: boolean;
    x: number;
    y: number;
    worldX: number;
    worldY: number;
    item: HistoryItem | null;
}

interface UseCanvasEventsParams {
    view: { x: number; y: number; zoom: number };
    viewRef: React.MutableRefObject<{ x: number; y: number; zoom: number }>;
    /** 【框选性能】用于直接 DOM 更新选择框，避免 mousemove 时 setState 触发整树重渲染 */
    selectionBoxDivRef?: React.RefObject<HTMLDivElement | null>;
    nodes: CanvasNode[];
    selectedNodeId: string | null;
    selectedNodeIds: Set<string>;
    selectedNodeIdsRef: React.MutableRefObject<Set<string>>;
    /** 与 selectedNodeIdsRef 同步，供平移 RAF 中强制保持可见（选中/连线命中） */
    selectedNodeIdRef?: React.MutableRefObject<string | null>;
    nodesRef: React.MutableRefObject<CanvasNode[]>;
    canvasRef: React.RefObject<HTMLDivElement>;
    canvasContentRef: React.RefObject<HTMLDivElement>;
    mousePosRef: React.MutableRefObject<{ x: number; y: number }>;
    isSelectingRef: React.MutableRefObject<boolean>;
    multiNodeDragStartPos: React.MutableRefObject<{ nodes: Map<string, { x: number; y: number }> } | null>;
    
    // P0优化: 连接线SVG refs用于直接DOM操作
    connectingLineRef: React.RefObject<SVGGElement>;
    connectingLineReverseRef: React.RefObject<SVGGElement>;
    updateConnectingLineDOM: (groupEl: SVGGElement | null, fromX: number, fromY: number, toX: number, toY: number) => void;
    
    // Direct-DOM边缘系统
    svgContainerRef: React.RefObject<SVGSVGElement>;
    connectionsRef: React.MutableRefObject<Connection[]>;
    /** 当前已挂载到 SVG 的连线（与 ConnectionsLayer 一致）；DOM 更新时优先用其列表，避免遍历全量 connections */
    visibleConnectionsRef: React.MutableRefObject<Connection[]>;
    
    // P0优化: 视频冻结管理
    freezeAllVideos?: () => void;
    unfreezeVideos?: () => void;
    
    // 【分组功能】跟踪是否正在拖动分组
    isDraggingGroupRef?: React.MutableRefObject<boolean>;
    /** 正在拖拽调整打组氛围框尺寸 */
    isResizingGroupFrameRef?: React.MutableRefObject<boolean>;
    /** Ctrl+框选包围框拖动 */
    isDraggingSelectionBoundsRef?: React.MutableRefObject<boolean>;
    /** 【性能/主题】用于平移时 updateEdgesDOM 连接线颜色正确 */
    isDark?: boolean;
    /** 【收纳】平移时传入收纳夹端点，使连线实时跟随画布 */
    collectionEndpointsRef?: React.MutableRefObject<CollectionEndpoints | undefined>;
    /** 展开组内互连：保留节点真实端口 */
    intraGroupConnectionIdsRef?: React.MutableRefObject<ReadonlySet<string>>;
    /** 【收纳】最新分组 ref，框选时排除收纳折叠组内节点（其世界坐标仍在旧位置） */
    groupsRef?: React.MutableRefObject<NodeGroup[]>;
    /** 【吸附】开启后拖拽时对齐 15px 格子，并就近咬其它节点边 */
    snapToGrid?: boolean;
    /** 视觉网格间距（世界坐标）；格子吸附步长固定为 CANVAS_SNAP_GRID_SIZE */
    canvasGridSpacing?: number;
    /** 开启后：拖动当前节点时，联动带动其下游节点一起移动 */
    followDownstreamOnDrag?: boolean;
    /** 【网格吸附】对齐辅助线变化时回调（屏幕坐标） */
    onAlignmentGuidesChange?: (guides: AlignmentGuide[]) => void;

    isPanning: boolean;
    isSelecting: boolean;
    selectionBox: { startX: number; startY: number; endX: number; endY: number } | null;
    dragNodeId: string | null;
    resizingNodeId: string | null;
    resizeDirection: { horizontal: 'left' | 'right' | 'none'; vertical: 'top' | 'bottom' | 'none' } | null;
    connectingSource: string | null;
    connectingTarget: string | null;
    connectingInputType: string | null;
    // 【多选图片连接功能】批量连接源节点 IDs
    multiConnectingSourceIds?: string[] | null;
    // 【反向批量连接功能】批量连接目标节点 IDs
    multiConnectingTargetIds?: string[] | null;
    frameContextMenu: FrameContextMenuState;
    historyContextMenu: HistoryContextMenuState;
    
    setView: React.Dispatch<React.SetStateAction<{ x: number; y: number; zoom: number }>>;
    setNodes: React.Dispatch<React.SetStateAction<CanvasNode[]>>;
    setConnections: React.Dispatch<React.SetStateAction<Connection[]>>;
    setSelectedNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setSelectedNodeIds: React.Dispatch<React.SetStateAction<Set<string>>>;
    // 【新增】选中连接线的setter
    setSelectedConnectionId?: React.Dispatch<React.SetStateAction<string | null>>;
    /** 【收纳】框选结束时回调，用于仅在此后显示收纳入口 */
    onBoxSelectComplete?: (nodeIds: string[]) => void;
    /** 【收纳】选区被清空时回调（如点击空白、开始平移），用于隐藏收纳入口 */
    onSelectionCleared?: () => void;
    /** 点击画布空白时取消打组选中（隐藏打组工具条与标签） */
    onClearGroupSelection?: () => void;
    /** Ctrl+框选包围框内（含边距）点击时不取消多选 */
    isPointInsideBoxSelection?: (worldX: number, worldY: number) => boolean;
    /** 在包围框内（非节点）按下时拖动整组选中节点 */
    onBoxSelectionDragStart?: (
        clientX: number,
        clientY: number,
        options?: { altKey?: boolean },
    ) => void;
    /** 框选开始时取消未结束的包围框组拖，避免拖拽态残留 */
    onCancelBoxSelectGroupDrag?: () => void;
    /** 异常收尾（Esc/失焦/看门狗）时由外部统一取消活动拖拽会话（框选组拖/打组拖） */
    onForceEndInteraction?: () => void;
    /** 打组氛围框内空白处（非节点）命中组 id */
    findGroupAtEmptyPoint?: (worldX: number, worldY: number) => string | null;
    /** 打组氛围框内空白处按下：选中并拖动整组 */
    onGroupEmptyAreaPointerDown?: (groupId: string, clientX: number, clientY: number) => void;
    /** 【拖入/拖出分组】节点拖拽结束后回调，按氛围框范围同步分组成员 */
    onDropNodeOntoGroup?: (
        worldX: number,
        worldY: number,
        nodeIds: string[],
        positionOverrides?: Map<string, { x: number; y: number }>,
    ) => void;
    setIsPanning: React.Dispatch<React.SetStateAction<boolean>>;
    setIsDragging: React.Dispatch<React.SetStateAction<boolean>>;
    setDragNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setResizingNodeId: React.Dispatch<React.SetStateAction<string | null>>;
    setResizeDirection: React.Dispatch<React.SetStateAction<{ horizontal: 'left' | 'right' | 'none'; vertical: 'top' | 'bottom' | 'none' } | null>>;
    setIsSelecting: React.Dispatch<React.SetStateAction<boolean>>;
    setSelectionBox: React.Dispatch<React.SetStateAction<{ startX: number; startY: number; endX: number; endY: number } | null>>;
    setMousePos: React.Dispatch<React.SetStateAction<{ x: number; y: number }>>;
    setConnectingSource: React.Dispatch<React.SetStateAction<string | null>>;
    setConnectingTarget: React.Dispatch<React.SetStateAction<string | null>>;
    setConnectingInputType: React.Dispatch<React.SetStateAction<'default' | 'oref' | 'sref' | 'veo_start' | 'veo_end' | null>>;
    // 【多选图片连接功能】批量连接状态 setter
    setMultiConnectingSourceIds?: React.Dispatch<React.SetStateAction<string[] | null>>;
    // 【反向批量连接功能】批量连接状态 setter
    setMultiConnectingTargetIds?: React.Dispatch<React.SetStateAction<string[] | null>>;
    setContextMenu: React.Dispatch<React.SetStateAction<ContextMenuState>>;
    setSelectionContextMenu: React.Dispatch<React.SetStateAction<SelectionContextMenuState>>;
    setFrameContextMenu: React.Dispatch<React.SetStateAction<FrameContextMenuState>>;
    setHistoryContextMenu: React.Dispatch<React.SetStateAction<HistoryContextMenuState>>;
    
    /** 精简生图参考选择的显式退出入口；空白点击、平移不结束点选。 */
    onDismissCompactRefCanvasPick?: () => void;
    /** 正在从画布选择参考：左键拖动画布，单击才选节点 */
    compactRefCanvasPickActive?: boolean;
    generateId: () => string;
    handleNodeDoubleClick?: (nodePosition: { id: string; type: string; content?: string; settings?: Record<string, unknown> }) => void;
    /** 锁定缩放时双指只平移，不捏合 */
    isZoomLocked?: boolean;
}

export const useCanvasEvents = ({
    view,
    viewRef: externalViewRef,
    selectionBoxDivRef,
    nodes,
    selectedNodeId,
    selectedNodeIds,
    selectedNodeIdsRef,
    selectedNodeIdRef,
    nodesRef,
    canvasRef,
    canvasContentRef,
    mousePosRef,
    isSelectingRef,
    multiNodeDragStartPos,
    connectingLineRef,
    connectingLineReverseRef,
    updateConnectingLineDOM,
    svgContainerRef,
    connectionsRef,
    visibleConnectionsRef,
    freezeAllVideos,
    unfreezeVideos,
    isDraggingGroupRef,
    isResizingGroupFrameRef,
    isDraggingSelectionBoundsRef,
    isDark = false,
    collectionEndpointsRef,
    intraGroupConnectionIdsRef,
    groupsRef,
    snapToGrid = false,
    canvasGridSpacing,
    followDownstreamOnDrag = false,
    onAlignmentGuidesChange,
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
    setView,
    setNodes,
    setConnections,
    setSelectedNodeId,
    setSelectedNodeIds,
    // 【新增】选中连接线的setter
    setSelectedConnectionId,
    onBoxSelectComplete,
    onSelectionCleared,
    onClearGroupSelection,
    isPointInsideBoxSelection,
    onBoxSelectionDragStart,
    onCancelBoxSelectGroupDrag,
    onForceEndInteraction,
    findGroupAtEmptyPoint,
    onGroupEmptyAreaPointerDown,
    onDropNodeOntoGroup,
    setIsPanning,
    setIsDragging,
    setDragNodeId,
    setResizingNodeId,
    setResizeDirection,
    setIsSelecting,
    setSelectionBox,
    setMousePos,
    setConnectingSource,
    setConnectingTarget,
    setConnectingInputType,
    setMultiConnectingSourceIds,
    setMultiConnectingTargetIds,
    setContextMenu,
    setSelectionContextMenu,
    setFrameContextMenu,
    setHistoryContextMenu,
    compactRefCanvasPickActive = false,
    generateId,
    handleNodeDoubleClick,
    isZoomLocked = false,
}: UseCanvasEventsParams) => {
    void collectionEndpointsRef;
    
    // Refs for canvas mouse events
    const lastMousePos = useRef({ x: 0, y: 0 });
    const isPanningRef = useRef(false);
    const dragStartPos = useRef({ x: 0, y: 0, view });
    /**
     * React view 快照 ref：handleCanvasMouseUp 的 C2 段比较 viewRef 与 React view 差异时用。
     * 用 ref 而非 deps 里的 view：避免每次 view 变化都重建 handleCanvasMouseUp（连带
     * 依赖它的 window mouseup 监听 effect 反复重挂，造成松手/缩放后多余开销）。
     */
    const reactViewRef = useRef<ViewState | null>(null);
    reactViewRef.current = view;
    // 防止 pan 的 requestAnimationFrame 在 mouseUp 后仍执行一次导致“回跳”
    const panMouseUpFiredRef = useRef(false);
    /** 触屏手指正在操控视口：自愈逻辑不得把第二指当成「残留按下」强杀 */
    const touchGestureActiveRef = useRef(false);
    const isZoomLockedRef = useRef(isZoomLocked);
    isZoomLockedRef.current = isZoomLocked;
    /** 最近一次画布内 mousedown 的屏幕坐标（供背景点击兜底区分「点击连线」与「拖动后松手」） */
    const lastCanvasMouseDownClientRef = useRef<{ x: number; y: number } | null>(null);
    const nodeStartPos = useRef({ x: 0, y: 0 });
    
    // 【修复】使用外部传入的viewRef，确保与GroupLayer同步
    const viewRef = externalViewRef;
    /** 平移起手：重 CSS / beginInteracting / minimap 延后一帧，避免挡住首帧 transform */
    const panStartChromeRafRef = useRef<number | null>(null);
    /** 已在空白处 mousedown、尚未超过平移阈值的指针起点（屏幕坐标） */
    const pendingCanvasPanStartRef = useRef<{ x: number; y: number } | null>(null);
    /** 平移原点：view + client，每帧用绝对值跟手，避免主线程卡顿后 delta 追赶像橡皮筋 */
    const panOriginRef = useRef<{
        viewX: number;
        viewY: number;
        clientX: number;
        clientY: number;
    } | null>(null);
    /** 文字节点刚选中时会短暂保护单选；若随后形成拖拽手势，超过阈值后再解除保护并清选中 */
    const pendingCanvasPanProtectedNodeIdRef = useRef<string | null>(null);
    /**
     * 空白点击取消选中（节点/组/连线）延后一帧再写 React，
     * 优先保证待定→平移首帧 transform 跟手，避免与缩放 settle 抢主线程。
     */
    const pendingBlankDeselectRafRef = useRef<number | null>(null);
    const pendingBlankDeselectRef = useRef<{
        clearNodes: boolean;
        clearGroups: boolean;
        clearConnection: boolean;
    } | null>(null);
    /** 中键平移：在任何位置按下中键都可拖动画布（含节点上） */
    const isMiddleMousePanningRef = useRef(false);
    /** 跟手时哪颗键还按着：1 左键，2 右键，4 中键。 */
    const panHoldButtonsRef = useRef(1);

    // 【框选性能】框选时 mousemove 不触发 setState，用 RAF + 直接 DOM 更新
    const selectionBoxRafIdRef = useRef<number | null>(null);
    const selectionBoxEndRef = useRef<{ endX: number; endY: number } | null>(null);
    /** 框选起点 ref，mouseup 时与 endRef 一起算选区，避免 state 闭包为 null */
    const selectionBoxStartRef = useRef<{ startX: number; startY: number } | null>(null);
    /** 防止 window + canvas 双 mouseup 重复结算框选 */
    const boxSelectEndGuardRef = useRef(false);
    /** 框选跟手高亮：上一帧命中 Set，相等则不写 DOM */
    const marqueeLiveIdsRef = useRef<ReadonlySet<string>>(new Set());

    // 性能优化：缓存canvasRect，只在交互开始时计算一次
    const canvasRectRef = useRef<CachedRect | null>(null);
    
    const compactRefCanvasPickActiveRef = useRef(false);
    compactRefCanvasPickActiveRef.current = compactRefCanvasPickActive;

    // 性能优化：节点Map缓存，O(1)查找替代O(n)的find
    const nodeMapRef = useRef<Map<string, CanvasNode>>(new Map());
    
    // 节点拖拽优化
    const pendingNodeUpdateRef = useRef<Map<string, { x: number; y: number }> | null>(null);
    const nodeRafIdRef = useRef<number | null>(null);
    /** 节点拖拽时用 rAF 合并 DOM 更新，每帧只更新一次，减轻开启网格/全屏下的不跟手 */
    const nodeDragRafIdRef = useRef<number | null>(null);
    const edgeDragRafIdRef = useRef<number | null>(null);
    const pendingEdgeDragNodeIdsRef = useRef<Set<string>>(new Set());
    /** 节点拖拽连线：一帧只写一次最新 delta，且必须赶在这一帧绘制前。
     * 鼠标高于屏刷时多次 mousemove 只留最后一次。再推迟一帧的话，节点已经画到新位置，
     * 线还停在上一帧，Video 这种多入线看起来就是端口和线分开、往旁边漂。 */
    const pendingEdgeDragUpdateFnRef = useRef<(() => void) | null>(null);
    const scheduleNodeDragEdgeUpdate = (fn: () => void, _connectionCount: number) => {
        pendingEdgeDragUpdateFnRef.current = fn;
        if (edgeDragRafIdRef.current !== null) return;
        edgeDragRafIdRef.current = requestAnimationFrame(() => {
            edgeDragRafIdRef.current = null;
            const run = pendingEdgeDragUpdateFnRef.current;
            pendingEdgeDragUpdateFnRef.current = null;
            run?.();
        });
    };
    // P0优化: 缓存拖动元素的DOM引用，避免每帧querySelector
    const dragElementRef = useRef<HTMLElement | null>(null);
    const dragNodeIdRef = useRef<string | null>(null);
    const splitBoardAttachHighlight = useRef<HTMLElement | null>(null);
    useEffect(() => () => { splitBoardAttachHighlight.current?.classList.remove('split-board-attach-target'); }, []);
    /** 拖动期连线显隐标记：起手帧不阻塞（仅影响非关联线的 CSS 显隐），推迟一帧执行 */
    const dragMarkRafPendingRef = useRef(false);
    const dragMarkIdsRef = useRef<Iterable<string> | string[] | Set<string> | null>(null);
    const dragMarkConnsRef = useRef<Connection[] | null>(null);
    const dragMarkKeyRef = useRef<string | null>(null);
    /** 供 mousemove 中检测「按键已松开」时结束拖拽（handleCanvasMouseUp 定义在后，用 ref 转发） */
    const handleCanvasMouseUpRef = useRef<(e?: React.MouseEvent) => void>(() => {});
    const handleCanvasMouseMoveRef = useRef<(e: React.MouseEvent) => void>(() => {});
    /** 交互活动时间戳（任意 mousemove 刷新）：看门狗据此识别「指针事件丢失」的卡死会话 */
    const lastInteractionActivityRef = useRef(performance.now());
    /** pointermove buttons=0 观察起点：区分 WebView 拖动中单帧误报 vs 真松手残留 */
    const releasedPointerSinceRef = useRef<number | null>(null);
    /** 原生指针/鼠标最近一次报告仍有按键按下；保护合法的“按住后停顿”。 */
    const pointerButtonsDownRef = useRef(false);
    const interactionWatchdogRef = useRef<number | null>(null);
    const forceEndStuckInteractionRef = useRef<(reason?: string) => void>(() => {});

    const {
        lastConnectingClientPosRef,
        lastConnectHoverNodeIdRef,
        duplicateBlockedNodeIdsRef,
        connectionMenuStickyRef,
        connectingSourceRef,
        connectingTargetRef,
        connectingInputTypeRef,
        multiConnectingSourceIdsRef,
        multiConnectingTargetIdsRef,
        connectingWireDraggingRef,
        suppressConnectionMenuDismissClickRef,
        clearConnectionDropMenuState,
        isConnectionDropMenuHit,
        resolveEventTargetElement,
        updateMultiConnectingPreviewTips,
        stickConnectionDropMenu,
    } = useCanvasConnectionPreviewController({
        connectingSource,
        connectingTarget,
        connectingInputType,
        multiConnectingSourceIds,
        multiConnectingTargetIds,
        groupsRef,
        nodesRef,
        canvasRef,
        viewRef,
        mousePosRef,
        connectingLineRef,
        connectingLineReverseRef,
        handleCanvasMouseMoveRef,
        handleCanvasMouseUpRef,
        setContextMenu,
        updateConnectingLineDOM,
    });

    const {
        isConnectionMenuActive,
        handleConnectionMouseUp,
        finalizeReverseConnectionAfterDrag,
        handleConnectionBackgroundGuard,
        handleConnectionBackgroundClick,
    } = useCanvasConnectionDropController({
        connectingSource,
        connectingTarget,
        connectingInputType,
        multiConnectingSourceIds,
        multiConnectingTargetIds,
        canvasRef,
        nodesRef,
        nodeMapRef,
        connectionsRef,
        groupsRef,
        isDraggingSelectionBoundsRef,
        lastConnectingClientPosRef,
        connectionMenuStickyRef,
        connectingSourceRef,
        multiConnectingSourceIdsRef,
        connectingWireDraggingRef,
        suppressConnectionMenuDismissClickRef,
        resolveEventTargetElement,
        stickConnectionDropMenu,
        clearConnectionDropMenuState,
        setNodes,
        setConnections,
        setConnectingSource,
        setConnectingTarget,
        setConnectingInputType,
        setMultiConnectingSourceIds,
        setMultiConnectingTargetIds,
        onAlignmentGuidesChange,
        generateId,
    });

    // 独立于 React 合成事件跟踪物理按键。API/OSS 回填导致合成 mousemove 延迟时，
    // 看门狗仍能区分“用户按住停顿”和“pointerup 真丢失”。
    useEffect(() => {
        const onPointerDown = (e: PointerEvent) => {
            pointerButtonsDownRef.current = e.buttons !== 0 || e.button >= 0;
            lastInteractionActivityRef.current = performance.now();
        };
        const onPointerMove = (e: PointerEvent) => {
            pointerButtonsDownRef.current = e.buttons !== 0;
            if (e.buttons !== 0) lastInteractionActivityRef.current = performance.now();
        };
        const onPointerRelease = (_e: PointerEvent) => {
            // pointerup/pointercancel 本身就是当前画布手势的权威释放信号。
            // 部分 WebView2 版本在 pointerup 上仍错误报告 buttons=1，不能继续信任该值。
            pointerButtonsDownRef.current = false;
            lastInteractionActivityRef.current = performance.now();
        };
        const onMouseDown = (e: MouseEvent) => {
            pointerButtonsDownRef.current = e.buttons !== 0 || e.button >= 0;
            lastInteractionActivityRef.current = performance.now();
        };
        const onMouseUp = (_e: MouseEvent) => {
            pointerButtonsDownRef.current = false;
            lastInteractionActivityRef.current = performance.now();
        };
        // 滚轮缩放不产生 pointer 事件；不刷新的话看门狗 2.5s 后每秒把进行中的缩放当失联强收，
        // 缩放中途反复提交 React、远景轻壳与完整节点来回换。
        const onWheel = () => {
            lastInteractionActivityRef.current = performance.now();
        };
        window.addEventListener('wheel', onWheel, { capture: true, passive: true });
        window.addEventListener('pointerdown', onPointerDown, true);
        window.addEventListener('pointermove', onPointerMove, true);
        window.addEventListener('pointerup', onPointerRelease, true);
        window.addEventListener('pointercancel', onPointerRelease, true);
        window.addEventListener('mousedown', onMouseDown, true);
        window.addEventListener('mouseup', onMouseUp, true);
        return () => {
            window.removeEventListener('wheel', onWheel, true);
            window.removeEventListener('pointerdown', onPointerDown, true);
            window.removeEventListener('pointermove', onPointerMove, true);
            window.removeEventListener('pointerup', onPointerRelease, true);
            window.removeEventListener('pointercancel', onPointerRelease, true);
            window.removeEventListener('mousedown', onMouseDown, true);
            window.removeEventListener('mouseup', onMouseUp, true);
        };
    }, []);
    /**
     * `pointerdown` 的命中目标在 capture 监听运行前就已确定。若残留的 pan shield
     * 正盖住节点，capture 虽能同步 force-end，但紧随其后的 `mousedown` 仍可能以
     * shield/#canvas-bg 为 target，随后又被当成一次空白平移，形成“清掉又挂回”的闭环。
     * 记录这一次恢复；mousedown 到来时重新命中并把按下交给真实节点。
     */
    const recoveredPointerDownRef = useRef<CanvasRecoveredPointerDown | null>(null);

    /** 按下即开命中挡板；状态只落在专用 shield，避免 body class 让整棵画布重算样式。 */
    const setPanHitShield = (on: boolean) => {
        setCanvasPanPending(on, on ? viewRef.current : undefined);
    };
    const panPromptHiddenRef = useRef(false);
    const setPanPaintLite = (on: boolean) => {
        if (panPromptHiddenRef.current !== on) {
            panPromptHiddenRef.current = on;
            canvasRef.current?.querySelectorAll<HTMLElement>('[data-gen-prompt-panel-host]').forEach((host) => {
                host.classList.toggle('canvas-pan-hidden', on);
            });
        }
        if (typeof document !== 'undefined' && !on) {
            // 旧版本/热更新遗留清理。真正起手不再挂 body.canvas-pan-lite：实测该祖先
            // class 每次影响约 3665 个元素、Recalculate Style 约 14ms，成本高于暂停
            // 少量装饰动画的收益；平移本身只写 canvas-world transform。
            if (document.body.classList.contains('canvas-pan-lite')) {
                document.body.classList.remove('canvas-pan-lite');
            }
        }
    };
    const setPanLiteChrome = (on: boolean) => {
        setPanHitShield(on);
        setPanPaintLite(on);
    };

    /**
     * 与 d3-zoom / React Flow Viewport 同一拍：mousemove 里直接写 transform，
     * 不排到下一帧。绝对起点，不累积 delta。minimap 与世界层同一次写入。
     */
    const applyLivePanFromClientRef = useRef<(clientX: number, clientY: number) => void>(() => {});
    applyLivePanFromClientRef.current = (clientX: number, clientY: number) => {
        if (!isPanningRef.current || panMouseUpFiredRef.current) return;
        const view = viewRef.current;
        const next = nextLivePanPosition({
            origin: panOriginRef.current,
            view,
            clientX,
            clientY,
            lastMouse: lastMousePos.current,
            gain: CANVAS_PAN_GAIN,
        });
        if (!next) return;
        view.x = next.x;
        view.y = next.y;
        if (next.lastMouse) {
            lastMousePos.current.x = next.lastMouse.x;
            lastMousePos.current.y = next.lastMouse.y;
        }
        applyCanvasWorldPanTransform(canvasContentRef.current, view.x, view.y, view.zoom);
        applyCanvasGridPan(view.x, view.y);
        // 跟手帧只搬世界层、网格，以及小窗视口框。不扇出生产区几何。
        publishCanvasMinimapPan(view);
    };

    /**
     * 拉线 hover 合帧：命中目标（O(N) 几何）+ 倾斜 DOM 写每帧最多一次。
     * 原来挂在原始 mousemove 上，1000Hz 鼠标会跑 ~1000 次/秒的 O(N)，
     * 并且每次向 window 派发 2 个事件、被 N 个节点监听器各查一遍。
     */
    const lastWireMoveKeyRef = useRef('');
    const wireHoverFrameRef = useRef<number | null>(null);
    const wireHoverPendingRef = useRef<{
        worldX: number;
        worldY: number;
        wireState: ConnectWireDragState | null;
    } | null>(null);
    const flushWireHoverFrame = () => {
        const pending = wireHoverPendingRef.current;
        wireHoverPendingRef.current = null;
        if (!pending) return;
        // 拖拽已收口：丢弃过期帧，避免 clear 之后又把倾斜写回去
        if (!connectingWireDraggingRef.current) return;
        syncConnectWireTargetHover(
            nodesRef.current,
            pending.worldX,
            pending.worldY,
            pending.wireState,
            lastConnectHoverNodeIdRef,
        );
    };
    useEffect(() => () => {
        if (wireHoverFrameRef.current != null) cancelAnimationFrame(wireHoverFrameRef.current);
        wireHoverFrameRef.current = null;
        wireHoverPendingRef.current = null;
    }, []);
    const scheduleWireHover = (
        worldX: number,
        worldY: number,
        wireState: ConnectWireDragState | null,
    ) => {
        wireHoverPendingRef.current = { worldX, worldY, wireState };
        if (wireHoverFrameRef.current != null) return;
        wireHoverFrameRef.current = requestAnimationFrame(() => {
            wireHoverFrameRef.current = null;
            flushWireHoverFrame();
        });
    };

    /** 高回报率鼠标下按 rAF 合帧写入平移 transform，每帧最多更新一次 DOM */
    const panMoveRafRef = useRef<number | null>(null);
    const pendingPanClientRef = useRef<{ x: number; y: number } | null>(null);
    const cancelPendingPanMoveFrame = () => {
        if (panMoveRafRef.current != null) {
            cancelAnimationFrame(panMoveRafRef.current);
            panMoveRafRef.current = null;
        }
        pendingPanClientRef.current = null;
    };
    const flushPendingPanMoveFrame = () => {
        if (panMoveRafRef.current != null) {
            cancelAnimationFrame(panMoveRafRef.current);
            panMoveRafRef.current = null;
        }
        const pending = pendingPanClientRef.current;
        pendingPanClientRef.current = null;
        if (pending) {
            applyLivePanFromClientRef.current(pending.x, pending.y);
        }
    };
    const scheduleLivePanFromClient = (clientX: number, clientY: number) => {
        pendingPanClientRef.current = { x: clientX, y: clientY };
        if (panMoveRafRef.current != null) return;
        panMoveRafRef.current = requestAnimationFrame(() => {
            panMoveRafRef.current = null;
            const pending = pendingPanClientRef.current;
            pendingPanClientRef.current = null;
            if (!pending) return;
            applyLivePanFromClientRef.current(pending.x, pending.y);
        });
    };
    useEffect(() => () => cancelPendingPanMoveFrame(), []);

    const onPanWindowMouseMoveRef = useRef<(e: MouseEvent) => void>(() => {});
    onPanWindowMouseMoveRef.current = (e: MouseEvent) => {
        lastInteractionActivityRef.current = performance.now();
        const decision = decidePanWindowMove({
            mouseUpFired: panMouseUpFiredRef.current,
            isPanning: isPanningRef.current,
            pendingStart: pendingCanvasPanStartRef.current,
            isMiddleMouse: isMiddleMousePanningRef.current,
            holdButtons: panHoldButtonsRef.current,
            buttons: e.buttons,
            clientX: e.clientX,
            clientY: e.clientY,
            ignoreReleasedButtons:
                isAnyCanvasTouchGestureActive() || isTouchCompatibilityMouseEvent(e),
        });
        if (decision.type === 'ignore' || decision.type === 'wait-slop') return;
        if (decision.type === 'release') {
            handleCanvasMouseUpRef.current(undefined);
            return;
        }
        if (decision.type === 'begin') {
            pendingCanvasPanStartRef.current = null;
            const protectedNodeId = pendingCanvasPanProtectedNodeIdRef.current;
            pendingCanvasPanProtectedNodeIdRef.current = null;
            beginLiveCanvasPanRef.current({
                clientX: e.clientX,
                clientY: e.clientY,
                deltaX: decision.dx,
                deltaY: decision.dy,
                protectedNodeId,
            });
            return;
        }
        scheduleLivePanFromClient(e.clientX, e.clientY);
    };

    const panWindowSessionRef = useRef<ReturnType<typeof createCanvasPanWindowSession> | null>(null);
    if (panWindowSessionRef.current === null) {
        panWindowSessionRef.current = createCanvasPanWindowSession({
            target: window,
            onMove: (event) => onPanWindowMouseMoveRef.current(event),
        });
    }
    const panWindowSession = panWindowSessionRef.current;

    const attachPanWindowMove = () => panWindowSession.attachMove();
    const detachPanWindowMove = () => panWindowSession.detachMove();

    const cancelPanStartChrome = () => {
        if (panStartChromeRafRef.current != null) {
            cancelAnimationFrame(panStartChromeRafRef.current);
            panStartChromeRafRef.current = null;
        }
    };

    /**
     * 平移起手轻路径：本帧写 transform、只隐藏已有提示词框并挂 window 跟手；
     * 不挂全局降载 class，避免「第一下拖」整棵画布重算样式。
     */
    const beginLiveCanvasPan = (opts: {
        clientX: number;
        clientY: number;
        deltaX?: number;
        deltaY?: number;
        protectedNodeId?: string | null;
    }) => {
        // 中键和触摸可能直接起手，先收掉尚未落地的滚轮帧。
        pauseZoomSettleForPointerDown();
        // 起手冻结裁剪视口（先于任何 transform），避免生成回传重渲染用已移动的 viewRef 换血可见集。
        freezeCanvasViewportCull(viewRef.current);
        // 先标 panning，再 interrupt：打断 settle 重活且跳过 soft setView（mouseup 收口）
        isPanningRef.current = true;
        panMouseUpFiredRef.current = false;
        // skipNotify：起手不让 App / 节点订阅者 setState。API 生产中那次整树 commit
        // 会把跟手帧卡住，松手（或主线程空闲）才追上，看起来像橡皮筋。
        setCanvasPanning(true, { skipNotify: true });
        interruptZoomSettleForGesture();
        if (getCanvasZooming()) {
            setCanvasZooming(false, { skipDeferredFlush: true, skipNotify: true });
        }
        setOssThumbPreloadPaused(true);
        // 平移中不要为取消选中整树重渲染；松手再 flush。选中描边本帧先用 DOM 藏掉。
        if (pendingBlankDeselectRafRef.current != null) {
            cancelAnimationFrame(pendingBlankDeselectRafRef.current);
            pendingBlankDeselectRafRef.current = null;
        }
        applyPendingBlankDeselectChrome(pendingBlankDeselectRef.current);

        // 待定按压期间仍可能落下一帧缩放，起点需跟随最新视口。
        if (panOriginRef.current) {
            panOriginRef.current.viewX = viewRef.current.x;
            panOriginRef.current.viewY = viewRef.current.y;
        } else {
            panOriginRef.current = createCanvasPanOrigin(
                viewRef.current,
                { x: opts.clientX, y: opts.clientY },
                { x: opts.deltaX ?? 0, y: opts.deltaY ?? 0 },
            );
        }
        lastMousePos.current.x = opts.clientX;
        lastMousePos.current.y = opts.clientY;
        setPanPaintLite(true);
        // 中远景或密集同屏平移：不提层时每帧都要重绘整屏卡片。zoom 在平移中不变，
        // 提层后只做合成，不会出现缩放时的重栅格发糊；松手由 setCanvasPanning(false) 释放。
        if (
            shouldPrimeCanvasWorldCompositorOnPan({
                zoom: viewRef.current.zoom,
                visibleNodeCount: getDenseMediaVisibleNodeCount(),
            })
        ) {
            primeCanvasWorldCompositor(canvasContentRef.current);
        }
        applyLivePanFromClientRef.current(opts.clientX, opts.clientY);
        // 命中挡板已在空白按下打开；中键直起手时补一次。class 本身很轻，不扫 DOM。
        setPanHitShield(true);
        attachPanWindowMove();

        cancelPanStartChrome();
        const protectedNodeId = opts.protectedNodeId ?? null;
        // 下一帧再清理节点选中保护，避免挤占第一帧跟手。
        panStartChromeRafRef.current = requestAnimationFrame(() => {
            panStartChromeRafRef.current = null;
            if (!isPanningRef.current || panMouseUpFiredRef.current) return;
            if (protectedNodeId) {
                clearCanvasNodeSelectionGuard(protectedNodeId);
            }
        });
    };
    const beginLiveCanvasPanRef = useRef(beginLiveCanvasPan);
    beginLiveCanvasPanRef.current = beginLiveCanvasPan;

    /** capture mouseup / pointerup 与画布冒泡可能命中同一次释放；拖动收尾只允许执行一次。 */
    const nodeDragReleaseInProgressRef = useRef(false);
    /** 【防卡死】release token 起手时间戳：超时后允许强制清掉，避免"收尾 rAF 丢失→token 永久 true"卡死自愈。 */
    const nodeDragReleaseStartedAtRef = useRef(0);
    const nodeDragReleaseStaleTimerRef = useRef<number | null>(null);
    const NODE_DRAG_RELEASE_STALE_MS = 1200;
    /** 记录 release token 起手时间，并安排一个短超时强制复位（仅当仍是同一次 release 且仍为 true 时清掉）。 */
    const armNodeDragReleaseStaleGuard = useCallback(() => {
        const startedAt = performance.now();
        nodeDragReleaseStartedAtRef.current = startedAt;
        if (nodeDragReleaseStaleTimerRef.current != null) {
            clearTimeout(nodeDragReleaseStaleTimerRef.current);
            nodeDragReleaseStaleTimerRef.current = null;
        }
        nodeDragReleaseStaleTimerRef.current = window.setTimeout(() => {
            nodeDragReleaseStaleTimerRef.current = null;
            // 该 token 本是松手后一帧内应被清掉的瞬态标志；若超时仍为 true，
            // 说明收尾 rAF 丢失/被中断（后台标签页、长任务抢占等），
            // 强制清掉，否则 handleCanvasMouseUp / 自愈里的
            // 「nodeDragReleaseInProgressRef 提前 return」会长期卡掉 → 所有节点拖不动。
            if (
                nodeDragReleaseInProgressRef.current &&
                nodeDragReleaseStartedAtRef.current === startedAt
            ) {
                nodeDragReleaseInProgressRef.current = false;
                nodeDragReleaseStartedAtRef.current = 0;
            }
        }, NODE_DRAG_RELEASE_STALE_MS);
    }, []);
    useEffect(() => {
        if (dragNodeId) {
            // 新拖动会话必须拥有独立的 release token；也覆盖后台标签页 RAF 未执行的中断场景。
            nodeDragReleaseInProgressRef.current = false;
        }
    }, [dragNodeId]);
    // 【Pure Direct Manipulation】拖拽中不提交 state，仅 mouseup 时原子提交
    // 【新增】组拖拽：缓存组内所有节点的初始位置和DOM元素
    const groupDragStateRef = useRef<{
        groupId: string;
        nodeStartPositions: Map<string, { x: number; y: number }>;
        nodeElements: Map<string, HTMLElement>;
    } | null>(null);
    // 节点「跟随」拖拽：缓存根节点及其下游节点的初始位置与元素（拖拽中复用，避免重复查询）
    const downstreamFollowStateRef = useRef<{
        rootId: string;
        nodeStartPositions: Map<string, { x: number; y: number }>;
        nodeElements: Map<string, HTMLElement>;
    } | null>(null);
    
    // 性能优化：多节点拖拽时缓存的DOM元素Map
    const multiNodeElementsRef = useRef<Map<string, HTMLElement>>(new Map());
    /** 框选多选拖动：包围框 + 顶部工具条 chrome */
    const multiNodeChromeRef = useRef<BoxSelectDragChrome | null>(null);
    // 【网格吸附】待上报的对齐辅助线，在 RAF 中批量调用 onAlignmentGuidesChange
    const pendingGuidesRef = useRef<AlignmentGuide[] | null>(null);
    /** 上一次已上报给 App 的引导线：仅状态变化时再通知，避免每帧空数组 setState 触发整树重渲染 */
    const pendingGuidesSentRef = useRef<AlignmentGuide[] | null>(null);

    // 节流相关 - 减少拖动时的连接线更新频率（从配置文件获取）
    const lastEdgeUpdateTime = useRef<number>(0);
    const edgeUpdateThrottle = getEdgeUpdateThrottle();
    const nodePositionCommitDelay = getNodePositionCommitDelay();
    
    // 【优化】根据节点数量和连接线数量动态调整节流间隔
    // 【高刷屏】适配显示器刷新率，高刷屏下节流值不超过帧间隔，画布可同步高帧率
    const getDynamicEdgeUpdateThrottle = useCallback(() => {
        // 【恢复 1-99 节点行为】不再按 100/200/300 节点数区分节流，统一使用默认值
        return adaptThrottleToDisplay(edgeUpdateThrottle);
    }, [edgeUpdateThrottle]);

    // 计算某节点的下游可达节点（仅沿 from -> to 方向），用于「跟随拖拽」
    const getDownstreamNodeIds = useCallback((rootId: string): string[] => {
        const visited = new Set<string>([rootId]);
        const queue: string[] = [rootId];
        const result: string[] = [];
        const conns = connectionsRef.current || [];

        while (queue.length > 0) {
            const current = queue.shift() as string;
            for (const c of conns) {
                if (c.from !== current) continue;
                const nextId = c.to;
                if (visited.has(nextId)) continue;
                visited.add(nextId);
                result.push(nextId);
                queue.push(nextId);
            }
        }
        return result;
    }, [connectionsRef]);
    
    // 节流的连接线更新函数（节点拖拽中不节流，保证点线同步）
    const throttledUpdateEdges = useCallback((nodeId?: string, nodePos?: { x: number; y: number }) => {
        const isNodeDragging = !!(dragNodeIdRef.current || dragNodeId);
        if (!isNodeDragging) {
            const now = Date.now();
            const dynamicThrottle = getDynamicEdgeUpdateThrottle();
            if (now - lastEdgeUpdateTime.current < dynamicThrottle) {
                return;
            }
            lastEdgeUpdateTime.current = now;
        }
        const conns = pickConnectionsPreferNonEmpty(
            visibleConnectionsRef.current,
            connectionsRef.current,
        );
        if (nodeId) {
            if (nodePos) updateNodePositionCache(nodeId, nodePos.x, nodePos.y);
            updateEdgesForNode(
                nodeId,
                conns,
                viewRef.current,
                svgContainerRef.current,
                collectionEndpointsRef?.current,
                nodePos,
                intraGroupConnectionIdsRef?.current,
            );
            return;
        }
        updateEdgesDOM(
            conns,
            viewRef.current,
            svgContainerRef.current,
            undefined,
            nodeId,
            nodePos,
            collectionEndpointsRef?.current,
            undefined,
            intraGroupConnectionIdsRef?.current,
        );
    }, [dragNodeId, getDynamicEdgeUpdateThrottle, visibleConnectionsRef, connectionsRef, collectionEndpointsRef, intraGroupConnectionIdsRef, svgContainerRef]);

    // 定期提交位置更新的定时器（防抖，每200ms提交一次）
    const commitPositionTimerRef = useRef<number | null>(null);
    
    // 【Pure Direct Manipulation】节点拖拽连线走 beginGroupEdgeDrag + updateEdgesForGroupDrag，与 DOM 同帧跟手
    
    // 8方向缩放：存储缩放开始时的节点状态（含抓取点相对活动角/边的偏移，避免外侧弧线导致漂移）
    const resizeStartStateRef = useRef<NodeResizeGrabState | null>(null);
    // 【P2】resize 热路径复用的节点元素缓存：起 resize 时查询一次，mousemove 不再逐帧 document.querySelector
    const resizeElementRef = useRef<HTMLElement | null>(null);
    // 存储上一次的缩放方向，用于检测方向变化
    const lastResizeDirectionRef = useRef<{ horizontal: 'left' | 'right' | 'none'; vertical: 'top' | 'bottom' | 'none' } | null>(null);
    // 存储最近一次 resize 的尺寸/位置，mouseup 时若节点已卸载（移出视口）仍可提交，保证用户调整的窗口大小不丢失
    const lastResizeCommitRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
    const resizingNodeIdRef = useRef<string | null>(null);
    const committedForResizeRef = useRef(false);
    
    // 同步 viewRef：滚轮缩放 / 平移热路径会先写 viewRef + DOM transform，React view 会延迟提交。
    // 交互中不能用滞后的 React view 覆盖 viewRef，否则下一帧滚轮会基于旧 zoom/x/y 计算，造成非线性闪跳。
    // startTransition 提交期间 view 仍落后 viewRef，须跳过反向覆盖。
    useEffect(() => {
        if (getCanvasZooming() || getCanvasPanning()) return;
        if (isReactViewBehindViewRef(view, viewRef.current)) return;
        viewRef.current = { x: view.x, y: view.y, zoom: view.zoom };
    }, [view.x, view.y, view.zoom]);

    // （不再监听）输出端点悬浮跟随：连接线端点保持固定在节点端口，不随 + 的装饰位移重算

    // 同步 resizing 状态到 ref，供 window mouseup 使用；每次开始 resize 时重置“已提交”标记
    useEffect(() => {
        resizingNodeIdRef.current = resizingNodeId;
        if (resizingNodeId) committedForResizeRef.current = false;
        // 【P2】resize 起手时缓存节点元素，mousemove 热路径不再逐帧 document.querySelector
        if (resizingNodeId) {
            resizeElementRef.current = queryNodeElementById(resizingNodeId);
        } else {
            resizeElementRef.current = null;
        }
    }, [resizingNodeId]);

    // 性能优化：同步nodeMapRef，O(1)查找替代O(n)的find
    useEffect(() => {
        const map = new Map<string, CanvasNode>();
        for (const node of nodes) {
            map.set(node.id, node);
        }
        nodeMapRef.current = map;
    }, [nodes]);

    const writeCanvasRectCache = useCallback((el: HTMLElement, rect: { left: number; top: number; width: number; height: number }) => {
        const cached: CachedRect = {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            el,
        };
        canvasRectRef.current = cached;
        setCachedCanvasClientRect(el, cached);
        return cached;
    }, []);

    // mousemove 必须 allowLayoutRead:false：缓存未命中时 getBoundingClientRect
    // 会在 class 脏窗口强制重排整棵画布（长时间使用后 2000+ 元素可达 12ms+）。
    const getCachedCanvasRect = useCallback((allowLayoutRead = true): CachedRect | null => {
        const local = canvasRectRef.current;
        if (local?.el?.isConnected) {
            return local;
        }
        const el = canvasRef.current;
        const shared = getCachedCanvasClientRect(el);
        if (shared) {
            canvasRectRef.current = shared;
            return shared;
        }
        if (
            !allowLayoutRead ||
            getCanvasPanning() ||
            isCanvasViewInteracting() ||
            isCanvasPanClassRemovalPending() ||
            isCanvasReleaseSettling() ||
            isCanvasWindowResizing()
        ) {
            return null;
        }
        const rect = el?.getBoundingClientRect();
        if (el && rect) {
            return writeCanvasRectCache(el, rect);
        }
        return null;
    }, [canvasRef, writeCanvasRectCache]);

    // 性能优化：在交互开始时取一次 canvasRect —— 缓存仍有效（来源元素未重挂）时直接复用，
    // 不再每次 mousedown 无条件 getBoundingClientRect。
    // 缩放/平移后 layout 未清时 gBCR 会强制整树 layout（100+ 节点可达几十 ms），正是「起手粘手」主因。
    const cacheCanvasRect = useCallback(() => {
        const cached = canvasRectRef.current;
        // overlay 开合等会重挂 #canvas-bg：旧几何不可信，需重测
        if (cached && cached.el && !cached.el.isConnected) {
            canvasRectRef.current = null;
        }
        if (canvasRectRef.current) return;
        const el = canvasRef.current;
        const rect = el?.getBoundingClientRect();
        if (el && rect) {
            writeCanvasRectCache(el, rect);
        }
    }, [canvasRef, writeCanvasRectCache]);

    // 缓存失效改由下方观察器负责（窗口 resize + ResizeObserver 在尺寸/位置变化时刷新）。
    // 交互结束/节点拖动不再清缓存：画布尺寸不变，清缓存只会让下一手势首帧强制 layout。
    const clearCanvasRectCache = useCallback(() => {
        canvasRectRef.current = null;
        invalidateCachedCanvasClientRect();
    }, []);

    // 【拖动优化】画布几何观察器：保持 canvasRectRef 新鲜，替代「每次 mousedown 无条件 gBCR」。
    // #canvas-bg 是 absolute inset-0，几何与容器绑定：侧栏/面板/全屏弹层开合都会触发容器尺寸变化。
    // 画布卸载期间（全屏弹层打开）refresh 读到 null 无害；恢复/尺寸变化时会再次刷新。
    // 缓存里的 el 元素被重挂（isConnected=false）时，下次手势 cacheCanvasRect 会重测，双保险。
    useEffect(() => {
        let measureFrame = 0;
        const measureCanvasRect = () => {
            // 平移/松手 class 窗口禁止 gBCR：窗口还原后 100+ 节点强制 layout 单次可 50ms+。
            if (
                getCanvasPanning() ||
                isCanvasViewInteracting() ||
                isCanvasPanClassRemovalPending() ||
                isCanvasPanPending() ||
                isCanvasReleaseSettling()
            ) {
                return;
            }
            const el = canvasRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            if (rect) {
                writeCanvasRectCache(el, rect);
            }
        };
        const scheduleMeasure = () => {
            if (measureFrame) return;
            measureFrame = requestAnimationFrame(() => {
                measureFrame = 0;
                measureCanvasRect();
            });
        };
        let pendingWindowSize: { width: number; height: number } | null = null;
        const applyWindowSize = () => {
            const el = canvasRef.current;
            const next = pendingWindowSize;
            pendingWindowSize = null;
            const cached = canvasRectRef.current;
            // 拉边期间观察器已经带了新宽高。沿用原来的左上角，不再 getBoundingClientRect。
            if (el && next && next.width > 0 && next.height > 0 && cached?.el === el) {
                writeCanvasRectCache(el, {
                    left: cached.left,
                    top: cached.top,
                    width: next.width,
                    height: next.height,
                });
                return;
            }
            measureCanvasRect();
        };
        const onWindowResize = () => {
            // 拉边/最大化每一帧都来。先标记突发，等安静后再收口，避免跟手帧强制布局。
            noteCanvasWindowResize();
        };
        const unsubscribeSettle = subscribeCanvasWindowResizeSettle(applyWindowSize);
        window.addEventListener('resize', onWindowResize);
        let ro: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            const host = canvasRef.current?.parentElement ?? null;
            if (host) {
                ro = new ResizeObserver((entries) => {
                    const rect = entries[0]?.contentRect;
                    if (rect && isCanvasWindowResizing()) {
                        pendingWindowSize = { width: rect.width, height: rect.height };
                        return;
                    }
                    pendingWindowSize = null;
                    scheduleMeasure();
                });
                // 观察容器即可：#canvas-bg inset-0 几何随容器走；重挂后的新元素尺寸由容器变化覆盖
                ro.observe(host);
            }
        }
        return () => {
            window.removeEventListener('resize', onWindowResize);
            unsubscribeSettle();
            if (measureFrame) cancelAnimationFrame(measureFrame);
            ro?.disconnect();
        };
    }, [canvasRef, writeCanvasRectCache]);

    /** 画布平移中：按当前 viewRef 与节点世界坐标批量写节点壳 opacity（0 / 0.5），不卸载 DOM */
    const runPanNodeViewportFade = useCallback(() => {
        // ComfyUI 风格：平移过程中只移动外层 transform，不做节点可见性/透明度实时扫描。
        // 可见性降级统一交给 pan/zoom 停止后的 debounced 逻辑处理，避免第一下拖动卡顿。
        return;
    }, []);

    const setCanvasPanningClass = useCallback((enabled: boolean, lightweight = false) => {
        const el = canvasRef.current;
        if (!el) return;
        el.classList.toggle('canvas-panning', enabled && !lightweight);
        el.classList.toggle('canvas-local-panning', enabled && lightweight);
    }, [canvasRef]);

    /** 屏幕 client 坐标 → #canvas-bg 内层坐标（与 view.x/y、框选 DOM 同一坐标系） */
    const clientToCanvasInner = useCallback(
        (clientX: number, clientY: number) => {
            // 热路径：mousemove / 框选 / 打组拖动会频繁调用。
            // 这里必须优先用缓存，不能先读 live rect；getBoundingClientRect 会触发强制 layout，
            // 在缩小后 100+ 节点可见时单次可把一帧拖到 50ms+。
            const rect = canvasRectRef.current ?? getCachedCanvasRect();
            return canvasClientToInner(
                clientX,
                clientY,
                {
                    left: rect?.left ?? 0,
                    top: rect?.top ?? 0,
                    width: rect?.width,
                    height: rect?.height,
                },
                canvasRef.current,
            );
        },
        [canvasRef],
    );

    const hitTestStaticConnectionAtClient = useCallback(
        (clientX: number, clientY: number): string | null => {
            const hitApi = getStaticConnectionsHitApi();
            if (!hitApi) return null;
            const rect = canvasRectRef.current ?? getCachedCanvasRect();
            if (!rect) return null;
            const currentView = viewRef.current;
            const world = canvasClientToWorld(
                clientX,
                clientY,
                {
                    left: rect.left,
                    top: rect.top,
                    width: rect.width,
                    height: rect.height,
                },
                currentView,
                canvasRef.current,
            );
            return hitApi.hitTestWorld(world.x, world.y, currentView.zoom);
        },
        [canvasRef, getCachedCanvasRect, viewRef],
    );

    /** 平移结束：清掉子树 dim 上的内联 opacity，避免与 React 壳 opacity 叠出「连线透出」残留 */
    useEffect(() => {
        if (isPanning) return;
        const rect = getCachedCanvasRect();
        const list = nodesRef.current;
        if (!rect?.width || !list?.length) return;
        const raf = requestAnimationFrame(() => {
            syncNodeElementsViewportOpacity(viewRef.current, rect.width, rect.height, list, {
                panningDim: false,
            });
        });
        return () => cancelAnimationFrame(raf);
    }, [isPanning, getCachedCanvasRect, nodesRef, viewRef]);

    // ============================================
    // 画布右键菜单
    // ============================================
    // macOS emits contextmenu on press, Windows usually emits it on release.
    // With right-drag panning, defer a press until the gesture is known.
    const pendingRightMenu = useRef<ContextMenuState | null>(null);
    const rightPanArmed = useRef(false);
    const handleCanvasContextMenu = useCallback((e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const target = e.target as HTMLElement;
        if (
            target.closest(
                    '.node-wrapper, .connector, button, input, textarea, select, [contenteditable="true"], .node-dropdown-button, .node-dropdown-menu, [data-model-select-area], [data-edit-image-bottom-panel], [data-edit-image-tools-toolbar], [data-edit-image-layers-panel], [data-eraser-tool-panel], [data-connection-drop-menu]',
            )
        ) {
            return;
        }
        if (getCanvasPanning() || isCanvasViewInteracting()) return;
        const hitId = hitTestStaticConnectionAtClient(e.clientX, e.clientY);
        if (hitId) {
            getStaticConnectionsHitApi()?.delete(hitId);
            return;
        }
        const canvas = canvasRef.current;
        if (!canvas || isFullscreenToolModalOpen() || isOverFullscreenToolModal(e.clientX,e.clientY)) return;
        const world = canvasClientToWorld(e.clientX, e.clientY, canvas.getBoundingClientRect(), viewRef.current, canvas);
        const menu: ContextMenuState = {
            visible: true, fromBlankRightClick: true, x: e.clientX, y: e.clientY,
            worldX: world.x, worldY: world.y,
        };
        if (rightPanArmed.current) pendingRightMenu.current = menu;
        else setContextMenu(menu);
    }, [canvasRef, hitTestStaticConnectionAtClient, setContextMenu, viewRef]);

    /** 同步清理 state 与热路径 ref，避免同一鼠标手势的后续 move 仍读到旧选中节点。 */
    const clearCanvasNodeSelection = useCallback(() => {
        if (selectedNodeIdRef) selectedNodeIdRef.current = null;
        selectedNodeIdsRef.current = new Set();
        syncMirroredCanvasSelectedNodeIds(selectedNodeIdsRef.current);
        setSelectedNodeId(null);
        setSelectedNodeIds(new Set());
        marqueeLiveIdsRef.current = new Set();
        clearMarqueeLiveNodeSelection();
        onSelectionCleared?.();
    }, [onSelectionCleared, selectedNodeIdRef, selectedNodeIdsRef, setSelectedNodeId, setSelectedNodeIds]);

    const flushPendingBlankDeselect = useCallback(() => {
        if (pendingBlankDeselectRafRef.current != null) {
            cancelAnimationFrame(pendingBlankDeselectRafRef.current);
            pendingBlankDeselectRafRef.current = null;
        }
        const pending = pendingBlankDeselectRef.current;
        if (!pending) return;
        pendingBlankDeselectRef.current = null;
        forgetHiddenCanvasNodeSelectionChrome();
        if (pending.clearNodes && !isCropToolBlockingBlankDeselect()) clearCanvasNodeSelection();
        if (pending.clearGroups) onClearGroupSelection?.();
        if (pending.clearConnection) setSelectedConnectionId?.(null);
    }, [clearCanvasNodeSelection, onClearGroupSelection, setSelectedConnectionId]);

    useEffect(() => {
        const handler = (e: Event) => {
            cropSelectModeNodeIdRef.current = (e as CustomEvent<string | null>).detail ?? null;
        };
        window.addEventListener('cropSelectModeChange', handler);
        return () => window.removeEventListener('cropSelectModeChange', handler);
    }, []);

    /**
 * 开始 风格框选。
 * 
 * 只在按下时提交一次 React state；后续 mousemove 继续走 RAF + DOM 直写，
 * 框选仍由 Ctrl/Cmd + 左键触发，mousemove 不增加 React 热路径渲染量。
     */
    const beginBoxSelection = useCallback((clientX: number, clientY: number) => {
        boxSelectEndGuardRef.current = false;
        // 清除残留节点/组拖态，避免框选 mousemove 误入拖动分支导致粘手、工具条错位
        onCancelBoxSelectGroupDrag?.();
        if (isDraggingSelectionBoundsRef) {
            isDraggingSelectionBoundsRef.current = false;
        }
        // Alt 大批量复制的同步提交可能让 release lock / interacting 引用计数晚于 mouseup 收尾。
        // 新框选是独立手势，起手时必须无条件归零，否则后续 mousemove 或 mouseup 会被旧会话拦截。
        nodeDragReleaseInProgressRef.current = false;
        resetCanvasInteracting({ force: true });
        clearActiveNodeDragIds();
        document.body.classList.remove('canvas-node-dragging');
        document.body.classList.remove('canvas-box-select-group-dragging');
        document.getElementById('canvas-bg')?.classList.remove(
            'canvas-node-dragging',
            'canvas-box-select-group-dragging',
        );
        revertBoxSelectDragChrome(captureBoxSelectDragChrome());
        const idsToResync = new Set<string>();
        if (dragNodeIdRef.current) idsToResync.add(dragNodeIdRef.current);
        if (dragNodeId) idsToResync.add(dragNodeId);
        selectedNodeIdsRef.current.forEach((id) => idsToResync.add(id));
        pendingNodeUpdateRef.current?.forEach((_, id) => idsToResync.add(id));
        const multiState = multiNodeDragStartPos.current as {
            nodes?: Map<string, { x: number; y: number }>;
        } | null;
        multiState?.nodes?.forEach((_, id) => idsToResync.add(id));
        if (idsToResync.size > 0) {
            // 框选本身不能改变节点位置。上一轮拖动松手时 React state 可能仍落后于
            // live/DOM；若反向把 DOM 对齐旧 state，Ctrl 框选一按下节点就会跳位。
            // 先把用户当前看到的坐标原子提交，再清理 drag live/chrome。
            const nodeById = new Map(nodesRef.current.map((node) => [node.id, node]));
            const visiblePositionUpdates = collectVisibleDragPositionUpdates({
                ids: idsToResync,
                getNode: (id) => nodeById.get(id),
                getPending: (id) => pendingNodeUpdateRef.current?.get(id),
                getLive: (id) => getCanvasNodeDragLivePosition(id),
                readDom: (id, fallback) => readNodeWorldPositionFromDom(id, fallback),
            });
            if (visiblePositionUpdates.size > 0) {
                visiblePositionUpdates.forEach((position, id) => {
                    updateNodePositionCache(id, position.x, position.y);
                });
                nodesRef.current = applyVisiblePositionsToNodes(nodesRef.current, visiblePositionUpdates);
                flushSync(() => {
                    setNodes((prev) => applyVisiblePositionsToNodes(prev, visiblePositionUpdates));
                });
                syncNodesTransformToPositions(visiblePositionUpdates);
            }
        }
        clearCanvasNodeDragLivePositions();
        if (dragNodeId || dragNodeIdRef.current) {
            setDragNodeId(null);
            dragNodeIdRef.current = null;
            setIsDragging(false);
            if (dragElementRef.current) {
                dragElementRef.current.style.willChange = '';
                dragElementRef.current = null;
            }
            cancelNodeDragLift();
            multiNodeDragStartPos.current = null;
            multiNodeElementsRef.current.clear();
            if (multiNodeChromeRef.current) {
                revertBoxSelectDragChrome(multiNodeChromeRef.current);
                multiNodeChromeRef.current = null;
            }
            pendingNodeUpdateRef.current = null;
            document.body.classList.remove('canvas-node-dragging');
            clearActiveNodeDragIds();
            notifyCanvasInteractionEnded();
        }
        setIsPanning(false);
        isPanningRef.current = false;
        pendingCanvasPanStartRef.current = null;
        setIsSelecting(true);
        isSelectingRef.current = true;
        cacheCanvasRect();
        const rect = getCachedCanvasRect();
        const worldStart = canvasClientToWorld(
            clientX,
            clientY,
            {
                left: rect?.left ?? 0,
                top: rect?.top ?? 0,
                width: rect?.width,
                height: rect?.height,
            },
            getSnappedViewForCoords(viewRef.current),
            canvasRef.current,
        );
        const startX = worldStart.x;
        const startY = worldStart.y;
        selectionBoxStartRef.current = { startX, startY };
        selectionBoxEndRef.current = { endX: startX, endY: startY };
        setSelectionBox({ startX, startY, endX: startX, endY: startY });
        clearCanvasNodeSelection();
        onClearGroupSelection?.();
        setSelectedConnectionId?.(null);
        freezeAllVideos?.();
        beginCanvasInteracting({ skipBodyClass: isCanvasLocalCacheMode() });
        requestAnimationFrame(() => {
            const el = selectionBoxDivRef?.current;
            const start = selectionBoxStartRef.current;
            const end = selectionBoxEndRef.current;
            if (el && start && end) {
                applySelectionBoxDivStyle(el, start, end);
            }
        });
    }, [
        cacheCanvasRect,
        canvasRef,
        clearCanvasNodeSelection,
        dragNodeId,
        freezeAllVideos,
        getCachedCanvasRect,
        isSelectingRef,
        isDraggingSelectionBoundsRef,
        multiNodeDragStartPos,
        nodesRef,
        onCancelBoxSelectGroupDrag,
        onClearGroupSelection,
        selectedNodeIdsRef,
        selectionBoxDivRef,
        setDragNodeId,
        setIsDragging,
        setIsPanning,
        setIsSelecting,
        setSelectedConnectionId,
        setSelectionBox,
        setNodes,
        viewRef,
    ]);

    // ============================================
    // 画布鼠标按下
    // ============================================
    const handleCanvasMouseDown = useCallback((e: React.MouseEvent) => {
        if (shouldIgnoreCanvasMouseWhileTouchGesture(
            touchGestureActiveRef.current || isAnyCanvasTouchGestureActive(),
        )) {
            return;
        }
        const pointerType = 'pointerType' in e.nativeEvent
            ? (e.nativeEvent as PointerEvent).pointerType
            : undefined;
        if (!shouldAcceptCanvasPanButton(e.button, pointerType)) return;
        if (isOverFullscreenToolModal(e.clientX, e.clientY)) return;
        lastInteractionActivityRef.current = performance.now();

        const originalTarget = e.target as HTMLElement | null;
        const fromShield = isCanvasPanHitShieldTarget(originalTarget);
        const canvasBgEl = typeof document !== 'undefined' ? document.getElementById('canvas-bg') : null;
        const leftoverBlockers = hasLeftoverCanvasNodeHitBlockers({
            panPending: isCanvasPanPending(),
            panningClass: !!canvasBgEl?.classList.contains('canvas-panning'),
            localPanningClass: !!canvasBgEl?.classList.contains('canvas-local-panning'),
            viewportInteractingClass: !!canvasBgEl?.classList.contains('canvas-viewport-interacting'),
            zooming: getCanvasZooming(),
        });
        const recoveredPointerDown = recoveredPointerDownRef.current;
        const tokenMatch = isMatchingRecoveredPointerDown(recoveredPointerDown, {
            button: e.button,
            clientX: e.clientX,
            clientY: e.clientY,
            now: performance.now(),
        });
        if (recoveredPointerDown) recoveredPointerDownRef.current = null;
        if (shouldProbeMissedNodeUnderBlankPointer({
            tokenMatch,
            fromShield,
            originalNode: !!originalTarget?.closest?.('.node-wrapper'),
            leftoverBlockers,
        })) {
            // 快速平移/缩放后点节点：原 hit-test 常打在 shield / 残留 interacting class 上。
            // 缩放 settle 会把 .node-wrapper 设成 pointer-events:none，第一下必须先拆挡板再转交。
            setPanHitShield(false);
            // 不拆 #canvas-bg 的交互 class，也不 getBoundingClientRect。
            // 拆 class 会把 4000+ 后代标脏，紧接着读布局就强制重算样式约 24ms（拖动起手掉帧）。
            // 用缓存矩形 + 节点世界坐标判断按下点落在哪张卡上，再把 mousedown 转交。
            const hitRect = canvasRectRef.current ?? getCachedCanvasClientRect(canvasBgEl);
            const viewNow = viewRef.current;
            const zoomNow = viewNow.zoom > 0 ? viewNow.zoom : 1;
            let recoveredNode: HTMLElement | null = null;
            if (hitRect && canvasRef.current) {
                const worldX = (e.clientX - hitRect.left - viewNow.x) / zoomNow;
                const worldY = (e.clientY - hitRect.top - viewNow.y) / zoomNow;
                const nodes = nodesRef.current;
                for (let i = nodes.length - 1; i >= 0; i--) {
                    const node = nodes[i];
                    const w = node.width ?? 260;
                    const h = node.height ?? 200;
                    if (worldX < node.x || worldX > node.x + w || worldY < node.y || worldY > node.y + h) continue;
                    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(node.id) : node.id;
                    recoveredNode = canvasRef.current.querySelector<HTMLElement>(
                        `.node-wrapper[data-node-id="${escaped}"]`,
                    );
                    break;
                }
            }
            const recoveredTarget = recoveredNode;
            const originalNode = originalTarget?.closest?.('.node-wrapper') as HTMLElement | null;
            if (shouldRedispatchRecoveredBlankPointer({
                recoveredNode,
                originalNode,
                canvasContainsRecovered: !!canvasRef.current?.contains(recoveredNode),
            })) {
                if (getCanvasZooming() && !isPanningRef.current && !getCanvasPanning()) {
                    setCanvasZooming(false, { skipDeferredFlush: true });
                }
                e.preventDefault();
                e.stopPropagation();
                recoveredTarget?.dispatchEvent(new MouseEvent('mousedown', {
                    bubbles: true,
                    cancelable: true,
                    view: window,
                    button: 0,
                    buttons: 1,
                    clientX: e.clientX,
                    clientY: e.clientY,
                    screenX: e.screenX,
                    screenY: e.screenY,
                    ctrlKey: e.ctrlKey,
                    shiftKey: e.shiftKey,
                    altKey: e.altKey,
                    metaKey: e.metaKey,
                }));
                return;
            }
        }

        if (e.currentTarget.id === 'canvas-bg') {
            const target = e.target as HTMLElement;
            // 记录本次按下起点：背景点击兜底用位移阈值区分「点击连线」与「拖动后松手」
            lastCanvasMouseDownClientRef.current = { x: e.clientX, y: e.clientY };
            // 【拖动优化】世界坐标换算一律以 viewRef（与 DOM transform 同源）为准：
            // pending commit 期间 React view 可能滞后，用它换算会误判组命中 / 框选包含性分支。
            const cv = getSnappedViewForCoords(viewRef.current);
            const overNode = !!target.closest('.node-wrapper');
            const hasTextSelection = !!(window.getSelection()?.toString().length);
            if (shouldIgnoreCanvasBlankPointerEarly({
                overGroupResizeHandle: !!target.closest('[data-group-resize-handle]'),
                hasTextSelection,
                overNode,
            })) {
                if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('canvasActivity'));
                return;
            }

            // 点击画布空白时，让已聚焦的输入框失焦（节点内 + 顶部项目名等）
            // 须在后续 e.preventDefault() 平移逻辑之前执行，否则浏览器不会触发 blur
            if (!overNode) {
                const ae = document.activeElement as HTMLElement | null;
                if (
                    ae &&
                    (ae.tagName === 'TEXTAREA' ||
                        ae.tagName === 'INPUT' ||
                        ae.tagName === 'SELECT' ||
                        ae.isContentEditable) &&
                    (ae.closest('.node-wrapper') || ae.classList.contains('project-name-input'))
                ) {
                    ae.blur();
                }
                if (hasTextSelection) {
                    window.getSelection()?.removeAllRanges();
                }
            }

            const interactionBindings = getCanvasInteractionBindings();
            const preWorldHits = {
                button: e.button,
                ctrlOrMeta: e.ctrlKey || e.metaKey,
                marqueeOnModifier: interactionBindings.modifierMarquee,
                compactRefPickActive: compactRefCanvasPickActiveRef.current,
                overRefPickBlock: !!target.closest(CANVAS_BLANK_REF_PICK_BLOCK_SELECTOR),
                overGenPrompt: isGenPromptPanelDoubleClickTarget(target, e.clientX, e.clientY),
                overInteractive: !!target.closest(CANVAS_BLANK_INTERACTIVE_SELECTOR),
                overFormControl: !!(
                    target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.tagName === 'BUTTON' ||
                    target.isContentEditable ||
                    target.closest(CANVAS_BLANK_FORM_SELECTOR)
                ),
                overNode,
                overConnector: !!target.closest('.connector'),
                overImageReorder: !!target.closest('[data-image-reorder-thumb]'),
                isDraggingGroup: !!isDraggingGroupRef?.current,
                isResizingGroup: !!isResizingGroupFrameRef?.current,
                isDraggingSelectionBounds: !!isDraggingSelectionBoundsRef?.current,
                overBoxSelectHandle: !!target.closest('[data-box-select-drag-handle]'),
                overGroupUi: !!target.closest(CANVAS_BLANK_GROUP_UI_SELECTOR),
                overGroupEmptyBlock: !!target.closest(CANVAS_BLANK_GROUP_EMPTY_BLOCK_SELECTOR),
            };
            const preWorldIntent = resolveCanvasBlankPointerDown({
                ...preWorldHits,
                insideBoxSelection: false,
                groupIdAtEmpty: null,
                hadSelection: false,
            });
            if (preWorldIntent.type === 'ignore') return;
            if (preWorldIntent.type === 'marquee') {
                const guardedNodeId = getCanvasNodeSelectionGuard();
                if (guardedNodeId) clearCanvasNodeSelectionGuard(guardedNodeId);
                closeCanvasNodeDropdown(null);
                e.preventDefault();
                beginBoxSelection(e.clientX, e.clientY);
                return;
            }

            cacheCanvasRect();
            const rect = canvasRectRef.current;
            const worldX = (e.clientX - (rect?.left ?? 0) - cv.x) / cv.zoom;
            const worldY = (e.clientY - (rect?.top ?? 0) - cv.y) / cv.zoom;
            const insideBoxSelection = !!(isPointInsideBoxSelection && isPointInsideBoxSelection(worldX, worldY));
            const groupIdAtEmpty = findGroupAtEmptyPoint ? findGroupAtEmptyPoint(worldX, worldY) : null;
            const hadSelection =
                selectedNodeId != null ||
                selectedNodeIds.size > 0 ||
                selectedNodeIdsRef.current.size > 0;
            const blankIntent = resolveCanvasBlankPointerDown({
                ...preWorldHits,
                insideBoxSelection,
                groupIdAtEmpty,
                hadSelection,
                blankLeftDrag: interactionBindings.blankDrag,
            });
            if (blankIntent.type === 'ignore') return;
            const guardedNodeId = getCanvasNodeSelectionGuard();
            if (guardedNodeId) {
                clearCanvasNodeSelectionGuard(guardedNodeId);
            }
            closeCanvasNodeDropdown(null);
            if (blankIntent.type === 'marquee') {
                e.preventDefault();
                beginBoxSelection(e.clientX, e.clientY);
                return;
            }
            if (blankIntent.type === 'box-drag' && onBoxSelectionDragStart) {
                onBoxSelectionDragStart(e.clientX, e.clientY, { altKey: e.altKey });
                e.preventDefault();
                return;
            }
            if (blankIntent.type === 'group-drag' && onGroupEmptyAreaPointerDown) {
                onGroupEmptyAreaPointerDown(blankIntent.groupId, e.clientX, e.clientY);
                e.preventDefault();
                return;
            }

            // 开始「待定」画布平移：超过阈值后才 setIsPanning / interacting，避免空白点击仅取消选中时整树重绘抖动
            e.preventDefault();
            // 按下先收掉待处理的滚轮帧，再记录平移起点。
            pauseZoomSettleForPointerDown();
            panMouseUpFiredRef.current = false;
            pendingCanvasPanStartRef.current = { x: e.clientX, y: e.clientY };
            pendingCanvasPanProtectedNodeIdRef.current = null;
            lastMousePos.current.x = e.clientX;
            lastMousePos.current.y = e.clientY;
            panOriginRef.current = {
                viewX: viewRef.current.x,
                viewY: viewRef.current.y,
                clientX: e.clientX,
                clientY: e.clientY,
            };
            // 平移热路径以 viewRef + DOM 为准；勿在 pointerdown 用滞后 React view 覆盖 viewRef，
            // 否则取消选中触发重渲染时 effectiveView 切回旧 view，画布会跳一下。
            cacheCanvasRect();
            // 注意：不在此处 freeze / body.canvas-interacting，待超过阈值后再开启
            // 按下只开命中挡板；藏连线/停视频放到真正起手，避免空白点击闪一下。
            // 闲置计时在此之后再发 canvasActivity：此时 pending/cull 已冻结，
            // 追帧 setView 会被跳过，不再和第一下拖抢主线程。
            setPanHitShield(true);
            attachPanWindowMove();

            // 取消选中只记到松手再 flush：不要 rAF 在起手几帧里整树 commit
            if (!compactRefCanvasPickActiveRef.current) {
                if (pendingBlankDeselectRafRef.current != null) {
                    cancelAnimationFrame(pendingBlankDeselectRafRef.current);
                    pendingBlankDeselectRafRef.current = null;
                }
                pendingBlankDeselectRef.current = {
                    clearNodes: isCropToolBlockingBlankDeselect()
                        ? false
                        : blankIntent.type === 'pending-pan'
                        ? blankIntent.clearNodes
                        : hadSelection && !insideBoxSelection,
                    clearGroups: blankIntent.type === 'pending-pan'
                        ? blankIntent.clearGroups
                        : !preWorldHits.overGroupUi,
                    clearConnection: true,
                };
                applyPendingBlankDeselectChrome(pendingBlankDeselectRef.current);
            }
        }
    }, [canvasRef, isSelectingRef, isDraggingGroupRef, isResizingGroupFrameRef, isDraggingSelectionBoundsRef, selectedNodeId, selectedNodeIds, selectedNodeIdsRef, dragNodeId, setIsDragging, setDragNodeId, setIsSelecting, setSelectionBox, setSelectedConnectionId, cacheCanvasRect, isPointInsideBoxSelection, onBoxSelectionDragStart, onCancelBoxSelectGroupDrag, findGroupAtEmptyPoint, onGroupEmptyAreaPointerDown, beginBoxSelection]);

    // ============================================
    // 中键全局拖动画布（节点上也可触发）
    // 右键拖动、空格+左键按「交互」设置接管，并且只发生在画布里
    // ============================================
    useEffect(() => {
        let rightArm: { x: number; y: number } | null = null;
        let suppressMenuUntil = 0;
        let spaceDown = false;

        const typingTarget = (target: EventTarget | null) => {
            const el = target as HTMLElement | null;
            if (!el || typeof el.closest !== 'function') return false;
            return !!el.closest('input, textarea, select, [contenteditable="true"]');
        };
        const inCanvas = (target: EventTarget | null) => {
            const canvas = document.getElementById('canvas-bg');
            return !!canvas && !!target && canvas.contains(target as Node);
        };
        const toolOwnsPointer = (ev: MouseEvent) =>
            isFullscreenToolModalOpen() || isOverFullscreenToolModal(ev.clientX, ev.clientY);

        const startHoldPan = (ev: MouseEvent, hold: number, deltaX = 0, deltaY = 0) => {
            ev.preventDefault();
            ev.stopPropagation();
            panHoldButtonsRef.current = hold;
            isMiddleMousePanningRef.current = hold === 4;
            pendingCanvasPanStartRef.current = null;
            pendingCanvasPanProtectedNodeIdRef.current = null;
            // 上一轮释放可能丢失；新按下只重建原点，不能沿用旧手势让画布跳位。
            panOriginRef.current = null;
            if (isSelectingRef.current) {
                isSelectingRef.current = false;
                selectionBoxStartRef.current = null;
                selectionBoxEndRef.current = null;
                marqueeLiveIdsRef.current = new Set();
                clearMarqueeLiveNodeSelection();
                setIsSelecting(false);
                setSelectionBox(null);
            }
            cacheCanvasRect();
            beginLiveCanvasPanRef.current({
                clientX: ev.clientX,
                clientY: ev.clientY,
                deltaX,
                deltaY,
            });
        };

        const onWindowMouseDownCapture = (ev: MouseEvent) => {
            if (ev.button === 1) {
                if (toolOwnsPointer(ev)) return;
                startHoldPan(ev, 4);
                return;
            }
            if (toolOwnsPointer(ev) || !inCanvas(ev.target) || typingTarget(ev.target)) return;
            const bindings = getCanvasInteractionBindings();
            if (ev.button === 2 && bindings.rightDrag === 'pan') {
                pendingRightMenu.current = null;
                rightPanArmed.current = true;
                rightArm = { x: ev.clientX, y: ev.clientY };
                cacheCanvasRect();
                pauseZoomSettleForPointerDown();
                return;
            }
            if (ev.button === 0 && spaceDown && bindings.spaceHand === 'pan') {
                startHoldPan(ev, 1);
            }
        };

        const onWindowMouseMoveCapture = (ev: MouseEvent) => {
            const arm = rightArm;
            if (!arm || (ev.buttons & 2) === 0) return;
            const dx = ev.clientX - arm.x;
            const dy = ev.clientY - arm.y;
            if (dx * dx + dy * dy < 16) return;
            rightArm = null;
            rightPanArmed.current = false;
            pendingRightMenu.current = null;
            suppressMenuUntil = performance.now() + 300;
            startHoldPan(ev, 2, dx, dy);
        };

        const onWindowMouseUpCapture = (ev: MouseEvent) => {
            if (ev.button !== 2) return;
            rightPanArmed.current = false;
            const waiting = pendingRightMenu.current;
            pendingRightMenu.current = null;
            if (rightArm && waiting) setContextMenu(waiting);
            if (rightArm) {
                suppressMenuUntil = 0;
                resumeZoomSettleAfterCancelledPan();
            }
            rightArm = null;
        };

        const onContextMenuCapture = (ev: MouseEvent) => {
            if (performance.now() > suppressMenuUntil) return;
            suppressMenuUntil = 0;
            ev.preventDefault();
            ev.stopPropagation();
        };

        const onKeyDown = (ev: KeyboardEvent) => {
            if (ev.code !== 'Space' && ev.key !== ' ') return;
            if (ev.repeat || typingTarget(ev.target) || isFullscreenToolModalOpen()) return;
            if (getCanvasInteractionBindings().spaceHand !== 'pan') return;
            spaceDown = true;
            ev.preventDefault();
            ev.stopPropagation();
        };
        const onKeyUp = (ev: KeyboardEvent) => {
            if (ev.code === 'Space' || ev.key === ' ') spaceDown = false;
        };
        const onBlur = () => {
            if (rightArm) resumeZoomSettleAfterCancelledPan();
            pendingRightMenu.current = null;
            rightPanArmed.current = false;
            spaceDown = false;
            rightArm = null;
            suppressMenuUntil = 0;
        };

        window.addEventListener('mousedown', onWindowMouseDownCapture, true);
        window.addEventListener('mousemove', onWindowMouseMoveCapture, true);
        window.addEventListener('mouseup', onWindowMouseUpCapture, true);
        window.addEventListener('contextmenu', onContextMenuCapture, true);
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('keyup', onKeyUp, true);
        window.addEventListener('blur', onBlur);
        return () => {
            window.removeEventListener('mousedown', onWindowMouseDownCapture, true);
            window.removeEventListener('mousemove', onWindowMouseMoveCapture, true);
            window.removeEventListener('mouseup', onWindowMouseUpCapture, true);
            window.removeEventListener('contextmenu', onContextMenuCapture, true);
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('keyup', onKeyUp, true);
            window.removeEventListener('blur', onBlur);
        };
    }, [cacheCanvasRect, setIsSelecting, setSelectionBox, setContextMenu]);

    // 全屏拆切/切分弹层打开时：清掉待定/进行中的画布平移，避免「拖裁切却拖动画布」
    useEffect(() => {
        const cancelCanvasPanForToolModal = () => {
            if (!isFullscreenToolModalOpen()) return;
            if (
                pendingCanvasPanStartRef.current ||
                isMiddleMousePanningRef.current ||
                isPanningRef.current
            ) {
                handleCanvasMouseUpRef.current(undefined);
            }
        };
        const onToolModalChange = (e: Event) => {
            if (Boolean((e as CustomEvent<boolean>).detail)) cancelCanvasPanForToolModal();
        };
        window.addEventListener('freeSplitModalChange', onToolModalChange);
        window.addEventListener('gridSplitModalChange', onToolModalChange);
        return () => {
            window.removeEventListener('freeSplitModalChange', onToolModalChange);
            window.removeEventListener('gridSplitModalChange', onToolModalChange);
        };
    }, []);

    // ============================================
    // 双击画布创建节点菜单
    // 双击画布创建节点菜单
    // ============================================
    const handleCanvasDoubleClick = useCallback((e: React.MouseEvent) => {
        // 如果正在连接节点，不显示菜单
        if (connectingSource || connectingTarget) {
            return;
        }
        
        // 首先检查事件是否已经被节点处理
        if (
            (e as any).__handledByNode ||
            (e as any).__handledByContent ||
            (e.nativeEvent as MouseEvent & { __handledByContent?: boolean }).__handledByContent
        ) {
            return;
        }
        
        // 检查事件是否已经被阻止（由节点内部处理）
        if (e.defaultPrevented || e.isPropagationStopped()) {
            return;
        }
        
        // 检查是否点击在UI元素上（工具栏、面板等）
        const target = e.target as HTMLElement;
        if (
            isGenPromptPanelDoubleClickTarget(target, e.clientX, e.clientY) ||
            target.closest('.sidebar') ||
            target.closest('.toolbar') ||
            target.closest('.sketch-toolbar') ||
            isNodeShellSideToolHit(target) ||
            target.closest('.panel') ||
            target.closest('button') ||
            target.closest('input') ||
            target.closest('select') ||
            target.closest('textarea') ||
            target.closest('[role="dialog"]') ||
            target.closest('[role="menu"]')
        ) {
            return;
        }

        if (e.currentTarget.id === 'canvas-bg') {
            const target = e.target as HTMLElement;
            
            // 使用 closest 快速检查
            const nodeWrapper = target.closest('.node-wrapper');
            const nodeContent = target.closest('[data-node-id]');
            const nodeElement = target.closest('[data-node-type]');
            
            if (nodeWrapper || nodeContent || nodeElement) {
                // 获取节点ID并调用节点双击处理器
                const nodeId = (nodeWrapper as HTMLElement)?.getAttribute('data-node-id') || 
                              (nodeContent as HTMLElement)?.getAttribute('data-node-id') ||
                              (nodeElement as HTMLElement)?.getAttribute('data-node-id');
                
                if (nodeId) {
                    // 性能优化：使用nodeMapRef替代find
                    const node = nodeMapRef.current.get(nodeId);
                    const st = (node?.settings || {}) as Record<string, unknown>;
                    const isCompactGenWidget =
                        node &&
                        (node.type === 'gen-image' || node.type === 'gen-video') &&
                        st.compactImageWidget !== false;
                    const isPreviewNode = node?.type === 'preview';
                    const isInputImageNode = node?.type === 'input-image';
                    if (
                        isCompactGenWidget &&
                        (target.closest('[data-compact-gen-preview]') ||
                            target.closest('[data-gen-version-gallery]'))
                    ) {
                        return;
                    }

                    if (
                        (isCompactGenWidget || isPreviewNode || isInputImageNode) &&
                        wasCompactLightboxJustHandled()
                    ) {
                        return;
                    }

                    if (isCompactGenWidget && node && handleNodeDoubleClick) {
                        handleNodeDoubleClick({
                            id: node.id,
                            type: node.type,
                            content: node.content,
                            settings: node.settings,
                        });
                        return;
                    }

                    if (isInputImageNode && node.content && handleNodeDoubleClick) {
                        handleNodeDoubleClick({
                            id: node.id,
                            type: node.type,
                            content: node.content,
                            settings: node.settings
                        });
                        return;
                    }

                    if (isPreviewNode && node.content && handleNodeDoubleClick) {
                        handleNodeDoubleClick({
                            id: node.id,
                            type: node.type,
                            content: node.content,
                            settings: node.settings
                        });
                        return;
                    }
                }
                
                return;
            }
            
            // 如果目标就是画布背景本身，检查是否有节点覆盖在这个位置
            if (target === e.currentTarget || target.id === 'canvas-bg') {
                const rect = canvasRef.current?.getBoundingClientRect();
                if (!rect) return;

                const world = canvasClientToWorld(
                    e.clientX,
                    e.clientY,
                    { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                    viewRef.current,
                    canvasRef.current,
                );
                const worldX = world.x;
                const worldY = world.y;
                
                // 检查是否有节点在这个位置
                // 性能优化：遍历nodeMapRef而不是nodesRef
                let nodeAtPosition: CanvasNode | undefined;
                for (const node of nodeMapRef.current.values()) {
                    if (worldX >= node.x && 
                        worldX <= node.x + node.width &&
                        worldY >= node.y && 
                        worldY <= node.y + node.height) {
                        nodeAtPosition = node;
                        break;
                    }
                }
                
                if (nodeAtPosition) {
                    const st = (nodeAtPosition.settings || {}) as Record<string, unknown>;
                    const isCompactGenWidget =
                        (nodeAtPosition.type === 'gen-image' || nodeAtPosition.type === 'gen-video') &&
                        st.compactImageWidget !== false;
                    const isPreviewNode = nodeAtPosition.type === 'preview';
                    const isInputImageNode = nodeAtPosition.type === 'input-image';
                    if (
                        (isCompactGenWidget || isPreviewNode || isInputImageNode) &&
                        wasCompactLightboxJustHandled()
                    ) {
                        return;
                    }
                    if (nodeAtPosition.content && handleNodeDoubleClick) {
                        handleNodeDoubleClick({
                            id: nodeAtPosition.id,
                            type: nodeAtPosition.type,
                            content: nodeAtPosition.content,
                            settings: nodeAtPosition.settings
                        });
                    }
                    return;
                }
            }
            
            const staticHitId = hitTestStaticConnectionAtClient(e.clientX, e.clientY);
            if (staticHitId) {
                e.preventDefault();
                e.stopPropagation();
                getStaticConnectionsHitApi()?.delete(staticHitId);
                return;
            }

            const rect = canvasRef.current?.getBoundingClientRect();
            if (!rect) return;

            const world = canvasClientToWorld(
                e.clientX,
                e.clientY,
                { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                viewRef.current,
                canvasRef.current,
            );
            const worldX = world.x;
            const worldY = world.y;

            setContextMenu({
                visible: true,
                fromBlankRightClick: !!document.querySelector('.wb-dock'),
                x: e.clientX, 
                y: e.clientY, 
                worldX, 
                worldY 
            });
        }
    }, [canvasRef, setContextMenu, nodesRef, connectingSource, connectingTarget, hitTestStaticConnectionAtClient, viewRef]);

    // 移除原生事件监听器，完全依赖 React 事件系统
    // 原生事件监听器可能会干扰 React 事件系统，导致事件无法到达节点内部
    // useEffect(() => {
    //
    const canvasElement = canvasRef.current;
    void canvasElement;
    //     // 暂时移除原生事件监听器
    // }, [canvasRef]);

    // ============================================
    // 画布鼠标移动
    // ============================================
    const handleCanvasMouseMove = useCallback((e: React.MouseEvent) => {
        if (isOverFullscreenToolModal(e.clientX, e.clientY)) return;
        lastInteractionActivityRef.current = performance.now();
        const currentView = viewRef.current;
        const isWireDrag = isCanvasWireDragActive({
            connectingSource: connectingSourceRef.current,
            connectingTarget: connectingTargetRef.current,
            multiConnectingSourceIds: multiConnectingSourceIdsRef.current ?? null,
            multiConnectingTargetIds: multiConnectingTargetIdsRef.current ?? null,
        });
        const moveSession = decideCanvasPointerMoveSession({
            overFullscreenModal: false,
            draggingSelectionBounds: !!isDraggingSelectionBoundsRef?.current,
            isPanning: isPanningRef.current,
            isWireDrag,
            panWindowMoveAttached: panWindowSession.isMoveAttached(),
            pendingPan: !!pendingCanvasPanStartRef.current,
            draggingGroup: !!isDraggingGroupRef?.current,
        });
        if (moveSession.type === 'ignore') return;
        if (moveSession.type === 'pan-live-schedule') {
            applyLivePanFromClientRef.current(e.clientX, e.clientY);
            return;
        }
        if (moveSession.type === 'pan-pending') {
            const p = pendingCanvasPanStartRef.current;
            if (!p) return;
            const dx = e.clientX - p.x;
            const dy = e.clientY - p.y;
            if (shouldBeginCanvasPan(dx, dy)) {
                pendingCanvasPanStartRef.current = null;
                const protectedNodeId = pendingCanvasPanProtectedNodeIdRef.current;
                pendingCanvasPanProtectedNodeIdRef.current = null;
                beginLiveCanvasPanRef.current({
                    clientX: e.clientX,
                    clientY: e.clientY,
                    deltaX: dx,
                    deltaY: dy,
                    protectedNodeId,
                });
            }
            return;
        }

        // 热路径禁止现场测布局：缓存未命中就跳过本帧世界坐标，等 mousedown/resize 补测。
        const rect = getCachedCanvasRect(false);
        if (rect) {
            const world = canvasClientToWorld(
                e.clientX,
                e.clientY,
                { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                currentView,
                canvasRef.current,
            );
            let worldX = world.x;
            let worldY = world.y;
            const connectingSourceNow = connectingSourceRef.current;
            const connectingTargetNow = connectingTargetRef.current;
            const connectingInputTypeNow = connectingInputTypeRef.current;
            const multiConnectingSourceIdsNow = multiConnectingSourceIdsRef.current;
            const multiConnectingTargetIdsNow = multiConnectingTargetIdsRef.current;
            if (isWireDrag && !connectionMenuStickyRef.current) {
                // 画布 onMouseMove 与 window pointermove 会打同一坐标两次
                const moveKey = `${e.clientX}|${e.clientY}`;
                if (lastWireMoveKeyRef.current === moveKey) {
                    return;
                }
                lastWireMoveKeyRef.current = moveKey;
                const hover = applyConnectingWireTargetHover({
                    worldX,
                    worldY,
                    zoom: currentView.zoom,
                    canvasEl: canvasRef.current,
                    nodes: nodesRef.current,
                    connections: connectionsRef.current || [],
                    sourceId: connectingSourceNow ?? null,
                    targetId: connectingTargetNow ?? null,
                    inputType: connectingInputTypeNow ?? null,
                    multiSourceIds: multiConnectingSourceIdsNow,
                    multiTargetIds: multiConnectingTargetIdsNow,
                    lastHoverNodeIdRef: lastConnectHoverNodeIdRef,
                });
                worldX = hover.worldX;
                worldY = hover.worldY;
                mousePosRef.current = { x: worldX, y: worldY };
                duplicateBlockedNodeIdsRef.current = hover.blockedIds;
                scheduleWireHover(worldX, worldY, hover.wireState);
            } else if (!connectionMenuStickyRef.current) {
                mousePosRef.current = { x: worldX, y: worldY };
            }

            // 连接预览：DOM 直驱。菜单固定后不再每帧写 path（线已锚在菜单上）
            if (
                !connectionMenuStickyRef.current &&
                applyConnectingWirePreview({
                    sourceId: connectingSourceNow,
                    targetId: connectingTargetNow,
                    multiSourceIds: multiConnectingSourceIdsNow,
                    multiTargetIds: multiConnectingTargetIdsNow,
                    worldX,
                    worldY,
                    getNode: (id) => nodeMapRef.current.get(id),
                    groups: groupsRef?.current ?? [],
                    nodes: nodesRef.current,
                    connectingLine: connectingLineRef.current,
                    connectingLineReverse: connectingLineReverseRef.current,
                    updateConnectingLineDOM,
                })
            ) {
                lastConnectingClientPosRef.current = { x: e.clientX, y: e.clientY };
            }

            // P0优化: 非连接状态时不更新state，避免每帧re-render
        }

        // 待定平移已在函数顶部 fast-path 处理并 return；画布拖动由 A2 / window mousemove 跟手。

        // P0优化: 框选使用 RAF + 直接 DOM 更新，避免 setState 触发整树重渲染（节点+图片卡顿）
        if (isSelecting || isSelectingRef.current) {
            const mouseEvent = e as unknown as MouseEvent;
            if (
                mouseEvent.buttons !== undefined &&
                (mouseEvent.buttons & 1) === 0 &&
                !isAnyCanvasTouchGestureActive() &&
                !isTouchCompatibilityMouseEvent(mouseEvent)
            ) {
                handleCanvasMouseUpRef.current(undefined);
                return;
            }
            const rect = getCachedCanvasRect();
            const worldEnd = canvasClientToWorld(
                e.clientX,
                e.clientY,
                {
                    left: rect?.left ?? 0,
                    top: rect?.top ?? 0,
                    width: rect?.width,
                    height: rect?.height,
                },
                getSnappedViewForCoords(viewRef.current),
                canvasRef.current,
            );
            selectionBoxEndRef.current = { endX: worldEnd.x, endY: worldEnd.y };

            if (selectionBoxDivRef?.current) {
                // 直接 DOM 更新，不触发 React 重渲染；勿依赖 selectionBox state（闭包可能滞后）
                if (!selectionBoxRafIdRef.current) {
                    selectionBoxRafIdRef.current = requestAnimationFrame(() => {
                        selectionBoxRafIdRef.current = null;
                        const end = selectionBoxEndRef.current;
                        const start = selectionBoxStartRef.current;
                        const el = selectionBoxDivRef?.current;
                        if (!end || !start || !el) return;
                        applySelectionBoxDivStyle(el, start, end);
                        const rect = resolveMarqueeWorldRect({
                            startFromRef: start,
                            endFromRef: end,
                            selectionBox: null,
                        });
                        if (!rect) return;
                        const next = expandShotBreakdownMarqueeSelection(
                            collectMarqueeSelectedNodeIds(
                                nodesRef.current,
                                getNodeIdsInCollapsedStorage(groupsRef?.current),
                                rect,
                                doesVisibleNodeIntersectWorldRect,
                            ),
                            nodesRef.current,
                            groupsRef?.current ?? [],
                            rect,
                        );
                        marqueeLiveIdsRef.current = commitMarqueeLiveSelection(
                            marqueeLiveIdsRef.current,
                            next,
                        );
                    });
                }
            } else if (selectionBox) {
                // 未传入 ref 时的兼容 fallback
                setSelectionBox({ ...selectionBox, endX: worldEnd.x, endY: worldEnd.y });
            } else {
                const start = selectionBoxStartRef.current;
                if (start) {
                    setSelectionBox({
                        startX: start.startX,
                        startY: start.startY,
                        endX: worldEnd.x,
                        endY: worldEnd.y,
                    });
                }
            }
            return;
        }
    
    // P0优化: 节点拖动 - 使用缓存的DOM引用，立即更新
    const currentDragNodeId = dragNodeIdRef.current || dragNodeId;
    if (currentDragNodeId) {
        const dragged = nodeMapRef.current.get(currentDragNodeId);
        const origin = dragged && readSplitLayerOrigin(dragged);
        const fusionCandidate = !origin && selectedNodeIdsRef.current.size <= 1 && isFusionDropCandidate(dragged) && Boolean(fusionDropContent(dragged));
        if (origin || fusionCandidate || splitBoardAttachHighlight.current) {
            const owner = origin && nodeMapRef.current.get(origin.boardId), rect = getCachedCanvasRect(false);
            const point = rect && canvasClientToWorld(e.clientX, e.clientY, rect, viewRef.current, canvasRef.current);
            // 多图融合画板：拖着图片节点经过时高亮，松手吸入（与图层拆分板“拖回”同一套手感）
            const fusionOwner = fusionCandidate && point ? findFusionBoardAt(nodesRef.current, point, currentDragNodeId) : undefined;
            const target = fusionOwner
                ? queryNodeElementById(fusionOwner.id)?.querySelector<HTMLElement>('[data-image-fusion-board]') ?? null
                : owner && point && selectedNodeIdsRef.current.size <= 1 && pointInsideSplitBoard(point, owner)
                ? queryNodeElementById(owner.id)?.querySelector<HTMLElement>('[data-layer-split-board]') ?? null : null;
            if (target !== splitBoardAttachHighlight.current) {
                splitBoardAttachHighlight.current?.classList.remove('split-board-attach-target');
                target?.classList.add('split-board-attach-target');
                splitBoardAttachHighlight.current = target;
            }
        }
        // 移出画布/侧栏后松开左键时，canvas 可能收不到 mouseup；用 buttons 兜底结束拖拽。
        // 触屏兼容 mouse 事件 buttons 常为 0，不能当松手；跟手改由 window pointermove 驱动。
        type MouseEventWithSourceCapabilities = MouseEvent & {
            sourceCapabilities?: { firesTouchEvents?: boolean } | null;
        };
        const mouseEvent = e as unknown as MouseEventWithSourceCapabilities;
        const native = (e as unknown as { nativeEvent?: MouseEventWithSourceCapabilities }).nativeEvent;
        if (
            shouldEndNodeDragFromReleasedButtons(
                {
                    buttons: mouseEvent.buttons,
                    sourceCapabilities: native?.sourceCapabilities ?? mouseEvent.sourceCapabilities,
                },
                touchGestureActiveRef.current || isAnyCanvasTouchGestureActive(),
            )
        ) {
            handleCanvasMouseUpRef.current(e);
            return;
        }
        if (mouseEvent.buttons !== undefined && (mouseEvent.buttons & 1) === 0) {
            return;
        }
        const currentZoom = viewRef.current.zoom;
        const currentSelectedNodeIds = selectedNodeIdsRef.current;
        const dragVisibilityNodeIds = nodeDragVisibilityIds(
            currentSelectedNodeIds,
            currentDragNodeId,
        );
        const connectionsForDragVisibility = pickConnectionsPreferNonEmpty(
            visibleConnectionsRef.current,
            connectionsRef.current,
        );
        // 【起手优化】连线显隐标记只影响 CSS（拖动中隐藏非关联线），与几何无关：
        // 推迟到下一帧执行，避免拖动首帧在 mousemove 里对全部连线做 querySelector+dataset 标记。
        // 仅当「拖动集合 key」变化时才重新调度；rAF 回调读 refs 取最新集合（key 相同则内部直接 no-op）。
        const dragMarkKey = dragMarkKeyFromIds(dragVisibilityNodeIds);
        if (dragMarkKeyRef.current !== dragMarkKey) {
            dragMarkKeyRef.current = dragMarkKey;
            dragMarkIdsRef.current = dragVisibilityNodeIds;
            dragMarkConnsRef.current = connectionsForDragVisibility ?? null;
            if (!dragMarkRafPendingRef.current) {
                dragMarkRafPendingRef.current = true;
                requestAnimationFrame(() => {
                    dragMarkRafPendingRef.current = false;
                    markDragRelatedConnectionGroups(
                        dragMarkIdsRef.current ?? [],
                        dragMarkConnsRef.current ?? [],
                        svgContainerRef.current,
                    );
                });
            }
        }
        
        const nowView = viewRef.current;
        const dragStartView = dragStartPos.current.view;
        const zoomRect = currentZoom !== dragStartView.zoom ? getCachedCanvasRect(false) : null;
        const screenDelta = viewCompensatedScreenDelta(
            e.clientX,
            e.clientY,
            dragStartPos.current,
            dragStartView,
            nowView,
        );
        const worldDelta = zoomRect
            ? zoomedNodeDragWorldDelta(dragStartPos.current, e, dragStartView, nowView, zoomRect, canvasRef.current)
            : canvasScreenDeltaToWorld(screenDelta.x, screenDelta.y, currentZoom, canvasRef.current);
        const deltaX = worldDelta.dx;
        const deltaY = worldDelta.dy;
        
        // 多节点拖动
        if (currentSelectedNodeIds && currentSelectedNodeIds.size > 1 && currentSelectedNodeIds.has(currentDragNodeId)) {
            const dragState = multiNodeDragStartPos.current as any;
            if (!dragState) {
                multiNodeElementsRef.current.clear();
                const nodePositions = collectMultiNodeDragStartPositions({
                    ids: currentSelectedNodeIds,
                    getNode: (id) =>
                        nodeMapRef.current.get(id) ??
                        nodesRef.current.find((n) => n.id === id),
                    getLive: getCanvasNodeDragLivePosition,
                    readDom: (id, fallback) => readNodeWorldPositionFromDom(id, fallback),
                });
                currentSelectedNodeIds.forEach((nodeId) => {
                    const el = document.querySelector(`[data-node-id="${nodeId}"]`) as HTMLElement;
                    if (el) multiNodeElementsRef.current.set(nodeId, el);
                });

                const skipWillChange = shouldSkipMultiNodeWillChange(multiNodeElementsRef.current.size);
                applyMultiNodeDragWillChange(multiNodeElementsRef.current.values(), skipWillChange);

                // 必须用 mousedown 时的 dragStartPos，不能用首帧 mousemove 的 clientXY。
                const frozenWorldPerScreen = measureFreshCanvasWorldPerScreen(
                    currentZoom,
                    canvasRef.current,
                );
                (multiNodeDragStartPos as any).current = {
                    nodes: nodePositions,
                    skipWillChange,
                    worldPerScreenX: frozenWorldPerScreen.dx,
                    worldPerScreenY: frozenWorldPerScreen.dy,
                    // 不再在dragState中存储elements，使用multiNodeElementsRef
                };
                nodePositions.forEach((pos, nodeId) => {
                    setCanvasNodeDragLivePosition(nodeId, pos.x, pos.y);
                    updateNodePositionCache(nodeId, pos.x, pos.y);
                });
                multiNodeChromeRef.current = captureBoxSelectDragChrome();
                // 起手用全量连线分类，避免稀疏挂载未进 visible 的触达线整段拖动脱节
                const connsForMultiDrag = pickConnectionsPreferNonEmpty(
                    connectionsRef.current,
                    visibleConnectionsRef.current,
                );
                if (connsForMultiDrag?.length) {
                    beginGroupEdgeDrag(
                        currentSelectedNodeIds,
                        connsForMultiDrag,
                        svgContainerRef.current,
                        collectionEndpointsRef?.current,
                        intraGroupConnectionIdsRef?.current,
                        { zoom: viewRef.current.zoom, startPositions: nodePositions },
                    );
                }
                setActiveNodeDragIds(currentSelectedNodeIds);
            }
            
            const state = (multiNodeDragStartPos as any).current;
            // 只有缩放未变时才能沿用起拖时冻结的屏幕比例。
            const multiWorldDelta = zoomRect ? { x: deltaX, y: deltaY } : resolveMultiNodeWorldDelta({
                frozenWorldPerScreenX: state.worldPerScreenX,
                frozenWorldPerScreenY: state.worldPerScreenY,
                screenDelta,
                fallbackWorld: () => ({ x: deltaX, y: deltaY }),
            });
            const totalDeltaX = multiWorldDelta.x;
            const totalDeltaY = multiWorldDelta.y;
            
            if (!pendingNodeUpdateRef.current) {
                pendingNodeUpdateRef.current = new Map();
            }
            
            let nextPending = mapPositionsByDelta(state.nodes, totalDeltaX, totalDeltaY);
            let guides: AlignmentGuide[] = [];
            if (snapToGrid && nextPending.size > 0) {
                const draggedIds = new Set(nextPending.keys());
                const otherIds = new Set(nodeMapRef.current.keys());
                draggedIds.forEach(id => otherIds.delete(id));
                const result = snapMultiNode(
                    nextPending,
                    nodeMapRef.current,
                    otherIds,
                    viewRef.current,
                    canvasGridSpacing,
                    {
                        snapToNodes: true,
                        snapToCells: true,
                        cellSize: CANVAS_SNAP_GRID_SIZE,
                    },
                );
                nextPending = result.positions;
                guides = result.guides;
            }
            pendingGuidesRef.current = guides;
            nextPending.forEach((pos, nodeId) => pendingNodeUpdateRef.current!.set(nodeId, pos));
            nextPending.forEach((pos, nodeId) => {
                setCanvasNodeDragLivePosition(nodeId, pos.x, pos.y);
            });
            const { x: chromeDeltaX, y: chromeDeltaY } = chromeDeltaFromSnappedPositions(
                state.nodes,
                nextPending,
                totalDeltaX,
                totalDeltaY,
            );
            // 【跟手优化】多节点拖拽时也立即更新 DOM 位置，消除一帧延迟
            // 注意：willChange 已在拖动开始时一次性设过（按节点数阈值控制），此处不重设
            const pending = pendingNodeUpdateRef.current;
            if (pending) {
                writeMultiNodeDragLiveDom({
                    pending,
                    elements: multiNodeElementsRef.current,
                    skipWillChange: Boolean(
                        (multiNodeDragStartPos.current as { skipWillChange?: boolean } | null)
                            ?.skipWillChange,
                    ),
                    queryElement: queryNodeElementById,
                });
                pending.forEach((pos, nodeId) => updateNodePositionCache(nodeId, pos.x, pos.y));
                const connsForMultiDrag = pickConnectionsPreferNonEmpty(
                    visibleConnectionsRef.current,
                    connectionsRef.current,
                );
                if (connsForMultiDrag?.length && svgContainerRef.current) {
                    const svgEl = svgContainerRef.current;
                    const collections = collectionEndpointsRef?.current;
                    const dx = chromeDeltaX;
                    const dy = chromeDeltaY;
                    scheduleNodeDragEdgeUpdate(() => {
                        updateEdgesForGroupDrag(
                            connsForMultiDrag,
                            viewRef.current,
                            svgEl,
                            { x: dx, y: dy },
                            collections,
                        );
                    }, 0);
                }
            }
            if (multiNodeChromeRef.current) {
                applyBoxSelectDragChromeOffset(multiNodeChromeRef.current, chromeDeltaX, chromeDeltaY);
            }
            if (nodeDragRafIdRef.current === null) {
                nodeDragRafIdRef.current = requestAnimationFrame(() => {
                    nodeDragRafIdRef.current = null;
                    const guides = pendingGuidesRef.current ?? [];
                    // 【起手优化】仅当 guides 状态变化（空↔非空或内容变化）才通知：
                    // setAlignmentGuides 每帧传新数组引用会触发 App 整树重渲染，
                    // 空文字节点（无 snap 引导线）拖动时正是「每帧空数组 → 每帧重渲染 → 掉帧」主因。
                    if (!sameAlignmentGuides(pendingGuidesSentRef.current, guides)) {
                        pendingGuidesSentRef.current = guides;
                        onAlignmentGuidesChange?.(guides);
                    }
                });
            }
            
            // 多节点拖动：拖动中仅 DOM 直驱，mouseup 再提交 state（避免生成中节点每帧重渲染）
        } else {
            // 单节点拖动 - 使用缓存的元素引用
            if (!isCurrentNodeElement(dragElementRef.current, currentDragNodeId)) {
                dragElementRef.current = queryNodeElementById(currentDragNodeId);
                // 节点在拖拽首帧被轻壳/完整壳切换重挂时，新 DOM 也要立即获得命中保护。
                dragElementRef.current?.classList.add('node-dragging-self');
            }
            
            if (!pendingNodeUpdateRef.current) {
                pendingNodeUpdateRef.current = new Map();
            }
            // 开启「跟随」时：单节点拖拽联动带动下游节点一起平移
            const shouldFollowDownstream = followDownstreamOnDrag && (!currentSelectedNodeIds || currentSelectedNodeIds.size <= 1);
            if (shouldFollowDownstream) {
                if (!downstreamFollowStateRef.current || downstreamFollowStateRef.current.rootId !== currentDragNodeId) {
                    const downstreamIds = getDownstreamNodeIds(currentDragNodeId);
                    const allIds = [currentDragNodeId, ...downstreamIds];
                    const nodeStartPositions = new Map<string, { x: number; y: number }>();
                    const nodeElements = new Map<string, HTMLElement>();
                    allIds.forEach((id) => {
                        const n = nodeMapRef.current.get(id);
                        if (!n) return;
                        nodeStartPositions.set(id, { x: n.x, y: n.y });
                        const el = document.querySelector(`[data-node-id="${id}"]`) as HTMLElement;
                        if (el) nodeElements.set(id, el);
                    });
                    // 跟随下游一次性设 willChange（节点数 ≤30 才打，避免合成层爆炸）
                    if (shouldSetDownstreamFollowWillChange(nodeElements.size)) {
                        nodeElements.forEach((el) => {
                            el.style.willChange = 'transform';
                        });
                    }
                    downstreamFollowStateRef.current = {
                        rootId: currentDragNodeId,
                        nodeStartPositions,
                        nodeElements,
                    };
                    setActiveNodeDragIds(allIds);
                }
            } else {
                downstreamFollowStateRef.current = null;
            }

            const followState = downstreamFollowStateRef.current;

            let newX = nodeStartPos.current.x + deltaX;
            let newY = nodeStartPos.current.y + deltaY;
            let guides: AlignmentGuide[] = [];
            if (snapToGrid) {
                const node = nodeMapRef.current.get(currentDragNodeId);
                if (node) {
                    const otherNodes = Array.from(nodeMapRef.current.values()).filter(n => n.id !== currentDragNodeId);
                    const result = snapSingleNode(
                        newX,
                        newY,
                        node.width,
                        node.height,
                        otherNodes,
                        viewRef.current,
                        canvasGridSpacing,
                        {
                            snapToNodes: true,
                            snapToCells: true,
                            cellSize: CANVAS_SNAP_GRID_SIZE,
                        },
                    );
                    newX = result.x;
                    newY = result.y;
                    guides = result.guides;
                }
            }
            pendingGuidesRef.current = guides;

            // 单节点/下游跟随：先写节点 DOM 跟手，再处理连线。
            // beginGroupEdgeDrag 要对全量连线分类 + 写 path；放在越过阈值后的首帧 mousemove
            // 会把起手拖到 ~50ms。会话未建立时推迟到下一帧，已建立则仍走 schedule 跟手。
            const connsForSingleDrag = pickConnectionsPreferNonEmpty(
                connectionsRef.current,
                visibleConnectionsRef.current,
            );
            const svgForSingleDrag = svgContainerRef.current;

            if (followState && followState.nodeStartPositions.size > 1) {
                const followPending = followPositionsWithSnapOffset({
                    startPositions: followState.nodeStartPositions,
                    rootId: currentDragNodeId,
                    fallbackRoot: nodeStartPos.current,
                    deltaX,
                    deltaY,
                    snappedRoot: { x: newX, y: newY },
                });
                pendingNodeUpdateRef.current.clear();
                followPending.forEach((pos, nodeId) => {
                    pendingNodeUpdateRef.current!.set(nodeId, pos);
                    setCanvasNodeDragLivePosition(nodeId, pos.x, pos.y);
                    const el = followState.nodeElements.get(nodeId);
                    if (el) {
                        applyNodeDragLiveDom(el, pos.x, pos.y);
                    }
                });
            } else {
                pendingNodeUpdateRef.current.set(currentDragNodeId, { x: newX, y: newY });
                setCanvasNodeDragLivePosition(currentDragNodeId, newX, newY);
                // 【跟手优化】单节点拖拽时立即更新 DOM 位置，消除 rAF 一帧延迟带来的粘手感（新建/新拖入节点尤其明显）
                if (dragElementRef.current) {
                    const el = dragElementRef.current;
                    // 单节点：每次都设 willChange 风险可控（仅 1 个元素），保持原行为以保证首帧合成
                    el.style.willChange = 'transform';
                    applyNodeDragLiveDom(el, newX, newY);
                }
            }
            const unsnappedX = nodeStartPos.current.x + deltaX;
            const unsnappedY = nodeStartPos.current.y + deltaY;
            const worldPerScreen = canvasScreenDeltaToWorld(1, 1, currentZoom, canvasRef.current);
            syncNodeDragLift(
                dragElementRef.current,
                e.clientX,
                e.clientY,
                worldPerScreen.dx ? (newX - unsnappedX) / worldPerScreen.dx : 0,
                worldPerScreen.dy ? (newY - unsnappedY) / worldPerScreen.dy : 0,
            );
            const pending = pendingNodeUpdateRef.current;
            if (pending && pending.size > 0) {
                pending.forEach((pos, nodeId) => updateNodePositionCache(nodeId, pos.x, pos.y));
                if (connsForSingleDrag?.length && (svgForSingleDrag || !isGroupEdgeDragActive())) {
                    const rootStart =
                        followState?.nodeStartPositions.get(currentDragNodeId) ??
                        nodeStartPos.current;
                    const edgeDx = newX - rootStart.x;
                    const edgeDy = newY - rootStart.y;
                    const collections = collectionEndpointsRef?.current;
                    const intra = intraGroupConnectionIdsRef?.current;
                    if (!isGroupEdgeDragActive()) {
                        const dragIds =
                            followState && followState.nodeStartPositions.size > 1
                                ? Array.from(followState.nodeStartPositions.keys())
                                : [currentDragNodeId];
                        const startPositions = new Map<string, { x: number; y: number }>();
                        if (followState && followState.nodeStartPositions.size > 1) {
                            followState.nodeStartPositions.forEach((pos, id) => {
                                startPositions.set(id, pos);
                            });
                        } else {
                            startPositions.set(currentDragNodeId, {
                                x: nodeStartPos.current.x,
                                y: nodeStartPos.current.y,
                            });
                        }
                        requestAnimationFrame(() => {
                            if (!dragNodeIdRef.current || isGroupEdgeDragActive()) return;
                            // 低缩放空闲时视口里没有 SVG 线，<svg> 要等 React 提交 dragNodeId 才挂出来；
                            // 必须读最新 ref，捕获 mousemove 时的旧引用会让会话绑在已卸载节点上，线冻在原位。
                            const svgNow = svgContainerRef.current;
                            if (!svgNow?.isConnected) return;
                            const connsNow = pickConnectionsPreferNonEmpty(
                                connectionsRef.current,
                                visibleConnectionsRef.current,
                            ) ?? connsForSingleDrag;
                            const live = pendingNodeUpdateRef.current?.get(currentDragNodeId);
                            const liveDelta = live
                                ? { x: live.x - rootStart.x, y: live.y - rootStart.y }
                                : { x: edgeDx, y: edgeDy };
                            beginGroupEdgeDrag(
                                dragIds,
                                connsNow,
                                svgNow,
                                collectionEndpointsRef?.current ?? collections,
                                intraGroupConnectionIdsRef?.current ?? intra,
                                { zoom: currentZoom, startPositions },
                            );
                            updateEdgesForGroupDrag(
                                connsNow,
                                viewRef.current,
                                svgNow,
                                liveDelta,
                                collectionEndpointsRef?.current ?? collections,
                            );
                        });
                    } else if (svgForSingleDrag) {
                        scheduleNodeDragEdgeUpdate(() => {
                            updateEdgesForGroupDrag(
                                connsForSingleDrag,
                                viewRef.current,
                                svgForSingleDrag,
                                { x: edgeDx, y: edgeDy },
                                collections,
                            );
                        }, 0);
                    }
                } else if (svgForSingleDrag) {
                    const nodeIds = Array.from(pending.keys());
                    const collections = collectionEndpointsRef?.current;
                    const intra = intraGroupConnectionIdsRef?.current;
                    // 【起手优化】不再每帧 filter 全部连接算 edgeCount（schedule 已忽略该参数）；
                    // 空节点（无连接）每帧零遍历。
                    scheduleNodeDragEdgeUpdate(() => {
                        updateEdgesForNodes(
                            nodeIds,
                            connsForSingleDrag ?? [],
                            viewRef.current,
                            svgForSingleDrag,
                            collections,
                            undefined,
                            undefined,
                            intra,
                        );
                    }, 0);
                }
            }
            if (nodeDragRafIdRef.current === null) {
                nodeDragRafIdRef.current = requestAnimationFrame(() => {
                    nodeDragRafIdRef.current = null;
                    const guides = pendingGuidesRef.current ?? [];
                    // 【起手优化】仅当 guides 状态变化（空↔非空或内容变化）才通知：
                    // setAlignmentGuides 每帧传新数组引用会触发 App 整树重渲染，
                    // 空文字节点（无 snap 引导线）拖动时正是「每帧空数组 → 每帧重渲染 → 掉帧」主因。
                    if (!sameAlignmentGuides(pendingGuidesSentRef.current, guides)) {
                        pendingGuidesSentRef.current = guides;
                        onAlignmentGuidesChange?.(guides);
                    }
                });
            }
            
            // 不在拖动过程中定期 setNodes。
            // 拖动期 DOM 已直驱、nodeSizeCache 也已更新；如果每 100ms 把坐标提交到 React state，
            // 会让被拖动的一大组 gen/input 节点重新 render，火焰图中表现为拖动过程一顿一顿。
            // 最终位置在 mouseup 统一提交即可。
        }
    }
    
    // 处理节点调整大小 - 8方向缩放，使用viewRef避免依赖view
    if (resizingNodeId && resizeDirection) {
        // 性能优化：使用缓存的rect
        const rect = getCachedCanvasRect();
        if (rect) {
            const cv = viewRef.current;
            const worldX = (e.clientX - rect.left - cv.x) / cv.zoom;
            const worldY = (e.clientY - rect.top - cv.y) / cv.zoom;
            
            // 直接更新DOM尺寸，mouseup时再commit到state
            // 【P2】优先用缓存的 resize 元素；若丢失（如移出视口重挂载）再查一次并回填缓存
            let el = resizeElementRef.current;
            if (!el || el.getAttribute('data-node-id') !== resizingNodeId) {
                el = queryNodeElementById(resizingNodeId);
                resizeElementRef.current = el;
            }
            // 性能优化：使用nodeMapRef替代find
            const node = nodeMapRef.current.get(resizingNodeId);
            if (el && node) {
                if (!resizeStartStateRef.current) {
                    resizeStartStateRef.current = captureNodeResizeGrabState(
                        resizeDirection,
                        readNodeResizeDomBox(el, node),
                        worldX,
                        worldY,
                    );
                    lastResizeDirectionRef.current = {
                        horizontal: resizeDirection.horizontal,
                        vertical: resizeDirection.vertical,
                    };
                }

                const frame = planNodeResizeLiveFrame({
                    resizeDirection,
                    grabState: resizeStartStateRef.current,
                    worldX,
                    worldY,
                    node,
                });

                applyNodeResizeLiveDom(el, frame);
                updateNodePositionCache(resizingNodeId, frame.newX, frame.newY);
                updateNodeSizeCache(resizingNodeId, frame.newWidth, frame.newHeight);
                setCanvasNodeSizeLive(resizingNodeId, frame.newWidth, frame.newHeight);
                setCanvasNodeDragLivePosition(resizingNodeId, frame.newX, frame.newY);
                lastResizeCommitRef.current = {
                    x: frame.newX,
                    y: frame.newY,
                    width: frame.newWidth,
                    height: frame.newHeight,
                };
                throttledUpdateEdges(resizingNodeId, { x: frame.newX, y: frame.newY });
            }
        }
    }
    }, [dragNodeId, isSelecting, resizingNodeId, resizeDirection, selectionBox, selectionBoxDivRef, canvasRef, mousePosRef, isSelectingRef, selectedNodeIdsRef, nodesRef, multiNodeDragStartPos, connectingSource, connectingTarget, connectingInputType, multiConnectingSourceIds, multiConnectingTargetIds, updateConnectingLineDOM, connectionsRef, visibleConnectionsRef, svgContainerRef, getCachedCanvasRect, setIsPanning, freezeAllVideos, collectionEndpointsRef, canvasContentRef, snapToGrid, canvasGridSpacing, followDownstreamOnDrag, getDownstreamNodeIds, onAlignmentGuidesChange, runPanNodeViewportFade, setCanvasPanningClass, clearCanvasNodeSelection, isDraggingSelectionBoundsRef]);
    
    // 节点缩放会话：与拖动一样挡住 API 回写/轮询/流式逐帧写入，松手后分帧冲刷。
    // 表格单元格是长文本 textarea，宽度每帧变化会整表重排，缩放中先冻结表格宽度。
    // 命中改由拖动挡板承接（它在 #canvas-bg 内，move/up 仍冒泡到画布处理器），
    // 不再靠根容器 .interacting 把全部节点后代设成 pointer-events:none。
    useEffect(() => {
        if (!resizingNodeId) return;
        cacheCanvasRect();
        beginCanvasInteracting({ skipBodyClass: true, skipNotify: true });
        setCanvasNodeResizeActive(true);
        const nodeEl = queryNodeElementById(resizingNodeId);
        const frozenTables: HTMLElement[] = [];
        nodeEl
            ?.querySelectorAll<HTMLElement>('[data-table-editor-scroll] table')
            .forEach((table) => {
                table.style.width = `${table.offsetWidth}px`;
                frozenTables.push(table);
            });
        const shield = document.getElementById('canvas-node-drag-hit-shield');
        const handle = nodeEl?.querySelector<HTMLElement>('.resize-handle:hover');
        if (shield) {
            if (handle) shield.style.setProperty('cursor', getComputedStyle(handle).cursor, 'important');
            shield.classList.add('canvas-node-drag-hit-shield--active');
        }
        return () => {
            frozenTables.forEach((table) => {
                table.style.width = '';
            });
            if (shield) {
                shield.style.removeProperty('cursor');
                if (getActiveNodeDragIds().size === 0) {
                    shield.classList.remove('canvas-node-drag-hit-shield--active');
                }
            }
            setCanvasNodeResizeActive(false);
            endCanvasInteracting();
        };
    }, [resizingNodeId, cacheCanvasRect]);

    // 清理RAF和定时器
    useEffect(() => {
        return () => {
            if (nodeRafIdRef.current) cancelAnimationFrame(nodeRafIdRef.current);
            if (nodeDragRafIdRef.current) cancelAnimationFrame(nodeDragRafIdRef.current);
            if (edgeDragRafIdRef.current) cancelAnimationFrame(edgeDragRafIdRef.current);
            pendingEdgeDragUpdateFnRef.current = null;
            if (pendingBlankDeselectRafRef.current != null) {
                cancelAnimationFrame(pendingBlankDeselectRafRef.current);
                pendingBlankDeselectRafRef.current = null;
            }
            pendingBlankDeselectRef.current = null;
            cancelPanStartChrome();
            detachPanWindowMove();
            setPanLiteChrome(false);
            panOriginRef.current = null;
            
            if (commitPositionTimerRef.current) {
                clearTimeout(commitPositionTimerRef.current);
                commitPositionTimerRef.current = null;
            }
            clearCanvasNodeDragLivePositions();
        };
    }, []);

    // 在画布外松开鼠标时清除「待定平移」，避免 pending 残留。
    // WebView2/触控板有时只送 pointerup/pointercancel 而不送 mouseup；若不覆盖，
    // 双 rAF 孤儿检查会把一次普通空白点击误报成 pointerup-orphan-gesture，
    // forceEnd 随即冲刷 API deferred 队列，和下一次拖动争抢主线程。
    useEffect(() => {
        return bindWindowCaptureReleases(() => {
            if (!shouldCancelPendingPanOnRelease(!!pendingCanvasPanStartRef.current, isPanningRef.current)) return;
            pendingCanvasPanStartRef.current = null;
            pendingCanvasPanProtectedNodeIdRef.current = null;
            panOriginRef.current = null;
            setPanLiteChrome(false);
            detachPanWindowMove();
            // 按下时暂停的缩放 settle：未进入平移则补一次低优先级对齐
            resumeZoomSettleAfterCancelledPan();
            // 确保空白取消选中已落地（若 rAF 尚未跑完则立刻 flush）
            flushPendingBlankDeselect();
        }, window);
    }, [flushPendingBlankDeselect]);

    // ============================================
    // Resize 提交：从 lastResizeCommitRef（每帧权威值）或 DOM 读最终尺寸写回 state
    // ============================================
    const commitResizeToState = useCallback(() => {
        const nodeId = resizingNodeIdRef.current;
        if (!nodeId) return;
        if (committedForResizeRef.current) return;
        committedForResizeRef.current = true;
        const el = document.querySelector(`[data-node-id="${nodeId}"]`) as HTMLElement;
        const fallback = lastResizeCommitRef.current;
        let width: number;
        let height: number;
        let x: number | undefined;
        let y: number | undefined;
        // 【resize 撕裂修复】优先 lastResizeCommitRef：resize 中 React 重渲染（API 回填等）
        // 可能用旧 node.x/y 覆盖 el.style.transform，DOM 解析会拿到旧坐标提交。
        // lastResizeCommitRef 逐帧记录最新值，与拖动 live 同源，优先用它保证不提交旧坐标。
        if (fallback) {
            width = fallback.width;
            height = fallback.height;
            x = fallback.x;
            y = fallback.y;
        } else if (el) {
            width = parseInt(el.style.width) || 250;
            height = parseInt(el.style.height) || 250;
            const match = el.style.transform?.match(/translate3d\(([^,]+)px,\s*([^,]+)px/);
            x = match ? parseFloat(match[1]) : undefined;
            y = match ? parseFloat(match[2]) : undefined;
        } else {
            width = 250;
            height = 250;
        }
        if (el || fallback) {
            setNodes(prev => prev.map(node => {
                if (node.id !== nodeId) return node;
                return {
                    ...node,
                    ...(x !== undefined && { x }),
                    ...(y !== undefined && { y }),
                    width,
                    height,
                    settings: {
                        ...node.settings,
                        hasCustomSize: true,
                        ...(node.type === 'text-node' && node.settings?.textNodeAutoHeight === true
                            ? { textNodeAutoHeight: false } : {}),
                        savedNodeWidth: width,
                        savedNodeHeight: height
                    }
                };
            }));
            settleCanvasNodeSizeLive([nodeId]);
        }
        setResizingNodeId(null);
        setResizeDirection(null);
        resizeStartStateRef.current = null;
        lastResizeDirectionRef.current = null;
        lastResizeCommitRef.current = null;
        committedForResizeRef.current = false;
    }, [setNodes, setResizingNodeId, setResizeDirection]);

    // 正在 resize 时在 window 上监听释放，保证在画布外松开也能提交尺寸。
    // WebView2 可能只送 pointerup；commitResizeToState 有 committed 锁，重复释放是空操作。
    useEffect(() => {
        if (!resizingNodeId) return;
        return bindWindowCaptureReleases(() => {
            commitResizeToState();
        }, window);
    }, [resizingNodeId, commitResizeToState]);

    // ============================================
    // 画布鼠标释放
    // ============================================
    const handleCanvasMouseUp = useCallback((e?: React.MouseEvent) => {
        splitBoardAttachHighlight.current?.classList.remove('split-board-attach-target');
        splitBoardAttachHighlight.current = null;
        if (nodeDragReleaseInProgressRef.current) return;
        const hasActiveNodeDrag = isCanvasNodeDragActiveOnRelease({
            dragNodeIdRef: dragNodeIdRef.current,
            dragNodeId,
            pendingUpdateCount: pendingNodeUpdateRef.current?.size ?? 0,
        });
        if (hasActiveNodeDrag) {
            nodeDragReleaseInProgressRef.current = true;
            armNodeDragReleaseStaleGuard();
        }
        const wasPanning = isPanningRef.current;
        if (wasPanning && e && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
            applyLivePanFromClientRef.current(e.clientX, e.clientY);
        }
        // 记录本次实际移动的节点；松手时只恢复这些节点关联的贝塞尔路径，
        // 避免大图项目松手后对全部已挂载连线同步重算。
        const releasedDragNodeIds = pendingNodeUpdateRef.current
            ? new Set(pendingNodeUpdateRef.current.keys())
            : null;
        // 非平移路径释放手动冻结；连线动画预设延后到坐标/连线 DOM 收尾后再恢复，
        // 避免与 flushSync 坐标提交、松手整树重绘抢同一帧。
        if (!wasPanning) {
            unfreezeVideos?.();
        }
        
        // interacting / node-dragging 类延后到坐标提交并绘制后再移除（见函数末尾），
        // 避免松手瞬间 React 仍用旧 node.x/y 渲染、edge-bg 立刻露出，与已更新的连线 DOM 不同步而闪一下。

        // 不再清除 canvasRect 缓存：节点拖动不改变画布尺寸，清缓存会让下一手势 mousedown
        // 无条件 gBCR（layout 未清时强制整树 layout → 起手粘手）。缓存由 resize/ResizeObserver 观察器维护。

        // 分组投放坐标必须在 settle class / flushSync 之前用缓存换算。
        // 火焰图：pointerup → beginCanvasReleaseSettle 把 3000+ 元素标脏，再 getBoundingClientRect
        // 就会 18ms 强制重排，表现为「拖完画布再拖节点」松手掉帧。
        const dropOntoGroupWorld = (() => {
            const dropProbe = {
                hasDropHandler: !!onDropNodeOntoGroup,
                dragNodeId: dragNodeIdRef.current || dragNodeId,
                hasPointer: !!e,
                isDraggingGroup: !!isDraggingGroupRef?.current,
                connectingSource,
                connectingTarget,
            };
            if (!shouldComputeGroupDropOnNodeRelease(dropProbe) || !e) return null;
            const rect = getCachedCanvasRect(false);
            if (!rect) return null;
            const world = canvasClientToWorld(
                e.clientX,
                e.clientY,
                { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                viewRef.current,
                canvasRef.current,
            );
            return {
                worldX: world.x,
                worldY: world.y,
                nodeIds: nodeIdsForGroupDrop(dropProbe.dragNodeId, selectedNodeIdsRef.current),
            };
        })();
        
        // 节点拖动期的连线 RAF 不应在松手后补写旧路径；最终位置会在下面同步刷新。
        if (edgeDragRafIdRef.current !== null) {
            cancelAnimationFrame(edgeDragRafIdRef.current);
            edgeDragRafIdRef.current = null;
        }
        pendingEdgeDragUpdateFnRef.current = null;
        pendingEdgeDragNodeIdsRef.current.clear();

        // 清除待定画布平移（空白点击未超过阈值、或手势在画布外结束）
        const cancelledPendingPan = shouldCancelPendingPanOnRelease(
            !!pendingCanvasPanStartRef.current,
            wasPanning,
        );
        pendingCanvasPanStartRef.current = null;
        pendingCanvasPanProtectedNodeIdRef.current = null;
        if (cancelledPendingPan) {
            panOriginRef.current = null;
            setPanLiteChrome(false);
            detachPanWindowMove();
            resumeZoomSettleAfterCancelledPan();
            flushPendingBlankDeselect();
        }
        
        if (handleConnectionMouseUp(e, hasActiveNodeDrag)) {
            nodeDragReleaseInProgressRef.current = false;
            return;
        }

        // P0优化: 提交view到React state（仅在拖动结束时）
        // 【修复】确保最终提交前取消所有pending的RAF，避免回弹
        let shouldResetPanning = false;
        if (isPanningRef.current) {
            shouldResetPanning = true;
            flushPendingPanMoveFrame();
            panMouseUpFiredRef.current = true;
            detachPanWindowMove();
            cancelPanStartChrome();
            // 确保 DOM 已更新到最终位置
            // 注意：之前这里对 v.x/v.y 做 Math.round，会导致 DOM 在一次提交前“先跳到取整值”，
            // 紧接着 React 用未取整的 viewRef 重新渲染，从而出现你说的“松开瞬间回弹/跳动”。
            applyViewportTransform(viewRef.current, canvasContentRef.current);
            // 先喂 minimap DOM（此时 getCanvasPanning 仍为 true，全量 publish 会被其 early-return）
            flushCanvasViewPanFrame(viewRef.current);
            // 【防松手掉帧】全量 fanout（栅格重绘 / 浮动提示词面板定位 / 节点 LOD 订阅）延后一帧：
            // 松手任务里只剩 ref 翻转与 rAF 调度，fanout 与 settle 类切换同样落在任务后帧；
            // minimap 已由上面的 pan-frame 同步更新，latestCanvasView 也已写入，不依赖这次扇出。
            window.requestAnimationFrame(() => {
                publishCanvasView(viewRef.current);
            });
            // 松手恢复按既有管线错峰：OSS 可见图由 useOssThumbViewportScheduler 在 quiet
            // 窗口结束后启动，React view 由 App 的双 rAF catch-up 保证落地。
            // 本次纯平移没有挂 canvas-panning/pan-lite 全树
            // 降级类，因此也不能再凭空挂 body.canvas-release-settle；后者单次会让 3000+
            // 后代重算样式，正是松手瞬间掉帧的来源。节点拖动也不再切换其它媒体的质量。
            isPanningRef.current = false;
            panOriginRef.current = null;
            setCanvasPanning(false);
            setPanHitShield(false);
            flushPendingBlankDeselect();
            markCanvasPanClassRemovalPending();
            requestAnimationFrame(() => {
                setCanvasPanningClass(false);
                setPanLiteChrome(false);
                clearCanvasPanClassRemovalPending();
            });
            // 不在 mouseup 任务里排一次可随即提交的 transition：它会和新视口节点批量挂载
            // 撞在松手后的第一帧。setCanvasPanning(false) 已发 canvasActivity，App 会在双 rAF
            // 后以普通优先级对齐最新 viewRef，既不饿死也不会提交旧视口。

            // DOM 最终 transform 已先落地；React view 由双 rAF 追帧，避免中间渲染切回旧 view。
            // 保留一帧边界再做轻量连接缓存收口；平移过程中不切 React isPanning，避免首帧整树重渲染。
            requestAnimationFrame(() => {
                // 纯平移起手不再 beginCanvasInteracting，收口也不能调用 end：它会无配对地
                // 删除 body.canvas-interacting，令整棵画布（约 3000+ 后代）重新匹配样式；
                // 同时还可能误减节点拖动/框选持有的引用计数。
                // 平移不改变连接几何，也不会产生连接挂载动画；这里不再全文档扫描
                // connection-mount-fade-in。DOM cache 清空仍保留，覆盖视口追帧后连线层重挂载。
                clearConnectionDomCache();
                // 路径是世界坐标，平移不改变几何。松手后再跑 updateEdgesDOM
                // 会在空闲回调里对每条边 setAttribute，且 timeout:150 会在主线程忙时强制执行
                //（火焰图 pending ~177ms、Invoked due to timeout），正好撞上 + 号出现动画。
                requestAnimationFrame(() => {
                    notifyCanvasInteractionEnded();
                    nodeDragReleaseInProgressRef.current = false;
                });
            });
        } else {
            setIsPanning(false);
            isPanningRef.current = false;
            panOriginRef.current = null;
            setCanvasPanningClass(false);
            setPanLiteChrome(false);
        }
        isMiddleMousePanningRef.current = false;
        panHoldButtonsRef.current = 1;
        setIsDragging(false);
        
        // 【Pure Direct Manipulation】仅在 mouseup 时原子提交一次，将 pendingNodeUpdateRef 同步回 React state
        let positionOverrides: Map<string, { x: number; y: number }> | undefined;
        const chromeOnRelease = multiNodeChromeRef.current;
        const selectedForChrome = selectedNodeIdsRef.current;
        if (pendingNodeUpdateRef.current && pendingNodeUpdateRef.current.size > 0) {
            const updates = pendingNodeUpdateRef.current;
            positionOverrides = new Map(updates);
            const returningId = updates.size === 1 ? updates.keys().next().value : undefined;
            const returningNode = returningId ? nodeMapRef.current.get(returningId) : undefined;
            const fusionDrop = Boolean(returningNode && !readSplitLayerOrigin(returningNode) && isFusionDropCandidate(returningNode) && fusionDropContent(returningNode));
            const returnRect = returningNode && (readSplitLayerOrigin(returningNode) || fusionDrop) && e ? getCachedCanvasRect(false) : null;
            const returnPoint = returnRect && e ? canvasClientToWorld(e.clientX, e.clientY, returnRect, viewRef.current, canvasRef.current) : null;
            const fusionMemberId = fusionDrop ? generateId() : '';
            const applyPositionUpdates = (list: CanvasNode[]) => {
                const moved = list.map(node => {
                    const newPos = updates.get(node.id);
                    if (newPos) {
                        return { ...node, x: newPos.x, y: newPos.y };
                    }
                    return node;
                });
                if (!returningId || !returnPoint) return moved;
                if (fusionDrop) return absorbNodeIntoFusionBoard(moved, returningId, returnPoint, fusionMemberId, fusionDropContent)?.nodes ?? moved;
                return reattachSplitBoardLayer(moved, returningId, returnPoint);
            };
            nodesRef.current = applyPositionUpdates(nodesRef.current);
            const returned = returningId && returnPoint && !nodesRef.current.some(item => item.id === returningId);
            const fusionBoardId = returned && fusionDrop && returnPoint ? findFusionBoardAt(nodesRef.current, returnPoint)?.id : undefined;
            updates.forEach((pos, nodeId) => {
                updateNodePositionCache(nodeId, pos.x, pos.y);
                const cachedMultiEl = multiNodeElementsRef.current.get(nodeId);
                const cachedSingleEl = dragElementRef.current;
                const el =
                    (isCurrentNodeElement(cachedMultiEl, nodeId) ? cachedMultiEl : null) ??
                    (isCurrentNodeElement(cachedSingleEl, nodeId)
                        ? cachedSingleEl
                        : null) ??
                    queryNodeElementById(nodeId);
                if (el) {
                    applyNodeDragLiveDom(el, pos.x, pos.y);
                }
            });
            // 松手必须先同步提交坐标再清 dragNodeId：否则 React 仍用旧 node.x/y 写 transform，
            // 覆盖拖动期 DOM 直驱的最终位置，连线已跟到新坐标 → 松手闪一下。
            // 与清 live 同批：先 flush 正式坐标 + 结束 dragNodeId，再冲刷 deferred，最后清 live。
            // 拖节点不切其它媒体的质量，松手也无需给整张画布再挂一次 settle 样式。
            flushSync(() => {
                setNodes((prev) => applyPositionUpdates(prev));
                if (returned && returningId) {
                    setConnections(previous => previous.filter(connection => connection.from !== returningId && connection.to !== returningId));
                    const ownerId = fusionBoardId || (returningNode && readSplitLayerOrigin(returningNode)?.boardId);
                    if (ownerId) { setSelectedNodeId(ownerId); setSelectedNodeIds(new Set([ownerId])); }
                }
                setDragNodeId(null);
                setIsDragging(false);
            });
            pendingNodeUpdateRef.current = null;
            const conns = pickConnectionsPreferNonEmpty(
                visibleConnectionsRef.current,
                connectionsRef.current,
            );
            // 单节点拖也走组拖连线会话；松手一律 finalize，避免残留 transform / 会话跳过写 path
            if (isGroupEdgeDragActive()) {
                finalizeGroupEdgeDrag(
                    conns ?? [],
                    viewRef.current,
                    svgContainerRef.current,
                    collectionEndpointsRef?.current,
                    intraGroupConnectionIdsRef?.current,
                );
            } else {
                updateEdgesForNodes(
                    positionOverrides.keys(),
                    conns ?? [],
                    viewRef.current,
                    svgContainerRef.current,
                    collectionEndpointsRef?.current,
                    undefined,
                    undefined,
                    intraGroupConnectionIdsRef?.current,
                );
            }
        }

        // 按住节点只滚轮、没有产生位置更新时，松手也要对齐视口。
        if (hasActiveNodeDrag && reactViewRef.current && isReactViewBehindViewRef(reactViewRef.current, viewRef.current)) {
            const releaseView = { ...viewRef.current };
            startTransition(() => setView(releaseView));
        }

        if (chromeOnRelease && positionOverrides && selectedForChrome && selectedForChrome.size > 1) {
            multiNodeElementsRef.current.forEach((el) => {
                el.style.willChange = '';
            });
            const finalBounds = computeBoxSelectFrameBounds(
                selectedForChrome,
                positionOverrides,
                nodesRef.current,
            );
            clearBoxSelectDragChromeOffset(chromeOnRelease, {
                finalBounds,
                zoom: viewRef.current.zoom,
            });
        }
        multiNodeChromeRef.current = null;
        
        // P0优化: commit resize 到 state（画布内松开时提交；画布外松开由 window mouseup 已提交，此处 no-op 因 committedForResizeRef）
        if (resizingNodeId) commitResizeToState();
        
        // 【拖入/拖出分组】用松手前缓存的世界坐标，禁止在 settle 脏窗口 getBoundingClientRect。
        if (dropOntoGroupWorld) {
            onDropNodeOntoGroup?.(
                dropOntoGroupWorld.worldX,
                dropOntoGroupWorld.worldY,
                dropOntoGroupWorld.nodeIds,
                positionOverrides,
            );
        }
        
        if (!positionOverrides || positionOverrides.size === 0) {
            setDragNodeId(null);
            setIsDragging(false);
        }
        setResizingNodeId(null);
        setResizeDirection(null);
        pendingGuidesRef.current = null;
        pendingGuidesSentRef.current = null;
        onAlignmentGuidesChange?.([]);
        // 清理8方向缩放状态（commitResizeToState 内已清部分，此处再清一次保证无遗漏）
        resizeStartStateRef.current = null;
        lastResizeDirectionRef.current = null;
        lastResizeCommitRef.current = null;
        multiNodeDragStartPos.current = null;
        multiNodeChromeRef.current = null;
        // P0优化: 清除节点拖动缓存
        if (dragElementRef.current) {
            dragElementRef.current.style.willChange = '';
        }
        stopNodeDragLift();
        dragElementRef.current?.classList.remove('node-dragging-self');
        dragElementRef.current = null;
        dragNodeIdRef.current = null;
        // 清 followState 跟随节点的 willChange（仅当之前打过；统一清安全）
        if (downstreamFollowStateRef.current) {
            downstreamFollowStateRef.current.nodeElements.forEach((el) => {
                el.style.willChange = '';
            });
        }
        downstreamFollowStateRef.current = null;
        // 性能优化：清除多节点拖拽的DOM元素缓存
        const releasedIdsForSync = positionOverrides
            ? new Set(positionOverrides.keys())
            : undefined;
        multiNodeElementsRef.current.clear();
        // 【新增】清除组拖拽状态缓存
        groupDragStateRef.current = null;
        revertBoxSelectDragChrome(multiNodeChromeRef.current);
        // 不在这里按 nodesRef 反向写 DOM：API 完成态可能仍在 deferred 队列中，
        // nodesRef 尚未跟上 mouseup 的最终 state，会造成“框在新位置、节点回旧位置”。
        // 框选包围框组拖由 useBoxSelectGroupDrag 自己 commit；此处若抢先 syncStale
        // 会把跟手 DOM 拽回旧坐标（松手先跳回再回正）。
        const boxSelectGroupDragActive = isBoxSelectGroupDragActiveOnRelease({
            bodyHasBoxSelectGroupDraggingClass:
                typeof document !== 'undefined' &&
                document.body.classList.contains('canvas-box-select-group-dragging'),
            activeNodeDragCount: getActiveNodeDragIds().size,
        });
        const completingBoxSelection = isSelecting || isSelectingRef.current;
        if (shouldSyncStaleTransformsOnRelease({
            releasedCount: releasedIdsForSync?.size ?? 0,
            boxSelectGroupDragActive,
            completingBoxSelection,
        })) {
            syncStaleNodeTransformsToState(nodesRef.current);
            syncDraggingNodesTransformToState(nodesRef.current);
        }
        
        finalizeReverseConnectionAfterDrag(e);

        // P0优化: 框选结束时一次性计算选中节点
        // 【修复】确保框选状态被正确清理，即使鼠标快速移动
        if (isSelecting || isSelectingRef.current) {
            const shouldComputeSelection = !boxSelectEndGuardRef.current;
            if (shouldComputeSelection) {
                boxSelectEndGuardRef.current = true;
                requestAnimationFrame(() => {
                    boxSelectEndGuardRef.current = false;
                });
            }

            const startFromRef = shouldComputeSelection ? selectionBoxStartRef.current : null;
            const endFromRef = shouldComputeSelection ? selectionBoxEndRef.current : null;
            if (shouldComputeSelection) {
                selectionBoxStartRef.current = null;
                selectionBoxEndRef.current = null;
            }

            // 立即清理框选状态
            setIsSelecting(false);
            isSelectingRef.current = false;
            setSelectionBox(null);

            revertBoxSelectDragChrome(captureBoxSelectDragChrome());
            // 纯框选只更新 selection，不应扫描并回写节点 transform；拖动残留已在
            // beginBoxSelection 以“可见坐标优先”完成收口。

            const bounds = startFromRef || (shouldComputeSelection ? selectionBox : null);
            if (shouldComputeSelection && bounds) {
                const selectionRect = resolveMarqueeWorldRect({
                    startFromRef,
                    endFromRef,
                    selectionBox,
                });
                if (selectionRect) {
                    const skipCollapsedStorage = getNodeIdsInCollapsedStorage(groupsRef?.current);
                    const selected = expandShotBreakdownMarqueeSelection(
                        collectMarqueeSelectedNodeIds(
                            nodesRef.current,
                            skipCollapsedStorage,
                            selectionRect,
                            doesVisibleNodeIntersectWorldRect,
                        ),
                        nodesRef.current,
                        groupsRef?.current ?? [],
                        selectionRect,
                    );
                    // 热路径 ref 须与 setState 同步写入：空 Set 仍为 truthy，
                    // 若等 useEffect 才回填，框选松手后立刻拖节点会误判成单选。
                    selectedNodeIdsRef.current = selected;
                    syncMirroredCanvasSelectedNodeIds(selected);
                    setSelectedNodeIds(selected);
                    setSelectedConnectionId?.(null);
                    if (selected.size > 0) {
                        onBoxSelectComplete?.(Array.from(selected));
                    }
                    const primary = marqueePrimaryNodeIdDecision(selected);
                    if (primary.type === 'set') {
                        if (selectedNodeIdRef) selectedNodeIdRef.current = primary.nodeId;
                        setSelectedNodeId(primary.nodeId);
                    }
                }
            }
        }

        // 非平移松手：等本帧坐标/连线 DOM 绘制完成后再摘交互类，避免 edge-bg 露出与路径不同步闪一下
        if (!shouldResetPanning) {
            requestAnimationFrame(() => {
                finalizeConnectionMountAnimations();
                const connsAfterDrag = pickConnectionsPreferNonEmpty(
                    visibleConnectionsRef.current,
                    connectionsRef.current,
                );
                const internalConnectionIds = connectionIdsInternalToReleasedNodes(
                    connsAfterDrag ?? [],
                    releasedDragNodeIds && releasedDragNodeIds.size > 1 ? releasedDragNodeIds : null,
                );
                // 先恢复受影响路径，再放开无关连线；避免松手时整层 SVG 先重绘一遍。
                restoreCurvedConnectionPaths(
                    connsAfterDrag ?? [],
                    viewRef.current,
                    svgContainerRef.current,
                    collectionEndpointsRef?.current,
                    releasedDragNodeIds ?? undefined,
                    intraGroupConnectionIdsRef?.current,
                    internalConnectionIds,
                );
                clearDragRelatedConnectionGroups(svgContainerRef.current);
                endCanvasInteracting();
                document.body.classList.remove('canvas-node-dragging');
                document.getElementById('canvas-bg')?.classList.remove('canvas-node-dragging');
                clearActiveNodeDragIds();
                if (releasedIdsForSync && releasedIdsForSync.size > 0) {
                    settleCanvasNodeDragLivePositions(releasedIdsForSync, () => {
                        const finalPositions = positionOverrides;
                        if (!finalPositions || finalPositions.size === 0) return;
                        // 仅修复松手后被异步回填覆盖的坐标，正常落点保留数组引用。
                        const applyFinalPositions = (list: CanvasNode[]) => {
                            let next = list;
                            list.forEach((node, index) => {
                                const position = finalPositions.get(node.id);
                                if (!position || (node.x === position.x && node.y === position.y)) return;
                                if (next === list) next = list.slice();
                                next[index] = { ...node, x: position.x, y: position.y };
                            });
                            return next;
                        };
                        nodesRef.current = applyFinalPositions(nodesRef.current);
                        flushSync(() => {
                            setNodes((prev) => applyFinalPositions(prev));
                        });
                        syncNodesTransformToPositions(finalPositions);
                    });
                } else {
                    syncStaleNodeTransformsToState(nodesRef.current);
                    syncDraggingNodesTransformToState(nodesRef.current);
                    clearCanvasNodeDragLivePositions();
                }
                // 下一帧再冲刷 deferred + 恢复连线动画，避开与 flushSync/路径恢复同帧
                requestAnimationFrame(() => {
                    notifyCanvasInteractionEnded();
                    connectionLineOptimizer.resumeConnectionAnimations();
                    nodeDragReleaseInProgressRef.current = false;
                });
            });
        } else {
            clearCanvasNodeDragLivePositions();
            nodeDragReleaseInProgressRef.current = false;
        }
    }, [isSelecting, selectedNodeIds, dragNodeId, resizingNodeId, commitResizeToState, connectingSource, connectingTarget, connectingInputType, multiConnectingSourceIds, isSelectingRef, selectedNodeIdsRef, selectedNodeIdRef, multiNodeDragStartPos, nodesRef, selectionBox, setIsPanning, setIsDragging, setDragNodeId, setResizingNodeId, setResizeDirection, setIsSelecting, setSelectionBox, setSelectedNodeId, setSelectedNodeIds, setSelectedConnectionId, setNodes, setConnections, setConnectingSource, setConnectingTarget, setConnectingInputType, setMultiConnectingSourceIds, setContextMenu, setView, unfreezeVideos, generateId, clearCanvasRectCache, canvasRef, viewRef, setCanvasPanningClass, onBoxSelectComplete, onDropNodeOntoGroup, isDraggingGroupRef, groupsRef, isConnectionDropMenuHit, stickConnectionDropMenu, clearConnectionDropMenuState, handleConnectionMouseUp, finalizeReverseConnectionAfterDrag, resolveEventTargetElement, flushPendingBlankDeselect, getCachedCanvasRect]);

    handleCanvasMouseUpRef.current = handleCanvasMouseUp;
    handleCanvasMouseMoveRef.current = handleCanvasMouseMove;

    /** 强制收尾卡死的交互（pointerup 丢失 / 窗口失焦 / WebView 吞事件）：
     *  若不清理，body.canvas-interacting / canvas-node-dragging / dragNodeId / isPanningRef 残留
     *  会让所有节点 pointer-events:none，表现为节点不能点、不能拖、不能选中、不能删。 */
    const forceEndStuckInteraction = useCallback((reason = 'external-request') => {
        const body = typeof document !== 'undefined' ? document.body : null;
        const hadNodeDrag = !!dragNodeIdRef.current || !!dragNodeId;
        const hadPan = isPanningRef.current;
        const hadPendingPan =
            !!pendingCanvasPanStartRef.current ||
            !!pendingCanvasPanProtectedNodeIdRef.current;
        touchGestureActiveRef.current = false;
        clearCanvasTouchNodeGesture();
        clearCanvasTouchGesture();
        const hadSelect =
            isSelectingRef.current ||
            isSelecting ||
            selectionBox != null ||
            selectionBoxStartRef.current != null ||
            selectionBoxEndRef.current != null;

        // 诊断日志：下次复现时可在 DevTools 看到具体是哪个状态残留
        if (hadNodeDrag || hadPan || hadPendingPan || hadSelect) {
            try {
                console.warn('[CanvasEvents] forceEnd 清理交互残留', {
                    reason,
                    dragNodeIdRef: dragNodeIdRef.current,
                    dragNodeId,
                    isPanningRef: isPanningRef.current,
                    isSelectingRef: isSelectingRef.current,
                    isSelecting,
                    selectionBox,
                    pendingPan: !!pendingCanvasPanStartRef.current,
                    isDraggingSelectionBounds: isDraggingSelectionBoundsRef?.current,
                    isDraggingGroup: isDraggingGroupRef?.current,
                    isResizingGroupFrame: isResizingGroupFrameRef?.current,
                    pointerButtonsDown: pointerButtonsDownRef.current,
                    bodyClasses: body?.className ?? null,
                    canvasBgClasses:
                        typeof document !== 'undefined'
                            ? document.getElementById('canvas-bg')?.className ?? null
                            : null,
                });
            } catch { /* ignore */ }
        }

        // 1. 节点拖拽收尾
        if (hadNodeDrag) {
            cancelNodeDragLift();
            if (dragElementRef.current) {
                dragElementRef.current.style.willChange = '';
                dragElementRef.current.classList.remove('node-dragging-self');
                dragElementRef.current = null;
            }
            pendingNodeUpdateRef.current = null;
            multiNodeDragStartPos.current = null;
            // 【willChange 泄漏修复】forceEnd 前先清多节点缓存的 willChange（正常 mouseup
            // 在 :3855-3858 清过；此处是 pointerup 丢失/失焦等异常收口，不清会常驻合成层）。
            if (multiNodeElementsRef.current.size > 0) {
                multiNodeElementsRef.current.forEach((el) => {
                    if (el && typeof el.style !== 'undefined') {
                        el.style.willChange = '';
                    }
                });
            }
            multiNodeElementsRef.current.clear();
            if (multiNodeChromeRef.current) {
                revertBoxSelectDragChrome(multiNodeChromeRef.current);
                multiNodeChromeRef.current = null;
            }
            if (downstreamFollowStateRef.current) {
                downstreamFollowStateRef.current.nodeElements.forEach((el) => {
                    el.style.willChange = '';
                });
            }
            downstreamFollowStateRef.current = null;
            syncStaleNodeTransformsToState(nodesRef.current);
            clearCanvasNodeDragLivePositions();
            setDragNodeId(null);
            dragNodeIdRef.current = null;
        }

        // 2. 平移收尾
        // 条件判断只用于日志/通知；状态本身必须无条件归零。这样即使不同状态源在
        // 本函数开头的快照之后发生变化，也不会留下半个 pan 会话。
        isPanningRef.current = false;
        panOriginRef.current = null;
        pendingCanvasPanStartRef.current = null;
        pendingCanvasPanProtectedNodeIdRef.current = null;
        panMouseUpFiredRef.current = true;
        detachPanWindowMove();
        cancelPanStartChrome();
        setCanvasPanning(false);
        setCanvasPanningClass(false);
        setPanLiteChrome(false);
        clearCanvasPanClassRemovalPending();
        if (hadPan || hadPendingPan) {
            flushPendingBlankDeselect();
        }

        // 3. 框选收尾
        if (hadSelect) {
            isSelectingRef.current = false;
            selectionBoxStartRef.current = null;
            selectionBoxEndRef.current = null;
            marqueeLiveIdsRef.current = new Set();
            clearMarqueeLiveNodeSelection();
            if (selectionBoxRafIdRef.current != null) {
                cancelAnimationFrame(selectionBoxRafIdRef.current);
                selectionBoxRafIdRef.current = null;
            }
            setIsSelecting(false);
            setSelectionBox(null);
        }

        // 4. 统一清 class / 引用计数 / 缓存（force：无视 activeNodeDragIds / body class 守卫）
        body?.classList.remove('canvas-node-dragging');
        body?.classList.remove('canvas-box-select-group-dragging');
        const canvasBg = typeof document !== 'undefined' ? document.getElementById('canvas-bg') : null;
        canvasBg?.classList.remove('canvas-node-dragging');
        canvasBg?.classList.remove('canvas-local-node-dragging');
        canvasBg?.classList.remove('canvas-box-select-group-dragging');
        canvasBg?.classList.remove('canvas-panning');
        canvasBg?.classList.remove('canvas-local-panning');
        canvasBg?.classList.remove('canvas-minimap-dragging');
        canvasBg?.classList.remove('canvas-viewport-interacting');
        // 小窗拖视口残留的 canvas-panning / canvas-local-panning 也一并拆掉（幂等）
        setCanvasPanningClass(false);
        resetCanvasInteracting({ force: true });
        clearActiveNodeDragIds();
        nodeDragReleaseInProgressRef.current = false;
        nodeDragReleaseStartedAtRef.current = 0;
        if (nodeDragReleaseStaleTimerRef.current != null) {
            clearTimeout(nodeDragReleaseStaleTimerRef.current);
            nodeDragReleaseStaleTimerRef.current = null;
        }
        setIsPanning(false);
        setIsDragging(false);
        // skipNotify 起手可能让 React isViewportZooming 卡住，#canvas-bg.canvas-viewport-interacting
        // 同样会让空节点（内部 pointer-events:none）点不中。
        setCanvasPanning(false);
        setCanvasZooming(false);
        if (hadNodeDrag || hadPan || hadPendingPan || hadSelect) {
            notifyCanvasInteractionEnded();
        }
        // 联动外部取消活动拖拽会话（框选包围框组拖 / 打组拖），避免 DOM 直驱残留
        onForceEndInteraction?.();
    }, [dragNodeId, dragNodeIdRef, isPanningRef, isSelectingRef, isSelecting, selectionBox, dragElementRef, pendingNodeUpdateRef, multiNodeDragStartPos, multiNodeElementsRef, multiNodeChromeRef, downstreamFollowStateRef, nodesRef, setDragNodeId, panOriginRef, pendingCanvasPanStartRef, pendingCanvasPanProtectedNodeIdRef, panMouseUpFiredRef, detachPanWindowMove, cancelPanStartChrome, setCanvasPanning, setCanvasPanningClass, setCanvasZooming, setPanLiteChrome, flushPendingBlankDeselect, setIsSelecting, setSelectionBox, setIsDragging, onForceEndInteraction]);

    forceEndStuckInteractionRef.current = forceEndStuckInteraction;

    // 【防卡死】CSS 的 pointer-events:none 会让节点自己的 mousedown 自愈逻辑无法触发。
    // 在 window capture 阶段观察“指针已经抬起”的移动；只要仍有交互状态或挡板残留，
    // 就在用户真正按下节点前清理，避免新建/拖入节点 hover 正常但左键无法拖动。
    //
    // 不能把残留的 canvas-node-dragging class 当成「正在拖」而直接 return：
    // 那会让松手后的孤儿 class 永远不清，用户挪鼠标又刷新看门狗 → 重启才好。
    // 真手势看 dragNodeIdRef / isPanningRef 等；class 只作为挡板残留信号。
    useEffect(() => {
        const recoverReleasedPointer = (e: PointerEvent) => {
            if (touchGestureActiveRef.current && isTouchLike(e.pointerType)) return;
            if (
                getCanvasPanning() ||
                isCanvasPanPending() ||
                isCanvasPanClassRemovalPending()
            ) {
                return;
            }
            const body = typeof document !== 'undefined' ? document.body : null;
            const canvasBg = typeof document !== 'undefined'
                ? document.getElementById('canvas-bg')
                : null;
            const liveGesture = !!(
                dragNodeIdRef.current ||
                isPanningRef.current ||
                isSelectingRef.current ||
                pendingCanvasPanStartRef.current ||
                pendingCanvasPanProtectedNodeIdRef.current ||
                isDraggingSelectionBoundsRef?.current ||
                isDraggingGroupRef?.current ||
                isResizingGroupFrameRef?.current
            );
            const hasBlockingState =
                liveGesture ||
                isSelecting ||
                selectionBox != null ||
                collectCanvasBlockingClassState(body, canvasBg, {
                    panning: getCanvasPanning(),
                    zooming: getCanvasZooming(),
                    panPending: isCanvasPanPending(),
                });
            const decision = nextReleasedPointerRecover({
                buttons: e.buttons,
                connectionMenuSticky: connectionMenuStickyRef.current,
                liveGesture,
                hasBlockingState,
                // 正常 node mouseup 会先 flushSync 坐标、再在下一帧拆 interacting/class。
                // 这段窗口若被自愈强杀，Ctrl 框选紧接着起手时会把 DOM 用旧坐标回写而偏移。
                releaseSettling:
                    nodeDragReleaseInProgressRef.current ||
                    !!body?.classList.contains('canvas-release-settle'),
                now: performance.now(),
                releasedSince: releasedPointerSinceRef.current,
            });
            releasedPointerSinceRef.current = decision.releasedSince;
            if (decision.recover) {
                forceEndStuckInteractionRef.current('released-pointer-move');
            }
        };
        window.addEventListener('pointermove', recoverReleasedPointer, true);
        return () => window.removeEventListener('pointermove', recoverReleasedPointer, true);
    }, [isSelecting, selectionBox, isDraggingSelectionBoundsRef]);

    // 【防卡死·按下即自愈】老恢复只在 pointermove(buttons=0)/pointerup 触发：
    // 若卡死后的第一次交互是「按住左键拖动/框选」，buttons=1 会让 pointermove 恢复
    // 一直挂起，看门狗又只认 body class，导致残留一直活到重启。
    // 这里在 window capture 的 pointerdown 阶段先拆挡板：只要没有真手势（refs 全空、
    // 非真实 zoom），残留 class 就会在本次点击的 hit-test 之前被清掉，
    // 新建/拖入节点后第一次点画布即可恢复，无需重启。
    //
    // 注意：左键 pointerdown 时不可能有「正在进行」的另一个左键手势（要再按下必须
    // 先松开，而松开会收尾）。因此此时任何手势 ref/React state 非空都必然是上一轮
    // mouseup/pointerup 被吞（WebView2 拖放/失焦）留下的孤儿会话 —— 直接强制收尾，
    // 覆盖「hover 有反应但拖不动」的 isSelecting+selectionBox / 框选包围框组拖残留
    // / 打组拖残留 / dragNodeId 残留等全部场景，而不只是 CSS class 残留。
    useEffect(() => {
        const selfHealOnPointerDown = (e: PointerEvent) => {
            if (!isTouchLike(e.pointerType) && e.button !== 0) return;
            // 多指触屏：第二指也是 button=0，此时正在平移/捏合，绝不能当残留手势强杀
            if (isTouchLike(e.pointerType) && touchGestureActiveRef.current) return;
            const body = typeof document !== 'undefined' ? document.body : null;
            // 浏览器已在 capture 前完成 hit-test；正常松手收口期间强制清理既不能改变本次
            // target，反而会打断坐标提交。下一帧 class 会自行拆除，新手势按原流程接管。
            if (
                nodeDragReleaseInProgressRef.current ||
                body?.classList.contains('canvas-release-settle')
            ) {
                return;
            }
            const staleGesture = !!(
                dragNodeIdRef.current ||
                isPanningRef.current ||
                isSelectingRef.current ||
                pendingCanvasPanStartRef.current ||
                pendingCanvasPanProtectedNodeIdRef.current ||
                isDraggingSelectionBoundsRef?.current ||
                isDraggingGroupRef?.current ||
                isResizingGroupFrameRef?.current ||
                dragNodeId ||
                isSelecting ||
                selectionBox != null
            );
            if (staleGesture) {
                recoveredPointerDownRef.current = {
                    clientX: e.clientX,
                    clientY: e.clientY,
                    expiresAt: performance.now() + 250,
                };
                forceEndStuckInteractionRef.current('pointerdown-stale-gesture');
                return;
            }
            // 连接菜单固定展示时属于合法停留态，不强行收尾（与 pointermove 恢复同纪律）
            if (connectionMenuStickyRef.current) return;
            const canvasBg = typeof document !== 'undefined'
                ? document.getElementById('canvas-bg')
                : null;
            // 缩放 settle 仍算 live zooming，不能 force-end；但 pointer-events:none 会让
            // 本次 hit-test 打在画布上。只记恢复令牌，交给随后的 mousedown 拆挡板并转交节点。
            if (
                getCanvasZooming() ||
                canvasBg?.classList.contains('canvas-viewport-interacting')
            ) {
                recoveredPointerDownRef.current = {
                    clientX: e.clientX,
                    clientY: e.clientY,
                    expiresAt: performance.now() + 250,
                };
            }
            if (collectCanvasBlockingClassState(body, canvasBg, {
                panning: getCanvasPanning(),
                zooming: getCanvasZooming(),
                panPending: isCanvasPanPending(),
            })) {
                recoveredPointerDownRef.current = {
                    clientX: e.clientX,
                    clientY: e.clientY,
                    expiresAt: performance.now() + 250,
                };
                forceEndStuckInteractionRef.current('pointerdown-blocking-class');
            }
        };
        window.addEventListener('pointerdown', selfHealOnPointerDown, true);
        return () => window.removeEventListener('pointerdown', selfHealOnPointerDown, true);
    }, [isDraggingSelectionBoundsRef, isDraggingGroupRef, isResizingGroupFrameRef, dragNodeId, isSelecting, selectionBox]);

    // 触屏：空白处单指平移、双指捏合缩放；点在节点上单指拖节点，点在「+」上拉线。
    useEffect(() => {
        const pointers = new Map<number, { x: number; y: number }>();
        const nodePassthroughIds = new Set<number>();
        let lastMid: { x: number; y: number } | null = null;
        let lastDist: number | null = null;
        let tapNodeId: string | null = null;
        let touchActionPatched = false;

        const canvasEl = () =>
            canvasRef.current ?? (typeof document !== 'undefined' ? document.getElementById('canvas-bg') : null);

        const restoreTouchAction = () => {
            if (!touchActionPatched) return;
            const el = canvasEl();
            if (el) el.style.touchAction = 'none';
            touchActionPatched = false;
        };

        const applyTouchView = (next: ViewState, zooming: boolean) => {
            viewRef.current = next;
            if (zooming) {
                if (!getCanvasZooming()) setCanvasZooming(true, { skipNotify: true });
                // 与滚轮缩放一致：手势中只写 transform，1/zoom 变量留到 settle 提交 view 时同步。
                applyCanvasWorldZoomTransform(canvasContentRef?.current, next);
                publishCanvasView(next);
                return;
            }
            applyCanvasWorldPanTransform(canvasContentRef?.current, next.x, next.y, next.zoom);
            applyCanvasGridPan(next.x, next.y);
            publishCanvasViewPanFrame(next);
        };

        const resetPinchAnchors = () => {
            lastMid = null;
            lastDist = null;
        };

        const captureOnCanvas = (pointerId: number) => {
            const canvas = canvasEl();
            try {
                canvas?.setPointerCapture?.(pointerId);
            } catch {
                /* ignore */
            }
        };

        const beginPinchFromTrackedPointers = (e: PointerEvent) => {
            tapNodeId = null;
            nodePassthroughIds.clear();
            pendingCanvasPanStartRef.current = null;
            panOriginRef.current = null;
            resetPinchAnchors();
            e.preventDefault();
            captureOnCanvas(e.pointerId);
            handleCanvasMouseUpRef.current(undefined);
            if (!isPanningRef.current) {
                beginLiveCanvasPanRef.current({
                    clientX: e.clientX,
                    clientY: e.clientY,
                });
            }
        };

        const endTouchGesture = () => {
            pointers.clear();
            nodePassthroughIds.clear();
            resetPinchAnchors();
            tapNodeId = null;
            touchGestureActiveRef.current = false;
            clearCanvasTouchNodeGesture();
            clearCanvasTouchGesture();
            restoreTouchAction();
            if (isPanningRef.current || pendingCanvasPanStartRef.current) {
                handleCanvasMouseUpRef.current(undefined);
            }
            if (getCanvasZooming()) {
                setCanvasZooming(false, { skipNotify: true });
            }
        };

        const onPointerDown = (e: PointerEvent) => {
            const session = decideCanvasTouchPointerDown({
                pointerType: e.pointerType,
                overFullscreen:
                    isFullscreenToolModalOpen() || isOverFullscreenToolModal(e.clientX, e.clientY),
                isGestureTarget: isCanvasTouchGestureTarget(e.target),
                isPassthroughTarget: isCanvasTouchPassthroughTarget(e.target),
                trackedPointerCount: pointers.size,
                onNodeOrConnector: isCanvasTouchNodeOrConnectorTarget(e.target),
                nodeDragActive: !!dragNodeIdRef.current,
                selecting: !!isSelectingRef.current,
                connecting: !!(connectingSourceRef.current || connectingTargetRef.current),
                draggingGroup: !!isDraggingGroupRef?.current,
                draggingSelectionBounds: !!isDraggingSelectionBoundsRef?.current,
                doodleCursor: !!canvasEl()?.classList.contains('canvas-doodle-cursor'),
            });
            if (session.type === 'ignore' || session.type === 'blocked' || session.type === 'doodle') {
                return;
            }
            if (session.type === 'passthrough-auto') {
                const el = canvasEl();
                if (el) {
                    el.style.touchAction = 'auto';
                    touchActionPatched = true;
                }
                return;
            }

            if (session.type === 'pinch-begin') {
                pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
                touchGestureActiveRef.current = true;
                markCanvasTouchGesture();
                beginPinchFromTrackedPointers(e);
                return;
            }

            if (session.type === 'node-passthrough') {
                pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
                nodePassthroughIds.add(e.pointerId);
                touchGestureActiveRef.current = true;
                markCanvasTouchGesture();
                markCanvasTouchNodeGesture();
                return;
            }

            e.preventDefault();
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            try {
                (e.target as Element | null)?.releasePointerCapture?.(e.pointerId);
            } catch {
                /* ignore */
            }
            captureOnCanvas(e.pointerId);
            touchGestureActiveRef.current = true;
            markCanvasTouchGesture();

            tapNodeId = findCanvasTouchNodeId(e.target);
            pauseZoomSettleForPointerDown();
            panMouseUpFiredRef.current = false;
            pendingCanvasPanStartRef.current = { x: e.clientX, y: e.clientY };
            pendingCanvasPanProtectedNodeIdRef.current = null;
            lastMousePos.current.x = e.clientX;
            lastMousePos.current.y = e.clientY;
            panOriginRef.current = {
                viewX: viewRef.current.x,
                viewY: viewRef.current.y,
                clientX: e.clientX,
                clientY: e.clientY,
            };
            setPanHitShield(true);
        };

        const onPointerMove = (e: PointerEvent) => {
            if (!isTouchLike(e.pointerType)) return;
            if (!pointers.has(e.pointerId)) return;
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            const pts = [...pointers.values()];
            lastInteractionActivityRef.current = performance.now();
            const session = decideCanvasTouchPointerMove({
                pinchPointerCount: pts.length,
                isNodePassthrough: nodePassthroughIds.has(e.pointerId),
                pending: pendingCanvasPanStartRef.current,
                isPanning: isPanningRef.current,
                pointer: pts[0] ?? { x: e.clientX, y: e.clientY },
            });

            if (session.type === 'pinch') {
                e.preventDefault();
                tapNodeId = null;
                nodePassthroughIds.clear();
                const a = pts[0];
                const b = pts[1];
                if (!a || !b) return;
                const { mid, dist } = canvasPinchPair(a, b);
                const prevMid = lastMid;
                const prevDist = lastDist;
                lastMid = mid;
                lastDist = dist;
                if (!isCanvasPinchAnchorReady(prevMid, prevDist) || prevDist == null) return;
                if (!isPanningRef.current) {
                    beginLiveCanvasPanRef.current({ clientX: mid.x, clientY: mid.y });
                }
                const canvas = canvasEl();
                const rect = canvas?.getBoundingClientRect();
                const origin = rect
                    ? canvasClientToInner(mid.x, mid.y, rect, canvas)
                    : { x: mid.x, y: mid.y };
                const resolved = resolveCanvasPinchView({
                    view: viewRef.current,
                    mid,
                    prevMid,
                    dist,
                    prevDist,
                    origin,
                    isZoomLocked: isZoomLockedRef.current,
                    minZoom: CANVAS_CONFIG.MIN_ZOOM,
                    maxZoom: CANVAS_CONFIG.MAX_ZOOM,
                });
                applyTouchView(resolved.view, resolved.zooming);
                return;
            }

            if (session.type === 'node-passthrough') {
                if (e.cancelable) e.preventDefault();
                return;
            }

            e.preventDefault();
            if (session.type === 'wait-slop' || session.type === 'continue') return;

            const p = pts[0];
            if (!p) return;
            if (session.type === 'begin-pan') {
                tapNodeId = null;
                pendingCanvasPanStartRef.current = null;
                beginLiveCanvasPanRef.current({
                    clientX: p.x,
                    clientY: p.y,
                    deltaX: session.dx,
                    deltaY: session.dy,
                });
                return;
            }
            if (session.type === 'pan-schedule') {
                applyLivePanFromClientRef.current(p.x, p.y);
            }
        };

        const onPointerUp = (e: PointerEvent) => {
            const tracked = pointers.has(e.pointerId);
            if (!tracked) {
                if (decideCanvasTouchPointerUp({
                    tracked: false,
                    remainingCount: pointers.size,
                    wasNodePassthrough: false,
                    pendingOnly: false,
                }).type === 'restore-touch-action') {
                    restoreTouchAction();
                }
                return;
            }
            const wasNodePassthrough = nodePassthroughIds.has(e.pointerId);
            pointers.delete(e.pointerId);
            nodePassthroughIds.delete(e.pointerId);
            const canvas = canvasEl();
            try {
                canvas?.releasePointerCapture?.(e.pointerId);
            } catch {
                /* ignore */
            }

            const remainingCount = pointers.size;
            const pendingOnly = !!pendingCanvasPanStartRef.current && !isPanningRef.current;
            const session = decideCanvasTouchPointerUp({
                tracked: true,
                remainingCount,
                wasNodePassthrough,
                pendingOnly,
            });

            if (session.type === 'pinch-continue') {
                resetPinchAnchors();
                return;
            }
            if (session.type === 'pinch-to-one') {
                const remain = [...pointers.values()][0];
                resetPinchAnchors();
                if (!remain) return;
                panOriginRef.current = {
                    viewX: viewRef.current.x,
                    viewY: viewRef.current.y,
                    clientX: remain.x,
                    clientY: remain.y,
                };
                lastMousePos.current.x = remain.x;
                lastMousePos.current.y = remain.y;
                return;
            }

            const tappedId = tapNodeId;
            tapNodeId = null;
            touchGestureActiveRef.current = false;
            clearCanvasTouchNodeGesture();
            clearCanvasTouchGesture();
            restoreTouchAction();

            if (session.type === 'node-passthrough-end') {
                pendingCanvasPanStartRef.current = null;
                panOriginRef.current = null;
                setPanLiteChrome(false);
                detachPanWindowMove();
                return;
            }

            if (session.type === 'pending-tap') {
                pendingCanvasPanStartRef.current = null;
                panOriginRef.current = null;
                setPanLiteChrome(false);
                detachPanWindowMove();
                resumeZoomSettleAfterCancelledPan();
                if (tappedId) {
                    pendingBlankDeselectRef.current = null;
                    restoreLiveCanvasNodeSelectionChrome();
                    if (selectedNodeIdRef) selectedNodeIdRef.current = tappedId;
                    selectedNodeIdsRef.current = new Set([tappedId]);
                    syncMirroredCanvasSelectedNodeIds(selectedNodeIdsRef.current);
                    setSelectedNodeId(tappedId);
                    setSelectedNodeIds(new Set([tappedId]));
                } else {
                    pendingBlankDeselectRef.current = {
                        clearNodes: !isCropToolBlockingBlankDeselect(),
                        clearGroups: true,
                        clearConnection: true,
                    };
                    flushPendingBlankDeselect();
                }
                return;
            }
            if (getCanvasZooming()) {
                setCanvasZooming(false, { skipNotify: true });
            }
            handleCanvasMouseUpRef.current(undefined);
        };

        window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: false });
        window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
        window.addEventListener('pointerup', onPointerUp, { capture: true, passive: false });
        window.addEventListener('pointercancel', onPointerUp, { capture: true, passive: false });
        return () => {
            window.removeEventListener('pointerdown', onPointerDown, true);
            window.removeEventListener('pointermove', onPointerMove, true);
            window.removeEventListener('pointerup', onPointerUp, true);
            window.removeEventListener('pointercancel', onPointerUp, true);
            if (touchGestureActiveRef.current) endTouchGesture();
        };
    }, [
        canvasRef,
        canvasContentRef,
        viewRef,
        setSelectedNodeId,
        setSelectedNodeIds,
        flushPendingBlankDeselect,
        isDraggingGroupRef,
        isDraggingSelectionBoundsRef,
    ]);

    // 【Escape 取消拖动】拖动中按 Esc 取消：强制收尾并把 DOM 对齐回 React state（节点回到原位）。
    // 原实现只能靠 2.5s 看门狗/失焦/pointercancel 兜底；Escape 与用户预期一致，减少卡死感知。
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            const body = typeof document !== 'undefined' ? document.body : null;
            const active =
                !!dragNodeIdRef.current ||
                !!dragNodeId ||
                isPanningRef.current ||
                isSelectingRef.current ||
                !!pendingCanvasPanStartRef.current ||
                !!body?.classList.contains('canvas-node-dragging') ||
                !!body?.classList.contains('canvas-box-select-group-dragging');
            if (!active) return;
            forceEndStuckInteractionRef.current('escape-key');
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [dragNodeId]);

    // 【防卡死】窗口失焦 / 页面隐藏：指针事件大概率丢失（Alt+Tab、窗口外松手、WebView 吞事件），
    // 强制收尾进行中的拖拽/平移/框选，避免 canvas-interacting 等残留卡死节点交互。
    useEffect(() => {
        const forceEndOnLostPointerContext = (fromHidden: boolean) => {
            const body = typeof document !== 'undefined' ? document.body : null;
            const active =
                dragNodeIdRef.current ||
                isPanningRef.current ||
                isSelectingRef.current ||
                pendingCanvasPanStartRef.current ||
                !!body?.classList.contains('canvas-node-dragging') ||
                !!body?.classList.contains('canvas-box-select-group-dragging') ||
                !!body?.classList.contains('canvas-interacting');
            if (!active) return;
            // 【防误杀】仅窗口 blur（非 hidden）时，物理按键仍按下 → 手势仍真实，指针事件可能
            // 恢复（WebView2 偶发焦点抖动 / 用户点了一下窗口标题栏），此时强杀会把刚起手的
            // 拖拽打断成「一拖就断」。残留自愈由 1s 交互看门狗与「下一次 pointerdown 前自愈」兜底，
            // 按键松开后仍会收尾。页面真正隐藏（visibilitychange hidden）时事件必丢，仍强杀。
            if (!fromHidden && pointerButtonsDownRef.current) return;
            // 延后一帧执行，避免与正常收尾 rAF 抢同一帧
            window.setTimeout(() => forceEndStuckInteractionRef.current('lost-pointer-context'), 0);
        };
        const onVisibilityChange = () => {
            if (typeof document !== 'undefined' && document.hidden) forceEndOnLostPointerContext(true);
        };
        const onWindowBlur = () => forceEndOnLostPointerContext(false);
        window.addEventListener('blur', onWindowBlur);
        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => {
            window.removeEventListener('blur', onWindowBlur);
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, []);

    // 【防卡死】交互看门狗：拖拽/平移/框选期间若长时间无任何鼠标活动（事件全部丢失），强制收尾。
    // 正常交互的 mousemove 会持续刷新 lastInteractionActivityRef，故不会误伤进行中的拖拽。
    useEffect(() => {
        const TICK_MS = 1000;
        const STALE_MS = 2500;
        const tick = () => {
            const body = typeof document !== 'undefined' ? document.body : null;
            const canvasBg = typeof document !== 'undefined'
                ? document.getElementById('canvas-bg')
                : null;
            const stale = performance.now() - lastInteractionActivityRef.current > STALE_MS;
            // 真实手势 ref 集合：任一为 true 都代表"确实有进行中的交互"。
            // nodeDragReleaseInProgressRef 是松手瞬态标志（已由独立超时兜底），不算真实手势，
            // 避免正常松手瞬间被误 force-end。
            const hasRealGesture =
                !!dragNodeIdRef.current ||
                !!isPanningRef.current ||
                !!getCanvasZooming() ||
                !!isSelectingRef.current ||
                !!isDraggingGroupRef?.current ||
                !!isResizingGroupFrameRef?.current ||
                !!isDraggingSelectionBoundsRef?.current ||
                !!pendingCanvasPanStartRef.current ||
                touchGestureActiveRef.current;
            // 阻塞 class 残留（canvas-interacting / panning / node-dragging / viewport-interacting 等）
            const blockingClasses = collectCanvasBlockingClassState(body, canvasBg, {
                panning: getCanvasPanning(),
                zooming: getCanvasZooming(),
                panPending: isCanvasPanPending(),
            });
            if (!hasRealGesture && !blockingClasses) return;
            // ① 阻塞 class 存在但没有任何真实手势在跑 → 这是残留挡板（用户可能一直动鼠标试图交互，
            //    所以不能依赖"无活动"判定），必须强制清理，否则全局拖不动。
            // ② 有真实手势但长时间完全无鼠标活动（事件丢失）→ 强制收尾。
            if (shouldRecoverCanvasWatchdog({
                hasRealGesture,
                blockingClasses,
                stale,
                pointerButtonsDown: pointerButtonsDownRef.current,
            })) {
                forceEndStuckInteractionRef.current(
                    hasRealGesture ? 'watchdog-stale-gesture' : 'watchdog-blocking-class',
                );
            }
        };
        interactionWatchdogRef.current = window.setInterval(tick, TICK_MS);
        return () => {
            if (interactionWatchdogRef.current != null) {
                window.clearInterval(interactionWatchdogRef.current);
                interactionWatchdogRef.current = null;
            }
        };
    }, []);

    // 框选时在 window 上监听，避免在画布外松手/拖出画布后状态残留或选区未结算
    useEffect(() => {
        if (!isSelecting && !isSelectingRef.current) return;
        return createCanvasMarqueeWindowSession({
            target: window,
            onMove: (e) => {
                handleCanvasMouseMoveRef.current({
                    clientX: e.clientX,
                    clientY: e.clientY,
                    buttons: e.buttons,
                } as React.MouseEvent);
            },
            onRelease: (e) => {
                handleCanvasMouseUpRef.current({
                    clientX: e.clientX,
                    clientY: e.clientY,
                    target: e.target,
                } as unknown as React.MouseEvent);
            },
        }).bind();
    }, [isSelecting, isSelectingRef]);

    // 松手后若仍残留 node-dragging / interacting（mouseup 丢失或 release lock 卡住），
    // 等正常收尾 RAF 跑完再检查；避免抢清 live 坐标导致 deferred 完成态无保护。
    useEffect(() => {
        const recoverOrphanedNodeDrag = () => {
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    const body = typeof document !== 'undefined' ? document.body : null;
                    // 正常 mouseup 会先置 release lock、再在双 rAF 末尾拆 interacting。
                    // 这段窗口里不能当孤儿强杀：否则会误报 forceEnd，并打断坐标提交。
                    if (
                        nodeDragReleaseInProgressRef.current ||
                        body?.classList.contains('canvas-release-settle')
                    ) {
                        return;
                    }
                    // 【防误杀·快速连续拖动】松手后 2 帧内用户可能已再次按下：
                    // pendingCanvasPanStartRef / isPanningRef 此时属于「新一次手势」的状态
                    //（物理按键仍按下即证明），若强杀会把每次起手拖拽都 forceEnd 掉，
                    // 表现为「一拖就断/掉帧」+ forceEnd 日志刷屏 + deferred 队列被冲刷抢帧。
                    // 新手势自身会在正常松手时收尾；残留仍由 1s 交互看门狗与下一次
                    // pointerdown 前自愈兜底（按键抬起后状态自然可被清理）。
                    if (pointerButtonsDownRef.current) return;
                    // 只认 ref，不认 effect 闭包里的 dragNodeId：
                    // pointerup 时调度的双 rAF 会跨过 setDragNodeId(null) 的重渲染，
                    // 闭包仍持有旧 id → 每次正常松手都误触发 forceEnd。
                    if (dragNodeIdRef.current) {
                        forceEndStuckInteractionRef.current('pointerup-orphan-node-drag');
                        return;
                    }
                    // pointerup 后这些状态仍为 true 就已经是孤儿会话；不能 return，
                    // 否则 isSelecting 会让 disableNodeDrag 永久为 true，直到刷新页面。
                    if (
                        isPanningRef.current ||
                        isSelectingRef.current ||
                        pendingCanvasPanStartRef.current ||
                        isDraggingSelectionBoundsRef?.current ||
                        isDraggingGroupRef?.current ||
                        isResizingGroupFrameRef?.current
                    ) {
                        forceEndStuckInteractionRef.current('pointerup-orphan-gesture');
                        return;
                    }
                    const canvasBg = typeof document !== 'undefined' ? document.getElementById('canvas-bg') : null;
                    // 残留 class 必须走 forceEnd：resetCanvasInteracting() 无 force 时若
                    // activeNodeDragIds 仍在会直接 return，canvas-interacting 清不掉。
                    if (
                        collectCanvasBlockingClassState(body, canvasBg, {
                            panning: getCanvasPanning(),
                            zooming: getCanvasZooming(),
                            panPending: isCanvasPanPending(),
                        })
                    ) {
                        forceEndStuckInteractionRef.current('pointerup-blocking-class');
                    }
                });
            });
        };
        window.addEventListener('pointerup', recoverOrphanedNodeDrag, true);
        window.addEventListener('pointercancel', recoverOrphanedNodeDrag, true);
        return () => {
            window.removeEventListener('pointerup', recoverOrphanedNodeDrag, true);
            window.removeEventListener('pointercancel', recoverOrphanedNodeDrag, true);
        };
    }, []);

    // 平移可能在节点/UI/窗口外松手，window 兜底结束，避免左键平移状态残留后无法继续拖动画布。
    // WebView2 在 OSS 解码/回填繁忙时可能只送 pointerup，不再补兼容 mouseup；三种释放事件必须同权。
    useEffect(() => {
        return bindWindowCaptureReleases(() => {
            if (!shouldEndLivePanOnWindowRelease(
                isMiddleMousePanningRef.current,
                isPanningRef.current,
                !!pendingCanvasPanStartRef.current,
            )) return;
            handleCanvasMouseUp(undefined);
        }, window);
    }, [handleCanvasMouseUp]);

    // ============================================
    // 背景点击 - 蚂蚁线连接释放
    // ============================================
    const handleBackgroundClick = useCallback((e: React.MouseEvent) => {
        const target = e.target as HTMLElement;
        
        // 【canvas 线点击】静态 canvas 为 pointer-events:none，点选由 #canvas-bg click 统一命中。
        // 位移 ≥4px 视为拖动松手，不触发选中。
        const hitApi = getStaticConnectionsHitApi();
        const downClient = lastCanvasMouseDownClientRef.current;
        lastCanvasMouseDownClientRef.current = null;
        // 连接菜单固定展示时保留「点桌面关闭」优先，不抢选中连线
        const connectionMenuActive = isConnectionMenuActive();
        if (hitApi && downClient && !connectionMenuActive && !getCanvasPanning()) {
            const ddx = e.clientX - downClient.x;
            const ddy = e.clientY - downClient.y;
            if (ddx * ddx + ddy * ddy < 16) {
                const isInteractiveTarget = target.closest(
                    '.node-wrapper, .connector, button, input, textarea, select, [contenteditable="true"], .node-dropdown-button, .node-dropdown-menu, [data-model-select-area], [data-edit-image-bottom-panel], [data-edit-image-tools-toolbar], [data-edit-image-layers-panel], [data-eraser-tool-panel], [data-connection-drop-menu]',
                );
                if (!isInteractiveTarget) {
                    const hitId = hitTestStaticConnectionAtClient(e.clientX, e.clientY);
                    if (hitId) {
                        hitApi.select(hitId);
                        return;
                    }
                }
            }
        }

        // 如果点击的是下拉菜单按钮或菜单，不处理
        if (target.closest('.node-dropdown-button') || 
            target.closest('.node-dropdown-menu') || 
            target.closest('[data-model-select-area]') ||
            target.closest('[data-edit-image-bottom-panel], [data-edit-image-tools-toolbar]') ||
            target.closest('[data-edit-image-layers-panel]') ||
            target.closest('[data-eraser-tool-panel]') ||
            target.closest('[data-connection-drop-menu]')) {
            return;
        }

        if (handleConnectionBackgroundGuard(target)) return;

        closeCanvasNodeDropdown(null);

        if (frameContextMenu.visible) {
            setFrameContextMenu({ visible: false, x: 0, y: 0, nodeId: null, frame: null });
        }
        
        if (historyContextMenu.visible) {
            setHistoryContextMenu({ visible: false, x: 0, y: 0, worldX: 0, worldY: 0, item: null });
        }

        if (handleConnectionBackgroundClick(e, target)) return;
    }, [
        frameContextMenu.visible,
        handleConnectionBackgroundClick,
        handleConnectionBackgroundGuard,
        historyContextMenu.visible,
        hitTestStaticConnectionAtClient,
        isConnectionMenuActive,
        setFrameContextMenu,
        setHistoryContextMenu,
    ]);

    // ============================================
    // 框选节点后右键菜单
    // ============================================
    const handleSelectionContextMenu = useCallback((e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
    }, []);

    // 暴露内部refs给外部（用于节点拖动初始化）
    const initNodeDrag = useCallback((nodeId: string, e: React.MouseEvent, node: CanvasNode) => {
        dragStartPos.current = { x: e.clientX, y: e.clientY, view: { ...viewRef.current } };
        nodeStartPos.current = { x: node.x, y: node.y };
        // 拖拽位移必须以 viewRef（与 DOM transform 同源）为准。
        // 禁止用可能滞后的 React view 覆盖 viewRef，否则缩放/Agent 任务后会出现「节点脱离鼠标」。
        // 不要清 canvasRect 缓存：#canvas-bg 几何不变，清缓存会让下一手势/hover 强制 layout。
    }, [viewRef]);

    return {
        handleCanvasContextMenu,
        handleCanvasMouseDown,
        handleCanvasDoubleClick,
        handleCanvasMouseMove,
        handleCanvasMouseUp,
        handleBackgroundClick,
        handleSelectionContextMenu,
        initNodeDrag,
        // 暴露refs供外部使用
        lastMousePos,
        isPanningRef,
        dragStartPos,
        nodeStartPos,
        // P0优化: 节点拖动缓存refs
        dragElementRef,
        dragNodeIdRef,
        clearConnectionDropMenuState,
        /** 新建/拖入节点前清理 React state、手势 ref 与 DOM 挡板，避免 class 被重渲染挂回。 */
        forceEndStuckInteraction,
    };
};
