/**
 * Chat 模型下拉（与文本节点「视觉反推」一致：Portal + provider 显示名）
 * 第三方模型显示品牌 Logo；不常用维持无 Logo（或 leadingIcon 回退）。
 */
import React, { useRef, useCallback, useLayoutEffect, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import type { ReasoningEffort, ReasoningEffortOption } from '../../utils/reasoningEffort';
import { apiConfigManager, API_ENDPOINTS } from '../../config';
import { sharedEndpointId } from '../../config/endpointConnections';
import { getChatModelProviderDisplayLabel, getModelProviderDisplayLabel } from '../../config/api.constants';
import { scrollDropdownMenuToSelected, DROPDOWN_OPTION_SELECTED_ATTR } from '../../utils/dropdownScrollToSelected';
import type { ModelBrandLogoKind } from '../../utils/resolveModelBrandLogo';
import { ModelBrandLogo } from './ModelBrandLogo';
import { MinimalModelList, type MinimalModelListItem } from './MinimalModelList';
import { useModelListDisplay } from '../../hooks/useModelListDisplay';
import { GenModelChannelBar, GenModelChannelRail, GenModelChannelSubBar, MODEL_CHANNEL_RAIL_WIDTH } from '../nodes/genImageVideo/GenModelChannelBar';
import { useModelChannelStyle } from '../../utils/modelChannelStyle';
import {
    collectNonEmptyChannelValues,
    isModelChannelEnabledForAllView,
    resolveChannelBadgeLabel,
    useConfiguredChannelMap,
    useModelChannelVisibility,
} from '../../utils/modelChannelVisibility';
import { sortModelsByVendor } from '../settings/settingsModelVendor';
import { openCanvasFeaturePage } from '../canvasFeatures/canvasFeatureTools';
import { bindVerticalEdgeFade } from '../../utils/scrollEdgeFade';
import { formatGenModelChannelLabel, useChatModelChannelFilter, useGenModelChannelFilter, useRestoreModelChannelOnOpen } from '../nodes/genImageVideo/useGenModelChannelFilter';
import { CHAT_MODEL_CHANNEL_TABS, TEXT_NODE_CHAT_CHANNEL_TABS, GEN_MODEL_CHANNEL_TABS, IMAGE_NODE_CHANNEL_TABS, formatCustomModelLabel, isChatModelChannelId, isPlatformModelVisibleForGateway, resolveChatModelChannel, resolveGenModelChannel, stripChannelFromModelLabel, type ChatModelChannelId, type ModelChannelTab } from '../../utils/genModelChannel';
import { antigravityVariant, isAntigravityModel } from '../../config/antigravityModels';
import { GEMINI_WEB_MUSIC_MODEL } from '../../config/geminiWebMusic';
import { geminiImageMode, geminiVideoMode, geminiWebMode } from '../../config/geminiWebModels';
import { GeminiWebModelList } from './GeminiWebModelList';
import { AntigravityModelList, useAntigravityVariants } from './AntigravityModelList';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';
import { groupOpenRouterModelVariants, isFreeOpenRouterModel } from '../../config/openRouterModels';
import { OpenRouterModelFamilyRow } from './OpenRouterModelFamilyRow';


export interface ChatModelConfig {
    id: string;
    type?: string;
    provider?: string;
    modelName?: string;
    url?: string;
}

export type ChatModelDropdownActive = { nodeId: string; type: string } | null;

/** 默认最多展示约 7 项，其余滚动（避免 Chat 等场景下列表占满整屏） */
const DEFAULT_MENU_MAX_HEIGHT = 240;
/** 高于 gen-music / gen-speech 等外部 Composer Host（10050），避免下拉被 Composer 内按钮行遮挡 */
const DEFAULT_MENU_Z_INDEX = 10100;

export interface ChatModelDropdownProps {
    /** 下拉作用域 id（节点 id 或 marker id 等，与 dropdownType 组合唯一） */
    scopeId: string;
    value: string;
    models: ChatModelConfig[];
    isDark: boolean;
    activeDropdown: ChatModelDropdownActive;
    setActiveDropdown: React.Dispatch<React.SetStateAction<ChatModelDropdownActive>>;
    onSelect: (modelId: string) => void;
    dropdownType?: string;
    disabled?: boolean;
    /** 覆盖按钮 title（锁定官方 DeepSeek 等） */
    buttonTitle?: string;
    buttonLabel?: string;
    className?: string;
    /** below：始终向下展开；above：始终向上展开；auto：空间不足时向上翻转（默认） */
    menuPlacement?: 'above' | 'below' | 'auto';
    /** start：菜单左缘对齐按钮；end：右缘对齐（右侧触发器避免被裁切） */
    menuAlign?: 'start' | 'end';
    menuMaxHeight?: number;
    /** 设为 false 时从顶部展示，保证置顶模型在长列表中可见。 */
    scrollToSelected?: boolean;
    /** Portal 菜单 z-index，需高于外部 Composer（10050） */
    menuZIndex?: number;
    /** default：节点内白底；transparent：画布顶栏等场景，亮色下也透明；bare：无框文字触发器 */
    buttonVariant?: 'default' | 'transparent' | 'bare';
    /** 可选的模型按钮前置图标（无品牌 Logo 时回退）。 */
    leadingIcon?: React.ReactNode;
    /** 不常用（隐藏）判定；不传则由 Logo 门禁读 localStorage */
    isModelHiddenInList?: (modelId: string) => boolean;
    menuClassName?: string;
    /** 默认 chat；智能改图等绘画模型传 image */
    logoKind?: ModelBrandLogoKind;
    /** 文本节点 / Chat 对话：显示 API / Codex / 官渠 单选渠道条 */
    showChannelBar?: boolean;
    /** 智能改图等绘画工具用画布图像渠道条 */
    channelKind?: 'chat' | 'gen';
    renderWebChannel?: (channel: 'flow-web' | 'gemini-web', search: string) => React.ReactNode;
    variant?: 'canvas' | 'harness';
    /** Display the model list inside an existing settings panel. */
    embedded?: boolean;
    buttonDetail?: React.ReactNode;
    menuFooter?: React.ReactNode;
    /** 传入后，模型列表下方多一行「思维」，点开是当前模型的档位子菜单，触发按钮上显示当前档位；不再需要单独的思维下拉 */
    effort?: ChatModelEffortConfig;
    /** Optional custom formatter for the compact effort label on the trigger button (return null to hide). */
    formatEffortChip?: (option: ReasoningEffortOption | undefined, value: ReasoningEffort) => string | null;
}

export interface ChatModelEffortConfig {
    value: ReasoningEffort;
    options: ReasoningEffortOption[];
    onSelect: (effort: ReasoningEffort) => void;
    unavailableMessage?: string;
    onRetry?: () => void;
}

export function ChatModelDropdown({
    scopeId,
    value,
    models,
    isDark,
    activeDropdown,
    setActiveDropdown,
    onSelect,
    dropdownType = 'chat-model',
    disabled = false,
    buttonTitle,
    buttonLabel,
    className = '',
    menuPlacement = 'auto',
    menuAlign = 'start',
    menuMaxHeight,
    scrollToSelected = true,
    menuZIndex = DEFAULT_MENU_Z_INDEX,
    buttonVariant = 'default',
    leadingIcon,
    isModelHiddenInList: isModelHiddenInListProp,
    menuClassName = '',
    logoKind = 'chat',
    showChannelBar = false,
    channelKind = 'chat',
    renderWebChannel,
    variant = 'canvas',
    embedded = false,
    buttonDetail,
    menuFooter,
    effort: suppliedEffort,
    formatEffortChip,
}: ChatModelDropdownProps) {
    useUiLanguage();
    const accountModel = antigravityVariant(value);
    const inlineAccountEffort = !!accountModel && dropdownType !== 'text-node-ai-composer-model';
    const { variants } = useAntigravityVariants(inlineAccountEffort && !!accountModel?.effort);
    const levels = variants.filter(v => v.family.id === accountModel?.family.id && v.effort && v.effortLabel);
    const effort: ChatModelEffortConfig | undefined = inlineAccountEffort
        ? accountModel.effort && levels.length > 1 ? {
            value: accountModel.effort,
            options: levels.map(v => ({ value: v.effort!, label: v.effortLabel! })),
            onSelect: level => { const match = levels.find(v => v.effort === level); if (match) onSelect(match.config.id); },
        } : undefined
        : suppliedEffort;
    const [effortOpen, setEffortOpen] = useState(false);
    const [effortPos, setEffortPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
    const effortRowRef = useRef<HTMLButtonElement>(null);
    const effortCloseTimer = useRef<number>(0);
    const effortOptionCount = effort?.options.length ?? 0;
    const openEffortFlyout = useCallback(() => {
        window.clearTimeout(effortCloseTimer.current);
        const row = effortRowRef.current;
        if (!row || typeof window === 'undefined') return;
        const rect = row.getBoundingClientRect();
        const menuRect = row.closest('.node-dropdown-menu')?.getBoundingClientRect() ?? rect;
        const width = 168;
        const pad = 8;
        const fitsRight = menuRect.right + 4 + width <= window.innerWidth - pad;
        const left = fitsRight ? menuRect.right + 4 : Math.max(pad, menuRect.left - 4 - width);
        const maxHeight = Math.max(window.innerHeight - pad * 2, 120);
        const estimated = Math.min(Math.max(effortOptionCount, 1) * 34 + 12, maxHeight);
        const top = Math.max(pad, Math.min(rect.top - 6, window.innerHeight - pad - estimated));
        setEffortPos({ left, top, maxHeight });
        setEffortOpen(true);
    }, [effortOptionCount]);
    const closeEffortFlyout = useCallback((delay = 120) => {
        window.clearTimeout(effortCloseTimer.current);
        effortCloseTimer.current = window.setTimeout(() => setEffortOpen(false), delay);
    }, []);
    const isHarness = variant === 'harness';
    const { isModelHiddenInList: isModelHiddenFromStorage } = useModelListDisplay();
    const isModelHiddenInList = isModelHiddenInListProp ?? isModelHiddenFromStorage;
    const isOpen = embedded || (activeDropdown?.nodeId === scopeId && activeDropdown.type === dropdownType);
    const listModels = useMemo(() => {
        return models.filter((m) => m.id === value || !isModelHiddenInList(m.id));
    }, [models, value, isModelHiddenInList]);
    const chatTabs = listModels.some(m => isAntigravityModel(m.id)) ? TEXT_NODE_CHAT_CHANNEL_TABS : CHAT_MODEL_CHANNEL_TABS;
    const hasGemini = models.some(m => geminiWebMode(m.id));
    const showFlow = Boolean(renderWebChannel);
    const webTabs = IMAGE_NODE_CHANNEL_TABS.filter(tab => (tab.id === 'flow-web' && showFlow) || (tab.id === 'gemini-web' && hasGemini));
    const channels = chatTabs.flatMap(tab => tab.id === 'openai' ? [tab, ...webTabs] : [tab]);
    const webVideos = listModels.some(model => geminiVideoMode(model.id));
    const webImages = listModels.some(model => geminiImageMode(model.id));
    const webMusic = listModels.some(model => model.id === GEMINI_WEB_MUSIC_MODEL);
    const useGenBar = showChannelBar && channelKind === 'gen';
    const genChannels = webImages || webVideos || webMusic ? IMAGE_NODE_CHANNEL_TABS : GEN_MODEL_CHANNEL_TABS;
    const chatFilterChannels = channels.filter(
        (tab): tab is ModelChannelTab<ChatModelChannelId> => isChatModelChannelId(tab.id),
    );
    const chatChannel = useChatModelChannelFilter(listModels, { channels: chatFilterChannels });
    const genChannel = useGenModelChannelFilter(listModels, { channels: genChannels });
    const channelState = useGenBar ? genChannel : chatChannel;
    const { visibleModels: channelModels, activeGatewayHidden } = channelState;
    const emptyListText = activeGatewayHidden
        ? tUi('当前网关已隐藏，请先切换至其他可见网关')
        : undefined;
    // Flow 只用于生成，浏览它时不改写其他对话菜单共用的渠道。
    const [browsingFlow, setBrowsingFlow] = useState(false);
    const selectedChannel = browsingFlow && showFlow ? 'flow-web' : channelState.selectedChannel;
    const onSelectChannel = (channel: string) => {
        const flow = showFlow && channel === 'flow-web';
        setBrowsingFlow(flow);
        if (!flow) (channelState.onSelectChannel as (channel: string) => void)(channel);
    };
    const [freeOnly, setFreeOnly] = useState(false);
    const openRouterFilters = showChannelBar && selectedChannel === 'openrouter';
    const availableMenuModels = showChannelBar ? channelModels : listModels;
    const menuModels = openRouterFilters && freeOnly ? availableMenuModels.filter(model => isFreeOpenRouterModel(model.id)) : availableMenuModels;
    const menuRows = useMemo(() => groupOpenRouterModelVariants(menuModels), [menuModels]);
    const selected = models.find((m) => m.id === value);
    useRestoreModelChannelOnOpen(isOpen && showChannelBar && !useGenBar, selected, chatChannel.onSelectChannel, resolveChatModelChannel);
    useRestoreModelChannelOnOpen(isOpen && useGenBar, selected, genChannel.onSelectChannel, resolveGenModelChannel);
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
    const formatChatLabel = (config?: ChatModelConfig | null) => {
        if (!config?.provider) return config?.id || '';
        if (resolveChatModelChannel(config) === 'custom') return formatCustomModelLabel(config.provider, config);
        if (useGenBar) return formatGenModelChannelLabel(config, gatewayId) || config.id;
        const raw = showChannelBar
            ? getModelProviderDisplayLabel(config.provider)
            : getChatModelProviderDisplayLabel(
                config.provider,
                config.id,
                isModelHiddenInList?.(config.id),
            );
        return stripChannelFromModelLabel(
            raw,
            showChannelBar ? resolveChatModelChannel(config) : 'platform',
            gatewayId,
        );
    };
    const selectedDisplayLabel = selected?.provider ? formatCustomModelLabel(formatChatLabel(selected), selected, true) : selected?.id || value || tUi("模型");
    const buttonRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const placementRef = useRef<'below' | 'above'>(menuPlacement === 'above' ? 'above' : 'below');
    const menuMinWidthRef = useRef(192);
    const effectiveMenuMaxHeight = menuMaxHeight ?? DEFAULT_MENU_MAX_HEIGHT;

    const channelStyle = useModelChannelStyle();
    const isSplitChannelStyle = channelStyle === 'split';
    const isSplitMenu = showChannelBar && isSplitChannelStyle && listModels.length > 0;
    const [searchQuery, setSearchQuery] = useState('');
    const [groupedAllActive, setGroupedAllActive] = useState(true);
    const visibility = useModelChannelVisibility();
    const configuredMap = useConfiguredChannelMap();

    useEffect(() => {
        if (!isOpen) { setSearchQuery(''); setBrowsingFlow(false); }
    }, [isOpen]);

    const resolveChannelForList = useGenBar ? resolveGenModelChannel : resolveChatModelChannel;
    const nonEmptyChannelValues = useMemo(() => {
        if (!showChannelBar) return null;
        const values = collectNonEmptyChannelValues(listModels, resolveChannelForList);
        if (showFlow) values.add('flow-web');
        return values;
    }, [showChannelBar, listModels, resolveChannelForList, showFlow]);

    const isGroupedAllView = showChannelBar && channelStyle === 'grouped' && groupedAllActive;

    useEffect(() => {
        if (!isOpen || !showChannelBar) return;
        const scroller = menuRef.current?.querySelector<HTMLElement>('[data-dropdown-list-scroll]');
        if (!scroller) return;
        return bindVerticalEdgeFade(scroller, 24);
    }, [isOpen, showChannelBar, selectedChannel, isGroupedAllView, channelStyle]);
    const minimalPoolModels = useMemo(() => {
        if (!isGroupedAllView) return menuModels;
        const pooled = listModels.filter((m) => {
            const ch = resolveChannelForList(m);
            if (ch === 'gemini-web' || ch === 'antigravity') return false;
            if (useGenBar && ch === 'platform' && !isPlatformModelVisibleForGateway(m.id, gatewayId)) return false;
            return isModelChannelEnabledForAllView(ch, activeGatewayValue, visibility, configuredMap);
        });
        return sortModelsByVendor(pooled);
    }, [isGroupedAllView, menuModels, listModels, resolveChannelForList, useGenBar, gatewayId, activeGatewayValue, visibility, configuredMap]);

    const minimalItems = useMemo<MinimalModelListItem<ChatModelConfig>[]>(() => {
        return minimalPoolModels.map((m) => {
            const ch = resolveChannelForList(m);
            const label = m.provider ? formatChatLabel(m) : m.id;
            const isCustom = ch === 'custom';
            return {
                item: m,
                id: m.id,
                label,
                title: m.modelName || m.provider || label,
                subtitle: isCustom && m.modelName && m.modelName !== m.provider ? m.modelName : undefined,
                searchText: `${m.modelName || ''} ${m.provider || ''} ${m.id}`,
                channelKey: ch,
                channelLabel: resolveChannelBadgeLabel(ch, activeGatewayLabel),
                isCustom,
            };
        });
    }, [minimalPoolModels, resolveChannelForList, gatewayId, activeGatewayLabel]);

    const handleManageChannels = () => {
        setActiveDropdown(null);
        openCanvasFeaturePage('channels');
    };

    const useMinimalChatList = showChannelBar
        && channelStyle !== 'bubbles'
        && !openRouterFilters
        && !(selectedChannel === 'gemini-web' && !isGroupedAllView && (!useGenBar || webImages || webVideos))
        && !(selectedChannel === 'antigravity' && !isGroupedAllView);

    const lockPlacement = useCallback(() => {
        const btn = buttonRef.current;
        if (!btn || typeof window === 'undefined') return;
        const rect = btn.getBoundingClientRect();
        const gap = 4;
        const viewportPad = 8;
        const estimatedMenuHeight = Math.min(
            Math.max(menuRows.length, 1) * 34 + 16 + (showChannelBar ? 48 : 0),
            effectiveMenuMaxHeight
        );
        const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPad;
        const spaceAbove = rect.top - gap - viewportPad;
        if (menuPlacement === 'below') {
            placementRef.current = 'below';
        } else if (menuPlacement === 'above') {
            placementRef.current = 'above';
        } else {
            placementRef.current =
                spaceBelow >= estimatedMenuHeight || spaceBelow >= spaceAbove
                    ? 'below'
                    : 'above';
        }
        const desiredWidth = showChannelBar
            ? (isSplitChannelStyle
                ? (isHarness ? 392 : 380)
                : channelStyle === 'pills'
                    ? (isHarness ? 320 : 304)
                    : channelStyle === 'grouped'
                        ? (isHarness ? 360 : 348)
                        : (isHarness ? 320 : 280))
            : Math.max(rect.width, isHarness ? 320 : 192);
        menuMinWidthRef.current = Math.min(window.innerWidth - 16, desiredWidth);
    }, [menuRows.length, menuPlacement, effectiveMenuMaxHeight, showChannelBar, isHarness, isSplitChannelStyle, channelStyle]);

    const syncMenuPosition = useCallback(() => {
        const btn = buttonRef.current;
        const menu = menuRef.current;
        if (!btn || !menu || typeof window === 'undefined') return;
        const rect = btn.getBoundingClientRect();
        const gap = 4;
        const viewportPad = 8;
        const openBelow = placementRef.current === 'below';
        menu.style.position = 'fixed';
        menu.style.minWidth = `${menuMinWidthRef.current}px`;
        menu.style.width = showChannelBar ? `${menuMinWidthRef.current}px` : '';
        menu.style.maxWidth = 'calc(100vw - 16px)';
        menu.style.zIndex = String(menuZIndex);
        menu.style.visibility = 'visible';
        const menuWidth = Math.min(
            Math.max(menu.offsetWidth || menuMinWidthRef.current, menuMinWidthRef.current),
            window.innerWidth - viewportPad * 2,
        );
        const preferredLeft = menuAlign === 'end'
            ? rect.right - menuWidth
            : rect.left - (isSplitMenu ? MODEL_CHANNEL_RAIL_WIDTH : 0);
        const maxLeft = window.innerWidth - viewportPad - menuWidth;
        menu.style.left = `${Math.min(Math.max(preferredLeft, viewportPad), Math.max(viewportPad, maxLeft))}px`;
        const available = openBelow
            ? Math.max(window.innerHeight - rect.bottom - gap - viewportPad, isHarness ? 0 : 120)
            : Math.max(rect.top - gap - viewportPad, isHarness ? 0 : 120);
        const nextHeight = Math.min(available, effectiveMenuMaxHeight);
        menu.style.maxHeight = `${nextHeight}px`;
        if (openBelow) {
            menu.style.top = `${rect.bottom + gap}px`;
            menu.style.bottom = '';
        } else {
            menu.style.top = '';
            menu.style.bottom = `${window.innerHeight - rect.top + gap}px`;
        }
    }, [effectiveMenuMaxHeight, menuAlign, menuZIndex, showChannelBar, isHarness, isSplitMenu]);

    useLayoutEffect(() => {
        if (!isOpen) return;
        if (embedded) {
            if (scrollToSelected) scrollDropdownMenuToSelected(menuRef.current);
            return;
        }
        lockPlacement();
        syncMenuPosition();
        if (scrollToSelected) scrollDropdownMenuToSelected(menuRef.current);
        else if (menuRef.current) menuRef.current.scrollTop = 0;
        // 仅在实际几何变化时重定位，替代「每帧 rAF 无限重排」：
        // 打开期间持续 getBoundingClientRect + 重写 style 会造成常量 layout/style 计算。
        const reposition = () => { if (isHarness || showChannelBar) lockPlacement(); syncMenuPosition(); };
        let observer: ResizeObserver | null = null;
        if (typeof ResizeObserver === 'function') {
            observer = new ResizeObserver(reposition);
            if (buttonRef.current) observer.observe(buttonRef.current);
            if (menuRef.current) observer.observe(menuRef.current);
        }
        window.addEventListener('resize', reposition);
        window.addEventListener('scroll', reposition, true);
        // 画布缩放 / 平移走 CSS transform，不触发 resize/scroll；逐帧比对锚点，位置变了才重排。
        let rafId = 0;
        let last = '';
        const track = () => {
            const rect = buttonRef.current?.getBoundingClientRect();
            if (rect) {
                const key = `${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.width)},${Math.round(rect.height)}`;
                if (last && key !== last) {
                    reposition();
                    setEffortOpen(false);
                }
                last = key;
            }
            rafId = requestAnimationFrame(track);
        };
        rafId = requestAnimationFrame(track);
        return () => {
            cancelAnimationFrame(rafId);
            observer?.disconnect();
            window.removeEventListener('resize', reposition);
            window.removeEventListener('scroll', reposition, true);
        };
    }, [isOpen, embedded, lockPlacement, syncMenuPosition, value, menuModels.length, scrollToSelected, isHarness, showChannelBar]);

    useEffect(() => {
        if (isOpen && isHarness && !embedded) menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    }, [isOpen, isHarness, embedded]);

    useEffect(() => {
        if (isOpen) return;
        window.clearTimeout(effortCloseTimer.current);
        setEffortOpen(false);
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen || embedded) return;
        const onDocPointerDown = (evt: PointerEvent) => {
            const target = evt.target as HTMLElement | null;
            if (!target) return;
            if (menuFooter && target.closest('[data-platform-group-picker-menu]')) return;
            if (target.closest('.model-source-popover')) return;
            if (target.closest('[data-effort-flyout]')) return;
            if (isHarness) {
                if (!buttonRef.current?.contains(target) && !menuRef.current?.contains(target)) setActiveDropdown(null);
                return;
            }
            if (
                target.closest('.node-dropdown-menu') ||
                target.closest('.node-dropdown-button') ||
                target.closest('[data-model-select-area]')
            ) {
                return;
            }
            setActiveDropdown(null);
        };
        const onEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') { setActiveDropdown(null); buttonRef.current?.focus(); }
        };
        window.addEventListener('pointerdown', onDocPointerDown, true);
        window.addEventListener('keydown', onEscape);
        return () => {
            window.removeEventListener('pointerdown', onDocPointerDown, true);
            window.removeEventListener('keydown', onEscape);
        };
    }, [isOpen, embedded, setActiveDropdown, isHarness, menuFooter]);

    const selectedLogo = selected ? (
        <ModelBrandLogo
            modelId={selected.id}
            kind={logoKind}
            isDark={isDark}
            config={selected}
            isHidden={isModelHiddenInList?.(selected.id)}
            size={13}
            fallback={leadingIcon}
        />
    ) : (
        leadingIcon
    );

    const menuContent = isOpen ? (
        <div
            ref={menuRef}
            className={`node-dropdown-menu text-node-chat-model-menu rounded-xl shadow-xl p-1.5 border scrollbar-hide ${
                isSplitMenu ? 'model-channel-split' : showChannelBar ? 'overflow-hidden flex flex-col' : 'overflow-y-auto'
            } ${
                isDark ? 'border-zinc-700' : 'border-zinc-200'
            } ${isDark ? 'is-dark' : ''} ${showChannelBar ? 'model-channel-menu' : ''} ${isHarness ? 'harness-picker harness-model-picker' : ''} ${menuClassName}`}
            role={embedded ? 'group' : isHarness ? 'dialog' : undefined}
            aria-label={isHarness ? tUi("选择对话模型") : undefined}
            style={embedded ? { maxHeight: effectiveMenuMaxHeight } : {
                position: 'fixed',
                visibility: 'hidden',
                zIndex: menuZIndex,
                backgroundColor: isHarness ? (isDark ? '#202020' : '#fafafa') : isDark ? '#1f1f1f' : '#ffffff',
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
        >
            <button type="button" className="wb-model-entry" onMouseDown={e=>{e.preventDefault();e.stopPropagation();}}
                onClick={e=>{e.stopPropagation();setActiveDropdown(null);
                    const kind=logoKind==='image'?'Image':logoKind==='video'?'Video':'Chat';
                    window.dispatchEvent(new CustomEvent('workbench-models',{detail:{kind,select:onSelect}}));
                }}>＋ 接入自己的模型</button>
            {listModels.length === 0 ? (
                <div className={`px-2 py-1.5 text-xs rounded-lg whitespace-nowrap ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
                    {tUi("请先在模型配置中添加 Chat 模型")}</div>
            ) : (
                <>
                    {isSplitMenu ? (
                        <GenModelChannelRail
                            isDark={isDark}
                            selected={selectedChannel}
                            onSelect={onSelectChannel}
                            channels={useGenBar ? genChannels : channels}
                            nonEmptyChannelValues={nonEmptyChannelValues}
                            onManageChannels={handleManageChannels}
                        />
                    ) : null}
                    <div className={isSplitMenu ? 'model-channel-main' : 'min-h-0 flex-1 flex flex-col overflow-hidden'}>
                    {isSplitMenu ? (
                        <GenModelChannelSubBar
                            menuZIndex={menuZIndex + 1}
                            isDark={isDark}
                            selected={selectedChannel}
                            searchQuery={searchQuery}
                            onSearchQueryChange={setSearchQuery}
                            extra={openRouterFilters ? (
                                <div className="openrouter-model-filters">
                                    <button type="button" aria-pressed={freeOnly} onClick={() => setFreeOnly(value => !value)}
                                        title="仅显示免费模型；联网等附加服务仍按平台规则计费">免费{freeOnly ? ' ✓' : ''}</button>
                                </div>
                            ) : undefined}
                        />
                    ) : showChannelBar ? (
                        <div className={openRouterFilters && channelStyle === 'bubbles' ? 'openrouter-model-menu-head' : 'shrink-0'}>
                            <GenModelChannelBar
                                menuZIndex={menuZIndex + 1}
                                isDark={isDark}
                                selected={selectedChannel}
                                onSelect={onSelectChannel}
                                channels={useGenBar ? genChannels : channels}
                                nonEmptyChannelValues={nonEmptyChannelValues}
                                searchQuery={searchQuery}
                                onSearchQueryChange={channelStyle !== 'bubbles' ? setSearchQuery : undefined}
                                groupedAllActive={isGroupedAllView}
                                onToggleGroupedAll={channelStyle === 'grouped' ? setGroupedAllActive : undefined}
                                onManageChannels={handleManageChannels}
                                extra={openRouterFilters && channelStyle !== 'bubbles' ? (
                                    <div className="openrouter-model-filters">
                                        <button type="button" aria-pressed={freeOnly} onClick={() => setFreeOnly(value => !value)}
                                            title="仅显示免费模型；联网等附加服务仍按平台规则计费">免费{freeOnly ? ' ✓' : ''}</button>
                                    </div>
                                ) : undefined}
                            />
                            {openRouterFilters && channelStyle === 'bubbles' && <div className="openrouter-model-filters">
                                <button type="button" aria-pressed={freeOnly} onClick={() => setFreeOnly(value => !value)}
                                    title="仅显示免费模型；联网等附加服务仍按平台规则计费">免费{freeOnly ? ' ✓' : ''}</button>
                            </div>}
                        </div>
                    ) : null}
                    <div
                        key={showChannelBar ? (isGroupedAllView ? 'all' : selectedChannel) : 'models'}
                        data-dropdown-list-scroll={showChannelBar ? 'true' : undefined}
                        data-scrollable={showChannelBar ? 'true' : undefined}
                        className={showChannelBar ? 'model-channel-results min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-hide' : undefined}
                    >
                    {renderWebChannel && !isGroupedAllView && (selectedChannel === 'flow-web' || selectedChannel === 'gemini-web') ? (
                        renderWebChannel(selectedChannel, searchQuery)
                    ) : selectedChannel === 'gemini-web' && showChannelBar && !isGroupedAllView && (!useGenBar || webImages || webVideos) ? (
                        <GeminiWebModelList image={useGenBar && webImages} video={useGenBar && webVideos} value={value} isDark={isDark} onSelect={id => { onSelect(id); setActiveDropdown(null); }} />
                    ) : selectedChannel === 'antigravity' && showChannelBar && !isGroupedAllView ? (
                        <AntigravityModelList models={menuModels} selected={value} isDark={isDark} onSelect={id => { onSelect(id); setActiveDropdown(null); }} />
                    ) : useMinimalChatList ? (
                        <MinimalModelList
                            items={minimalItems}
                            isDark={isDark}
                            grouped={channelStyle === 'grouped'}
                            showChannelBadge={isGroupedAllView}
                            searchQuery={searchQuery}
                            isSelected={(id) => value === id}
                            onSelect={(id) => {
                                onSelect(id);
                                setActiveDropdown(null);
                            }}
                            emptyText={emptyListText}
                            renderLogo={(m) => (
                                <ModelBrandLogo
                                    modelId={m.id}
                                    kind={logoKind}
                                    isDark={isDark}
                                    config={m}
                                    isHidden={isModelHiddenInList?.(m.id)}
                                    size={13}
                                />
                            )}
                            rowClassName={isHarness ? 'harness-picker-option' : ''}
                        />
                    ) : menuModels.length === 0 ? (
                        <div className={`px-2 py-3 text-center text-[11px] ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
                            {emptyListText || tUi("当前渠道下没有模型")}
                        </div>
                    ) : menuRows.map((row) => row.models.length > 1 ? (
                        <OpenRouterModelFamilyRow key={row.id} label={row.label!} models={row.models} value={value}
                            isDark={isDark} isHarness={isHarness} formatLabel={formatChatLabel}
                            onSelect={id => { onSelect(id); setActiveDropdown(null); }} />
                    ) : row.models.map((m) => (
                    <button
                        key={m.id}
                        type="button"
                        aria-pressed={isHarness ? value === m.id : undefined}
                        {...(value === m.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                        onClick={(e) => {
                            e.stopPropagation();
                            onSelect(m.id);
                            setActiveDropdown(null);
                        }}
                        className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-left text-xs transition-colors ${
                            isDark ? 'hover:bg-zinc-800 text-zinc-300' : 'hover:bg-zinc-100 text-zinc-700'
                        } ${value === m.id ? (isDark ? 'bg-zinc-800 text-white' : 'bg-zinc-100 text-zinc-900') : ''} ${isHarness ? 'harness-picker-option' : ''}`}
                    >
                        <ModelBrandLogo
                            modelId={m.id}
                            kind={logoKind}
                            isDark={isDark}
                            config={m}
                            isHidden={isModelHiddenInList?.(m.id)}
                            size={13}
                        />
                        <span className={`min-w-0 font-medium ${showChannelBar ? 'model-channel-option-label' : resolveChatModelChannel(m) === 'custom' ? 'whitespace-normal break-all' : 'whitespace-nowrap'}`} title={m.modelName || m.provider}>
                            {m.provider ? formatChatLabel(m) : m.id}
                            {resolveChatModelChannel(m) === 'custom' && m.modelName && m.modelName !== m.provider && <span className="block text-[10px] opacity-55">{m.modelName}</span>}
                        </span>
                        {isHarness && value === m.id && <Check size={14} />}
                    </button>
                    )))}
                    </div>
                    {effort && !browsingFlow && (selectedChannel === 'gemini-web') === Boolean(geminiWebMode(value)) && (isAntigravityModel(value) ? inlineAccountEffort && selectedChannel === 'antigravity' : selectedChannel !== 'antigravity') ? (
                        <div className="mt-1 shrink-0 pt-1" onMouseEnter={openEffortFlyout} onMouseLeave={() => closeEffortFlyout()}>
                            <button
                                ref={effortRowRef}
                                type="button"
                                aria-haspopup="menu"
                                aria-expanded={effortOpen}
                                onClick={(e) => { e.stopPropagation(); openEffortFlyout(); }}
                                onFocus={openEffortFlyout}
                                className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-left text-xs transition-colors ${effortOpen ? (isDark ? 'bg-zinc-800 text-white' : 'bg-zinc-100 text-zinc-900') : (isDark ? 'hover:bg-zinc-800 text-zinc-300' : 'hover:bg-zinc-100 text-zinc-700')} ${isHarness ? 'harness-picker-option' : ''}`}
                            >
                                <span className="flex-1 font-medium">{tUi(geminiWebMode(value) ? renderWebChannel ? '对话思考等级' : '思考等级' : '思维')}</span>
                                <span className="opacity-60">{tUi(effort.options.find((opt) => opt.value === effort.value)?.label || '')}</span>
                                <ChevronRight size={12} className="shrink-0 opacity-60" />
                            </button>
                            {effortOpen && effortPos && typeof document !== 'undefined' ? createPortal(
                                <div
                                    role="menu" data-effort-flyout
                                    className={`node-dropdown-menu text-node-chat-model-menu rounded-xl shadow-xl p-1.5 border overflow-y-auto scrollbar-hide ${isDark ? 'border-zinc-700 is-dark' : 'border-zinc-200'} ${isHarness ? 'harness-picker' : ''} ${menuClassName}`}
                                    style={{ position: 'fixed', left: effortPos.left, top: effortPos.top, width: 168, maxHeight: effortPos.maxHeight, zIndex: menuZIndex + 2, backgroundColor: isHarness ? (isDark ? '#202020' : '#fafafa') : isDark ? '#1f1f1f' : '#ffffff' }}
                                    onMouseEnter={() => window.clearTimeout(effortCloseTimer.current)}
                                    onMouseLeave={() => closeEffortFlyout()}
                                    onPointerDown={(e) => e.stopPropagation()}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onWheel={(e) => e.stopPropagation()}
                                >
                                    {effort.options.length === 0 ? (
                                        <div className="px-2 py-1 text-[11px] opacity-70">
                                            <p role="status">{effort.unavailableMessage || tUi('暂未读取到此模型的思考档位')}</p>
                                            {effort.onRetry ? <button type="button" className="mt-1 underline" onClick={(e) => { e.stopPropagation(); effort.onRetry?.(); }}>{tUi('重新读取档位')}</button> : null}
                                        </div>
                                    ) : effort.options.map((opt) => (
                                        <button
                                            key={opt.value}
                                            type="button"
                                            role="menuitemradio"
                                            aria-checked={effort.value === opt.value}
                                            onClick={(e) => { e.stopPropagation(); effort.onSelect(opt.value); setEffortOpen(false); setActiveDropdown(null); }}
                                            className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left text-xs transition-colors ${isDark ? 'hover:bg-zinc-800 text-zinc-300' : 'hover:bg-zinc-100 text-zinc-700'} ${effort.value === opt.value ? (isDark ? 'bg-zinc-800 text-white' : 'bg-zinc-100 text-zinc-900') : ''}`}
                                        >
                                            <span className="min-w-0 flex flex-col">
                                                <span className="font-medium whitespace-nowrap">{tUi(opt.label)}</span>
                                                {opt.description ? <span className="mt-0.5 text-[10px] leading-tight opacity-60">{tUi(opt.description)}</span> : null}
                                            </span>
                                            {effort.value === opt.value ? <Check size={13} className="shrink-0 opacity-90" /> : null}
                                        </button>
                                    ))}
                                </div>,
                                document.body,
                            ) : null}
                        </div>
                    ) : null}
                    {menuFooter}
                    </div>
                </>
            )}
        </div>
    ) : null;

    if (embedded) return menuContent;
    return (
        <div className={`relative overflow-hidden shrink-0 flex-1 min-w-0 ${className}`} data-model-select-area>
            <button
                ref={buttonRef}
                type="button"
                disabled={disabled}
                aria-label={isHarness ? tUi("选择对话模型") : undefined}
                aria-expanded={isOpen}
                aria-haspopup={isHarness ? 'dialog' : undefined}
                title={
                    buttonTitle
                        || (selected?.provider ? formatChatLabel(selected) : selected?.id)
                }
                onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (disabled) return;
                    setActiveDropdown(isOpen ? null : { nodeId: scopeId, type: dropdownType });
                }}
                onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                }}
                className={`node-dropdown-button w-full min-w-0 max-w-full flex items-center justify-between gap-1 text-xs outline-none transition-colors text-node-chat-select ${
                    buttonVariant === 'bare'
                        ? 'border-0 bg-transparent px-1 py-1'
                        : `rounded border px-2 py-1.5 ${buttonVariant === 'transparent' ? 'chat-select-transparent' : ''}`
                } ${
                    disabled
                        ? isDark
                            ? 'opacity-50 cursor-not-allowed bg-transparent text-white/50 border-transparent'
                            : buttonVariant === 'transparent' || buttonVariant === 'bare'
                              ? 'opacity-50 cursor-not-allowed bg-transparent text-zinc-400 border-transparent'
                              : 'opacity-50 cursor-not-allowed bg-zinc-100 text-zinc-400 border-zinc-200'
                        : buttonVariant === 'bare'
                          ? isDark
                            ? 'text-white/75 hover:text-white cursor-pointer'
                            : 'text-zinc-700 hover:text-zinc-900 cursor-pointer'
                          : isDark
                            ? 'bg-transparent hover:bg-white/5 text-white font-semibold border-white/30 cursor-pointer'
                            : buttonVariant === 'transparent'
                              ? 'bg-transparent hover:bg-black/5 border-zinc-300 text-zinc-900 font-semibold cursor-pointer'
                              : 'bg-white border-zinc-300 text-zinc-900 font-semibold cursor-pointer'
                }`}
            >
                {selectedLogo ? <span className="shrink-0 flex items-center">{selectedLogo}</span> : null}
                <span title={selected?.provider ? formatChatLabel(selected) : selected?.id} className={`min-w-0 truncate leading-normal ${buttonVariant === 'bare' ? 'font-normal' : 'font-semibold'}`}>
                    {listModels.length === 0
                        ? channelKind === 'gen' ? tUi("请先启用生成模型") : tUi("请添加 Chat 模型")
                        : buttonLabel ?? (inlineAccountEffort && effort ? accountModel.label : undefined) ?? (isFreeOpenRouterModel(value) ? selectedDisplayLabel.replace(/\s*·\s*免费$/, '') : selectedDisplayLabel)}
                </span>
                {buttonDetail && <span className="chat-model-button-detail">{buttonDetail}</span>}
                {effort && effort.options.length > 0 ? (() => {
                    const currentOption = effort.options.find((opt) => opt.value === effort.value) || effort.options[0];
                    const chipText = formatEffortChip ? formatEffortChip(currentOption, effort.value) : tUi(currentOption?.label || '');
                    return chipText ? <span className="shrink-0 text-[11px] font-normal opacity-60">{chipText}</span> : null;
                })() : null}
                <ChevronDown size={14} className={`shrink-0 opacity-70 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
            </button>
            {menuContent && typeof document !== 'undefined' ? createPortal(menuContent, document.body) : null}
        </div>
    );
}
