import { useCallback, useEffect, useMemo } from 'react';
import { STORAGE_KEYS } from '../../config/nodeDefaults';
import {
    CANVAS_GRID_SPACING_DEFAULT,
    CANVAS_GRID_DOT_SIZE_DEFAULT,
    clampCanvasGridSpacing,
    clampCanvasGridDotSize,
} from '../../config/canvasGrid';
import { CANVAS_BG_COLOR_DEFAULT_LIGHT, CANVAS_BG_COLOR_DEFAULT_DARK } from '../../constants/canvasBackground';
import { useLocalStorage, useLocalStorageBoolean, useLocalStorageString } from '../../hooks/useLocalStorage';
import {
    cycleGenerationNodeAnimationMode,
    isGenerationNodeAnimationEnabled,
    parseGenerationNodeAnimationMode,
    type GenerationNodeAnimationMode,
} from '../../utils/generationNodeAnimationMode';
import {
    cycleGenerationConnectionFlowMode,
    isGenerationConnectionFlowEnabled,
    parseGenerationConnectionFlowMode,
    type GenerationConnectionFlowMode,
} from '../../utils/generationConnectionFlowMode';
import {
    clampConnectionLineStrokeWidth,
    clampConnectionLineOpacityPercent,
    CONNECTION_STROKE_WIDTH_LEGACY_DEFAULT,
    CONNECTION_STROKE_WIDTH_PREVIOUS_DEFAULT,
    CONNECTION_STROKE_WIDTH_WIDE_DEFAULT,
    CONNECTION_STROKE_WIDTH_DEFAULT,
    CONNECTION_LINE_OPACITY_MAX,
} from '../../components/Canvas/ConnectionsLayerDirect';
import {
    clampConnectionHitWidth,
    CONNECTION_HIT_WIDTH_DEFAULT,
} from '../../utils/staticConnectionHit';
import {
    clampLocateAnimationMaxNodes,
    LOCATE_ANIMATION_MAX_NODES_DEFAULT,
} from '../viewportFocus/locateAnimation';
import {
    CONNECTION_LINE_COLOR_DEFAULT_DARK,
    CONNECTION_LINE_COLOR_DEFAULT_LIGHT,
    normalizeConnectionLineColor,
    resolveConnectionLineColor,
} from '../../utils/connectionLineColor';
import { notifyCanvasChromeChanged } from './canvasChromeStore';
import { CONNECTION_FLOW_DEFAULTS, normalizeConnectionFlowSettings, type ConnectionFlowSettings } from '../../utils/connectionFlowAppearance';

/**
 * Canvas appearance prefs owned by the composition root.
 * Document, camera, and tools stay in App; this hook only persists display chrome.
 */
