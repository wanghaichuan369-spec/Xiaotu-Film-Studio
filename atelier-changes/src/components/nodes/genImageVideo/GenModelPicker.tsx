import { memo, useEffect, useMemo, useState, useSyncExternalStore, type RefObject } from 'react';
import { Check, Image as ImageIcon, Video } from 'lucide-react';
import type { ApiConfig } from '../../../config/api.types';
import { apiConfigManager, API_ENDPOINTS } from '../../../config';
import { sharedEndpointId } from '../../../config/endpointConnections';
import { getModelProviderDisplayLabel } from '../../../config/api.constants';
import { asElementRef } from '../../../utils/asElementRef';
import { DROPDOWN_OPTION_SELECTED_ATTR, DROPDOWN_OPTION_KEY_ATTR, GPT_IMAGE_2_MODEL_FAMILY_IDS } from '../../../utils/dropdownScrollToSelected';
import { isTauriEnvironment } from '../../../utils/tauriProxy';
import { GeminiWebModelList } from '../../UI/GeminiWebModelList';
import { GEN_MODEL_CHANNEL_TABS, IMAGE_NODE_CHANNEL_TABS, formatCustomModelLabel, isPlatformModelVisibleForGateway, stripChannelFromModelLabel, resolveGenModelChannel, type GenModelChannelId, type ModelChannelTab } from '../../../utils/genModelChannel';
import { GenNodePortalDropdownMenu } from '../../UI/GenNodePortalDropdownMenu';
import { ModelBrandLogo } from '../../UI/ModelBrandLogo';
import { MinimalModelList, type MinimalModelListItem } from '../../UI/MinimalModelList';
import { useModelChannelMenuSlots } from './GenModelChannelBar';
import {
    collectNonEmptyChannelValues,
    isModelChannelEnabledForAllView,
    isModelChannelManuallyHidden,
    resolveChannelBadgeLabel,
    useConfiguredChannelMap,
    useModelChannelVisibility,
} from '../../../utils/modelChannelVisibility';
import { getRunningHubToolModel } from '../../../config/runningHubModels';
import { sortModelsByVendor } from '../../settings/settingsModelVendor';
import { openCanvasFeaturePage } from '../../canvasFeatures/canvasFeatureTools';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';

type ModelDisplayConfig = Pick<ApiConfig, 'id' | 'provider' | 'modelName' | 'url'>;
type Props = {
    kind: 'image' | 'video';
    isDark: boolean;
    isGenNodeToolbarCompact: boolean;
    usesGptStyleSizeUi: boolean;
    genNodeToolbarReservedPx: number;
    currentModel: string;
    currentModelConfig?: ModelDisplayConfig;
    /** 当前节点类型下全部渠道的模型（用于方案 C「全部」跨渠道视图与「隐藏空渠道」） */
    allModels?: readonly ModelDisplayConfig[];
    availableModels: readonly ModelDisplayConfig[];
    isModelHiddenInList?: (modelId: string) => boolean;
    isModelOptionSelected: (modelId: string) => boolean;
    isModelDropdownOpen: boolean;
    modelDropdownButtonRef: RefObject<HTMLButtonElement | null>;
    modelDropdownMenuWidth: number;
    modelDropdownOptionKeys: string[];
    selectedChannel?: GenModelChannelId;
    onSelectChannel?: (channel: GenModelChannelId) => void;
    /** 只列出有模型的渠道（如 3D 世界）；省略时为图片/视频全部渠道。 */
    channels?: readonly ModelChannelTab<GenModelChannelId>[];
    /** 固定在模型下拉面板底部的脚注槽（如方案三：API 路由渠道与 B64 传图） */
    footer?: React.ReactNode;
    onToggle: () => void;
    onSelect: (modelId: string) => void;
};

const subscribeEndpoint = (listener: () => void) => apiConfigManager.subscribe(listener);
const getBaseUrl = () => apiConfigManager.getGlobalBaseUrl();

