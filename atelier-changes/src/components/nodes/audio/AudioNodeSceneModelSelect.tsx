import { openWorkbenchExtra } from '../../../utils/workbenchExtraPicker';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AudioLines, Music, Volume2 } from 'lucide-react';
import type { CanvasNode } from '../../../types';
import type { ApiConfig } from '../../../config/api.types';
import { apiConfigManager, API_ENDPOINTS } from '../../../config';
import { sharedEndpointId } from '../../../config/endpointConnections';
import { ModelBrandLogo } from '../../UI/ModelBrandLogo';
import { MinimalModelList, type MinimalModelListItem } from '../../UI/MinimalModelList';
import { DROPDOWN_OPTION_SELECTED_ATTR } from '../../../utils/dropdownScrollToSelected';
import {
    AUDIO_SCENE_OPTIONS,
    buildAudioModelSelectPatch,
    buildAudioSceneSwitchPatch,
    getAudioScene,
    listAudioModelsForCanvas,
    resolveAudioModelOption,
    type AudioScene,
} from '../../../utils/audioNodeScene';
import { AudioNodePortalMenu } from './AudioNodePortalMenu';
import { GenModelChannelBar, GenModelChannelRail, GenModelChannelSubBar } from '../genImageVideo/GenModelChannelBar';
import { useModelChannelStyle } from '../../../utils/modelChannelStyle';
import { useAudioModelChannelFilter, useRestoreModelChannelOnOpen } from '../genImageVideo/useGenModelChannelFilter';
import { AUDIO_MODEL_CHANNEL_TABS, isPlatformModelVisibleForGateway, stripChannelFromModelLabel, resolveAudioModelChannel, formatCustomModelLabel } from '../../../utils/genModelChannel';
import {
    collectNonEmptyChannelValues,
    isModelChannelEnabledForAllView,
    resolveChannelBadgeLabel,
    useConfiguredChannelMap,
    useModelChannelVisibility,
} from '../../../utils/modelChannelVisibility';
import { openCanvasFeaturePage } from '../../canvasFeatures/canvasFeatureTools';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';


type DropdownActive = { nodeId: string; type: string } | null;

const SCENE_ICON_COMPONENTS: Record<AudioScene, typeof AudioLines> = {
    speech: AudioLines,
    music: Music,
    sfx: Volume2,
};

function menuItemClass(isDark: boolean, selected: boolean) {
    return `flex w-full items-center gap-2 rounded-[12px] p-2 text-left transition-colors ${
        isDark
            ? `hover:bg-white/5 text-white ${selected ? 'bg-white/10' : ''}`
            : `hover:bg-zinc-100 text-zinc-900 ${selected ? 'bg-zinc-100' : ''}`
    }`;
}

function modelMenuItemClass(isDark: boolean, selected: boolean) {
    return `flex w-full items-center gap-2 rounded-[12px] p-2 text-left text-xs transition-colors ${
        isDark
            ? `hover:bg-zinc-800 text-zinc-300 ${selected ? 'bg-zinc-800 text-white' : ''}`
            : `hover:bg-zinc-100 text-zinc-700 ${selected ? 'bg-zinc-100 text-zinc-900' : ''}`
    }`;
}