export function useCanvasDisplayPrefs() {
    const [showCanvasGrid, setShowCanvasGrid] = useLocalStorageBoolean(STORAGE_KEYS.SHOW_CANVAS_GRID, true);
    const [canvasGridSpacing, setCanvasGridSpacingState] = useLocalStorage<number>(
        STORAGE_KEYS.CANVAS_GRID_SPACING,
        CANVAS_GRID_SPACING_DEFAULT,
    );
    const [canvasGridDotSize, setCanvasGridDotSizeState] = useLocalStorage<number>(
        STORAGE_KEYS.CANVAS_GRID_DOT_SIZE,
        CANVAS_GRID_DOT_SIZE_DEFAULT,
    );
    const setCanvasGridSpacing = useCallback((spacing: number) => {
        setCanvasGridSpacingState(clampCanvasGridSpacing(spacing));
    }, [setCanvasGridSpacingState]);
    const setCanvasGridDotSize = useCallback((dotSize: number) => {
        setCanvasGridDotSizeState(clampCanvasGridDotSize(dotSize));
    }, [setCanvasGridDotSizeState]);
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const version = 'qiaodoumayi-dot-grid-v2';
        if (window.localStorage.getItem(STORAGE_KEYS.CANVAS_GRID_STYLE_VERSION) === version) return;
        setCanvasGridSpacingState(CANVAS_GRID_SPACING_DEFAULT);
        setCanvasGridDotSizeState(CANVAS_GRID_DOT_SIZE_DEFAULT);
        window.localStorage.setItem(STORAGE_KEYS.CANVAS_GRID_STYLE_VERSION, version);
    }, [setCanvasGridDotSizeState, setCanvasGridSpacingState]);
    const effectiveCanvasGridSpacing = useMemo(
        () => clampCanvasGridSpacing(Number(canvasGridSpacing)),
        [canvasGridSpacing],
    );
    const effectiveCanvasGridDotSize = useMemo(
        () => clampCanvasGridDotSize(Number(canvasGridDotSize)),
        [canvasGridDotSize],
    );
    const [showCanvasSnap, setShowCanvasSnap] = useLocalStorageBoolean(STORAGE_KEYS.SHOW_CANVAS_SNAP, false);
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const mergeKey = 'qiaodoumayi_canvas_snap_merge_v1';
        if (window.localStorage.getItem(mergeKey) === '1') return;
        const legacyGridSnap = window.localStorage.getItem('qiaodoumayi_show_canvas_grid_snap');
        const gridWasOn = legacyGridSnap !== 'false';
        const nodeWasOn = window.localStorage.getItem(STORAGE_KEYS.SHOW_CANVAS_SNAP) === 'true';
        if (gridWasOn || nodeWasOn) setShowCanvasSnap(true);
        window.localStorage.removeItem('qiaodoumayi_show_canvas_grid_snap');
        window.localStorage.setItem(mergeKey, '1');
    }, [setShowCanvasSnap]);
    const [followDownstreamOnDrag, setFollowDownstreamOnDrag] = useLocalStorageBoolean(STORAGE_KEYS.FOLLOW_DOWNSTREAM_ON_DRAG, false);
    const [showCanvasMinimap, setShowCanvasMinimap] = useLocalStorageBoolean(STORAGE_KEYS.SHOW_CANVAS_MINIMAP, false);
    const [hideAllInputImagePreviews, setHideAllInputImagePreviews] = useLocalStorageBoolean(
        STORAGE_KEYS.HIDE_ALL_INPUT_IMAGE_PREVIEWS,
        false,
    );
    const [showAllCanvasConnections, setShowAllCanvasConnections] = useLocalStorageBoolean(
        STORAGE_KEYS.CONNECTION_FULL_DISPLAY,
        false,
    );
    const [connectionHitWidthRaw, setConnectionHitWidthRaw] = useLocalStorage<number>(
        STORAGE_KEYS.CONNECTION_HIT_WIDTH,
        CONNECTION_HIT_WIDTH_DEFAULT,
    );
    const connectionHitWidth = useMemo(
        () => clampConnectionHitWidth(Number(connectionHitWidthRaw)),
        [connectionHitWidthRaw],
    );
    const [showAlignmentGuides, setShowAlignmentGuides] = useLocalStorageBoolean(
        STORAGE_KEYS.SHOW_ALIGNMENT_GUIDES,
        true,
    );
    const [locateAnimationMaxNodesRaw, setLocateAnimationMaxNodesRaw] = useLocalStorage<number>(
        STORAGE_KEYS.LOCATE_ANIMATION_MAX_NODES,
        LOCATE_ANIMATION_MAX_NODES_DEFAULT,
    );
    const locateAnimationMaxNodes = useMemo(
        () => clampLocateAnimationMaxNodes(Number(locateAnimationMaxNodesRaw)),
        [locateAnimationMaxNodesRaw],
    );
    const [showCanvasBgGlow, setShowCanvasBgGlow] = useLocalStorageBoolean(
        STORAGE_KEYS.SHOW_CANVAS_BG_GLOW,
        false,
    );
    const [showNodeDeleteButton, setShowNodeDeleteButton] = useLocalStorageBoolean(
        STORAGE_KEYS.SHOW_NODE_DELETE_BUTTON,
        true,
    );
    const [enableConnectWireTilt, setEnableConnectWireTilt] = useLocalStorageBoolean(
        STORAGE_KEYS.ENABLE_CONNECT_WIRE_TILT,
        false,
    );
    const [enableConnectWireMarquee, setEnableConnectWireMarquee] = useLocalStorageBoolean(
        STORAGE_KEYS.ENABLE_CONNECT_WIRE_MARQUEE,
        true,
    );
    const [generationConnectionFlowModeRaw, setGenerationConnectionFlowModeRaw] = useLocalStorageString(
        STORAGE_KEYS.ENABLE_GENERATION_CONNECTION_FLOW,
        'default',
    );
    const generationConnectionFlowMode = useMemo(
        () => parseGenerationConnectionFlowMode(generationConnectionFlowModeRaw),
        [generationConnectionFlowModeRaw],
    );
    const enableGenerationConnectionFlow = isGenerationConnectionFlowEnabled(generationConnectionFlowMode);
    const setGenerationConnectionFlowMode = useCallback((mode: GenerationConnectionFlowMode) => {
        setGenerationConnectionFlowModeRaw(mode);
    }, [setGenerationConnectionFlowModeRaw]);
    const [connectionFlowSettingsRaw, setConnectionFlowSettingsRaw] = useLocalStorage<ConnectionFlowSettings>(
        STORAGE_KEYS.CONNECTION_FLOW_SETTINGS, CONNECTION_FLOW_DEFAULTS,
    );
    const connectionFlowSettings = useMemo(
        () => normalizeConnectionFlowSettings(connectionFlowSettingsRaw), [connectionFlowSettingsRaw],
    );
    const setConnectionFlowSettings = useCallback((value: ConnectionFlowSettings) => {
        setConnectionFlowSettingsRaw(normalizeConnectionFlowSettings(value));
    }, [setConnectionFlowSettingsRaw]);
    const [generationNodeAnimationModeRaw, setGenerationNodeAnimationModeRaw] = useLocalStorageString(
        STORAGE_KEYS.ENABLE_GENERATION_NODE_ANIMATION,
        'default',
    );
    const generationNodeAnimationMode = useMemo(
        () => parseGenerationNodeAnimationMode(generationNodeAnimationModeRaw),
        [generationNodeAnimationModeRaw],
    );
    const enableGenerationNodeAnimation = isGenerationNodeAnimationEnabled(generationNodeAnimationMode);
    const setGenerationNodeAnimationMode = useCallback((mode: GenerationNodeAnimationMode) => {
        setGenerationNodeAnimationModeRaw(mode);
    }, [setGenerationNodeAnimationModeRaw]);
    const [showCanvasGenerationTimer, setShowCanvasGenerationTimer] = useLocalStorageBoolean(
        STORAGE_KEYS.SHOW_CANVAS_GENERATION_TIMER,
        true,
    );
    const [connectionLineStrokeWidthRaw, setConnectionLineStrokeWidthRaw] = useLocalStorage<number>(
        STORAGE_KEYS.CONNECTION_LINE_STROKE_WIDTH,
        CONNECTION_STROKE_WIDTH_DEFAULT,
    );
    const [connectionLineOpacityPercentRaw, setConnectionLineOpacityPercentRaw] = useLocalStorage(
        STORAGE_KEYS.CONNECTION_LINE_OPACITY_PERCENT,
        CONNECTION_LINE_OPACITY_MAX,
    );
    useEffect(() => {
        const stored = Number(connectionLineStrokeWidthRaw);
        if (
            stored === CONNECTION_STROKE_WIDTH_LEGACY_DEFAULT
            || stored === CONNECTION_STROKE_WIDTH_PREVIOUS_DEFAULT
            || stored === CONNECTION_STROKE_WIDTH_WIDE_DEFAULT
        ) {
            setConnectionLineStrokeWidthRaw(CONNECTION_STROKE_WIDTH_DEFAULT);
        }
    }, [connectionLineStrokeWidthRaw, setConnectionLineStrokeWidthRaw]);
    const connectionLineStrokeWidth = useMemo(
        () => clampConnectionLineStrokeWidth(Number(connectionLineStrokeWidthRaw)),
        [connectionLineStrokeWidthRaw],
    );
    const connectionLineOpacityPercent = useMemo(
        () => clampConnectionLineOpacityPercent(Number(connectionLineOpacityPercentRaw)),
        [connectionLineOpacityPercentRaw],
    );
    const [canvasBgColorLight, setCanvasBgColorLight] = useLocalStorage(STORAGE_KEYS.CANVAS_BG_COLOR_LIGHT, CANVAS_BG_COLOR_DEFAULT_LIGHT);
    const [canvasBgColorDark, setCanvasBgColorDark] = useLocalStorage(STORAGE_KEYS.CANVAS_BG_COLOR_DARK, CANVAS_BG_COLOR_DEFAULT_DARK);
    const [connectionLineColorDarkRaw, setConnectionLineColorDarkRaw] = useLocalStorageString(
        STORAGE_KEYS.CONNECTION_LINE_COLOR_DARK,
        CONNECTION_LINE_COLOR_DEFAULT_DARK,
    );
    const [connectionLineColorLightRaw, setConnectionLineColorLightRaw] = useLocalStorageString(
        STORAGE_KEYS.CONNECTION_LINE_COLOR_LIGHT,
        CONNECTION_LINE_COLOR_DEFAULT_LIGHT,
    );
    const connectionLineColorDark = useMemo(
        () => resolveConnectionLineColor(true, connectionLineColorDarkRaw),
        [connectionLineColorDarkRaw],
    );
    const connectionLineColorLight = useMemo(
        () => resolveConnectionLineColor(false, connectionLineColorLightRaw),
        [connectionLineColorLightRaw],
    );
    const setConnectionLineColorDark = useCallback((value: string) => {
        setConnectionLineColorDarkRaw(normalizeConnectionLineColor(value) ?? CONNECTION_LINE_COLOR_DEFAULT_DARK);
    }, [setConnectionLineColorDarkRaw]);
    const setConnectionLineColorLight = useCallback((value: string) => {
        setConnectionLineColorLightRaw(normalizeConnectionLineColor(value) ?? CONNECTION_LINE_COLOR_DEFAULT_LIGHT);
    }, [setConnectionLineColorLightRaw]);

    useEffect(() => {
        notifyCanvasChromeChanged();
    }, [canvasBgColorLight, canvasBgColorDark]);

    const handleCanvasGridToggle = useCallback(
        () => setShowCanvasGrid(!showCanvasGrid),
        [setShowCanvasGrid, showCanvasGrid],
    );
    const handleCanvasSnapToggle = useCallback(
        () => setShowCanvasSnap(!showCanvasSnap),
        [setShowCanvasSnap, showCanvasSnap],
    );
    const handleFollowDownstreamOnDragToggle = useCallback(
        () => setFollowDownstreamOnDrag(!followDownstreamOnDrag),
        [setFollowDownstreamOnDrag, followDownstreamOnDrag],
    );
    const handleCanvasMinimapToggle = useCallback(
        () => setShowCanvasMinimap(!showCanvasMinimap),
        [setShowCanvasMinimap, showCanvasMinimap],
    );
    const handleShowAllCanvasConnectionsToggle = useCallback(
        () => setShowAllCanvasConnections(!showAllCanvasConnections),
        [setShowAllCanvasConnections, showAllCanvasConnections],
    );
    const handleHideAllInputImagePreviewsToggle = useCallback(
        () => setHideAllInputImagePreviews(!hideAllInputImagePreviews),
        [setHideAllInputImagePreviews, hideAllInputImagePreviews],
    );
    const handleAlignmentGuidesToggle = useCallback(
        () => setShowAlignmentGuides(!showAlignmentGuides),
        [setShowAlignmentGuides, showAlignmentGuides],
    );
    const handleCanvasBgGlowToggle = useCallback(
        () => setShowCanvasBgGlow(!showCanvasBgGlow),
        [setShowCanvasBgGlow, showCanvasBgGlow],
    );
    const setConnectionHitWidth = useCallback((value: number) => {
        setConnectionHitWidthRaw(clampConnectionHitWidth(value));
    }, [setConnectionHitWidthRaw]);
    const setLocateAnimationMaxNodes = useCallback((value: number) => {
        setLocateAnimationMaxNodesRaw(clampLocateAnimationMaxNodes(value));
    }, [setLocateAnimationMaxNodesRaw]);
    const handleNodeDeleteButtonToggle = useCallback(
        () => setShowNodeDeleteButton(!showNodeDeleteButton),
        [setShowNodeDeleteButton, showNodeDeleteButton],
    );
    const handleEnableConnectWireTiltToggle = useCallback(
        () => setEnableConnectWireTilt(!enableConnectWireTilt),
        [setEnableConnectWireTilt, enableConnectWireTilt],
    );
    const handleEnableConnectWireMarqueeToggle = useCallback(
        () => setEnableConnectWireMarquee(!enableConnectWireMarquee),
        [setEnableConnectWireMarquee, enableConnectWireMarquee],
    );
    const handleEnableGenerationConnectionFlowToggle = useCallback(
        () => setGenerationConnectionFlowMode(cycleGenerationConnectionFlowMode(generationConnectionFlowMode)),
        [setGenerationConnectionFlowMode, generationConnectionFlowMode],
    );
    const handleGenerationConnectionFlowModeChange = useCallback(
        (mode: GenerationConnectionFlowMode) => setGenerationConnectionFlowMode(mode),
        [setGenerationConnectionFlowMode],
    );
    const handleEnableGenerationNodeAnimationToggle = useCallback(
        () => setGenerationNodeAnimationMode(cycleGenerationNodeAnimationMode(generationNodeAnimationMode)),
        [setGenerationNodeAnimationMode, generationNodeAnimationMode],
    );
    const handleGenerationNodeAnimationModeChange = useCallback(
        (mode: GenerationNodeAnimationMode) => setGenerationNodeAnimationMode(mode),
        [setGenerationNodeAnimationMode],
    );
    const handleCanvasGenerationTimerToggle = useCallback(
        () => setShowCanvasGenerationTimer(!showCanvasGenerationTimer),
        [setShowCanvasGenerationTimer, showCanvasGenerationTimer],
    );

    return {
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
        canvasBgColorLight,
        setCanvasBgColorLight,
        canvasBgColorDark,
        setCanvasBgColorDark,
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
    };
}