function resolveActiveGatewayMeta(baseUrl: string) {
    const id = sharedEndpointId(baseUrl);
    if (!id) return { id: null as string | null, value: 'platform:current', label: tUi('API') };
    const ep = API_ENDPOINTS.find((item) => item.id === id);
    const label = id === 'comfly' ? 'Comfly' : ep?.name || id;
    return { id, value: `platform:${id}`, label };
}

/** 模型选择只负责展示及交互，参数恢复、节点提交和模型记忆由调用方负责。 */
export const GenModelPicker = memo(function GenModelPicker({
    kind, isDark, isGenNodeToolbarCompact, usesGptStyleSizeUi, genNodeToolbarReservedPx,
    currentModel, currentModelConfig, allModels, availableModels, isModelHiddenInList, isModelOptionSelected,
    isModelDropdownOpen, modelDropdownButtonRef, modelDropdownMenuWidth, modelDropdownOptionKeys,
    selectedChannel, onSelectChannel, channels, footer, onToggle, onSelect,
}: Props) {
    useUiLanguage();
    const [searchQuery, setSearchQuery] = useState('');
    const [groupedAllActive, setGroupedAllActive] = useState(true);
    const visibility = useModelChannelVisibility();
    const configuredMap = useConfiguredChannelMap();
    const globalBaseUrl = useSyncExternalStore(subscribeEndpoint, getBaseUrl, getBaseUrl);
    const activeGateway = resolveActiveGatewayMeta(globalBaseUrl);

    useEffect(() => {
        if (!isModelDropdownOpen) {
            setSearchQuery('');
        }
    }, [isModelDropdownOpen]);

    const nonEmptyChannelValues = useMemo(
        () => (allModels && allModels.length > 0
            ? collectNonEmptyChannelValues(allModels, resolveGenModelChannel)
            : null),
        [allModels],
    );

    const hasChannelPicker = Boolean(selectedChannel && onSelectChannel);
    const canUseGroupedAll = Boolean(hasChannelPicker && allModels && allModels.length > 0);

    const handleManageChannels = () => {
        if (isModelDropdownOpen) onToggle();
        openCanvasFeaturePage('channels');
    };

    const channelMenu = useModelChannelMenuSlots(
        hasChannelPicker && selectedChannel && onSelectChannel
            ? {
                isDark,
                selected: selectedChannel,
                onSelect: onSelectChannel,
                channels: channels ?? (isTauriEnvironment() ? IMAGE_NODE_CHANNEL_TABS : GEN_MODEL_CHANNEL_TABS)
                    .filter(tab => tab.id !== 'replicate' || kind === 'video'),
                nonEmptyChannelValues,
                searchQuery,
                onSearchQueryChange: setSearchQuery,
                groupedAllActive: canUseGroupedAll ? groupedAllActive : false,
                onToggleGroupedAll: canUseGroupedAll ? setGroupedAllActive : undefined,
                onManageChannels: handleManageChannels,
            }
            : null,
    );

    const style = channelMenu.style;
    const isGroupedAllView = style === 'grouped' && canUseGroupedAll && groupedAllActive;
    const activeGatewayHidden = !isGroupedAllView
        && selectedChannel === 'platform'
        && isModelChannelManuallyHidden('platform', activeGateway.value, visibility);
    const emptyListText = activeGatewayHidden
        ? tUi('当前网关已隐藏，请先切换至其他可见网关')
        : undefined;

    const displayedModels = useMemo(() => {
        if (!isGroupedAllView || !allModels) return availableModels;
        const pooled = allModels.filter((model) => {
            if (getRunningHubToolModel(model.id)) return false;
            const ch = resolveGenModelChannel(model);
            if (ch === 'gemini-web') return false;
            if (ch === 'platform' && !isPlatformModelVisibleForGateway(model.id, activeGateway.id)) {
                return false;
            }
            return isModelChannelEnabledForAllView(ch, activeGateway.value, visibility, configuredMap);
        });
        return sortModelsByVendor(pooled);
    }, [isGroupedAllView, allModels, availableModels, activeGateway.id, activeGateway.value, visibility, configuredMap]);

    const minimalItems = useMemo<MinimalModelListItem<ModelDisplayConfig>[]>(() => {
        return displayedModels.map((m) => {
            const ch = resolveGenModelChannel(m);
            const label = formatCustomModelLabel(
                stripChannelFromModelLabel(
                    getModelProviderDisplayLabel(m.provider ?? ''),
                    isGroupedAllView ? ch : (selectedChannel ?? 'platform'),
                    activeGateway.id,
                ),
                m,
            );
            const isCustom = ch === 'custom';
            return {
                item: m,
                id: m.id,
                label,
                title: m.modelName || m.provider || label,
                subtitle: isCustom && m.modelName && m.modelName !== m.provider ? m.modelName : undefined,
                searchText: `${m.modelName || ''} ${m.provider || ''} ${m.id}`,
                channelKey: ch,
                channelLabel: resolveChannelBadgeLabel(ch, activeGateway.label),
                isCustom,
            };
        });
    }, [displayedModels, isGroupedAllView, selectedChannel, activeGateway.id, activeGateway.label]);

    const effectiveMenuWidth = style === 'pills'
        ? Math.min(Math.max(modelDropdownMenuWidth, 296), 320)
        : style === 'grouped'
            ? Math.min(Math.max(modelDropdownMenuWidth, 340), 372)
            : modelDropdownMenuWidth;

    const currentLabel = formatCustomModelLabel(currentModelConfig?.provider
        ? stripChannelFromModelLabel(
            getModelProviderDisplayLabel(currentModelConfig.provider),
            resolveGenModelChannel(currentModelConfig),
            activeGateway.id,
        )
        : 'Model', currentModelConfig);

    const useMinimalList = hasChannelPicker && (style === 'split' || style === 'pills' || style === 'grouped');

    return (
        <>
    {/* 模型选择下拉：该区域内滚轮不触发画布缩放（useCanvasZoom 通过 data-model-select-area 识别） */}
    <div
        className={`relative overflow-hidden shrink-0 ${
            isGenNodeToolbarCompact
                ? 'flex-1 min-w-0'
                : usesGptStyleSizeUi
                  ? 'flex-1 min-w-[180px]'
                  : 'flex-1 min-w-[180px]'
        }`}
        style={
            genNodeToolbarReservedPx > 0
                ? { maxWidth: `calc(100% - ${genNodeToolbarReservedPx}px)` }
                : undefined
        }
        data-model-select-area
    >
        <button
            ref={asElementRef(modelDropdownButtonRef)}
            data-gen-dropdown-type="model"
            data-qiaodoumayi-gen-model="true"
            title={currentModelConfig?.provider ? currentLabel : undefined}
            onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggle();
            }}
            onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
            }}
            className={`node-dropdown-button flex items-center gap-1 pl-1 py-1 rounded text-[13px] font-medium transition-colors border ${
                isGenNodeToolbarCompact && !usesGptStyleSizeUi
                    ? 'w-full max-w-full pr-1'
                    : 'w-full pr-2 gap-2'
            } ${
                isDark
                    ? 'bg-transparent hover:bg-white/5 text-white border-white/30'
                    : 'bg-transparent hover:bg-black/5 text-gray-900 border-gray-300'
            }`}
        >
            <ModelBrandLogo
                modelId={currentModel}
                kind={kind === 'video' ? 'video' : 'image'}
                isDark={isDark}
                config={currentModelConfig}
                isHidden={isModelHiddenInList?.(currentModel)}
                size={13}
                fallback={
                    kind === 'video' ? (
                        <Video size={13} className="shrink-0 block" aria-hidden />
                    ) : (
                        <ImageIcon size={13} className="shrink-0 block" aria-hidden />
                    )
                }
            />
            <span className="min-w-0 flex-1 truncate font-medium leading-normal self-center">
                {formatCustomModelLabel(currentLabel, currentModelConfig, true)}
            </span>
        </button>
        <GenNodePortalDropdownMenu
            open={isModelDropdownOpen}
            anchorRef={modelDropdownButtonRef}
            isDark={isDark}
            className="rounded-xl"
            menuWidth={effectiveMenuWidth}
            maxHeight={420}
            placement="above"
            scrollToSelectedKey={currentModel}
            scrollFamilyIds={GPT_IMAGE_2_MODEL_FAMILY_IDS}
            orderedOptionKeys={modelDropdownOptionKeys}
            sidebar={channelMenu.sidebar}
            header={channelMenu.header}
            footer={<>
                <button type="button" className="wb-model-entry" onMouseDown={e=>{e.preventDefault();e.stopPropagation();}}
                    onClick={e=>{e.stopPropagation();onToggle();window.dispatchEvent(new CustomEvent('workbench-models',{
                        detail:{kind:kind==='video'?'Video':'Image',select:onSelect}
                    }));}}>＋ 接入自己的{kind==='video'?'视频':'图片'}模型</button>{footer}
            </>}
        >
                {selectedChannel === 'gemini-web' && !isGroupedAllView ? (
                    <GeminiWebModelList image={kind === 'image'} video={kind === 'video'} value={currentModel} isDark={isDark} onSelect={onSelect} />
                ) : useMinimalList ? (
                    <MinimalModelList
                        items={minimalItems}
                        isDark={isDark}
                        grouped={style === 'grouped'}
                        showChannelBadge={isGroupedAllView}
                        searchQuery={searchQuery}
                        isSelected={isModelOptionSelected}
                        onSelect={(id) => onSelect(id)}
                        emptyText={emptyListText}
                        renderLogo={(m) => (
                            <ModelBrandLogo
                                modelId={m.id}
                                kind={kind === 'video' ? 'video' : 'image'}
                                isDark={isDark}
                                config={m}
                                isHidden={isModelHiddenInList?.(m.id)}
                                size={14}
                            />
                        )}
                    />
                ) : availableModels.length === 0 ? (
                    <div className={`px-2 py-3 text-center text-[11px] ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
                        {emptyListText || tUi("当前渠道下没有模型")}</div>
                ) : availableModels.map((m) => (
                    <button
                        key={m.id}
                        title={m.modelName || m.provider}
                        {...(isModelOptionSelected(m.id) ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                        {...{ [DROPDOWN_OPTION_KEY_ATTR]: m.id }}
                        onClick={() => {
                            onSelect(m.id);
                        }}
                        className={`w-full flex items-center gap-2 ${resolveGenModelChannel(m) === 'custom' ? 'min-h-8 py-2' : 'h-8'} px-2.5 rounded-lg text-left transition-colors ${
                            isDark
                                ? 'hover:bg-white/[0.06] text-zinc-100'
                                : 'hover:bg-black/[0.04] text-zinc-800'
                        } ${isModelOptionSelected(m.id) ? (isDark ? 'bg-white/[0.08] text-white' : 'bg-black/[0.05] text-zinc-900') : ''}`}
                    >
                        <span className="flex min-w-0 flex-1 items-center gap-2.5 leading-normal">
                            <ModelBrandLogo
                                modelId={m.id}
                                kind={kind === 'video' ? 'video' : 'image'}
                                isDark={isDark}
                                config={m}
                                isHidden={isModelHiddenInList?.(m.id)}
                                size={14}
                            />
                            <span className={`min-w-0 text-[12px] self-center ${resolveGenModelChannel(m) === 'custom' ? 'break-all leading-snug' : 'truncate leading-normal'}`}>
                                {formatCustomModelLabel(stripChannelFromModelLabel(getModelProviderDisplayLabel(m.provider ?? ''), selectedChannel ?? 'platform', activeGateway.id), m)}
                                {resolveGenModelChannel(m) === 'custom' && m.modelName && m.modelName !== m.provider && <span className="block text-[10px] opacity-55">{m.modelName}</span>}
                            </span>
                        </span>
                        {isModelOptionSelected(m.id) ? <Check size={13} className="shrink-0 opacity-90" aria-hidden /> : null}
                    </button>
                ))}
        </GenNodePortalDropdownMenu>
    </div>

        </>
    );
});
