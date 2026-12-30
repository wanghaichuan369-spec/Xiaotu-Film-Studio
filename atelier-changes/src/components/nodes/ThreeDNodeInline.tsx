import { openWorkbenchExtra } from '../../utils/workbenchExtraPicker';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Box, ChevronDown, MoreHorizontal, X } from 'lucide-react';
import type { ApiConfig } from '../../config/api.types';
import { apiConfigManager } from '../../config';
import { sharedEndpointId } from '../../config/endpointConnections';
import type { CanvasNode, Connection, HistoryItem, ViewState } from '../../types';
import { isGenPromptRefFloatingTarget } from '../UI/PromptTextareaWithAssetAtMention';
import { GenerationNodeOverlay } from '../UI/GenerationNodeOverlay';
import { GenNodePortalDropdownMenu } from '../UI/GenNodePortalDropdownMenu';
import { ModelBrandLogo } from '../UI/ModelBrandLogo';
import { PromptEnhanceControl } from '../UI/PromptEnhanceControl';
import { DROPDOWN_OPTION_KEY_ATTR, DROPDOWN_OPTION_SELECTED_ATTR } from '../../utils/dropdownScrollToSelected';
import { CanvasReferencePickerButton } from './genImageVideo/CanvasReferencePickerButton';
import { PromptInputWithTags } from './genImageVideo/PromptInputWithTags';
import { isPromptComposerPopupEventTarget, PromptComposerPopup } from './PromptComposerPopup';
import { usePromptExpandMode } from '../../utils/promptExpandMode';
import { GenSubmitButton } from './genImageVideo/GenSubmitButton';
import { VoiceInputControl } from '../../features/voiceInput/VoiceInputControl';
import {
    GEN_FLOATING_PROMPT_CARD_SURFACE_DARK,
    GEN_FLOATING_PROMPT_CARD_SURFACE_LIGHT,
    GEN_FLOATING_PROMPT_PANEL_COMPACT_OUTER_CLASS,
    GEN_FLOATING_PROMPT_PANEL_HOST_STYLE,
} from '../../constants/genPromptComposerLayout';
import { useFloatingPromptPanelBoundary } from '../../hooks/useFloatingPromptPanelBoundary';
import { useGenPromptLiveCanvasView } from '../../hooks/useGenPromptLiveCanvasView';
import { selectCanvasNodeForInteraction } from '../../utils/canvasSelectionGuard';
import { getViewportMediaShellClass } from '../../utils/viewportMediaShell';
import { setGenPromptPanelOpen } from '../../utils/genPromptPanelOpenStore';
import { ThreeDNodeSurface } from '../../features/threeD/ThreeDNodeSurface';
import { ThreeDNodeTopToolbar } from '../../features/threeD/ThreeDNodeTopToolbar';
import { buildThreeDDownloadBlob } from '../../features/threeD/downloadThreeDModel';
import { pickThreeDDisplayImageUrl, pickThreeDMeshDisplayUrl } from '../../features/threeD/threeDDisplay';
import { removeToast, toastError, toastLoading, toastSuccess, updateToast } from '../../utils/toastStore';
import {
    DEFAULT_3D_NODE_SIZE,
    defaultOutputType,
    listHunyuan3dGenerateVariants,
    listThreeDPickerModels,
    MATERIAL_TOOLTIP,
    nodeSurfacePreview,
    normalizeThreeDModel,
    readThreeDSettings,
    showsHunyuan3dGenerateVariant,
    showsThreeDInputImageType,
    showsThreeDMaterial,
    THREE_D_INPUT_IMAGE_TYPES,
    THREE_D_MATERIALS,
    toSourceKind,
    type ThreeDInputImageType,
    type ThreeDMaterial,
} from '../../features/threeD/threeDModel';
import { collectThreeDInputImages } from '../../features/threeD/threeDInputs';
import { makeEntryFromMeta, openThreeDOverlay } from '../../features/threeD/threeDOverlayStore';
import { startThreeDGeneration } from '../../features/threeD/startThreeDGeneration';
import { isHunyuan3dFalTopologyModel } from '../../utils/hunyuan3dFal';
import { getJimeng3DModel } from '../../utils/jimengCanvasModels';
import { isTripo3dFalModel } from '../../utils/tripo3dFal';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';
import { GenModelChannelBar, GenModelChannelRail, GenModelChannelSubBar } from './genImageVideo/GenModelChannelBar';
import { useModelChannelStyle } from '../../utils/modelChannelStyle';
import { GEN_MODEL_CHANNEL_TABS, formatChannelModelLabel, resolveGenModelChannel, type GenModelChannelId } from '../../utils/genModelChannel';
import {
    collectNonEmptyChannelValues,
    resolveEffectiveModelChannel,
    useConfiguredChannelMap,
    useModelChannelVisibility,
} from '../../utils/modelChannelVisibility';


type ToolbarMenu = 'model' | 'variant' | 'material' | 'input' | 'more' | null;

const FALLBACK_VIEW: ViewState = { x: 0, y: 0, zoom: 1 };