export const AudioNodeSceneModelSelect: React.FC<{
    node: CanvasNode;
    isDark: boolean;
    apiConfigs: ApiConfig[];
    updateNode: (nodeId: string, updates: Partial<CanvasNode>) => void;
    disabled?: boolean;
    activeDropdown: DropdownActive;
    setActiveDropdown: React.Dispatch<React.SetStateAction<DropdownActive>>;
    dropdownBtnClass: string;
}> = ({
    node,
    isDark,
    apiConfigs,
    updateNode,
    disabled = false,
    activeDropdown,
    setActiveDropdown,
    dropdownBtnClass,
}) => {
    useUiLanguage();
    const channelStyle = useModelChannelStyle();
    const isSplitChannelStyle = channelStyle === 'split';
    const [searchQuery, setSearchQuery] = useState('');
    const [groupedAllActive, setGroupedAllActive] = useState(true);
    const visibility = useModelChannelVisibility();
    const configuredMap = useConfiguredChannelMap();
    const globalBaseUrl = useSyncExternalStore(
        (listener) => apiConfigManager.subscribe(listener),
        () => apiConfigManager.getGlobalBaseUrl(),
        () => apiConfigManager.getGlobalBaseUrl(),
    );
    const gatewayId = sharedEndpointId(globalBaseUrl);
    const activeGatewayValue = gatewayId ? `platform:${gatewayId}` : 'platform:current';
    const activeGatewayLabel = gatewayId
        ? (gatewayId === 'comfly' ? 'Comfly' : API_ENDPOINTS.find((ep) => ep.id === gatewayId)?.name || gatewayId)
        : tUi('API');

    const modelBtnRef = useRef<HTMLButtonElement>(null);
    const sceneBtnRef = useRef<HTMLButtonElement>(null);
    const models = useMemo(() => listAudioModelsForCanvas(apiConfigs), [apiConfigs]);
    const channelModels = useMemo(
        () => models.map((item) => {
            const config = apiConfigs.find((c) => c.id === item.id);
            return { ...item, provider: config?.provider, url: config?.url };
        }),
        [apiConfigs, models],
    );
    const nonEmptyChannelValues = useMemo(
        () => collectNonEmptyChannelValues(channelModels, resolveAudioModelChannel),
        [channelModels],
    );
    const {
        visibleModels,
        selectedChannel,
        onSelectChannel,
        menuWidth,
        activeGatewayHidden,
    } = useAudioModelChannelFilter(channelModels, { channels: AUDIO_MODEL_CHANNEL_TABS });
    const emptyListText = activeGatewayHidden
        ? tUi('当前网关已隐藏，请先切换至其他可见网关')
        : undefined;
    const scene = getAudioScene(node);
    const sceneMeta = AUDIO_SCENE_OPTIONS.find((item) => item.id === scene) || AUDIO_SCENE_OPTIONS[1];
    const currentModelId = String(node.settings?.model || '');
    const currentModel = resolveAudioModelOption(currentModelId, models)
        || models.find((item) => item.scene === scene)
        || models[0];
    const currentConfig = apiConfigs.find(config => config.id === currentModel?.id);
    const isModelOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'audio-model';
    useRestoreModelChannelOnOpen(isModelOpen, channelModels.find(model => model.id === currentModel?.id), onSelectChannel, resolveAudioModelChannel);
    const isSceneOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'audio-scene';

    useEffect(() => {
        if (!isModelOpen) setSearchQuery('');
    }, [isModelOpen]);

    const isGroupedAllView = channelStyle === 'grouped' && groupedAllActive;
    const displayedAudioModels = useMemo(() => {
        if (!isGroupedAllView) return visibleModels;
        return channelModels.filter((item) => {
            const ch = resolveAudioModelChannel(item);
            if (ch === 'platform' && !isPlatformModelVisibleForGateway(item.id, gatewayId)) return false;
            return isModelChannelEnabledForAllView(ch, activeGatewayValue, visibility, configuredMap);
        });
    }, [isGroupedAllView, visibleModels, channelModels, gatewayId, activeGatewayValue, visibility, configuredMap]);

    const minimalAudioItems = useMemo<MinimalModelListItem<(typeof channelModels)[number]>[]>(() => {
        return displayedAudioModels.map((opt) => {
            const config = apiConfigs.find((item) => item.id === opt.id);
            const ch = resolveAudioModelChannel(config ?? opt);
            const label = formatCustomModelLabel(
                stripChannelFromModelLabel(opt.label, isGroupedAllView ? ch : selectedChannel, gatewayId),
                config,
            );
            return {
                item: opt,
                id: opt.id,
                label,
                title: label,
                searchText: `${opt.label} ${opt.shortLabel} ${opt.id}`,
                channelKey: ch,
                channelLabel: resolveChannelBadgeLabel(ch, activeGatewayLabel),
                isCustom: ch === 'custom',
            };
        });
    }, [displayedAudioModels, apiConfigs, isGroupedAllView, selectedChannel, gatewayId, activeGatewayLabel]);

    const effectiveAudioMenuWidth = channelStyle === 'pills'
        ? Math.min(Math.max(menuWidth, 296), 320)
        : channelStyle === 'grouped'
            ? Math.min(Math.max(menuWidth, 340), 368)
            : menuWidth;

    const handleManageChannels = () => {
        setActiveDropdown(null);
        openCanvasFeaturePage('channels');
    };

    const applyPatch = (patch: Partial<CanvasNode>) => {
        updateNode(node.id, patch);
        setActiveDropdown(null);
    };

    return (
        <>
            <div className="relative shrink-0 max-w-[5.5rem] min-w-[4.5rem]" data-model-select-area>
                <button
                    ref={modelBtnRef}
                    type="button"
                    data-qiaodoumayi-aux-model="true"
                    title={currentModel
                        ? formatCustomModelLabel(
                            stripChannelFromModelLabel(currentModel.label, resolveAudioModelChannel(currentConfig ?? currentModel), gatewayId),
                            currentConfig,
                        )
                        : tUi("选择模型")}
                    disabled={disabled}
                    onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (disabled) return;
                        setActiveDropdown(isModelOpen ? null : { nodeId: node.id, type: 'audio-model' });
                    }}
                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    className={`${dropdownBtnClass} node-dropdown-button flex h-8 w-full min-w-0 max-w-full items-center gap-1 rounded border py-1 pl-1.5 pr-1 text-[10px] transition-colors`}
                >
                    <ModelBrandLogo
                        modelId={currentModel?.id}
                        kind={currentModel?.logoKind || 'music'}
                        isDark={isDark}
                        config={apiConfigs.find((c) => c.id === currentModel?.id)}
                        size={12}
                        fallback={scene === 'music' ? <Music size={12} className="shrink-0 block" /> : <AudioLines size={12} className="shrink-0 block" />}
                    />
                    <span className="min-w-0 truncate font-semibold leading-normal self-center">
                        {formatCustomModelLabel(currentModel?.shortLabel || tUi("模型"), currentConfig, true)}
                    </span>
                </button>
                <AudioNodePortalMenu
                    open={isModelOpen}
                    anchorRef={modelBtnRef}
                    isDark={isDark}
                    menuWidth={effectiveAudioMenuWidth}
                    maxHeight={420}
                    scrollKey={currentModel?.id}
                    sidebar={isSplitChannelStyle ? (
                        <GenModelChannelRail
                            isDark={isDark}
                            selected={selectedChannel}
                            onSelect={onSelectChannel}
                            channels={AUDIO_MODEL_CHANNEL_TABS}
                            nonEmptyChannelValues={nonEmptyChannelValues}
                            onManageChannels={handleManageChannels}
                        />
                    ) : undefined}
                    header={isSplitChannelStyle ? (
                        <GenModelChannelSubBar
                            isDark={isDark}
                            selected={selectedChannel}
                            searchQuery={searchQuery}
                            onSearchQueryChange={setSearchQuery}
                        />
                    ) : (
                        <GenModelChannelBar
                            isDark={isDark}
                            selected={selectedChannel}
                            onSelect={onSelectChannel}
                            channels={AUDIO_MODEL_CHANNEL_TABS}
                            nonEmptyChannelValues={nonEmptyChannelValues}
                            searchQuery={searchQuery}
                            onSearchQueryChange={channelStyle !== 'bubbles' ? setSearchQuery : undefined}
                            groupedAllActive={isGroupedAllView}
                            onToggleGroupedAll={channelStyle === 'grouped' ? setGroupedAllActive : undefined}
                            onManageChannels={handleManageChannels}
                        />
                    )}
                >
                    <button type="button" className={modelMenuItemClass(isDark,false)}
                        onClick={() => {
                            setActiveDropdown(null);
                            openWorkbenchExtra(scene==='music'?'Music':'Speech', scene, config => {
                                applyPatch(buildAudioModelSelectPatch(node, config.id, apiConfigManager.getConfigs()));
                                onSelectChannel('custom');
                            });
                        }}>＋ 添加或管理{sceneMeta.label}模型</button>
                    {channelStyle !== 'bubbles' ? (
                        <MinimalModelList
                            items={minimalAudioItems}
                            isDark={isDark}
                            grouped={channelStyle === 'grouped'}
                            showChannelBadge={isGroupedAllView}
                            searchQuery={searchQuery}
                            isSelected={(id) => currentModel?.id === id}
                            onSelect={(id) => applyPatch(buildAudioModelSelectPatch(node, id, apiConfigs))}
                            emptyText={emptyListText}
                            renderLogo={(opt) => (
                                <ModelBrandLogo
                                    modelId={opt.id}
                                    kind={opt.logoKind}
                                    isDark={isDark}
                                    config={apiConfigs.find((c) => c.id === opt.id)}
                                    size={12}
                                    fallback={opt.scene === 'music' ? <Music size={12} /> : <AudioLines size={12} />}
                                />
                            )}
                        />
                    ) : visibleModels.length === 0 ? (
                        <div className={`px-2 py-3 text-center text-[11px] ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
                            {emptyListText || tUi("当前渠道下没有模型")}</div>
                    ) : visibleModels.map((opt) => {
                        const selected = currentModel?.id === opt.id;
                        const config = apiConfigs.find(item => item.id === opt.id);
                        const label = formatCustomModelLabel(stripChannelFromModelLabel(opt.label, selectedChannel, gatewayId), config);
                        return (
                            <button
                                key={opt.id}
                                type="button"
                                {...(selected ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    applyPatch(buildAudioModelSelectPatch(node, opt.id, apiConfigs));
                                }}
                                className={modelMenuItemClass(isDark, selected)}
                            >
                                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                    <ModelBrandLogo
                                        modelId={opt.id}
                                        kind={opt.logoKind}
                                        isDark={isDark}
                                        config={apiConfigs.find((c) => c.id === opt.id)}
                                        size={12}
                                        fallback={opt.scene === 'music' ? <Music size={12} /> : <AudioLines size={12} />}
                                    />
                                    <span title={label} className={`min-w-0 font-medium leading-normal ${resolveAudioModelChannel(config) === 'custom' ? 'whitespace-normal break-all' : 'truncate'}`}>
                                        {label}
                                    </span>
                                </div>
                            </button>
                        );
                    })}
                </AudioNodePortalMenu>
            </div>

            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />

            <div className="relative shrink-0" data-model-select-area>
                <button
                    ref={sceneBtnRef}
                    type="button"
                    title={tUi(sceneMeta.label)}
                    disabled={disabled}
                    onClick={(e) => {
                        e.stopPropagation();
                        if (disabled) return;
                        setActiveDropdown(isSceneOpen ? null : { nodeId: node.id, type: 'audio-scene' });
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    className={`${dropdownBtnClass} flex h-8 items-center gap-1 rounded border px-2 text-[10px]`}
                >
                    {scene === 'speech' ? <AudioLines size={12} className="shrink-0" /> : scene === 'sfx' ? <Volume2 size={12} className="shrink-0" /> : <Music size={12} className="shrink-0" />}
                    <span className="max-w-[72px] truncate">{tUi(sceneMeta.label)}</span>
                </button>
                <AudioNodePortalMenu open={isSceneOpen} anchorRef={sceneBtnRef} isDark={isDark} menuWidth={260}>
                    {AUDIO_SCENE_OPTIONS.map((opt) => {
                        const selected = opt.id === scene;
                        if (!models.some((m) => m.scene === opt.id)) return null;
                        const SceneIcon = SCENE_ICON_COMPONENTS[opt.id];
                        return (
                            <button
                                key={opt.id}
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    applyPatch(buildAudioSceneSwitchPatch(node, opt.id, apiConfigs));
                                }}
                                className={menuItemClass(isDark, selected)}
                            >
                                <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                                    selected
                                        ? isDark ? 'bg-[#2A2A2A]' : 'bg-zinc-200'
                                        : isDark ? 'bg-white/5' : 'bg-zinc-100'
                                }`}>
                                    <SceneIcon size={18} className={isDark ? 'text-white' : 'text-zinc-800'} />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <div className="text-[14px] font-medium leading-tight">{tUi(opt.label)}</div>
                                    <div className={`mt-1 text-[12px] leading-tight ${isDark ? 'text-white/50' : 'text-zinc-500'}`}>
                                        {opt.desc}
                                    </div>
                                </span>
                            </button>
                        );
                    })}
                </AudioNodePortalMenu>
            </div>
        </>
    );
};