interface ThreeDNodeInlineProps {
    node: CanvasNode;
    nodes: CanvasNode[];
    connections: Connection[];
    isDark: boolean;
    view?: ViewState;
    selectedNodeId?: string | null;
    setSelectedNodeId?: React.Dispatch<React.SetStateAction<string | null>>;
    setSelectedNodeIds?: React.Dispatch<React.SetStateAction<Set<string>>>;
    setConnections?: React.Dispatch<React.SetStateAction<Connection[]>>;
    updateNode: (id: string, updates: Partial<CanvasNode>) => void;
    enableGenerationNodeAnimation?: boolean;
    onStartCompactRefCanvasPick?: (nodeId: string, mode?: 'default' | 'oref' | 'sref') => void;
    compactRefCanvasPickTargetId?: string | null;
    globalApiKey?: string;
    apiConfigs?: ApiConfig[];
    isModelHiddenInList?: (modelId: string) => boolean;
    setHistory?: React.Dispatch<React.SetStateAction<HistoryItem[]>>;
    generateId?: () => string;
}

export function ThreeDNodeInline({
    node,
    nodes,
    connections,
    isDark,
    view = FALLBACK_VIEW,
    selectedNodeId,
    setSelectedNodeId,
    setSelectedNodeIds,
    setConnections,
    updateNode,
    enableGenerationNodeAnimation = true,
    onStartCompactRefCanvasPick,
    compactRefCanvasPickTargetId = null,
    globalApiKey = '',
    apiConfigs = [],
    isModelHiddenInList,
    setHistory,
    generateId,
}: ThreeDNodeInlineProps) {
    useUiLanguage();
    const isSplitChannelStyle = useModelChannelStyle() === 'split';
    const selected = selectedNodeId === node.id;
    const [settingsOpen, setSettingsOpen] = useState(selected);
    const promptExpandMode = usePromptExpandMode();
    const [composerPopup, setComposerPopup] = useState(false);
    const [localError, setLocalError] = useState('');
    const [activeMenu, setActiveMenu] = useState<ToolbarMenu>(null);
    const composerRootRef = useRef<HTMLDivElement>(null);
    const settingsHostRef = useRef<HTMLDivElement>(null);
    const wasSelectedRef = useRef(selected);
    const modelBtnRef = useRef<HTMLButtonElement>(null);
    const variantBtnRef = useRef<HTMLButtonElement>(null);
    const materialBtnRef = useRef<HTMLButtonElement>(null);
    const inputBtnRef = useRef<HTMLButtonElement>(null);
    const moreBtnRef = useRef<HTMLButtonElement>(null);
    const progressFillRef = useRef<HTMLDivElement>(null);
    const progressThinBarRef = useRef<HTMLDivElement>(null);
    const isCanvasReferencePickActive = compactRefCanvasPickTargetId === node.id;
    const composerOpen = settingsOpen && (!compactRefCanvasPickTargetId || isCanvasReferencePickActive);
    const closeComposerPopup = useCallback(() => setComposerPopup(false), []);
    useEffect(() => {
        if (promptExpandMode !== 'popup' || !composerOpen) setComposerPopup(false);
    }, [promptExpandMode, composerOpen]);
    const promptCanvasView = useGenPromptLiveCanvasView(view, composerOpen);
    const settingsBoundary = useFloatingPromptPanelBoundary({
        hostRef: settingsHostRef,
        open: composerOpen,
        zoom: promptCanvasView.zoom,
        remeasureKey: `${Math.round(promptCanvasView.x)}:${Math.round(promptCanvasView.y)}`,
    });

    const threeD = readThreeDSettings(node.settings);
    const preview = nodeSurfacePreview(threeD.meta, threeD.outputType);
    const displayImageUrl = pickThreeDDisplayImageUrl({ node, meta: threeD.meta }) || preview.renderedImageUrl || preview.thumbnailUrl;
    const imageUrls = useMemo(
        () => collectThreeDInputImages(node.id, connections, nodes),
        [connections, node.id, nodes],
    );
    const referenceItems = useMemo(() => {
        const index = new Map(nodes.map((item) => [item.id, item]));
        const items: { sourceId: string; url: string }[] = [];
        for (const connection of connections) {
            if (connection.to !== node.id) continue;
            const from = index.get(connection.from);
            if (!from) continue;
            const url = typeof from.content === 'string' ? from.content.trim() : '';
            if (!url) continue;
            if (
                from.type === 'input-image' ||
                from.type === 'gen-image' ||
                from.type === 'preview' ||
                from.type === 'fal-rembg' ||
                from.type === 'topaz-upscale' ||
                from.type === 'jimeng-super-resolution' ||
                from.type === 'virtual-try-on'
            ) {
                items.push({ sourceId: from.id, url });
            }
        }
        return items;
    }, [connections, node.id, nodes]);
    const jimeng = getJimeng3DModel(threeD.model);
    const jimengAddTexture = Boolean((jimeng as { addTexture?: boolean } | undefined)?.addTexture);
    const jimengSmoothnessOptions = (jimeng as { smoothness?: string[] } | undefined)?.smoothness;
    const jimengViewSlotOptions = (jimeng as { viewSlots?: string[] } | undefined)?.viewSlots;
    const VIEW_SLOT_LABELS: Record<string, string> = { front: '正', back: '背', left: '左', right: '右', top: '顶', bottom: '底' };
    const jimengHint = threeD.jimengMode === 'add_texture'
        ? '连接 1 张参考图，基于当前已生成的 3D GLB 模型添加纹理。无需提示词。'
        : jimeng?.maxImages === 6
            ? '按正、背、左、右、顶、底的顺序连接 1～6 张图片，首张为正面。无需提示词。'
            : '输入提示词或连接一张图片。图生 3D 请清空文字。';
    const allowJimengPbr = jimeng && threeD.jimengMode === 'add_texture'
        ? Boolean((jimeng as { addTextureTextures?: string[] }).addTextureTextures?.includes('detailed'))
        : Boolean(jimeng?.textures.includes('detailed'));
    const materials = jimeng ? THREE_D_MATERIALS
        .filter(item => (item.id !== 'geometry' || threeD.jimengMode !== 'add_texture') && (item.id !== 'pbr' || allowJimengPbr))
        .map(item => item.id === 'pbr' ? { ...item, label: '精细纹理' } : item) : THREE_D_MATERIALS;
    const showMaterial = showsThreeDMaterial(threeD.model);
    const showInputType = showsThreeDInputImageType(threeD.model);
    const showVariant = showsHunyuan3dGenerateVariant(threeD.model);
    const pickerModels = useMemo(
        () =>
            listThreeDPickerModels({
                apiConfigs,
                currentModel: threeD.model,
                isModelHidden: isModelHiddenInList,
            }),
        [apiConfigs, isModelHiddenInList, threeD.model],
    );
    const hunyuanVariants = useMemo(
        () =>
            listHunyuan3dGenerateVariants({
                apiConfigs,
                currentModel: threeD.model,
                isModelHidden: isModelHiddenInList,
            }),
        [apiConfigs, isModelHiddenInList, threeD.model],
    );
    const currentModel = pickerModels.find((item) => item.id === threeD.model) ?? pickerModels[0];
    // 渠道切换：与图片/视频模型菜单一致，只列出有 3D 模型的渠道
    const modelChannelOf = useCallback((id: string) => {
        const config = apiConfigs.find((item) => item.id === id);
        return resolveGenModelChannel(config ? { id, provider: config.provider, url: config.url, isCustom: config.isCustom, apiProviderId: config.apiProviderId } : id);
    }, [apiConfigs]);
    const threeDChannels = useMemo(() => GEN_MODEL_CHANNEL_TABS.filter((tab) => pickerModels.some((model) => modelChannelOf(model.id) === tab.id)), [modelChannelOf, pickerModels]);
    const channelVisibility = useModelChannelVisibility();
    const configuredChannels = useConfiguredChannelMap();
    const globalBaseUrl = useSyncExternalStore(
        (listener) => apiConfigManager.subscribe(listener),
        () => apiConfigManager.getGlobalBaseUrl(),
        () => apiConfigManager.getGlobalBaseUrl(),
    );
    const activeGatewayId = sharedEndpointId(globalBaseUrl);
    const activeGatewayValue = activeGatewayId ? `platform:${activeGatewayId}` : 'platform:current';
    const threeDNonEmptyChannels = useMemo(
        () => collectNonEmptyChannelValues(pickerModels, (model) => modelChannelOf(model.id)),
        [modelChannelOf, pickerModels],
    );
    const [pickedChannel, setPickedChannel] = useState<GenModelChannelId | null>(null);
    const baseModelChannel = pickedChannel && threeDChannels.some((tab) => tab.id === pickedChannel) ? pickedChannel : modelChannelOf(threeD.model);
    const { effectiveChannel: modelChannel, activeGatewayHidden: threeDGatewayHidden } = useMemo(
        () => resolveEffectiveModelChannel({
            selectedChannel: baseModelChannel,
            candidateChannels: threeDChannels.map((tab) => tab.id),
            activeGatewayValue,
            settings: channelVisibility,
            configuredMap: configuredChannels,
            nonEmptyChannelValues: threeDNonEmptyChannels,
        }),
        [baseModelChannel, threeDChannels, activeGatewayValue, channelVisibility, configuredChannels, threeDNonEmptyChannels],
    );
    const channelModels = useMemo(
        () => threeDGatewayHidden && modelChannel === 'platform'
            ? []
            : pickerModels.filter((model) => modelChannelOf(model.id) === modelChannel),
        [modelChannel, modelChannelOf, pickerModels, threeDGatewayHidden],
    );
    useEffect(() => { if (activeMenu !== 'model') setPickedChannel(null); }, [activeMenu]);
    const currentVariant = hunyuanVariants.find((item) => item.id === threeD.model) ?? hunyuanVariants[0];
    const currentMaterial = materials.find((item) => item.id === threeD.material) ?? THREE_D_MATERIALS[0];
    const currentInput = THREE_D_INPUT_IMAGE_TYPES.find((item) => item.id === threeD.inputImageType) ?? THREE_D_INPUT_IMAGE_TYPES[0];
    const error = node.errorMsg || localError;
    const ghostBtnClass = `node-dropdown-button flex shrink-0 items-center whitespace-nowrap rounded border px-2 py-1 text-[13px] font-medium ${
        isDark
            ? 'border-transparent bg-transparent text-white hover:bg-white/5'
            : 'border-transparent bg-transparent text-gray-900 hover:bg-black/5'
    }`;

    React.useEffect(() => {
        if (selected && !wasSelectedRef.current) setSettingsOpen(true);
        if (!selected) setSettingsOpen(false);
        wasSelectedRef.current = selected;
    }, [selected]);

    React.useEffect(() => {
        setGenPromptPanelOpen(node.id, composerOpen);
        return () => setGenPromptPanelOpen(node.id, false);
    }, [composerOpen, node.id]);

    React.useEffect(() => {
        if (!composerOpen) setActiveMenu(null);
    }, [composerOpen]);

    const closeComposer = useCallback(() => {
        setSettingsOpen(false);
        setActiveMenu(null);
        setGenPromptPanelOpen(node.id, false);
    }, [node.id]);

    React.useEffect(() => {
        if (!composerOpen) return;
        const onDocPointerDown = (event: PointerEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (isPromptComposerPopupEventTarget(target)) return;
            if (composerRootRef.current?.contains(target)) return;
            const targetEl = target instanceof Element ? target : target.parentElement;
            if (targetEl?.closest('[data-gen-node-portal-dropdown], .node-dropdown-menu')) return;
            if (isGenPromptRefFloatingTarget(target)) return;
            closeComposer();
        };
        window.addEventListener('pointerdown', onDocPointerDown, true);
        return () => window.removeEventListener('pointerdown', onDocPointerDown, true);
    }, [closeComposer, composerOpen]);

    const patchSettings = useCallback(
        (patch: Record<string, unknown>) => {
            const nextModel = typeof patch.model === 'string' ? normalizeThreeDModel(patch.model) : threeD.model;
            updateNode(node.id, {
                settings: {
                    ...(node.settings || {}),
                    ...patch,
                    ...(nextModel !== threeD.model ? { threeDFaceCount: undefined } : {}),
                    model: nextModel,
                    threeDOutputType: defaultOutputType(nextModel),
                    isPano: (patch.threeDInputImageType ?? threeD.inputImageType) === 'pano',
                },
            });
        },
        [node.id, node.settings, threeD.inputImageType, threeD.model, updateNode],
    );

    const openPreview = useCallback(() => {
        if (!threeD.meta) {
            setSettingsOpen(true);
            return;
        }
        const entry = makeEntryFromMeta({
            sourceKind: toSourceKind(threeD.meta, threeD.outputType),
            sourceMeta: threeD.meta,
            sourceNodeId: node.id,
            title: node.nodeName || threeD.meta.display_name || '3D',
        });
        if (entry) openThreeDOverlay(entry);
    }, [node.id, node.nodeName, threeD.meta, threeD.outputType]);

    const handleGenerate = useCallback(async () => {
        setLocalError('');
        const message = await startThreeDGeneration({
            node, nodes, connections, apiConfigs, globalApiKey, updateNode, setHistory, generateId,
            modelLabel: currentModel?.label,
        });
        if (message) setLocalError(message);
    }, [apiConfigs, connections, currentModel?.label, generateId, globalApiKey, node, nodes, setHistory, updateNode]);

    const handleDownloadModel = useCallback(
        async (event: React.MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();
            if (!threeD.meta) return;
            const toastId = toastLoading('正在下载 3D 模型…', 0);
            try {
                const { saveToDisk } = await import('../../utils/nativeStore');
                const ossMesh = pickThreeDMeshDisplayUrl(threeD.meta, node.settings, threeD.meta.source_url);
                const packed = await buildThreeDDownloadBlob(
                    ossMesh && ossMesh !== threeD.meta.source_url
                        ? { ...threeD.meta, source_url: ossMesh, source_format: threeD.meta.source_format || 'glb' }
                        : threeD.meta,
                    node.nodeName || threeD.meta.display_name || '3D模型',
                    {
                        onProgress: ({ percent, label }) => {
                            updateToast(toastId, { message: label, progress: percent });
                        },
                    },
                );
                updateToast(toastId, { message: '正在保存 3D 模型…', progress: 96 });
                await saveToDisk(packed.blob, packed.fileName);
                removeToast(toastId);
                toastSuccess('3D 模型已保存到下载文件夹');
            } catch (err) {
                removeToast(toastId);
                const message = err instanceof Error ? err.message : '3D 模型下载失败';
                setLocalError(message);
                toastError(message);
            }
        },
        [node.nodeName, node.settings, threeD.meta],
    );

    const handleStartCanvasReferencePick = useCallback(() => {
        onStartCompactRefCanvasPick?.(node.id, 'default');
    }, [node.id, onStartCompactRefCanvasPick]);

    const handleRemoveReference = useCallback(
        (sourceId: string, event: React.MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();
            setConnections?.((prev) => prev.filter((conn) => !(conn.to === node.id && conn.from === sourceId)));
        },
        [node.id, setConnections],
    );

    const toggleMenu = useCallback((menu: Exclude<ToolbarMenu, null>) => {
        setActiveMenu((current) => (current === menu ? null : menu));
    }, []);

    const menuItemClass = (active: boolean) =>
        `w-full flex items-center gap-2 rounded-lg px-2 py-[7px] text-left transition-colors ${
            isDark ? 'hover:bg-white/[0.06] text-zinc-300' : 'hover:bg-zinc-100 text-zinc-700'
        } ${active ? (isDark ? 'bg-white/[0.08] text-white' : 'bg-zinc-100 text-zinc-900') : ''}`;

    return (
        <div ref={composerRootRef} className="relative flex h-full w-full flex-col overflow-visible">
            {selected && preview.hasContent ? (
                <ThreeDNodeTopToolbar
                    nodeId={node.id}
                    isSelected={selected}
                    isDark={isDark}
                    canvasZoomMediaOpacity={1}
                    canPreview={preview.hasContent}
                    onPreview={(event) => {
                        event.preventDefault();
                        openPreview();
                    }}
                    onDownload={(event) => {
                        void handleDownloadModel(event);
                    }}
                />
            ) : null}
            <div
                className={`relative h-full w-full overflow-hidden rounded-2xl ${getViewportMediaShellClass(isDark)}`}
                style={{ minHeight: DEFAULT_3D_NODE_SIZE.height }}
                onPointerDown={(event) => {
                    if (event.button !== 0 || event.ctrlKey || event.metaKey) return;
                    if (!preview.hasContent) setSettingsOpen(true);
                }}
            >
                <ThreeDNodeSurface
                    hasContent={preview.hasContent}
                    isObject={preview.isObject}
                    isDark={isDark}
                    renderedImageUrl={displayImageUrl}
                    thumbnailUrl={displayImageUrl || preview.thumbnailUrl}
                    title={node.nodeName || '3D'}
                    onOpenPreview={openPreview}
                />
                {node.isGenerating && enableGenerationNodeAnimation ? (
                    <div className="absolute inset-0 z-[60] overflow-hidden pointer-events-none" aria-hidden>
                        <GenerationNodeOverlay
                            seed={node.id}
                            progressFillRef={progressFillRef}
                            progressThinBarRef={progressThinBarRef}
                            isDark={isDark}
                        />
                    </div>
                ) : null}
                {error ? (
                    <div className="absolute bottom-2 left-2 right-2 z-20 rounded-lg bg-black/55 px-2 py-1 text-[11px] text-red-300">
                        {error}
                    </div>
                ) : null}
            </div>

            <div
                ref={settingsHostRef}
                data-gen-prompt-panel-host
                data-gen-prompt-panel="true"
                data-floating-placement={settingsBoundary.offset.placement}
                className={`${GEN_FLOATING_PROMPT_PANEL_COMPACT_OUTER_CLASS}${composerOpen ? '' : ' hidden'}`}
                style={{ ...GEN_FLOATING_PROMPT_PANEL_HOST_STYLE, ...settingsBoundary.style }}
                onMouseDown={(event) => {
                    event.stopPropagation();
                    selectCanvasNodeForInteraction(node.id, setSelectedNodeId, setSelectedNodeIds, 500, {
                        forceSingle: true,
                    });
                }}
                onWheel={(event) => event.stopPropagation()}
            >
                <PromptComposerPopup open={composerPopup} isDark={isDark} onClose={closeComposerPopup}>
                <div
                    data-gen-prompt-panel="true"
                    className={`gen-prompt-panel-enter box-border flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border px-3 pb-2 pt-3 ${
                        isDark
                            ? `${GEN_FLOATING_PROMPT_CARD_SURFACE_DARK} text-zinc-100`
                            : `${GEN_FLOATING_PROMPT_CARD_SURFACE_LIGHT} text-zinc-900`
                    }`}
                >
                    <div className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 pt-2.5 pl-2.5 pr-1">
                        <div className="flex min-w-0 flex-nowrap items-center gap-1.5">
                            <CanvasReferencePickerButton
                                isDark={isDark}
                                active={isCanvasReferencePickActive}
                                title={tUi("从画布选择参考图")}
                                onClick={handleStartCanvasReferencePick}
                            />
                            {referenceItems.map((item) => (
                                <div key={item.sourceId} className="relative h-9 w-9 shrink-0">
                                    <img
                                        src={item.url}
                                        alt=""
                                        className={`h-9 w-9 rounded-md border object-cover ${
                                            isDark ? 'border-white/15' : 'border-zinc-200'
                                        }`}
                                    />
                                    <button
                                        type="button"
                                        title={tUi("移除参考图")}
                                        onMouseDown={(event) => event.stopPropagation()}
                                        onClick={(event) => handleRemoveReference(item.sourceId, event)}
                                        className={`absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full ${
                                            isDark ? 'bg-black/80 text-white' : 'bg-white text-zinc-700 shadow'
                                        }`}
                                    >
                                        <X size={10} />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="group/prompt relative z-0 mb-1 min-w-0 shrink-0 overflow-hidden">
                        <div className="flex w-full min-w-0 flex-col overflow-hidden bg-transparent px-2 py-1">
                            <PromptInputWithTags
                                nodeId={node.id}
                                nodeType={node.type}
                                value={node.prompt || ''}
                                onChange={(prompt) => {
                                    if (prompt !== (node.prompt || '')) updateNode(node.id, { prompt });
                                }}
                                placeholder={tUi(jimeng ? jimengHint : "输入提示词...")}
                                isDark={isDark}
                                compactFloatingPromptPanel
                                promptExpanded={composerPopup || !!node.settings?.promptInputExpanded}
                                onPromptExpandedChange={(expanded) =>
                                    updateNode(node.id, {
                                        settings: {
                                            ...(node.settings || {}),
                                            promptInputExpanded: expanded,
                                        },
                                    })
                                }
                                onComposerPopupToggle={
                                    promptExpandMode === 'popup'
                                        ? () => setComposerPopup((open) => !open)
                                        : undefined
                                }
                                onCmdEnterSubmit={() => {
                                    if (!node.isGenerating) void handleGenerate();
                                }}
                                disabled={!!node.isGenerating}
                            />
                        </div>
                    </div>

                    <div
                        data-node-header-toolbar
                        data-qiaodoumayi-gen-toolbar="true"
                        className="qiaodoumayi-gen-toolbar relative flex min-h-[36px] w-full min-w-0 shrink-0 flex-nowrap items-center justify-start overflow-visible"
                    >
                        <div className="relative overflow-visible shrink-0" data-model-select-area>
                            <button
                                ref={modelBtnRef}
                                type="button"
                                data-qiaodoumayi-gen-model="true"
                                title={currentModel.description || currentModel.label}
                                onMouseDown={(event) => {
                                    event.preventDefault();
                                    event.stopPropagation();
                                }}
                                onClick={(event) => {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    toggleMenu('model');
                                }}
                                className={`node-dropdown-button flex items-center gap-1 rounded border py-1 pl-1 pr-1 text-[13px] font-medium ${
                                    isDark
                                        ? 'border-white/30 bg-transparent text-white hover:bg-white/5'
                                        : 'border-gray-300 bg-transparent text-gray-900 hover:bg-black/5'
                                }`}
                            >
                                <ModelBrandLogo
                                    modelId={threeD.model}
                                    kind="image"
                                    isDark={isDark}
                                    config={apiConfigs.find((item) => item.id === threeD.model)}
                                    isHidden={isModelHiddenInList?.(threeD.model)}
                                    size={13}
                                    fallback={<Box size={13} className="shrink-0" aria-hidden />}
                                />
                                <span className="min-w-0 truncate font-medium leading-none">{tUi(formatChannelModelLabel(currentModel.label, modelChannelOf(threeD.model)))}</span>
                            </button>
                            <GenNodePortalDropdownMenu
                                open={activeMenu === 'model'}
                                anchorRef={modelBtnRef}
                                isDark={isDark}
                                className="rounded-xl"
                                menuWidth={threeDChannels.length > 1 || threeDGatewayHidden ? 320 : 220}
                                maxHeight={360}
                                placement="above"
                                scrollToSelectedKey={threeD.model}
                                orderedOptionKeys={channelModels.map((model) => model.id)}
                                sidebar={isSplitChannelStyle && (threeDChannels.length > 1 || threeDGatewayHidden) ? (
                                    <GenModelChannelRail isDark={isDark} selected={modelChannel} onSelect={setPickedChannel}
                                        channels={threeDChannels} nonEmptyChannelValues={threeDNonEmptyChannels} />
                                ) : undefined}
                                header={threeDChannels.length > 1 || threeDGatewayHidden ? (isSplitChannelStyle ? (
                                    <GenModelChannelSubBar isDark={isDark} selected={modelChannel} showCustomProviders={false} />
                                ) : (
                                    <GenModelChannelBar isDark={isDark} selected={modelChannel} onSelect={setPickedChannel}
                                        channels={threeDChannels} nonEmptyChannelValues={threeDNonEmptyChannels} showCustomProviders={false} />
                                )) : undefined}
                            >
                                <button type="button" className={menuItemClass(false)}
                                    onClick={() => {
                                        setActiveMenu(null);
                                        openWorkbenchExtra('3D','3d',config => {
                                            patchSettings({model:config.id});
                                            setPickedChannel('custom');
                                        });
                                    }}>＋ 添加或管理 3D 模型</button>
                                {channelModels.length === 0 ? (
                                    <div className={`px-2 py-3 text-center text-[11px] ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
                                        {threeDGatewayHidden ? tUi('当前网关已隐藏，请先切换至其他可见网关') : tUi('当前渠道下没有模型')}
                                    </div>
                                ) : channelModels.map((model) => (
                                    <button
                                        key={model.id}
                                        type="button"
                                        {...(threeD.model === model.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                        {...{ [DROPDOWN_OPTION_KEY_ATTR]: model.id }}
                                        onClick={() => {
                                            patchSettings({ model: model.id });
                                            setActiveMenu(null);
                                        }}
                                        className={menuItemClass(threeD.model === model.id)}
                                    >
                                        <span className="flex min-w-0 items-center gap-2 leading-none">
                                            <ModelBrandLogo
                                                modelId={model.id}
                                                kind="image"
                                                isDark={isDark}
                                                size={14}
                                                fallback={<Box size={14} className="shrink-0" aria-hidden />}
                                            />
                                            <span className="self-center whitespace-nowrap text-[12px] font-medium leading-none">
                                                {formatChannelModelLabel(model.label, modelChannel)}
                                            </span>
                                        </span>
                                    </button>
                                ))}
                            </GenNodePortalDropdownMenu>
                        </div>

                        {showVariant || showMaterial || showInputType ? (
                        <div className="qiaodoumayi-gen-size-beside-model relative flex shrink-0 items-center gap-1 overflow-visible">
                            <span className="qiaodoumayi-gen-model-size-divider" aria-hidden />
                            {jimeng && jimengAddTexture && (
                                <select aria-label={tUi('生成模式')} value={threeD.jimengMode || 'image_to_3d'}
                                    className={ghostBtnClass}
                                    onMouseDown={event => event.stopPropagation()}
                                    onChange={event => patchSettings({ jimeng3DMode: event.target.value })}>
                                    <option value="image_to_3d">{tUi('图生 3D')}</option>
                                    <option value="add_texture">{tUi('添加纹理')}</option>
                                </select>
                            )}
                            {jimeng && threeD.jimengMode !== 'add_texture' && (
                                <select aria-label={tUi('生成质量')} value={threeD.jimengQuality}
                                    className={ghostBtnClass}
                                    onMouseDown={event => event.stopPropagation()}
                                    onChange={event => patchSettings({ jimeng3DQuality: event.target.value })}>
                                    {jimeng.qualities.map(value => <option key={value} value={value}>
                                        {tUi(value === 'high' ? '高质量' : value === 'low' ? '低质量' : '标准质量')}
                                    </option>)}
                                </select>
                            )}
                            {jimeng && jimengSmoothnessOptions && threeD.jimengMode !== 'add_texture' && (
                                <select aria-label={tUi('表面平滑度')} value={threeD.jimengSmoothness || 'smooth'}
                                    className={ghostBtnClass}
                                    onMouseDown={event => event.stopPropagation()}
                                    onChange={event => patchSettings({ jimeng3DSmoothness: event.target.value })}>
                                    {jimengSmoothnessOptions.map(value => <option key={value} value={value}>
                                        {tUi(value === 'micro' ? '微观细节' : '平滑表面')}
                                    </option>)}
                                </select>
                            )}
                            {jimeng && jimengViewSlotOptions && threeD.jimengMode !== 'add_texture' && referenceItems.length > 0 && (
                                <div className="flex items-center gap-1" onMouseDown={event => event.stopPropagation()}>
                                    {referenceItems.slice(0, jimeng.maxImages).map((item, idx) => {
                                        const currentSlot = threeD.jimengViewSlots?.[idx] || jimengViewSlotOptions[idx] || 'front';
                                        return (
                                            <select key={`${item.sourceId}-${idx}`}
                                                aria-label={tUi('图 {0} 视角', idx + 1)}
                                                value={currentSlot}
                                                className={`${ghostBtnClass} !px-1 text-[11px]`}
                                                onChange={event => {
                                                    const next = referenceItems.slice(0, jimeng.maxImages).map((_, i) =>
                                                        threeD.jimengViewSlots?.[i] || jimengViewSlotOptions[i] || 'front');
                                                    next[idx] = event.target.value;
                                                    patchSettings({ jimeng3DViewSlots: next });
                                                }}>
                                                {jimengViewSlotOptions.map(slot => (
                                                    <option key={slot} value={slot}>{tUi(VIEW_SLOT_LABELS[slot] || slot)}</option>
                                                ))}
                                            </select>
                                        );
                                    })}
                                </div>
                            )}
                            {showVariant ? (
                                <>
                                    <button
                                        ref={variantBtnRef}
                                        type="button"
                                        title={currentVariant?.hint || tUi("混元档位")}
                                        onMouseDown={(event) => event.stopPropagation()}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            toggleMenu('variant');
                                        }}
                                        className={`${ghostBtnClass} gap-1.5 font-medium leading-none`}
                                    >
                                        {currentVariant?.label || 'Pro'}
                                    </button>
                                    <GenNodePortalDropdownMenu
                                        open={activeMenu === 'variant'}
                                        anchorRef={variantBtnRef}
                                        isDark={isDark}
                                        className="rounded-xl"
                                        menuWidth={140}
                                        placement="above"
                                    >
                                        {hunyuanVariants.map((item) => (
                                            <button
                                                key={item.id}
                                                type="button"
                                                onClick={() => {
                                                    patchSettings({ model: item.id });
                                                    setActiveMenu(null);
                                                }}
                                                className={menuItemClass(threeD.model === item.id)}
                                            >
                                                <span className="self-center whitespace-nowrap text-[12px] font-medium leading-none">
                                                    {tUi(item.label)}
                                                </span>
                                            </button>
                                        ))}
                                    </GenNodePortalDropdownMenu>
                                    {showMaterial || showInputType ? <span className="qiaodoumayi-gen-model-size-divider" aria-hidden /> : null}
                                </>
                            ) : null}
                            {showMaterial ? (
                                <>
                                    <button
                                        ref={materialBtnRef}
                                        type="button"
                                        title={tUi(jimeng ? jimengHint : MATERIAL_TOOLTIP)}
                                        onMouseDown={(event) => event.stopPropagation()}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            toggleMenu('material');
                                        }}
                                        className={`${ghostBtnClass} gap-1.5 font-medium leading-none`}
                                    >
                                        {tUi(currentMaterial.label)}
                                    </button>
                                    {showInputType ? <span className="qiaodoumayi-gen-model-size-divider" aria-hidden /> : null}
                                    <GenNodePortalDropdownMenu
                                        open={activeMenu === 'material'}
                                        anchorRef={materialBtnRef}
                                        isDark={isDark}
                                        className="rounded-xl"
                                        menuWidth={140}
                                        placement="above"
                                    >
                                        {materials.map((item) => (
                                            <button
                                                key={item.id}
                                                type="button"
                                                onClick={() => {
                                                    patchSettings({ threeDMaterial: item.id as ThreeDMaterial });
                                                    setActiveMenu(null);
                                                }}
                                                className={menuItemClass(threeD.material === item.id)}
                                            >
                                                <span className="self-center whitespace-nowrap text-[12px] font-medium leading-none">
                                                    {tUi(item.label)}
                                                </span>
                                            </button>
                                        ))}
                                    </GenNodePortalDropdownMenu>
                                </>
                            ) : null}
                            {showInputType ? (
                            <>
                            <button
                                ref={inputBtnRef}
                                type="button"
                                title={tUi("输入图类型")}
                                onMouseDown={(event) => event.stopPropagation()}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    toggleMenu('input');
                                }}
                                className={`${ghostBtnClass} font-medium leading-none`}
                            >
                                {tUi(currentInput.label)}
                            </button>
                            <GenNodePortalDropdownMenu
                                open={activeMenu === 'input'}
                                anchorRef={inputBtnRef}
                                isDark={isDark}
                                className="rounded-xl"
                                menuWidth={120}
                                placement="above"
                            >
                                {THREE_D_INPUT_IMAGE_TYPES.map((item) => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => {
                                            patchSettings({ threeDInputImageType: item.id as ThreeDInputImageType });
                                            setActiveMenu(null);
                                        }}
                                        className={menuItemClass(threeD.inputImageType === item.id)}
                                    >
                                        <span className="self-center whitespace-nowrap text-[12px] font-medium leading-none">
                                            {tUi(item.label)}
                                        </span>
                                    </button>
                                ))}
                            </GenNodePortalDropdownMenu>
                            </>
                            ) : null}
                        </div>
                        ) : null}

                        <div className="qiaodoumayi-gen-params-fold relative" data-gen-params-fold="true">
                            <button
                                ref={moreBtnRef}
                                type="button"
                                title={tUi("更多设置")}
                                aria-expanded={activeMenu === 'more'}
                                onMouseDown={(event) => event.stopPropagation()}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    toggleMenu('more');
                                }}
                                className={`${ghostBtnClass} qiaodoumayi-gen-params-fold-trigger`}
                            >
                                <MoreHorizontal size={14} strokeWidth={2} className="qiaodoumayi-gen-params-fold-icon" />
                            </button>
                            <GenNodePortalDropdownMenu
                                open={activeMenu === 'more'}
                                anchorRef={moreBtnRef}
                                isDark={isDark}
                                className="rounded-xl"
                                menuWidth={240}
                                placement="above"
                            >
                                <div className={`px-2 py-2 text-[11px] leading-5 ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                                    {jimeng ? tUi(jimengHint) : isHunyuan3dFalTopologyModel(threeD.model) ? (
                                        tUi("请先用 Pro / Rapid 生成一个 3D 模型，再点生成优化拓扑。")
                                    ) : isTripo3dFalModel(threeD.model) ? (
                                        <>
                                            {tUi(MATERIAL_TOOLTIP)}
                                            <div className="mt-1">{tUi("可从左侧连入参考图，或只写提示词。1 张走图生 3D，2～4 张按前/左/后/右走多视角。")}</div>
                                        </>
                                    ) : (
                                        <>
                                            {tUi(MATERIAL_TOOLTIP)}
                                            <div className="mt-1">{tUi("可从左侧连入参考图，或只写提示词。Pro 支持多视角。")}</div>
                                        </>
                                    )}
                                </div>
                            </GenNodePortalDropdownMenu>
                        </div>

                        <PromptEnhanceControl
                            className="ml-0.5"
                            kind="image"
                            value={node.prompt || ''}
                            onChange={(prompt) => {
                                if (prompt !== (node.prompt || '')) updateNode(node.id, { prompt });
                            }}
                            isDark={isDark}
                            scopeId={node.id}
                            mediaCount={imageUrls.length}
                            disabled={!!node.isGenerating}
                        />
                        <VoiceInputControl
                            className="ml-0.5"
                            nodeId={node.id}
                            value={node.prompt || ''}
                            onChange={(prompt) => {
                                if (prompt !== (node.prompt || '')) updateNode(node.id, { prompt });
                            }}
                            isDark={isDark}
                            disabled={!!node.isGenerating}
                        />
                        <GenSubmitButton
                            nodeId={node.id}
                            isDark={isDark}
                            isGeneratingUi={!!node.isGenerating}
                            directorActive={false}
                            directorConnecting={false}
                            onGenerate={() => {
                                void handleGenerate();
                            }}
                        />
                    </div>
                </div>
                </PromptComposerPopup>
            </div>
        </div>
    );
}
