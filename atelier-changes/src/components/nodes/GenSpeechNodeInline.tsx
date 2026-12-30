import { RoundedSelect } from '../UI/RoundedSelect';
import React, { useState, useRef, useCallback, useEffect, useMemo, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import {
    ArrowUp, Loader2, AudioLines, SlidersHorizontal,
    Mic2, Check, Upload, Play, Square, ChevronDown, Plus, X, Wand2,
} from 'lucide-react';
import type { CanvasNode, Connection } from '../../types';
import type { ApiConfig } from '../../config/api.types';
import { AudioStripPlayer, InputImageAudioToolbar, InputImageAudioCropPanel, GenerationNodeOverlay } from '../UI';
import { PromptExpandButton } from './PromptExpandButton';
import { PromptComposerScrollShell } from './PromptComposerScrollShell';
import { GenConnectedImagesStrip } from './genImageVideo/GenConnectedImagesStrip';
import { AudioNodeSceneModelSelect } from './audio/AudioNodeSceneModelSelect';
import { useGenPromptLiveCanvasView } from '../../hooks/useGenPromptLiveCanvasView';
import { useFloatingPromptPanelBoundary } from '../../hooks/useFloatingPromptPanelBoundary';
import { useApplyCanvasLockedUiScale } from '../../hooks/useApplyCanvasLockedUiScale';
import { usePromptScrollContainer } from '../../hooks/usePromptScrollContainer';
import { resolveNodeApiKey } from '../../utils/nodeApiKeyResolver';
import { setNodeGeneratingVisual } from '../../utils/canvasNodeGeneratingVisual';
import { useNodeRuntimeGenerating } from '../../stores/taskRuntimeStore';
import { INPUT_IMAGE_AUDIO_TOOLBAR_TOP_OFFSET_PX, getInputImageAudioFormatLabel } from '../../utils/inputImageAudioStrip';
import { downloadAudioToUserFolder } from '../../utils/audioToMp3';
import { generateNodeDownloadFileName } from '../../utils/downloadFileName';
import {
    getCanvasNodeOssOriginalUrl,
    resolveInputImageUrlForDownstream,
    resolveNodeDownloadUrl,
} from '../../utils/globalOssMaterial';
import { showAppToast } from '../../utils/appToastBridge';
import { getJimengCliAudioModel, jimengCliAudioMaxChars, isJimengCliAudioModel, isJimengCliSeedAudioModel, jimengCliAudioNeedsVoice, JIMENG_CLI_AUDIO_SCENARIOS, resolveJimengCliAudioScenario } from '../../utils/jimengCliAudio';
import { listJimengCliVoices, type JimengCliVoice } from '../../services/jimengCliGeneration';
import { JimengCliVoiceLibrary } from './audio/JimengCliVoiceLibrary';
import { selectCanvasNodeForInteraction } from '../../utils/canvasSelectionGuard';
import { setGenPromptPanelOpen } from '../../utils/genPromptPanelOpenStore';
import { yieldToMain } from '../../utils/yieldToMain';
import {
    buildGenNodeRegenerateClearPatch,
    genNodeHasDisplayContent,
} from '../../utils/compactGenVersions';
import {
    MINIMAX_VOICE_PRESETS,
    MINIMAX_EMOTIONS,
    COMFLY_VOICE_CREATION_NOTICE,
    COMFLY_VOICE_REUSE_NOTICE,
    reusableMinimaxVoiceId,
    MINIMAX_SPEECH_MAX_CHARS,
    normalizeMinimaxSpeechModelId,
    isMinimaxMusicModel,
    isVoiceCloneSupportedModel,
    buildMinimaxCloneSourcePatch,
    uploadMinimaxVoiceFile,
    resolveMinimaxCloneSource,
    normalizeMinimaxVoiceCloneUploadFile,
    assertMinimaxVoiceCloneAudio,
    previewMinimaxVoice,
    formatMinimaxSpeechError,
    normalizeGenSpeechTaskMode,
    type MinimaxSpeechTaskMode,
} from '../../utils/minimaxSpeech';
import {
    DELETED_MODEL_IDS,
    isSeedAudioModel,
} from '../../config/api.constants';
import {
    SEED_AUDIO_FAL_FORMATS,
    SEED_AUDIO_FAL_MAX_AUDIO_REFS,
    SEED_AUDIO_FAL_MAX_PROMPT_CHARS,
    SEED_AUDIO_FAL_PRESET_VOICES,
    SEED_AUDIO_FAL_SAMPLE_RATES,
    clampSeedAudioFalLoudnessRate,
    clampSeedAudioFalPitchRate,
    clampSeedAudioFalSpeechRate,
    isSeedAudioFalModel,
    mapSeedAudioUiRateToFalSpeed,
    mapSeedAudioUiRateToFalVolume,
    normalizeSeedAudioFalFormat,
    normalizeSeedAudioFalMultilingual,
    normalizeSeedAudioFalSafetyChecker,
    normalizeSeedAudioFalSampleRate,
    normalizeSeedAudioFalVoice,
} from '../../utils/seedAudioFal';
import {
    SEED_AUDIO_15_FAL_FORMATS,
    SEED_AUDIO_15_FAL_MAX_AUDIO_REFS,
    SEED_AUDIO_15_FAL_MAX_PROMPT_CHARS,
    SEED_AUDIO_15_FAL_MODES,
    SEED_AUDIO_15_FAL_SAMPLE_RATES,
    isSeedAudio15FalModel,
    resolveSeedAudio15FalFormat,
    resolveSeedAudio15FalMode,
    resolveSeedAudio15FalSampleRate,
    seedAudio15FalInputError,
    seedAudio15FalModeNeedsVideo,
    seedAudio15FalModeSupportsProsody,
} from '../../utils/seedAudio15Fal';
import {
    SEED_AUDIO_VT_FAL_ENHANCEMENTS,
    SEED_AUDIO_VT_FAL_FORMATS,
    SEED_AUDIO_VT_FAL_LANGUAGES,
    SEED_AUDIO_VT_FAL_SAMPLE_RATES,
    isSeedAudioVideoTranslationFalModel,
    normalizeSeedAudioVtFalGlossaries,
    normalizeSeedAudioVtFalSafetyChecker,
    normalizeSeedAudioVtFalSubtitleUrl,
    resolveSeedAudioVtFalEnhancement,
    resolveSeedAudioVtFalFormat,
    resolveSeedAudioVtFalLanguage,
    resolveSeedAudioVtFalSampleRate,
} from '../../utils/seedAudioVideoTranslationFal';
import {
    SEED_AUDIO_SOON_FORMATS,
    SEED_AUDIO_SOON_MAX_AUDIO_REFS,
    SEED_AUDIO_SOON_MODES,
    SEED_AUDIO_SOON_SAMPLE_RATES,
    isSeedAudioSoonModel,
    resolveSeedAudioSoonFormat,
    resolveSeedAudioSoonMode,
    resolveSeedAudioSoonSampleRate,
    seedAudioSoonInputError,
    seedAudioSoonModeNeedsVideo,
} from '../../utils/seedAudioSoon';
import { getBlobFromUrl } from '../../utils/image';
import {
    GROK_VOICE_FAL_VOICE_OPTIONS,
    isGrokVoiceFalModel,
    previewGrokVoiceFal,
    resolveGrokVoiceFalVoice,
} from '../../utils/grokVoiceFal';
import {
    getQwenAudio3TtsFalLanguageOptions,
    getQwenAudio3TtsFalVoiceOptions,
    isQwenAudio3TtsFalModel,
    previewQwenAudio3TtsFal,
    resolveQwenAudio3TtsFalLanguage,
    resolveQwenAudio3TtsFalVoice,
} from '../../utils/qwenAudio3TtsFal';
import {
    HEYGEN_VOICE_FAL_LANGUAGE_OPTIONS,
    HEYGEN_VOICE_FAL_VOICE_OPTIONS,
    isHeygenVoiceFalModel,
    previewHeygenVoiceFal,
    resolveHeygenVoiceFalExpressiveness,
    resolveHeygenVoiceFalLanguage,
    resolveHeygenVoiceFalVoice,
} from '../../utils/heygenVoiceFal';
import {
    GEMINI_31_FLASH_TTS_FAL_DEFAULT_VOICE,
    GEMINI_31_FLASH_TTS_FAL_FORMAT_OPTIONS,
    GEMINI_31_FLASH_TTS_FAL_LANGUAGE_OPTIONS,
    GEMINI_31_FLASH_TTS_FAL_VOICE_OPTIONS,
    isGemini31FlashTtsFalModel,
    previewGemini31FlashTtsFal,
    resolveGemini31FlashTtsFalFormat,
    resolveGemini31FlashTtsFalLanguage,
    resolveGemini31FlashTtsFalStyleInstructions,
    resolveGemini31FlashTtsFalTemperature,
    resolveGemini31FlashTtsFalVoice,
    type Gemini31FlashTtsFalSpeaker,
} from '../../utils/gemini31FlashTtsFal';
import {
    isGemini38FlashTtsFalModel,
    previewGemini38FlashTtsFal,
    resolveGemini38FlashTtsFalSpeakers,
} from '../../utils/gemini38FlashTtsFal';
import {
    MINIMAX_SPEECH_FAL_VOICE_OPTIONS,
    isMinimaxSpeechFalCloneModel,
    isMinimaxSpeechFalCloneSupported,
    isMinimaxSpeechFalDesignModel,
    isMinimaxSpeechFalDesignSupported,
    isMinimaxSpeechFalModel,
    isMinimaxSpeechFalTtsModel,
    minimaxSpeechFalMaxChars,
    previewMinimaxSpeechFal,
    resolveMinimaxSpeechFalDesignPreviewText,
    resolveMinimaxSpeechFalTaskMode,
} from '../../utils/minimaxSpeechFal';
import type { ActiveReferenceStripRow } from './genImageVideo/GenConnectedImagesStrip';
import { getGenImageVideoOutputUrlAndAssetId } from '../../utils/genNodeOutputUrl';
import { isInputImageAudioNode } from '../../utils/inputImageAudioStrip';
import { scrollDropdownMenuToSelected, DROPDOWN_OPTION_SELECTED_ATTR } from '../../utils/dropdownScrollToSelected';
import { assetStore } from '../../utils/assetStore';
import { SPEECH_AUDIO_CACHE_SUBDIR } from '../../utils/speechAudioStorage';
import {
    extractOutputFromAgentNode,
    extractTextFromTextNode,
    collectDirectUpstreamTextAndAgentNodes,
    isGenNodePlaceholderPrompt,
    isSyncedUpstreamCopy,
    mergeGenNodePromptWithUpstream,
} from '../../utils/genNodeUpstreamText';
import {
    GEN_FLOATING_PROMPT_CARD_SURFACE_DARK,
    GEN_FLOATING_PROMPT_CARD_SURFACE_LIGHT,
    GEN_FLOATING_PROMPT_PANEL_CARD_CLASS,
    GEN_FLOATING_PROMPT_PANEL_HOST_CLASS,
    GEN_FLOATING_PROMPT_PANEL_HOST_STYLE,
    GEN_FLOATING_PROMPT_PROMPT_GROUP_CLASS,
    GEN_FLOATING_PROMPT_PROMPT_INNER_CLASS,
    GEN_FLOATING_PROMPT_COLLAPSED_PX,
    getCanvasLockedUiScale,
} from '../../constants/genPromptComposerLayout';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';
import { sharedEndpointId } from '../../config/endpointConnections';
import { getRunwareAudioTextLimit, getRunwareAudioVoices, isRunwareAudioModel, resolveRunwareAudioVoice } from '../../utils/runwareAudio';


type NodeDropdownActive = { nodeId: string; type: string } | null;

/** 折叠输入区高度与文字节点一致 */
const SPEECH_COMPOSER_COLLAPSED_PX = GEN_FLOATING_PROMPT_COLLAPSED_PX;
const PREVIEW_CLICK_MOVE_THRESHOLD_PX = 8;

function speechMenuItemClass(isDark: boolean, selected: boolean, disabled?: boolean) {
    if (disabled) {
        return `flex w-full items-start gap-2.5 rounded px-2 py-2 text-left opacity-45 cursor-not-allowed ${
            isDark ? 'text-zinc-500' : 'text-zinc-400'
        }`;
    }
    return `flex w-full items-start gap-2.5 rounded px-2 py-2 text-left transition-colors ${
        isDark
            ? `hover:bg-zinc-800 text-white ${selected ? 'bg-zinc-800' : ''}`
            : `hover:bg-zinc-100 text-zinc-900 ${selected ? 'bg-zinc-100' : ''}`
    }`;
}

function speechModelItemClass(isDark: boolean, selected: boolean) {
    return `w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded text-left transition-colors ${
        isDark
            ? `hover:bg-zinc-800 text-white ${selected ? 'bg-zinc-800' : ''}`
            : `hover:bg-zinc-100 text-zinc-900 ${selected ? 'bg-zinc-100' : ''}`
    }`;
}

interface GenSpeechNodeInlineProps {
    node: CanvasNode;
    isDark: boolean;
    view: { x: number; y: number; zoom: number };
    updateNode: (nodeId: string, updates: Partial<CanvasNode>) => void;
    apiConfigs: ApiConfig[];
    globalApiKey?: string;
    generate?: (node: CanvasNode) => void;
    connections?: Connection[];
    nodes?: CanvasNode[];
    setConnections?: React.Dispatch<React.SetStateAction<Connection[]>>;
    setSelectedNodeId?: React.Dispatch<React.SetStateAction<string | null>>;
    setSelectedNodeIds?: React.Dispatch<React.SetStateAction<Set<string>>>;
    /** 与绘画节点共用「生成动画」开关；关闭时用简约遮罩 */
    enableGenerationNodeAnimation?: boolean;
    onStartCompactRefCanvasPick?: (nodeId: string, mode?: 'default' | 'oref' | 'sref') => void;
    compactRefCanvasPickTargetId?: string | null;
}

const SPEECH_TASK_OPTIONS: Array<{
    id: MinimaxSpeechTaskMode;
    label: string;
    desc: string;
    icon: React.ReactNode;
}> = [
    { id: 'tts', label: '文字转语音', desc: '生成具有情感控制的语音', icon: <AudioLines size={16} className="text-white" /> },
    { id: 'voice-clone', label: '音色复刻', desc: '上传音频克隆音色并试听', icon: <Mic2 size={16} className="text-white" /> },
];

const SPEECH_DESIGN_TASK_OPTION: {
    id: MinimaxSpeechTaskMode;
    label: string;
    desc: string;
    icon: React.ReactNode;
} = { id: 'voice-design', label: '音色设计', desc: '用文字描述生成全新音色并试听', icon: <Wand2 size={16} className="text-white" /> };

function getVoicePreset(voiceId: string, fal = false) {
    const list = fal ? MINIMAX_SPEECH_FAL_VOICE_OPTIONS : MINIMAX_VOICE_PRESETS;
    return list.find(v => v.id === voiceId)
        || (fal && voiceId
            ? { id: voiceId, name: '复刻音色', gradient: 'from-emerald-600 to-teal-800' }
            : list[0]);
}

const SpeechPortalMenu: React.FC<{
    open: boolean;
    anchorRef: React.RefObject<HTMLElement | null>;
    isDark: boolean;
    menuWidth?: number;
    maxHeight?: number;
    scrollKey?: string;
    children: React.ReactNode;
}> = ({ open, anchorRef, isDark, menuWidth = 240, maxHeight = 280, scrollKey, children }) => {
    useUiLanguage();
    const menuRef = useRef<HTMLDivElement>(null);

    const syncPosition = useCallback(() => {
        const anchor = anchorRef.current;
        const menu = menuRef.current;
        if (!anchor || !menu || !open || typeof window === 'undefined') return;
        const rect = anchor.getBoundingClientRect();
        const gap = 4;
        const viewportPad = 8;
        const spaceAbove = rect.top - gap - viewportPad;
        menu.style.position = 'fixed';
        menu.style.left = `${rect.left}px`;
        menu.style.width = `${menuWidth}px`;
        menu.style.minWidth = `${menuWidth}px`;
        menu.style.maxWidth = `${menuWidth}px`;
        menu.style.zIndex = '10050';
        menu.style.top = '';
        menu.style.bottom = `${window.innerHeight - rect.top + gap}px`;
        menu.style.maxHeight = `${Math.min(Math.max(spaceAbove, 120), maxHeight)}px`;
    }, [anchorRef, maxHeight, menuWidth, open]);

    useLayoutEffect(() => {
        if (!open) return;
        syncPosition();
        let rafId = 0;
        const tick = () => {
            syncPosition();
            rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(rafId);
    }, [open, syncPosition]);

    useLayoutEffect(() => {
        if (!open) return;
        scrollDropdownMenuToSelected(menuRef.current);
    }, [open, scrollKey]);

    if (!open || typeof document === 'undefined') return null;

    return createPortal(
        <div
            ref={menuRef}
            data-gen-node-portal-dropdown="true"
            className={`node-dropdown-menu rounded-2xl shadow-xl p-1 border overflow-y-auto overscroll-contain scrollbar-hide ${
                isDark ? 'bg-[#1f1f1f] border-zinc-700' : 'bg-white border-zinc-200'
            }`}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
        >
            {children}
        </div>,
        document.body,
    );
};

function speechPickItemClass(isDark: boolean, selected: boolean) {
    return `flex w-full items-center gap-2 rounded-[12px] p-2 text-left text-xs transition-colors ${
        isDark
            ? `hover:bg-zinc-800 text-zinc-300 ${selected ? 'bg-zinc-800 text-white' : ''}`
            : `hover:bg-zinc-100 text-zinc-700 ${selected ? 'bg-zinc-100 text-zinc-900' : ''}`
    }`;
}

const SpeechRoundedPick: React.FC<{
    label: string;
    value: string;
    options: ReadonlyArray<{ value: string; label: string }>;
    isDark: boolean;
    mutedClass: string;
    onChange: (value: string) => void;
}> = ({ label, value, options, isDark, mutedClass, onChange }) => {
    useUiLanguage();
    const btnRef = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const current = options.find((opt) => opt.value === value)?.label || value;
    return (
        <div>
            <span className={mutedClass}>{label}</span>
            <button
                ref={btnRef}
                type="button"
                onClick={(e) => { e.stopPropagation(); setOpen((prev) => !prev); }}
                onMouseDown={(e) => e.stopPropagation()}
                className={`mt-1 flex w-full items-center justify-between gap-2 rounded-[12px] border px-2 py-1.5 text-left text-xs ${
                    isDark ? 'border-white/20 text-white' : 'border-zinc-300 text-zinc-900'
                }`}
            >
                <span className="truncate">{current}</span>
                <ChevronDown size={12} className="shrink-0 opacity-70" />
            </button>
            <SpeechPortalMenu open={open} anchorRef={btnRef} isDark={isDark} menuWidth={220} maxHeight={280} scrollKey={value}>
                {options.map((opt) => (
                    <button
                        key={opt.value || 'none'}
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onChange(opt.value); setOpen(false); }}
                        className={speechPickItemClass(isDark, opt.value === value)}
                    >
                        <span className="truncate">{tUi(opt.label)}</span>
                    </button>
                ))}
            </SpeechPortalMenu>
        </div>
    );
};

export const GenSpeechNodeInline: React.FC<GenSpeechNodeInlineProps> = ({
    node,
    isDark,
    view,
    updateNode,
    apiConfigs,
    globalApiKey = '',
    generate,
    connections = [],
    nodes = [],
    setConnections,
    setSelectedNodeId,
    setSelectedNodeIds,
    enableGenerationNodeAnimation = true,
    onStartCompactRefCanvasPick,
    compactRefCanvasPickTargetId = null,
}) => {
    useUiLanguage();
    const isCanvasReferencePickActive = compactRefCanvasPickTargetId === node.id;
    const handleStartCanvasReferencePick = useCallback(() => {
        onStartCompactRefCanvasPick?.(node.id, 'default');
    }, [node.id, onStartCompactRefCanvasPick]);
    const rootRef = useRef<HTMLDivElement>(null);
    const shellAnchorRef = useRef<HTMLDivElement>(null);
    const taskBtnRef = useRef<HTMLButtonElement>(null);
    const voiceBtnRef = useRef<HTMLButtonElement>(null);
    const languageBtnRef = useRef<HTMLButtonElement>(null);
    const settingsBtnRef = useRef<HTMLButtonElement>(null);
    const emotionBtnRef = useRef<HTMLButtonElement>(null);
    const textRef = useRef<HTMLTextAreaElement>(null);
    const cloneFileRef = useRef<HTMLInputElement>(null);
    const speechSeedanceMaterialInputRef = useRef<HTMLInputElement>(null);
    const speechSeedanceReplaceIndexRef = useRef<number | null>(null);
    const previewPtrRef = useRef<{ x: number; y: number } | null>(null);
    const previewListenersRef = useRef<{ move: (e: MouseEvent) => void; up: (e: MouseEvent) => void } | null>(null);
    const voicePreviewAudioRef = useRef<HTMLAudioElement | null>(null);
    const voicePreviewCacheRef = useRef<Map<string, string>>(new Map());
    const [voicePreviewLoadingId, setVoicePreviewLoadingId] = useState<string | null>(null);
    const [voicePreviewPlayingId, setVoicePreviewPlayingId] = useState<string | null>(null);
    const [isStripSelected, setIsStripSelected] = useState(false);
    const [emotionPickerOpen, setEmotionPickerOpen] = useState(false);
    const [seedFormatPickerOpen, setSeedFormatPickerOpen] = useState(false);
    const [seedSampleRatePickerOpen, setSeedSampleRatePickerOpen] = useState(false);
    const [geminiFormatPickerOpen, setGeminiFormatPickerOpen] = useState(false);
    /** 语速/音量/音调：拖动中只用本地 draft，松手再写 settings，避免每帧 saveSettings 卡顿 */
    const [seedRateDraft, setSeedRateDraft] = useState<{
        speech: number;
        loudness: number;
        pitch: number;
    } | null>(null);
    const seedRateDraftRef = useRef(seedRateDraft);
    seedRateDraftRef.current = seedRateDraft;
    const [activeDropdown, setActiveDropdown] = useState<NodeDropdownActive>(null);
    const seedFormatBtnRef = useRef<HTMLButtonElement>(null);
    const seedSampleRateBtnRef = useRef<HTMLButtonElement>(null);
    const geminiFormatBtnRef = useRef<HTMLButtonElement>(null);

    const clearPreviewPointerListeners = useCallback(() => {
        const listeners = previewListenersRef.current;
        if (!listeners) return;
        window.removeEventListener('mousemove', listeners.move);
        window.removeEventListener('mouseup', listeners.up);
        previewListenersRef.current = null;
        previewPtrRef.current = null;
    }, []);

    const [text, setText] = useState(node.prompt || '');
    const [showUpstreamTextPreview, setShowUpstreamTextPreview] = useState(false);
    const [isComposerOpen, setIsComposerOpenState] = useState(
        () => Boolean(node.settings?.speechComposerOpen ?? node.settings?.speechPromptOpen),
    );
    const speechPromptExpanded = Boolean(node.settings?.speechPromptExpanded);

    useEffect(() => {
        setIsComposerOpenState(Boolean(node.settings?.speechComposerOpen ?? node.settings?.speechPromptOpen));
    }, [node.settings?.speechComposerOpen, node.settings?.speechPromptOpen]);

    const promptCanvasView = useGenPromptLiveCanvasView(view, isComposerOpen);
    const z1 = Number(promptCanvasView.zoom || 1);
    const speechPromptZoomCompScale = getCanvasLockedUiScale(z1);
    const speechPromptPanelHostRef = useRef<HTMLDivElement | null>(null);
    const speechPromptBoundary = useFloatingPromptPanelBoundary({
        hostRef: speechPromptPanelHostRef,
        open: isComposerOpen && (!compactRefCanvasPickTargetId || isCanvasReferencePickActive),
        zoom: promptCanvasView.zoom,
        remeasureKey: `${Math.round(promptCanvasView.x)}:${Math.round(promptCanvasView.y)}:${speechPromptExpanded ? 1 : 0}`,
    });

    const speechComposerZoomCompRef = useRef<HTMLDivElement | null>(null);
    const speechComposerZoomCompInnerStyle = useMemo((): React.CSSProperties => ({
        transition: 'none',
    }), []);
    useApplyCanvasLockedUiScale(speechComposerZoomCompRef, '50% 0%', isComposerOpen);

    const handleComposerHostWheel = useCallback((e: React.WheelEvent) => {
        e.stopPropagation();
        const scrollEl = (e.currentTarget as HTMLElement).querySelector('[data-scrollable="true"]') as HTMLElement | null;
        if (!scrollEl) return;
        const maxScroll = scrollEl.scrollHeight - scrollEl.clientHeight;
        if (maxScroll <= 0) return;
        e.preventDefault();
        scrollEl.scrollTop = Math.max(0, Math.min(maxScroll, scrollEl.scrollTop + e.deltaY));
    }, []);

    const { connectedUpstreamTextNodes, connectedAgentNodes } = useMemo(() => {
        const collected = collectDirectUpstreamTextAndAgentNodes(node.id, connections, nodes);
        return {
            connectedUpstreamTextNodes: collected.textNodes,
            connectedAgentNodes: collected.agentNodes,
        };
    }, [connections, nodes, node.id]);

    const textFromUpstream = useMemo(() => {
        const nodeIdMap = new Map(nodes.map(n => [n.id, n]));
        const parts: string[] = [];
        const seen = new Set<string>();
        for (const conn of connections) {
            if (conn.to !== node.id) continue;
            if (conn.inputType && conn.inputType !== 'default' && conn.inputType !== 'veo_start' && conn.inputType !== 'veo_end') continue;
            if (seen.has(conn.from)) continue;
            const source = nodeIdMap.get(conn.from);
            if (!source) continue;
            if (source.type === 'text-node' || source.type === 'novel-input') {
                seen.add(source.id);
                const t = extractTextFromTextNode(nodeIdMap.get(source.id) || source);
                if (t) parts.push(t);
            } else if (source.type === 'custom-agent') {
                seen.add(source.id);
                const t = extractOutputFromAgentNode(nodeIdMap.get(source.id) || source);
                if (t) parts.push(t);
            }
        }
        return parts.join('\n\n');
    }, [connections, nodes, node.id]);

    const upstreamPromptTrimmed = textFromUpstream.trim();
    const localPromptTrimmed = (node.prompt || text).trim();
    const hasUserOnlyPrompt =
        Boolean(localPromptTrimmed) &&
        !isGenNodePlaceholderPrompt(localPromptTrimmed) &&
        (!upstreamPromptTrimmed || localPromptTrimmed !== upstreamPromptTrimmed);
    const hidePromptWhenUpstreamConnected =
        !hasUserOnlyPrompt &&
        (connectedUpstreamTextNodes.length > 0 || connectedAgentNodes.length > 0);

    useEffect(() => {
        if (!upstreamPromptTrimmed) {
            setShowUpstreamTextPreview(false);
        }
    }, [upstreamPromptTrimmed]);

    const showUpstreamPromptPreview = showUpstreamTextPreview && Boolean(upstreamPromptTrimmed);
    const composerPromptValue = showUpstreamPromptPreview
        ? upstreamPromptTrimmed
        : hidePromptWhenUpstreamConnected
          ? ''
          : text;
    const hasUpstreamTextConnection = upstreamPromptTrimmed.length > 0;
    const handleRemoveUpstreamNode = useCallback(
        (sourceNodeId: string, e?: React.MouseEvent) => {
            e?.preventDefault();
            e?.stopPropagation();
            const id = String(sourceNodeId || '').trim();
            if (!id || !setConnections) return;
            setConnections((prev) =>
                prev.filter((conn) => !(conn.to === node.id && conn.from === id)),
            );
        },
        [node.id, setConnections],
    );
    const mergedSpeechText = useMemo(
        () => mergeGenNodePromptWithUpstream(localPromptTrimmed, upstreamPromptTrimmed, hasUpstreamTextConnection),
        [localPromptTrimmed, upstreamPromptTrimmed, hasUpstreamTextConnection],
    );

    const speechModels = useMemo(() => {
        const seen = new Set<string>();
        return apiConfigs.filter(c => {
            if (c.type !== 'Speech') return false;
            if (DELETED_MODEL_IDS.includes(c.id)) return false;
            const key = isSeedAudioModel(c.id) || isSeedAudio15FalModel(c.id) || isSeedAudioVideoTranslationFalModel(c.id) || isSeedAudioSoonModel(c.id) || isGrokVoiceFalModel(c.id) || isQwenAudio3TtsFalModel(c.id) || isHeygenVoiceFalModel(c.id) || isGemini31FlashTtsFalModel(c.id) || isGemini38FlashTtsFalModel(c.id) || isMinimaxSpeechFalModel(c.id)
                ? c.id
                : normalizeMinimaxSpeechModelId(c.id);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }, [apiConfigs]);

    const taskModeRaw = normalizeGenSpeechTaskMode(node.settings?.speechTaskMode);
    const speechAudioCropMode = Boolean(node.settings?.speechAudioCropMode);
    const audioPlaybackRate =
        typeof node.settings?.speechAudioPlaybackRate === 'number'
            ? (node.settings.speechAudioPlaybackRate as number)
            : 1;

    const filteredSpeechModels = useMemo(
        () => speechModels.filter(m => !isMinimaxMusicModel(m.id)),
        [speechModels],
    );

    const rawSelectedModel =
        (node.settings?.model as string) ||
        filteredSpeechModels[0]?.id ||
        'speech-2.6-hd';
    const isSeedAudio = isSeedAudioModel(rawSelectedModel);
    const isSeedAudioFal = isSeedAudioFalModel(rawSelectedModel);
    const isSeedAudio15Fal = isSeedAudio15FalModel(rawSelectedModel);
    const seedAudio15FalMode = resolveSeedAudio15FalMode(node.settings?.seedAudio15FalMode);
    const seedAudio15FalFormat = resolveSeedAudio15FalFormat(node.settings?.seedAudio15FalFormat);
    const seedAudio15FalSampleRate = resolveSeedAudio15FalSampleRate(node.settings?.seedAudio15FalSampleRate, seedAudio15FalFormat);
    const seedAudio15FalStems = Array.isArray(node.settings?.seedAudio15FalStems)
        ? (node.settings.seedAudio15FalStems as Array<{ name?: unknown; description?: unknown; url?: unknown }>)
              .map((s) => ({ name: String(s?.name || ''), description: String(s?.description || ''), url: String(s?.url || '') }))
              .filter((s) => s.url)
        : [];
    const seedAudioFalVoice = normalizeSeedAudioFalVoice(node.settings?.seedAudioFalVoice);
    const seedAudioFalMultilingual = normalizeSeedAudioFalMultilingual(node.settings?.seedAudioFalMultilingual);
    const seedAudioEnableSafetyChecker = normalizeSeedAudioFalSafetyChecker(node.settings?.seedAudioEnableSafetyChecker);
    const isSeedAudioVt = isSeedAudioVideoTranslationFalModel(rawSelectedModel);
    const seedAudioVtLanguage = resolveSeedAudioVtFalLanguage(node.settings?.seedAudioVtLanguage);
    const seedAudioVtEnhancement = resolveSeedAudioVtFalEnhancement(node.settings?.seedAudioVtEnhancement);
    const seedAudioVtFormat = resolveSeedAudioVtFalFormat(node.settings?.seedAudioVtFormat);
    const seedAudioVtSampleRate = resolveSeedAudioVtFalSampleRate(node.settings?.seedAudioVtSampleRate, seedAudioVtFormat);
    const seedAudioVtSubtitleUrl = normalizeSeedAudioVtFalSubtitleUrl(node.settings?.seedAudioVtSubtitleUrl);
    const seedAudioVtGlossaries = normalizeSeedAudioVtFalGlossaries(node.settings?.seedAudioVtGlossaries);
    const seedAudioVtSafetyChecker = normalizeSeedAudioVtFalSafetyChecker(node.settings?.seedAudioEnableSafetyChecker);
    const seedAudioVtVideoUrl = String(node.settings?.seedAudioVtVideoUrl || '').trim();
    const seedAudioVtSubtitlesUrl = String(node.settings?.seedAudioVtSubtitlesUrl || '').trim();
    const seedAudioVtSourceSubtitlesUrl = String(node.settings?.seedAudioVtSourceSubtitlesUrl || '').trim();
    const isSeedAudioSoon = isSeedAudioSoonModel(rawSelectedModel);
    const seedAudioSoonMode = resolveSeedAudioSoonMode(node.settings?.seedAudioSoonMode);
    const seedAudioSoonFormat = resolveSeedAudioSoonFormat(node.settings?.seedAudioSoonFormat);
    const seedAudioSoonSampleRate = resolveSeedAudioSoonSampleRate(node.settings?.seedAudioSoonSampleRate, seedAudioSoonFormat);
    const seedAudioSoonStems = Array.isArray(node.settings?.seedAudioSoonStems)
        ? (node.settings.seedAudioSoonStems as Array<{ name?: unknown; url?: unknown }>)
              .map((s) => ({ name: String(s?.name || ''), url: String(s?.url || '') }))
              .filter((s) => s.url)
        : [];
    const isGrokVoice = isGrokVoiceFalModel(rawSelectedModel);
    const isQwenTts = isQwenAudio3TtsFalModel(rawSelectedModel);
    const isHeygen = isHeygenVoiceFalModel(rawSelectedModel);
    const isGemini31Tts = isGemini31FlashTtsFalModel(rawSelectedModel);
    const isGemini38Tts = isGemini38FlashTtsFalModel(rawSelectedModel);
    const isGeminiTts = isGemini31Tts || isGemini38Tts;
    const isMinimaxFal = isMinimaxSpeechFalModel(rawSelectedModel);
    const isMinimaxFalTts = isMinimaxSpeechFalTtsModel(rawSelectedModel);
    const isMinimaxFalClone = isMinimaxSpeechFalCloneModel(rawSelectedModel);
    const isMinimaxFalDesign = isMinimaxSpeechFalDesignModel(rawSelectedModel);
    const isJimengCliAudio = isJimengCliAudioModel(rawSelectedModel);
    const jimengCliScenario = resolveJimengCliAudioScenario(rawSelectedModel, node.settings?.jimengCliAudioScenario);
    const jimengCliVoiceName = String(node.settings?.jimengCliVoiceName || '').trim();
    const isJimengAudio15 = getJimengCliAudioModel(rawSelectedModel)?.model === 'seed_audio_v1_5';
    const jimengCliNeedsVoice = jimengCliAudioNeedsVoice(rawSelectedModel, jimengCliScenario);
    const isRunwareAudio = isRunwareAudioModel(rawSelectedModel);
    const runwareVoices = isRunwareAudio ? getRunwareAudioVoices(rawSelectedModel) : [];
    const runwareVoiceId = resolveRunwareAudioVoice(rawSelectedModel, node.settings?.voiceId) || '';
    const runwareVoiceLabel = runwareVoices.find((v) => v.id === runwareVoiceId)?.name || runwareVoiceId;
    const isCustomAudio = rawSelectedModel.startsWith('custom-workbench-');
    const extraProtocol = isCustomAudio ? apiConfigs.find(c=>c.id===rawSelectedModel)?.workbenchExtra : undefined;
    const isDedicatedSpeech = isCustomAudio || isRunwareAudio || isSeedAudio || isSeedAudio15Fal || isSeedAudioVt || isSeedAudioSoon || isGrokVoice || isQwenTts || isHeygen || isGeminiTts || isJimengCliAudio;
    const showSpeechTaskSelect = !isDedicatedSpeech && !isMinimaxFalClone && !isMinimaxFalDesign;
    const model = isDedicatedSpeech || isMinimaxFal
        ? String(rawSelectedModel).trim()
        : normalizeMinimaxSpeechModelId(rawSelectedModel);
    const taskMode: MinimaxSpeechTaskMode = isDedicatedSpeech
        ? 'tts'
        : isMinimaxFal
            ? resolveMinimaxSpeechFalTaskMode(rawSelectedModel, taskModeRaw)
            : taskModeRaw === 'voice-design'
                ? 'tts'
                : taskModeRaw;
    const voiceId = (node.settings?.voiceId as string) || 'male-qn-qingse';
    const audioUrl = (node.settings?.audioUrl as string) || (node.content as string) || '';
    // 生成态补丁可能被合并；订阅任务起止，不依赖节点布尔值或音频 URL 发生变化。
    const runtimeGenerating = useNodeRuntimeGenerating(node.id);
    const isGenerating = runtimeGenerating || Boolean(node.isGenerating || node.settings?.isGenerating);
    const showGeneratingUi = isGenerating;
    const errorMsg = formatMinimaxSpeechError(node.errorMsg || (node.settings?.error as string) || '');
    const charCount = mergedSpeechText.length;
    const grokVoiceId = resolveGrokVoiceFalVoice(voiceId);
    const grokVoiceLabel = GROK_VOICE_FAL_VOICE_OPTIONS.find((v) => v.id === grokVoiceId)?.name || '默认';
    const qwenVoiceOptions = getQwenAudio3TtsFalVoiceOptions(rawSelectedModel);
    const qwenLanguageOptions = getQwenAudio3TtsFalLanguageOptions(rawSelectedModel);
    const qwenVoiceId = resolveQwenAudio3TtsFalVoice(voiceId, rawSelectedModel);
    const qwenVoiceLabel = qwenVoiceOptions.find((v) => v.id === qwenVoiceId)?.name || qwenVoiceId;
    const qwenLanguageId = resolveQwenAudio3TtsFalLanguage(node.settings?.qwenTtsLanguage, rawSelectedModel);
    const qwenLanguageLabel = qwenLanguageOptions.find((v) => v.id === qwenLanguageId)?.name || '自动';
    const heygenVoiceId = resolveHeygenVoiceFalVoice(voiceId);
    const heygenVoiceLabel = HEYGEN_VOICE_FAL_VOICE_OPTIONS.find((v) => v.id === heygenVoiceId)?.name || heygenVoiceId;
    const heygenLanguageId = resolveHeygenVoiceFalLanguage(node.settings?.heygenVoiceLanguage);
    const heygenLanguageLabel = HEYGEN_VOICE_FAL_LANGUAGE_OPTIONS.find((v) => v.id === heygenLanguageId)?.name || '自动';
    const heygenExpressiveness = resolveHeygenVoiceFalExpressiveness(node.settings?.heygenExpressiveness);
    const geminiVoiceId = resolveGemini31FlashTtsFalVoice(voiceId);
    const geminiVoiceLabel = GEMINI_31_FLASH_TTS_FAL_VOICE_OPTIONS.find((v) => v.id === geminiVoiceId)?.name || geminiVoiceId;
    const geminiLanguageId = resolveGemini31FlashTtsFalLanguage(node.settings?.geminiTtsLanguage);
    const geminiLanguageLabel = GEMINI_31_FLASH_TTS_FAL_LANGUAGE_OPTIONS.find((v) => v.id === geminiLanguageId)?.name || '自动';
    const geminiStyleInstructions = resolveGemini31FlashTtsFalStyleInstructions(node.settings?.geminiTtsStyleInstructions);
    const geminiTemperature = resolveGemini31FlashTtsFalTemperature(node.settings?.geminiTtsTemperature);
    const geminiOutputFormat = resolveGemini31FlashTtsFalFormat(node.settings?.geminiTtsOutputFormat);
    const geminiOutputFormatLabel = GEMINI_31_FLASH_TTS_FAL_FORMAT_OPTIONS.find((v) => v.id === geminiOutputFormat)?.name || 'MP3';
    const geminiSpeakers: Gemini31FlashTtsFalSpeaker[] = isGemini38Tts
        ? resolveGemini38FlashTtsFalSpeakers(node.settings?.geminiTtsSpeakers)
        : Array.isArray(node.settings?.geminiTtsSpeakers)
            ? (node.settings.geminiTtsSpeakers as Array<{ speaker_id?: unknown; voice?: unknown }>).map((item) => ({
                speaker_id: String(item?.speaker_id || ''),
                voice: resolveGemini31FlashTtsFalVoice(item?.voice),
            }))
            : [];
    const charLimit = isRunwareAudio
        ? getRunwareAudioTextLimit(rawSelectedModel) || MINIMAX_SPEECH_MAX_CHARS
        : isJimengCliAudio
        ? jimengCliAudioMaxChars(getJimengCliAudioModel(rawSelectedModel)!, jimengCliScenario)
        : isSeedAudio15Fal
        ? SEED_AUDIO_15_FAL_MAX_PROMPT_CHARS
        : isSeedAudio
        ? SEED_AUDIO_FAL_MAX_PROMPT_CHARS
        : isMinimaxFal
            ? minimaxSpeechFalMaxChars(rawSelectedModel)
            : MINIMAX_SPEECH_MAX_CHARS;
    const [cloneSourceLoading, setCloneSourceLoading] = useState(false);
    const voicePreset = getVoicePreset(voiceId, isMinimaxFal);
    const designPreviewText = resolveMinimaxSpeechFalDesignPreviewText(node.settings?.speechDesignPreviewText);
    const emotion = (node.settings?.emotion as string) || '';
    const cloneSourceName = (node.settings?.speechCloneSourceName as string) || '';
    const cloneVoiceId = (node.settings?.speechCloneVoiceId as string) || '';
    const connectedCloneSource = useMemo(() => {
        if (taskMode !== 'voice-clone') return undefined;
        for (const connection of connections) {
            if (connection.to !== node.id || (connection.inputType && connection.inputType !== 'default' && connection.inputType !== 'audio')) continue;
            const source = nodes.find((item) => item.id === connection.from);
            if (source && (source.type === 'gen-speech' || source.type === 'gen-music' || isInputImageAudioNode(source))) {
                const url = getCanvasNodeOssOriginalUrl(source) || String(source.settings?.audioUrl || source.content || '');
                if (url) return { url, name: source.nodeName || '画布声音.mp3' };
            }
        }
        return undefined;
    }, [taskMode, connections, nodes, node.id]);
    const seedAudioFormat = normalizeSeedAudioFalFormat(node.settings?.seedAudioFormat);
    const seedAudioSampleRate = normalizeSeedAudioFalSampleRate(node.settings?.seedAudioSampleRate);
    const seedAudioSpeechRate = clampSeedAudioFalSpeechRate(node.settings?.seedAudioSpeechRate);
    const seedAudioLoudnessRate = clampSeedAudioFalLoudnessRate(node.settings?.seedAudioLoudnessRate);
    const seedAudioPitchRate = clampSeedAudioFalPitchRate(node.settings?.seedAudioPitchRate);

    const seedAudioReferenceRows = useMemo((): ActiveReferenceStripRow[] => {
        if (!isSeedAudio && !isSeedAudio15Fal && !isSeedAudioVt && !isSeedAudioSoon && !isGrokVoice && !isHeygen && !jimengCliScenario) return [];
        const acceptsVideoRef = isJimengAudio15 || isSeedAudioVt || (isSeedAudio15Fal && seedAudio15FalModeNeedsVideo(seedAudio15FalMode)) || (isSeedAudioSoon && seedAudioSoonModeNeedsVideo(seedAudioSoonMode));
        const rows: ActiveReferenceStripRow[] = [];
        const isVideoLikeUrl = (u: string) =>
            /^data:video\b/i.test(u) || /\.(mp4|mov|webm|m4v)(?:\?|#|$)/i.test(u);
        for (const conn of connections) {
            if (conn.to !== node.id || (conn.inputType && conn.inputType !== 'default')) continue;
            const source = nodes.find((n) => n.id === conn.from);
            if (!source) continue;
            if (source.type === 'gen-music' || source.type === 'gen-speech') {
                const url =
                    (source.settings?.audioUrl as string | undefined) ||
                    (typeof source.content === 'string' ? source.content.trim() : '');
                if (!url) continue;
                rows.push({
                    imgSrc: url,
                    referenceThumbSrc: url,
                    isResolvingLocalRef: false,
                    mediaType: 'audio',
                    sourceNode: source,
                });
            } else if (acceptsVideoRef && (source.type === 'gen-video' || source.type === 'video-input')) {
                const out = getGenImageVideoOutputUrlAndAssetId(source);
                const ossVideo = getCanvasNodeOssOriginalUrl(source, 'video') || '';
                const url = ossVideo || out?.url || (typeof source.content === 'string' ? source.content.trim() : '');
                if (!url) continue;
                rows.push({
                    imgSrc: url,
                    refAssetId: out?.assetId,
                    referenceThumbSrc: (source.thumbnailUrl as string | undefined) || url,
                    isResolvingLocalRef: false,
                    mediaType: 'video',
                    sourceNode: source,
                });
            } else if (source.type === 'input-image') {
                if (isInputImageAudioNode(source)) {
                    const url =
                        (source.settings?.audioUrl as string | undefined) ||
                        (typeof source.content === 'string' ? source.content.trim() : '');
                    if (!url) continue;
                    rows.push({
                        imgSrc: url,
                        referenceThumbSrc: url,
                        isResolvingLocalRef: false,
                        mediaType: 'audio',
                        sourceNode: source,
                    });
                } else if (
                    acceptsVideoRef &&
                    (String(source.settings?.mediaType || '').toLowerCase() === 'video' ||
                        isVideoLikeUrl(typeof source.content === 'string' ? source.content.trim() : ''))
                ) {
                    const url =
                        getCanvasNodeOssOriginalUrl(source, 'video') ||
                        (typeof source.content === 'string' ? source.content.trim() : '');
                    if (!url) continue;
                    rows.push({
                        imgSrc: url,
                        referenceThumbSrc: (source.thumbnailUrl as string | undefined) || url,
                        isResolvingLocalRef: false,
                        mediaType: 'video',
                        sourceNode: source,
                    });
                } else {
                    const url = resolveInputImageUrlForDownstream(source);
                    if (!url) continue;
                    rows.push({
                        imgSrc: url,
                        referenceThumbSrc: url,
                        isResolvingLocalRef: false,
                        mediaType: 'image',
                        sourceNode: source,
                    });
                }
            } else if (source.type === 'gen-image') {
                const out = getGenImageVideoOutputUrlAndAssetId(source);
                // 全局 OSS：参考条与提交都优先 images/ 原图，不用 thumbnails/
                const ossOriginal = getCanvasNodeOssOriginalUrl(source, 'image') || '';
                const url =
                    (ossOriginal && !/\/thumbnails\//i.test(ossOriginal) ? ossOriginal : '') ||
                    out?.url ||
                    (typeof source.content === 'string' ? source.content.trim() : '');
                if (!url) continue;
                rows.push({
                    imgSrc: url,
                    refAssetId: out?.assetId,
                    referenceThumbSrc: url,
                    isResolvingLocalRef: false,
                    mediaType: 'image',
                    sourceNode: source,
                });
            } else if (source.type === 'preview') {
                if (acceptsVideoRef && source.previewType === 'video') {
                    const url =
                        (source.selectedPreviewVideo as string | undefined) ||
                        (source.previewMjVideos as string[] | undefined)?.[0] ||
                        (typeof source.content === 'string' ? source.content.trim() : '');
                    if (!url) continue;
                    rows.push({
                        imgSrc: url,
                        referenceThumbSrc: (source.thumbnailUrl as string | undefined) || url,
                        isResolvingLocalRef: false,
                        mediaType: 'video',
                        sourceNode: source,
                    });
                    continue;
                }
                const url =
                    (source.selectedPreviewImage as string | undefined) ||
                    (source.previewMjImages as string[] | undefined)?.[0] ||
                    (typeof source.content === 'string' ? source.content.trim() : '');
                if (!url) continue;
                const mediaType = source.previewType === 'audio' ? 'audio' : 'image';
                rows.push({
                    imgSrc: url,
                    referenceThumbSrc: url,
                    isResolvingLocalRef: false,
                    mediaType,
                    sourceNode: source,
                });
            }
        }
        if (jimengCliScenario) return rows;
        if (isGrokVoice || isHeygen) {
            return rows.filter((r) => r.mediaType === 'audio').slice(0, 1);
        }
        if (isSeedAudio15Fal) {
            if (seedAudio15FalMode === 'video-translation') {
                return rows.filter((r) => r.mediaType === 'video').slice(0, 1);
            }
            if (seedAudio15FalMode === 'stem-separation') {
                return rows.filter((r) => r.mediaType === 'audio').slice(0, 1);
            }
            if (seedAudio15FalMode === 'video-dubbing') {
                const falVideo = rows.filter((r) => r.mediaType === 'video').slice(0, 1);
                const falAudio = rows.filter((r) => r.mediaType === 'audio').slice(0, SEED_AUDIO_15_FAL_MAX_AUDIO_REFS);
                return [...falVideo, ...falAudio];
            }
            const falAudio = rows.filter((r) => r.mediaType === 'audio').slice(0, SEED_AUDIO_15_FAL_MAX_AUDIO_REFS);
            const falImage = rows.filter((r) => r.mediaType === 'image').slice(0, 1);
            return [...falAudio, ...falImage];
        }
        if (isSeedAudioVt || (isSeedAudioSoon && seedAudioSoonModeNeedsVideo(seedAudioSoonMode))) {
            return rows.filter((r) => r.mediaType === 'video').slice(0, 1);
        }
        if (isSeedAudioSoon && seedAudioSoonMode === 'audio-separation') {
            return rows.filter((r) => r.mediaType === 'audio').slice(0, 1);
        }
        if (isSeedAudioSoon) {
            const soonAudio = rows.filter((r) => r.mediaType === 'audio').slice(0, SEED_AUDIO_SOON_MAX_AUDIO_REFS);
            const soonImage = rows.filter((r) => r.mediaType === 'image').slice(0, 1);
            return [...soonAudio, ...soonImage];
        }
        // 参考条同时展示图片与音频（上限与 API 一致）；同次提交仍互斥，见 generateSpeech
        const imageRows = rows.filter((r) => r.mediaType === 'image').slice(0, 1);
        const audioRows = rows
            .filter((r) => r.mediaType === 'audio')
            .slice(0, SEED_AUDIO_FAL_MAX_AUDIO_REFS);
        // 保持连线顺序，但按类型截断后拼回
        const keepImage = new Set(imageRows.map((r) => r.imgSrc));
        const keepAudio = new Set(audioRows.map((r) => r.imgSrc));
        return rows.filter((r) =>
            r.mediaType === 'image'
                ? keepImage.has(r.imgSrc)
                : r.mediaType === 'audio' && keepAudio.has(r.imgSrc),
        );
    }, [connections, nodes, node.id, isSeedAudio, isSeedAudio15Fal, seedAudio15FalMode, isSeedAudioVt, isSeedAudioSoon, seedAudioSoonMode, isGrokVoice, isHeygen, jimengCliScenario, isJimengAudio15]);

    const speechApiContext = useMemo(() => {
        const rawModel = (node.settings?.model as string) || 'speech-2.6-hd';
        const modelId = isSeedAudioModel(rawModel) || isSeedAudio15FalModel(rawModel) || isSeedAudioVideoTranslationFalModel(rawModel) || isSeedAudioSoonModel(rawModel) || isGrokVoiceFalModel(rawModel) || isQwenAudio3TtsFalModel(rawModel) || isHeygenVoiceFalModel(rawModel) || isGemini31FlashTtsFalModel(rawModel) || isGemini38FlashTtsFalModel(rawModel) || isMinimaxSpeechFalModel(rawModel)
            ? String(rawModel).trim()
            : isMinimaxMusicModel(rawModel)
              ? 'speech-2.6-hd'
              : normalizeMinimaxSpeechModelId(rawModel);
        const config = apiConfigs.find(c => c.id === modelId)
            || (!isSeedAudioModel(modelId) && !isSeedAudio15FalModel(modelId) && !isSeedAudioVideoTranslationFalModel(modelId) && !isSeedAudioSoonModel(modelId) && !isGrokVoiceFalModel(modelId) && !isQwenAudio3TtsFalModel(modelId) && !isHeygenVoiceFalModel(modelId) && !isGemini31FlashTtsFalModel(modelId) && !isGemini38FlashTtsFalModel(modelId) && !isMinimaxSpeechFalModel(modelId)
                ? apiConfigs.find(c => normalizeMinimaxSpeechModelId(c.id) === modelId)
                : undefined)
            || apiConfigs.find(c => c.type === 'Speech');
        const baseUrl = (config?.url || 'https://ai.comfly.org').replace(/\/+$/, '');
        const apiKey = resolveNodeApiKey(config?.key, globalApiKey, node.settings?.savedApiKeyId as string | undefined, {
            platformGroup: node.settings?.platformGroup as string | undefined,
            modelName: config?.modelName || modelId,
            modelId,
            baseUrl,
            modelSavedApiKeyId: config?.savedApiKeyId,
        });
        return { baseUrl, apiKey, modelId, modelName: config?.modelName, config };
    }, [apiConfigs, globalApiKey, node.settings?.model, node.settings?.platformGroup, node.settings?.savedApiKeyId, taskMode]);

    const isComflyMinimax = (isMinimaxFal || isVoiceCloneSupportedModel(model)) && sharedEndpointId(speechApiContext.baseUrl) === 'comfly';
    const comflyCustomVoice = isComflyMinimax && taskMode !== 'tts';
    const voiceCreationBlocked = comflyCustomVoice && !reusableMinimaxVoiceId(node.settings, taskMode, mergedSpeechText);
    const cloneUploadError = !isComflyMinimax && taskMode === 'voice-clone' && !isMinimaxFal
        && node.settings?.speechCloneUploadBaseUrl === speechApiContext.baseUrl
        ? String(node.settings?.speechCloneUploadError || '') : '';

    const stopVoicePreview = useCallback(() => {
        const audio = voicePreviewAudioRef.current;
        if (audio) {
            audio.pause();
            audio.currentTime = 0;
        }
        setVoicePreviewPlayingId(null);
    }, []);

    useEffect(() => () => {
        stopVoicePreview();
        voicePreviewCacheRef.current.forEach((url) => {
            if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        });
    }, [stopVoicePreview]);

    const handleVoicePreview = useCallback(async (voicePresetId: string) => {
        if (voicePreviewPlayingId === voicePresetId) {
            stopVoicePreview();
            return;
        }
        stopVoicePreview();
        if (!speechApiContext.apiKey) {
            alert(tUi("请先配置 API Key"));
            return;
        }
        setVoicePreviewLoadingId(voicePresetId);
        try {
            const previewCacheKey = isHeygen
                ? `heygen:${speechApiContext.modelId}:${voicePresetId}:${heygenLanguageId}:${heygenExpressiveness}`
                : isQwenTts
                ? `qwen:${speechApiContext.modelId}:${voicePresetId}:${qwenLanguageId}`
                : voicePresetId;
            let audioUrl = voicePreviewCacheRef.current.get(previewCacheKey);
            if (!audioUrl) {
                audioUrl = isMinimaxFal
                    ? await previewMinimaxSpeechFal({
                        baseUrl: speechApiContext.baseUrl,
                        apiKey: speechApiContext.apiKey,
                        modelId: speechApiContext.modelId,
                        voice: voicePresetId,
                    })
                    : isGemini38Tts
                    ? await previewGemini38FlashTtsFal({
                        baseUrl: speechApiContext.baseUrl,
                        apiKey: speechApiContext.apiKey,
                        modelId: speechApiContext.modelId,
                        voice: voicePresetId,
                        styleInstructions: geminiStyleInstructions,
                    })
                    : isGemini31Tts
                    ? await previewGemini31FlashTtsFal({
                        baseUrl: speechApiContext.baseUrl,
                        apiKey: speechApiContext.apiKey,
                        voice: voicePresetId,
                        language: geminiLanguageId,
                        styleInstructions: geminiStyleInstructions,
                    })
                    : isHeygen
                    ? await previewHeygenVoiceFal({
                        baseUrl: speechApiContext.baseUrl,
                        apiKey: speechApiContext.apiKey,
                        modelId: speechApiContext.modelId,
                        voice: voicePresetId,
                        language: heygenLanguageId,
                        expressiveness: heygenExpressiveness,
                    })
                    : isQwenTts
                    ? await previewQwenAudio3TtsFal({
                        baseUrl: speechApiContext.baseUrl,
                        apiKey: speechApiContext.apiKey,
                        modelId: speechApiContext.modelId,
                        voice: voicePresetId,
                        language: qwenLanguageId,
                    })
                    : isGrokVoice
                    ? await previewGrokVoiceFal({
                        baseUrl: speechApiContext.baseUrl,
                        apiKey: speechApiContext.apiKey,
                        voice: voicePresetId,
                    })
                    : await previewMinimaxVoice({
                        baseUrl: speechApiContext.baseUrl,
                        apiKey: speechApiContext.apiKey,
                        modelId: speechApiContext.modelId,
                        modelName: speechApiContext.modelName,
                        voiceId: voicePresetId,
                    });
                voicePreviewCacheRef.current.set(previewCacheKey, audioUrl);
            }
            const audio = voicePreviewAudioRef.current || new Audio();
            voicePreviewAudioRef.current = audio;
            audio.onended = () => setVoicePreviewPlayingId(null);
            audio.onerror = () => setVoicePreviewPlayingId(null);
            audio.src = audioUrl;
            await audio.play();
            setVoicePreviewPlayingId(voicePresetId);
        } catch (err) {
            alert(tUi(formatMinimaxSpeechError(err)));
        } finally {
            setVoicePreviewLoadingId(null);
        }
    }, [isGemini31Tts, isGemini38Tts, geminiLanguageId, geminiStyleInstructions, heygenExpressiveness, heygenLanguageId, isGrokVoice, isHeygen, isMinimaxFal, isQwenTts, qwenLanguageId, speechApiContext, stopVoicePreview, voicePreviewPlayingId]);

    const isModelOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'audio-model';
    const isSceneOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'audio-scene';
    const isTaskOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'speech-task';
    const isVoiceOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'speech-voice';
    const isJimengScenarioOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'jimeng-cli-scenario';
    const [jimengCliVoices, setJimengCliVoices] = useState<{ model: string; voices: JimengCliVoice[]; error?: string } | null>(null);
    useEffect(() => {
        if (!isJimengCliAudio || !isVoiceOpen || jimengCliVoices?.model === rawSelectedModel) return;
        let cancelled = false;
        listJimengCliVoices(rawSelectedModel)
            .then((voices) => { if (!cancelled) setJimengCliVoices({ model: rawSelectedModel, voices }); })
            .catch((error) => { if (!cancelled) setJimengCliVoices({ model: rawSelectedModel, voices: [], error: error instanceof Error ? error.message : String(error) }); });
        return () => { cancelled = true; };
    }, [isJimengCliAudio, isVoiceOpen, rawSelectedModel, jimengCliVoices?.model]);
    const isLanguageOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'speech-language';
    const isSettingsOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'speech-settings';

    useEffect(() => {
        if (!isSettingsOpen) {
            setEmotionPickerOpen(false);
            setSeedFormatPickerOpen(false);
            setSeedSampleRatePickerOpen(false);
            setGeminiFormatPickerOpen(false);
            setSeedRateDraft(null);
            return;
        }
        if (!isSeedAudio && !isSeedAudio15Fal) return;
        // 打开面板时快照；拖动中不跟 settings 回写打架
        setSeedRateDraft({
            speech: clampSeedAudioFalSpeechRate(node.settings?.seedAudioSpeechRate),
            loudness: clampSeedAudioFalLoudnessRate(node.settings?.seedAudioLoudnessRate),
            pitch: clampSeedAudioFalPitchRate(node.settings?.seedAudioPitchRate),
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅在打开设置时初始化 draft
    }, [isSettingsOpen, isSeedAudio, isSeedAudio15Fal]);

    const voiceOptions = useMemo(
        () => (isMinimaxFal
            ? [...MINIMAX_SPEECH_FAL_VOICE_OPTIONS]
            : [...MINIMAX_VOICE_PRESETS]),
        [isMinimaxFal],
    );
    const speechTaskOptions = (isMinimaxFalTts ? [...SPEECH_TASK_OPTIONS, SPEECH_DESIGN_TASK_OPTION] : SPEECH_TASK_OPTIONS)
        .map(opt => {
            const restricted = isComflyMinimax && opt.id !== 'tts';
            const disabled = restricted && !reusableMinimaxVoiceId(node.settings, opt.id, mergedSpeechText);
            return { ...opt, disabled, desc: restricted ? (disabled ? tUi("Comfly 已停止创建新音色") : tUi("复用已有音色")) : opt.desc };
        });

    const saveSettings = useCallback((patch: Record<string, unknown>) => {
        // 只传 patch：updateNode 会与当前 settings 合并；勿展开 node.settings，否则异步回调会覆盖新状态
        updateNode(node.id, { settings: patch });
    }, [node.id, updateNode]);

    const setComposerOpen = useCallback((open: boolean) => {
        setIsComposerOpenState(open);
        setGenPromptPanelOpen(node.id, open);
        saveSettings({ speechComposerOpen: open, speechPromptOpen: open });
        if (!open) {
            setActiveDropdown((prev) => (prev?.nodeId === node.id ? null : prev));
        }
    }, [node.id, saveSettings, setActiveDropdown]);

    const [composerBodyReady, setComposerBodyReady] = useState(false);
    useEffect(() => {
        if (!isComposerOpen) {
            setComposerBodyReady(false);
            return;
        }
        let cancelled = false;
        void yieldToMain().then(() => {
            if (!cancelled) setComposerBodyReady(true);
        });
        return () => {
            cancelled = true;
        };
    }, [isComposerOpen]);

    useEffect(() => {
        return () => {
            setGenPromptPanelOpen(node.id, false);
        };
    }, [node.id]);

    /** 打开 Composer 后聚焦：默认光标在文字末尾，便于续写（与文字节点 focusTextareaAtEnd 一致） */
    const focusSpeechTextareaAtEnd = useCallback((textarea: HTMLTextAreaElement) => {
        textarea.focus({ preventScroll: true });
        const len = textarea.value.length;
        try {
            textarea.setSelectionRange(len, len);
        } catch {
            /* ignore */
        }
    }, []);

    const shouldFocusComposerRef = useRef(false);

    const selectSpeechNodeOnInteraction = useCallback(
        (forceSingle = false) => {
            selectCanvasNodeForInteraction(node.id, setSelectedNodeId, setSelectedNodeIds, 500, {
                forceSingle,
            });
        },
        [node.id, setSelectedNodeId, setSelectedNodeIds],
    );

    const openComposer = useCallback(() => {
        selectSpeechNodeOnInteraction(true);
        setComposerOpen(true);
        shouldFocusComposerRef.current = true;
    }, [selectSpeechNodeOnInteraction, setComposerOpen]);

    useLayoutEffect(() => {
        if (!isComposerOpen || !shouldFocusComposerRef.current) return;
        let cancelled = false;
        let attempts = 0;
        const attemptFocus = () => {
            if (cancelled) return;
            const ta = textRef.current;
            if (!ta) {
                if (attempts++ < 8) requestAnimationFrame(attemptFocus);
                return;
            }
            shouldFocusComposerRef.current = false;
            focusSpeechTextareaAtEnd(ta);
        };
        attemptFocus();
        return () => {
            cancelled = true;
        };
    }, [isComposerOpen, focusSpeechTextareaAtEnd]);

    useEffect(() => {
        const external = node.prompt || '';
        if (textRef.current && textRef.current.value !== external) {
            textRef.current.value = external;
            setText(external);
        }
    }, [node.prompt]);

    /** 旧版曾把上游文字写入 node.prompt，清理后与绘画节点一致：框内只留用户补充内容 */
    useEffect(() => {
        const upstream = upstreamPromptTrimmed;
        const local = (node.prompt || '').trim();
        if (!upstream || !local || !isSyncedUpstreamCopy(local, upstream)) return;
        setText('');
        updateNode(node.id, { prompt: '' });
    }, [node.id, node.prompt, upstreamPromptTrimmed, updateNode]);

    useEffect(() => {
        if (!isComposerOpen) return;
        const onDocPointerDown = (evt: PointerEvent) => {
            const target = evt.target as HTMLElement | null;
            if (!target) return;
            if (rootRef.current?.contains(target)) return;
            if (
                target.closest('.node-dropdown-menu') ||
                target.closest('.node-dropdown-button') ||
                target.closest('[data-model-select-area]') ||
                target.closest('[data-gen-node-portal-dropdown]') ||
                target.closest('[data-speech-external-composer]')
            ) {
                return;
            }
            setComposerOpen(false);
            if (activeDropdown?.nodeId === node.id) setActiveDropdown(null);
        };
        window.addEventListener('pointerdown', onDocPointerDown, true);
        return () => window.removeEventListener('pointerdown', onDocPointerDown, true);
    }, [isComposerOpen, activeDropdown?.nodeId, node.id, setComposerOpen, setActiveDropdown]);

    useEffect(() => {
        if (
            !isModelOpen &&
            !isSceneOpen &&
            !isTaskOpen &&
            !isVoiceOpen &&
            !isLanguageOpen &&
            !isSettingsOpen &&
            !emotionPickerOpen &&
            !seedFormatPickerOpen &&
            !seedSampleRatePickerOpen &&
            !geminiFormatPickerOpen
        ) {
            return;
        }
        const onDocPointerDown = (evt: PointerEvent) => {
            const target = evt.target as HTMLElement | null;
            if (!target) return;
            if (
                target.closest('.node-dropdown-menu') ||
                target.closest('.node-dropdown-button') ||
                target.closest('[data-model-select-area]') ||
                target.closest('[data-gen-node-portal-dropdown]') ||
                target.closest('[data-speech-external-composer]') ||
                target.closest('[data-speech-emotion-picker]') ||
                target.closest('[data-speech-seed-audio-settings]')
            ) {
                return;
            }
            setActiveDropdown(null);
            setEmotionPickerOpen(false);
            setSeedFormatPickerOpen(false);
            setSeedSampleRatePickerOpen(false);
            setGeminiFormatPickerOpen(false);
        };
        window.addEventListener('pointerdown', onDocPointerDown, true);
        return () => window.removeEventListener('pointerdown', onDocPointerDown, true);
    }, [
        isModelOpen,
        isSceneOpen,
        isTaskOpen,
        isVoiceOpen,
        isLanguageOpen,
        isSettingsOpen,
        emotionPickerOpen,
        seedFormatPickerOpen,
        seedSampleRatePickerOpen,
        geminiFormatPickerOpen,
        setActiveDropdown,
    ]);

    useEffect(() => {
        const rawMode = node.settings?.speechTaskMode;
        const rawModel = node.settings?.model as string | undefined;
        const patch: Record<string, unknown> = {};
        if (rawMode === 'music' || rawMode === 'sfx') {
            patch.speechTaskMode = 'tts';
        }
        if (rawModel && isMinimaxMusicModel(rawModel)) {
            patch.model = 'speech-2.6-hd';
        }
        if (rawModel && (isSeedAudioModel(rawModel) || isSeedAudio15FalModel(rawModel) || isGrokVoiceFalModel(rawModel) || isQwenAudio3TtsFalModel(rawModel) || isHeygenVoiceFalModel(rawModel) || isGemini31FlashTtsFalModel(rawModel) || isGemini38FlashTtsFalModel(rawModel)) && (rawMode === 'voice-clone' || rawMode === 'voice-design')) {
            patch.speechTaskMode = 'tts';
        }
        if (rawModel && isMinimaxSpeechFalModel(rawModel)) {
            const nextMode = resolveMinimaxSpeechFalTaskMode(rawModel, rawMode);
            if (rawMode !== nextMode) patch.speechTaskMode = nextMode;
        } else if (rawMode === 'voice-design') {
            patch.speechTaskMode = 'tts';
        }
        if (rawModel && isSeedAudioModel(rawModel)) {
            if (node.settings?.seedAudioFormat == null) patch.seedAudioFormat = 'wav';
            if (node.settings?.seedAudioSampleRate == null) patch.seedAudioSampleRate = 24000;
            if (node.settings?.seedAudioSpeechRate == null) patch.seedAudioSpeechRate = 0;
            if (node.settings?.seedAudioLoudnessRate == null) patch.seedAudioLoudnessRate = 0;
            if (node.settings?.seedAudioPitchRate == null) patch.seedAudioPitchRate = 0;
        }
        if (Object.keys(patch).length > 0) saveSettings(patch);
    }, [
        node.settings?.speechTaskMode,
        node.settings?.model,
        node.settings?.seedAudioFormat,
        node.settings?.seedAudioSampleRate,
        node.settings?.seedAudioSpeechRate,
        node.settings?.seedAudioLoudnessRate,
        node.settings?.seedAudioPitchRate,
        saveSettings,
    ]);

    const handleTaskModeChange = (next: MinimaxSpeechTaskMode) => {
        if (isDedicatedSpeech) {
            setActiveDropdown(null);
            return;
        }
        const patch: Record<string, unknown> = { speechTaskMode: next };
        if (next === 'voice-clone' && !isVoiceCloneSupportedModel(model) && !isMinimaxSpeechFalCloneSupported(model)) {
            patch.model = 'speech-2.6-hd';
        }
        if (next === 'voice-design' && !isMinimaxSpeechFalDesignSupported(model)) {
            return;
        }
        if (isMinimaxMusicModel(model)) {
            patch.model = 'speech-2.6-hd';
        }
        saveSettings(patch);
        setActiveDropdown(null);
    };

    const uploadCloneSource = async (file: Blob, filename: string) => {
        const fileId = await uploadMinimaxVoiceFile({ baseUrl: speechApiContext.baseUrl,
            apiKey: speechApiContext.apiKey, file, filename, purpose: 'voice_clone' });
        saveSettings({ speechCloneFileId: fileId, speechCloneUploadError: undefined, speechCloneUploadBaseUrl: undefined });
    };

    const handleRetryCloneUpload = async () => {
        if (cloneSourceLoading || showGeneratingUi) return;
        setCloneSourceLoading(true);
        try {
            const source = await resolveMinimaxCloneSource({ sourceAssetId: node.settings?.speechCloneSourceAssetId as string,
                sourceData: node.settings?.speechCloneSourceData as string, sourceUrl: node.settings?.speechCloneSourceUrl as string,
                sourceFilename: cloneSourceName || 'voice.mp3' });
            const blob = source.blob || await getBlobFromUrl(source.directUrl || '');
            await uploadCloneSource(blob, source.filename);
        } catch (err) {
            saveSettings({ speechCloneUploadError: formatMinimaxSpeechError(err), speechCloneUploadBaseUrl: speechApiContext.baseUrl });
        } finally { setCloneSourceLoading(false); }
    };

    const handleCloneFilePick = async (file: File | null) => {
        if (!file || isComflyMinimax || cloneSourceLoading || showGeneratingUi) return;
        setCloneSourceLoading(true);
        let uploadFile: File;
        try {
            uploadFile = normalizeMinimaxVoiceCloneUploadFile(file, file.name);
            await assertMinimaxVoiceCloneAudio(uploadFile, uploadFile.name);
        } catch (err) {
            setCloneSourceLoading(false);
            alert(tUi(formatMinimaxSpeechError(err)));
            return;
        }

        const cloneAssetId = `speech_clone_src_${node.id}`;
        const patch: Record<string, unknown> = {
            ...buildMinimaxCloneSourcePatch(node.settings || {}, uploadFile.name),
            speechCloneSourceAssetId: cloneAssetId,
        };
        const nextRevision = patch.speechCloneSourceRevision;
        // 先写节点状态，避免用户快速点发送时仍走「复用旧音色」分支
        saveSettings(patch);

        try {
            // 同名文件替换时 remoteUrl 若仍用文件名，assetStore 会误判已缓存而跳过写入
            await assetStore.deleteAsset(cloneAssetId);
            const cacheRemoteKey = `speech-clone://${node.id}/${nextRevision}/${uploadFile.size}/${uploadFile.name}`;
            const saved = await assetStore.saveBlobAsset(
                cloneAssetId,
                uploadFile,
                cacheRemoteKey,
                SPEECH_AUDIO_CACHE_SUBDIR,
            );
            if (!saved) throw new Error('本地缓存写入失败');
        } catch {
            try {
                const data = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result || ''));
                    reader.onerror = () => reject(new Error('音频读取失败，请重新上传'));
                    reader.readAsDataURL(uploadFile);
                });
                saveSettings({
                    ...patch,
                    speechCloneSourceAssetId: undefined,
                    speechCloneSourceData: data,
                });
            } catch (err) {
                saveSettings({ speechCloneSourceAssetId: undefined });
                alert(tUi(formatMinimaxSpeechError(err)));
            } finally {
                setCloneSourceLoading(false);
            }
            return;
        }
        if (speechApiContext.apiKey && !isMinimaxSpeechFalModel(speechApiContext.modelId)) {
            try {
                await uploadCloneSource(uploadFile, uploadFile.name);
            } catch (err) {
                saveSettings({ speechCloneUploadError: formatMinimaxSpeechError(err), speechCloneUploadBaseUrl: speechApiContext.baseUrl });
            }
        }
        setCloneSourceLoading(false);
    };

    const handleShellClickMouseDown = useCallback(
        (e: React.MouseEvent) => {
            // 合成中也允许点击打开提示词（进度层为 pointer-events-none，不挡点击）
            if (e.button !== 0) return;
            selectSpeechNodeOnInteraction();
            if (audioUrl) setIsStripSelected(true);
            const target = e.target as HTMLElement;
            if (target.closest('[data-audio-strip-interactive]')) return;
            if (target.closest('[data-input-image-audio-toolbar]')) return;
            if (target.closest('[data-gen-node-portal-dropdown]')) return;
            if (target.closest('[data-speech-external-composer]')) return;
            clearPreviewPointerListeners();
            previewPtrRef.current = { x: e.clientX, y: e.clientY };
            const onMove = (ev: MouseEvent) => {
                const start = previewPtrRef.current;
                if (!start) return;
                if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > PREVIEW_CLICK_MOVE_THRESHOLD_PX) {
                    previewPtrRef.current = null;
                }
            };
            const onUp = (ev: MouseEvent) => {
                const start = previewPtrRef.current;
                clearPreviewPointerListeners();
                if (!start) return;
                if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > PREVIEW_CLICK_MOVE_THRESHOLD_PX) return;
                openComposer();
            };
            previewListenersRef.current = { move: onMove, up: onUp };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
        },
        [audioUrl, clearPreviewPointerListeners, openComposer, selectSpeechNodeOnInteraction],
    );

    useEffect(() => {
        const onDocMouseDown = (evt: MouseEvent) => {
            const target = evt.target as HTMLElement | null;
            if (!target) return;
            if (rootRef.current?.contains(target)) return;
            setIsStripSelected(false);
        };
        document.addEventListener('mousedown', onDocMouseDown);
        return () => document.removeEventListener('mousedown', onDocMouseDown);
    }, []);

    const handleAudioDownload = useCallback(async () => {
        if (!audioUrl) return;
        const downloadUrl = resolveNodeDownloadUrl(node, audioUrl, { mediaType: 'audio' });
        const fileName = await generateNodeDownloadFileName(node, 0, undefined, 'mp3', downloadUrl);
        const ok = await downloadAudioToUserFolder(downloadUrl, fileName);
        if (ok) showAppToast('success', '音频已开始下载（MP3）', 5000);
        else showAppToast('error', '音频下载失败，请重试');
    }, [audioUrl, node]);

    const handleAudioFormatConverted = useCallback(
        (blob: Blob, format: 'MP3' | 'WAV') => {
            const url = URL.createObjectURL(blob);
            const base = (node.nodeName || text.trim() || 'speech').replace(/\.[^/.]+$/, '');
            saveSettings({
                audioUrl: url,
                speechAudioFormat: format,
            });
            updateNode(node.id, { content: url, settings: { ...node.settings, audioUrl: url, speechAudioFormat: format } });
            showAppToast('success', `已转换为 ${format}`);
        },
        [node.id, node.nodeName, node.settings, saveSettings, text, updateNode],
    );

    const handleAudioCropConfirm = useCallback(
        (blob: Blob) => {
            const url = URL.createObjectURL(blob);
            saveSettings({ speechAudioCropMode: false, audioUrl: url });
            updateNode(node.id, { content: url, settings: { ...node.settings, speechAudioCropMode: false, audioUrl: url } });
        },
        [node.id, node.settings, saveSettings, updateNode],
    );

    useEffect(() => () => clearPreviewPointerListeners(), [clearPreviewPointerListeners]);

    const handleTextChange = (value: string) => {
        if (value.length > charLimit) return;
        setText(value);
        updateNode(node.id, { prompt: value });
    };

    const handleGenerate = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (isCustomAudio) {
            if (!generate || !mergedSpeechText.trim() || showGeneratingUi) return;
            setNodeGeneratingVisual(node.id,true);
            generate({...node, prompt: text, settings:{...node.settings, model:rawSelectedModel}});
            return;
        }
        if (cloneSourceLoading || cloneUploadError || voiceCreationBlocked) return;
        const liveNode = nodes?.find((n) => n.id === node.id) ?? node;
        if (isJimengCliAudio) {
            if (!mergedSpeechText) {
                alert(tUi("请输入要转换为语音的文本，或连接文字节点"));
                return;
            }
            if (jimengCliNeedsVoice && !jimengCliVoiceName) {
                alert(tUi("请先选择音色"));
                return;
            }
        } else if (isSeedAudio15Fal) {
            const fal15Error = seedAudio15FalInputError({
                mode: seedAudio15FalMode,
                prompt: mergedSpeechText,
                audioCount: seedAudioReferenceRows.filter((row) => row.mediaType === 'audio').length,
                videoCount: seedAudioReferenceRows.filter((row) => row.mediaType === 'video').length,
            });
            if (fal15Error) {
                alert(tUi(fal15Error));
                return;
            }
        } else if (isSeedAudioSoon) {
            const soonError = seedAudioSoonInputError({
                mode: seedAudioSoonMode,
                prompt: mergedSpeechText,
                audioCount: seedAudioReferenceRows.filter((row) => row.mediaType === 'audio').length,
                videoCount: seedAudioReferenceRows.filter((row) => row.mediaType === 'video').length,
            });
            if (soonError) {
                alert(tUi(soonError));
                return;
            }
        } else if (isSeedAudioVt) {
            if (!seedAudioReferenceRows.some((row) => row.mediaType === 'video')) {
                alert(tUi("请先连接一个视频节点（MP4/MOV，4–360 秒，含中文或英文语音）"));
                return;
            }
        } else if (isSeedAudio) {
            if (!mergedSpeechText) {
                alert(tUi("请输入音频提示词，或连接文字节点"));
                return;
            }
        } else if (isQwenTts || isHeygen) {
            if (!mergedSpeechText) {
                alert(tUi("请输入要转换为语音的文本，或连接文字节点"));
                return;
            }
        } else if (isGeminiTts) {
            if (!mergedSpeechText) {
                alert(tUi("请输入要转换为语音的文本，或连接文字节点"));
                return;
            }
        } else if (isGrokVoice) {
            const hasAudio = seedAudioReferenceRows.some((row) => row.mediaType === 'audio');
            if (!hasAudio && !mergedSpeechText) {
                alert(tUi("请输入要朗读的文本，或连接一段用户语音"));
                return;
            }
        } else if (taskMode === 'voice-clone') {
            const hasCloneSource = Boolean(
                liveNode.settings?.speechCloneSourceAssetId ||
                liveNode.settings?.speechCloneSourceData ||
                liveNode.settings?.speechCloneSourceUrl ||
                liveNode.settings?.speechCloneFileId,
            );
            if (!comflyCustomVoice && !hasCloneSource) {
                alert(tUi("请先上传要复刻的音频（10秒–5分钟）"));
                return;
            }
            if (!mergedSpeechText) {
                alert(tUi("请输入试听预览文本"));
                return;
            }
        } else if (taskMode === 'voice-design') {
            if (!mergedSpeechText) {
                alert(tUi("请输入音色描述"));
                return;
            }
        } else if (!mergedSpeechText) {
            alert(tUi("请输入要转换为语音的文本，或连接文字节点"));
            return;
        }
        setNodeGeneratingVisual(liveNode.id, true);
        const speechClearPatch = genNodeHasDisplayContent(liveNode)
            ? buildGenNodeRegenerateClearPatch(liveNode)
            : null;
        const baseSettings = {
            ...((speechClearPatch?.settings ?? liveNode.settings) as Record<string, unknown>),
            isGenerating: true,
            progress: 0,
            error: null,
        };
        updateNode(liveNode.id, {
            ...(speechClearPatch
                ? {
                      content: speechClearPatch.content,
                      previewType: speechClearPatch.previewType,
                      errorMsg: speechClearPatch.errorMsg,
                  }
                : {}),
            isGenerating: true,
            errorMsg: undefined,
            settings: baseSettings,
        });
        generate?.({
            ...liveNode,
            ...(speechClearPatch
                ? {
                      content: speechClearPatch.content,
                      previewType: speechClearPatch.previewType,
                      errorMsg: speechClearPatch.errorMsg,
                  }
                : {}),
            isGenerating: true,
            settings: baseSettings,
        });
    };

    const mutedText = isDark ? 'text-zinc-400' : 'text-zinc-500';
    const canSubmit = useMemo(() => {
        if (isCustomAudio) return !showGeneratingUi && Boolean(mergedSpeechText.trim());
        if (showGeneratingUi || cloneSourceLoading || cloneUploadError || voiceCreationBlocked) return false;
        if (comflyCustomVoice) return Boolean(mergedSpeechText);
        if (isRunwareAudio) return Boolean(mergedSpeechText);
        if (isJimengCliAudio) {
            return Boolean(mergedSpeechText) && (!jimengCliNeedsVoice || Boolean(jimengCliVoiceName));
        }
        if (isSeedAudio15Fal) {
            return !seedAudio15FalInputError({
                mode: seedAudio15FalMode,
                prompt: mergedSpeechText,
                audioCount: seedAudioReferenceRows.filter((row) => row.mediaType === 'audio').length,
                videoCount: seedAudioReferenceRows.filter((row) => row.mediaType === 'video').length,
            });
        }
        if (isSeedAudioSoon) {
            return !seedAudioSoonInputError({
                mode: seedAudioSoonMode,
                prompt: mergedSpeechText,
                audioCount: seedAudioReferenceRows.filter((row) => row.mediaType === 'audio').length,
                videoCount: seedAudioReferenceRows.filter((row) => row.mediaType === 'video').length,
            });
        }
        if (isSeedAudioVt) {
            return seedAudioReferenceRows.some((row) => row.mediaType === 'video');
        }
        if (isQwenTts || isHeygen) {
            return Boolean(mergedSpeechText);
        }
        if (isGeminiTts) {
            return Boolean(mergedSpeechText);
        }
        if (isGrokVoice) {
            return Boolean(mergedSpeechText) || seedAudioReferenceRows.some((row) => row.mediaType === 'audio');
        }
        if (taskMode === 'voice-clone') {
            const hasCloneSource = Boolean(
                node.settings?.speechCloneSourceAssetId ||
                node.settings?.speechCloneSourceData ||
                node.settings?.speechCloneSourceUrl ||
                node.settings?.speechCloneFileId,
            );
            return hasCloneSource && Boolean(mergedSpeechText);
        }
        return Boolean(mergedSpeechText);
    }, [isCustomAudio, showGeneratingUi, cloneSourceLoading, cloneUploadError, voiceCreationBlocked, comflyCustomVoice, isRunwareAudio, isSeedAudio15Fal, seedAudio15FalMode, isSeedAudioVt, isSeedAudioSoon, seedAudioSoonMode, isGrokVoice, isHeygen, isQwenTts, isGeminiTts, seedAudioReferenceRows, taskMode, mergedSpeechText, node.settings, isJimengCliAudio, jimengCliNeedsVoice, jimengCliVoiceName]);
    const dropdownBtn = isDark
        ? 'node-dropdown-button bg-transparent hover:bg-white/5 text-white border-white/30'
        : 'node-dropdown-button bg-transparent hover:bg-black/5 text-gray-900 border-gray-300';

    const {
        scrollContainerRef: composerScrollContainerRef,
        wrapperClass: speechPromptWrapperClass,
        wrapperStyle: speechPromptWrapperStyle,
        onShellTransitionEnd: onSpeechShellTransitionEnd,
        armHeightTransition: armSpeechHeightTransition,
        showExpandControl: showSpeechExpandControl,
        textareaScrollClass: speechTextareaScrollClass,
        isOverflowing: isSpeechOverflowing,
        measureExpandedMaxHeight: measureSpeechExpandedMaxHeight,
    } = usePromptScrollContainer({
        textareaRef: textRef,
        value: composerPromptValue,
        expanded: speechPromptExpanded,
        collapsedHeightPx: SPEECH_COMPOSER_COLLAPSED_PX,
        remeasureKey: `${Math.round(promptCanvasView.x)}:${Math.round(promptCanvasView.y)}:${promptCanvasView.zoom}:${speechPromptZoomCompScale}:${taskMode}-${composerPromptValue.length}-${isComposerOpen}-${isGenerating}`,
    });

    const speechTextareaClass = `relative block w-full min-w-0 min-h-full resize-none bg-transparent p-2 text-sm leading-6 outline-none whitespace-pre-wrap break-words ${speechTextareaScrollClass} ${
        isDark ? 'text-zinc-100 placeholder-zinc-500' : 'text-zinc-900 placeholder-zinc-400'
    }`;

    const speechExpandButton = showSpeechExpandControl ? (
        <PromptExpandButton
            expanded={speechPromptExpanded}
            isDark={isDark}
            onToggle={() => {
                const next = !speechPromptExpanded;
                armSpeechHeightTransition();
                saveSettings({ speechPromptExpanded: next });
                if (next) {
                    window.requestAnimationFrame(() => {
                        window.requestAnimationFrame(measureSpeechExpandedMaxHeight);
                    });
                }
            }}
        />
    ) : null;

    return (
        <div ref={rootRef} className="relative h-full w-full overflow-visible pointer-events-none bg-transparent">
            {audioUrl && isStripSelected ? (
                <div
                    className="pointer-events-auto absolute left-1/2 z-[120] -translate-x-1/2"
                    data-gen-speech-audio-toolbar-wrap
                    style={{ top: `-${INPUT_IMAGE_AUDIO_TOOLBAR_TOP_OFFSET_PX}px` }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <InputImageAudioToolbar
                        isDark={isDark}
                        node={node}
                        audioUrl={audioUrl}
                        playbackRate={audioPlaybackRate}
                        onPlaybackRateChange={(rate) => saveSettings({ speechAudioPlaybackRate: rate })}
                        onCropClick={() => saveSettings({ speechAudioCropMode: true })}
                        onFormatConverted={handleAudioFormatConverted}
                        onDownload={() => { void handleAudioDownload(); }}
                    />
                </div>
            ) : null}
            {/* 节点壳内：仅预览区（与文字节点正文区一致，不含输入面板） */}
            <div
                ref={shellAnchorRef}
                data-aux-gen-preview
                className={`pointer-events-auto relative flex h-full min-h-0 flex-col overflow-hidden rounded-2xl ${audioUrl ? 'p-0' : 'p-3'}`}
                onMouseDown={handleShellClickMouseDown}
            >
                {/* 生成动画铺满节点壳，避免 p-3 露出底色形成「假边框」 */}
                {showGeneratingUi ? (
                    <div
                        data-aux-gen-progress-layer
                        className="absolute inset-0 z-30 overflow-hidden pointer-events-none rounded-2xl"
                        aria-hidden
                    >
                        <GenerationNodeOverlay
                            seed={node.id}
                            isDark={isDark}
                            label={tUi("合成中…")}
                        />
                    </div>
                ) : null}
                <div className="relative flex flex-1 min-h-0 w-full flex-col">
                    <div
                        className={`relative flex flex-1 min-h-0 w-full flex-col items-center justify-center ${
                            audioUrl ? '' : 'select-none'
                        }`}
                    >
                        {showGeneratingUi ? null : errorMsg && !audioUrl ? (
                            <div className="z-[6] px-3 text-center pointer-events-none">
                                <div className="mb-1 text-xs font-medium text-red-400">{tUi("合成失败")}</div>
                                <div className="max-h-full overflow-y-auto text-[11px] leading-relaxed text-red-400/90 whitespace-pre-wrap break-words scrollbar-hide">{errorMsg}</div>
                            </div>
                        ) : audioUrl ? (
                            speechAudioCropMode ? (
                                <InputImageAudioCropPanel
                                    audioUrl={audioUrl}
                                    isDark={isDark}
                                    onCancel={() => saveSettings({ speechAudioCropMode: false })}
                                    onConfirm={handleAudioCropConfirm}
                                />
                            ) : (
                                <AudioStripPlayer
                                    playbackId={node.id}
                                    audioUrl={audioUrl}
                                    isDark={isDark}
                                    className="h-full min-h-[72px]"
                                    playbackRate={audioPlaybackRate}
                                    formatLabel={getInputImageAudioFormatLabel(
                                        audioUrl,
                                        node.prompt,
                                        node.settings?.speechAudioFormat as string | undefined,
                                    )}
                                />
                            )
                        ) : (
                            <div className="flex items-end gap-0.5 h-6 opacity-30 pointer-events-none">
                                {[3, 6, 4, 8, 5, 7, 3, 6, 4].map((h, i) => (
                                    <div key={i} className={`w-0.5 rounded-full ${isDark ? 'bg-white/50' : 'bg-zinc-500'}`} style={{ height: `${h * 3}px` }} />
                                ))}
                            </div>
                        )}
                    </div>
                    {!speechAudioCropMode ? (
                        <div
                            data-gen-speech-preview-overlay
                            className={`absolute inset-0 z-10 ${
                                audioUrl
                                    ? 'pointer-events-none'
                                    : 'pointer-events-auto cursor-grab active:cursor-grabbing'
                            }`}
                            onMouseDown={audioUrl ? undefined : (e) => {
                                if (e.button !== 0) return;
                                selectSpeechNodeOnInteraction();
                                clearPreviewPointerListeners();
                                const startPos = { x: e.clientX, y: e.clientY };
                                previewPtrRef.current = startPos;
                                const onMove = (ev: MouseEvent) => {
                                    const start = previewPtrRef.current;
                                    if (!start) return;
                                    if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > PREVIEW_CLICK_MOVE_THRESHOLD_PX) {
                                        previewPtrRef.current = null;
                                    }
                                };
                                const onUp = (ev: MouseEvent) => {
                                    clearPreviewPointerListeners();
                                    const distance = Math.hypot(ev.clientX - startPos.x, ev.clientY - startPos.y);
                                    if (distance <= PREVIEW_CLICK_MOVE_THRESHOLD_PX) {
                                        openComposer();
                                    }
                                };
                                previewListenersRef.current = { move: onMove, up: onUp };
                                window.addEventListener('mousemove', onMove);
                                window.addEventListener('mouseup', onUp);
                            }}
                            onDoubleClick={(e) => {
                                e.stopPropagation();
                                e.preventDefault();
                                clearPreviewPointerListeners();
                                openComposer();
                            }}
                        />
                    ) : null}
                </div>
            </div>

            {isComposerOpen ? (
                <div
                    ref={speechPromptPanelHostRef}
                    data-gen-prompt-panel-host
                    data-gen-prompt-panel="true"
                    data-floating-placement={speechPromptBoundary.offset.placement}
                    data-speech-external-composer
                    className={`${GEN_FLOATING_PROMPT_PANEL_HOST_CLASS}${compactRefCanvasPickTargetId && !isCanvasReferencePickActive ? ' hidden' : ''}`}
                    style={{ ...GEN_FLOATING_PROMPT_PANEL_HOST_STYLE, ...speechPromptBoundary.style }}
                    onMouseDown={(e) => {
                        selectSpeechNodeOnInteraction();
                        e.stopPropagation();
                    }}
                    onWheel={handleComposerHostWheel}
                >
                <div
                    data-qiaodoumayi-aux-composer="speech"
                    data-gen-prompt-panel="true"
                    ref={speechComposerZoomCompRef}
                    className={`qiaodoumayi-aux-gen-composer gen-prompt-panel-enter ${GEN_FLOATING_PROMPT_PANEL_CARD_CLASS} overflow-hidden ${
                        isDark
                            ? `${GEN_FLOATING_PROMPT_CARD_SURFACE_DARK} text-zinc-100`
                            : `${GEN_FLOATING_PROMPT_CARD_SURFACE_LIGHT} text-zinc-900`
                    }`}
                    style={speechComposerZoomCompInnerStyle}
                >
                        {!composerBodyReady ? (
                        <div
                            className="w-full"
                            style={{ minHeight: SPEECH_COMPOSER_COLLAPSED_PX }}
                            aria-hidden
                        />
                    ) : (
                    <>
                    <GenConnectedImagesStrip
                            isDark={isDark}
                            node={node}
                            currentModel={isSeedAudio || isSeedAudio15Fal || isSeedAudioVt || isSeedAudioSoon || isGrokVoice || isHeygen || jimengCliScenario ? model : ''}
                            activeReferenceStripRows={seedAudioReferenceRows}
                            genReferenceStripThumbs={{}}
                            forceShowStrip
                            genPromptExpandControl={speechExpandButton}
                            hasTextEditData={false}
                            hasMoveObjectData={false}
                            lightingNodeCount={0}
                            lightingPromptSummary=""
                            markersFeedback={{ hasMarkers: false, markerDescriptions: [] }}
                            isSeedanceLikeMaterialsModel={false}
                            seedanceMaterialsCount={0}
                            seedanceMaterialInputRef={speechSeedanceMaterialInputRef}
                            seedanceReplaceIndexRef={speechSeedanceReplaceIndexRef}
                            onReorderImages={() => {}}
                            onRemoveImage={(imgSrc) => {
                                const row = seedAudioReferenceRows.find((r) => r.imgSrc === imgSrc);
                                const sourceId = row?.sourceNode?.id;
                                if (!sourceId || !setConnections) return;
                                handleRemoveUpstreamNode(sourceId);
                            }}
                            onUpdatePrompt={(next) => {
                                handleTextChange(next);
                                if (textRef.current && textRef.current.value !== next) {
                                    textRef.current.value = next;
                                }
                                setText(next);
                            }}
                            onOpenSeedanceMaterialLightbox={() => {}}
                            onSetSeedanceReplaceMenu={() => {}}
                            upstreamTextNodes={connectedUpstreamTextNodes}
                            upstreamAgentNodes={connectedAgentNodes}
                            showUpstreamTextPreview={showUpstreamTextPreview}
                            onToggleUpstreamTextPreview={() => setShowUpstreamTextPreview((open) => !open)}
                            onRemoveUpstreamNode={setConnections ? handleRemoveUpstreamNode : undefined}
                            onAddFromCanvas={handleStartCanvasReferencePick}
                            canvasPickActive={isCanvasReferencePickActive}
                        />
                    <div className={`qiaodoumayi-aux-prompt-group ${GEN_FLOATING_PROMPT_PROMPT_GROUP_CLASS}`}>
                        <div className={`qiaodoumayi-aux-prompt-inner ${GEN_FLOATING_PROMPT_PROMPT_INNER_CLASS}`}>
                            <PromptComposerScrollShell
                                wrapperClass={speechPromptWrapperClass}
                                wrapperStyle={speechPromptWrapperStyle}
                                onTransitionEnd={onSpeechShellTransitionEnd}
                                scrollContainerRef={composerScrollContainerRef}
                                showExpandButton={false}
                                isOverflowing={isSpeechOverflowing}
                                expandButton={speechExpandButton}
                            >
                                <textarea
                                    ref={textRef}
                                    data-node-type="gen-speech"
                                    data-node-id={node.id}
                                    data-prompt-editor-area="true"
                                    value={composerPromptValue}
                                    readOnly={showUpstreamPromptPreview}
                                    onChange={(e) => {
                                        if (showUpstreamPromptPreview) return;
                                        handleTextChange(e.target.value);
                                    }}
                                    onMouseDown={(e) => {
                                        // 仅阻止冒泡到画布；不 override 光标，由浏览器按点击位置落点
                                        e.stopPropagation();
                                    }}
                                    onPointerDown={(e) => e.stopPropagation()}
                                    placeholder={
                                        hidePromptWhenUpstreamConnected
                                            ? tUi("文字由上游节点提供，可在此补充额外内容")
                                            : isGemini38Tts
                                                ? tUi("输入要转换为语音的文本，可用 <laugh> <sigh>。双人对话先添加两个说话人，再按「说话人: 台词」分行")
                                            : isGeminiTts
                                                ? tUi("输入要转换为语音的文本，可用 [laughing] [sigh] 等标签控制语气")
                                            : isHeygen
                                                ? tUi("输入要转换为语音的文本。连上一段参考音频后，会按这段声音克隆")
                                            : isQwenTts
                                                ? tUi("输入要转换为语音的文本")
                                            : isGrokVoice
                                                ? tUi("输入要朗读的文本；连上用户语音后则做语音对话")
                                            : isSeedAudio15Fal
                                                ? seedAudio15FalMode === 'text-to-audio'
                                                    ? tUi("输入台词、说话人、情绪、音乐或音效提示词；可连线参考音频（最多6段，2–30秒）或参考图（1张，与音频互斥）")
                                                    : seedAudio15FalMode === 'video-dubbing'
                                                        ? tUi("连接视频（MP4/MOV，4–360秒）并输入完整对白与配音风格要求；可额外连线最多6段参考音频")
                                                        : seedAudio15FalMode === 'stem-separation'
                                                            ? tUi("连接音频（WAV/MP3，2–360秒）；可留空默认分离人声/音效/背景音乐，或自定义分轨要求")
                                                            : tUi("连接含中文或英文语音的视频（4–360秒），选择目标语言翻译配音；此处无需输入文字")
                                            : isSeedAudioSoon
                                                ? seedAudioSoonMode === 'audio-generation'
                                                    ? tUi("输入音频提示词；可连线参考音频（最多6段）或参考图（1张，与音频互斥）")
                                                    : seedAudioSoonMode === 'audio-separation'
                                                        ? tUi("连接一段音频，分离人声与伴奏；此处无需输入文字")
                                                        : seedAudioSoonMode === 'video-dubbing'
                                                            ? tUi("连接一个含语音的视频（最长 6 分钟），选择目标语言后翻译配音")
                                                            : tUi("连接一个视频（最长 6 分钟），可输入配音提示词")
                                            : isSeedAudioVt
                                                ? tUi("连接一个含中文或英文语音的视频（4–360 秒），选择目标语言后生成配音；此处无需输入文字")
                                            : isSeedAudio
                                                ? tUi("输入提示词；可连线或粘贴图片/音频参考（参考条可同时显示；生成时图与音频互斥，有音频优先；音频用 @音频1）")
                                            : taskMode === 'voice-clone'
                                                ? tUi("输入试听预览文本（复刻后将用此文本合成）")
                                                    : taskMode === 'voice-design'
                                                        ? tUi("描述想要的音色，例如：年轻活泼的女声，略带气音，热情开朗")
                                                    : isMinimaxFalTts && String(rawSelectedModel).includes('2.8')
                                                        ? tUi("输入文本；可用 <#0.1#> 停顿，(laughs)(sighs) 等语气标签")
                                                    : isMinimaxFalTts && String(rawSelectedModel).includes('2.6')
                                                        ? tUi("输入文本；段落换行，可用 <#0.1#> 插入停顿")
                                                    : tUi("输入文本将其转换为富有表现力的语音")
                                    }
                                    className={speechTextareaClass}
                                />
                            </PromptComposerScrollShell>
                        </div>
                    </div>

                    {comflyCustomVoice && <p role="status" className={`mt-2 text-[11px] ${isDark ? 'text-amber-200' : 'text-amber-900'}`}>
                        {tUi(voiceCreationBlocked ? COMFLY_VOICE_CREATION_NOTICE : COMFLY_VOICE_REUSE_NOTICE)}
                    </p>}
                    {cloneUploadError && <div role="alert" className={`mt-2 rounded-lg border px-2 py-2 text-[11px] ${isDark ? 'border-amber-500/30 text-amber-200' : 'border-amber-300 text-amber-900'}`}>
                        <p>{tUi("当前渠道未能上传音频，本地音频已保留。")}</p>
                        <p className="mt-1 opacity-75">{cloneUploadError}</p>
                        <div className="mt-2 flex gap-3">
                            <button type="button" disabled={cloneSourceLoading || showGeneratingUi}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => { e.stopPropagation(); void handleRetryCloneUpload(); }}
                                className="underline">{cloneSourceLoading ? tUi("上传中…") : tUi("重试上传")}</button>
                        </div>
                    </div>}

                    <div
                        data-node-header-toolbar
                        className="qiaodoumayi-aux-gen-toolbar mt-2 flex h-14 min-w-0 flex-nowrap items-center gap-1.5 overflow-visible"
                    >
                        <AudioNodeSceneModelSelect
                            node={node}
                            isDark={isDark}
                            apiConfigs={apiConfigs}
                            updateNode={updateNode}
                            disabled={showGeneratingUi}
                            activeDropdown={activeDropdown}
                            setActiveDropdown={setActiveDropdown}
                            dropdownBtnClass={dropdownBtn}
                        />

                        {showSpeechTaskSelect ? (
                        <>
                        <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                        <div className="relative shrink-0" data-model-select-area>
                            <button
                                ref={taskBtnRef}
                                type="button"
                                disabled={showGeneratingUi || cloneSourceLoading}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveDropdown(isTaskOpen ? null : { nodeId: node.id, type: 'speech-task' });
                                }}
                                onMouseDown={(e) => e.stopPropagation()}
                                className={`${dropdownBtn} flex items-center gap-1 rounded border px-2 py-1 text-[10px]`}
                            >
                                {taskMode === 'voice-clone' ? (
                                    <Mic2 size={12} className="shrink-0" />
                                ) : taskMode === 'voice-design' ? (
                                    <Wand2 size={12} className="shrink-0" />
                                ) : (
                                    <AudioLines size={12} className="shrink-0" />
                                )}
                                <span className="max-w-[72px] truncate">
                                    {speechTaskOptions.find(t => t.id === taskMode)?.label || tUi("文字转语音")}
                                </span>
                            </button>
                            <SpeechPortalMenu open={isTaskOpen} anchorRef={taskBtnRef} isDark={isDark} menuWidth={260}>
                                {speechTaskOptions.map(opt => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        disabled={opt.disabled}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            handleTaskModeChange(opt.id);
                                        }}
                                        className={`${speechMenuItemClass(isDark, opt.id === taskMode)} disabled:cursor-not-allowed disabled:opacity-50`}
                                    >
                                        <span className={`mt-0.5 rounded p-1 ${isDark ? 'bg-[#1f1f1f]' : 'bg-zinc-100'}`}>{opt.icon}</span>
                                        <span className="min-w-0 flex-1">
                                            <div className="text-xs font-medium">{tUi(opt.label)}</div>
                                            <div className={`text-[10px] ${isDark ? 'text-white/60' : 'text-zinc-500'}`}>{opt.desc}</div>
                                        </span>
                                        {opt.id === taskMode ? (
                                            <Check size={12} className="ml-auto shrink-0 text-green-500" />
                                        ) : null}
                                    </button>
                                ))}
                            </SpeechPortalMenu>
                        </div>
                        </>
                        ) : null}

                        {isCustomAudio ? (
                            extraProtocol?.scene === 'sfx' ?
                                <input type="number" min={0.1} max={600} step={0.1} aria-label="音效时长（秒）" placeholder="秒数"
                                    className="w-16 rounded border border-current/25 bg-transparent px-1 py-1 text-xs"
                                    value={String(node.settings?.workbenchDuration||'')}
                                    onChange={e=>saveSettings({workbenchDuration:e.target.value})}
                                    onPointerDown={e=>e.stopPropagation()} /> :
                                <input type="text" aria-label="音色 ID" placeholder={extraProtocol?.voice||'音色 ID'}
                                    className="w-24 rounded border border-current/25 bg-transparent px-1 py-1 text-xs"
                                    value={String(node.settings?.workbenchVoice||'')}
                                    onChange={e=>saveSettings({workbenchVoice:e.target.value})}
                                    onPointerDown={e=>e.stopPropagation()} />
                        ) : isJimengCliAudio ? (
                            <>
                            {isJimengCliSeedAudioModel(rawSelectedModel) ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative max-w-[88px] min-w-[64px] shrink-0" data-model-select-area>
                                <button
                                    ref={languageBtnRef}
                                    type="button"
                                    title={tUi("配音场景")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isJimengScenarioOpen ? null : { nodeId: node.id, type: 'jimeng-cli-scenario' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`${dropdownBtn} flex w-full items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                                >
                                    <span className="truncate">{tUi(JIMENG_CLI_AUDIO_SCENARIOS.find((o) => o.id === jimengCliScenario)?.label || '全能配音')}</span>
                                </button>
                                <SpeechPortalMenu open={isJimengScenarioOpen} anchorRef={languageBtnRef} isDark={isDark} menuWidth={240}>
                                    {JIMENG_CLI_AUDIO_SCENARIOS.map((opt) => (
                                        <button
                                            key={opt.id}
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                saveSettings({ jimengCliAudioScenario: opt.id });
                                                setActiveDropdown(null);
                                            }}
                                            className={speechMenuItemClass(isDark, opt.id === jimengCliScenario)}
                                        >
                                            <span className="min-w-0 flex-1">
                                                <div className="text-xs font-medium">{tUi(opt.label)}</div>
                                                <div className={`text-[10px] ${isDark ? 'text-white/60' : 'text-zinc-500'}`}>{tUi(opt.desc)}</div>
                                            </span>
                                            {opt.id === jimengCliScenario ? <Check size={12} className="ml-auto shrink-0 text-green-500" /> : null}
                                        </button>
                                    ))}
                                </SpeechPortalMenu>
                            </div>
                            </>
                            ) : null}
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative max-w-[110px] min-w-[88px] shrink-0" data-model-select-area>
                                <button
                                    ref={voiceBtnRef}
                                    type="button"
                                    title={tUi("音色库")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isVoiceOpen ? null : { nodeId: node.id, type: 'speech-voice' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`${dropdownBtn} flex w-full items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                                >
                                    <span className="truncate">{jimengCliVoiceName || tUi(jimengCliNeedsVoice ? "选择音色" : "音色库")}</span>
                                </button>
                                <JimengCliVoiceLibrary
                                    open={isVoiceOpen}
                                    anchorRef={voiceBtnRef}
                                    isDark={isDark}
                                    model={rawSelectedModel}
                                    voices={jimengCliVoices?.model === rawSelectedModel ? jimengCliVoices.voices : null}
                                    error={jimengCliVoices?.model === rawSelectedModel ? jimengCliVoices.error : undefined}
                                    selected={jimengCliVoiceName}
                                    selectedId={node.settings?.jimengCliVoiceId}
                                    allowNone={!jimengCliNeedsVoice}
                                    onSelect={(voiceName, voiceId) => { saveSettings({ jimengCliVoiceName: voiceName, jimengCliVoiceId: voiceId, jimengCliVoiceModel: rawSelectedModel }); setActiveDropdown(null); }}
                                />
                            </div>
                            </>
                        ) : isSeedAudio15Fal ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative shrink-0" data-model-select-area>
                                <button
                                    ref={settingsBtnRef}
                                    type="button"
                                    title={tUi("Seed Audio 1.5 - Fal 参数")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isSettingsOpen ? null : { nodeId: node.id, type: 'speech-settings' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`rounded border p-1.5 ${dropdownBtn}`}
                                >
                                    <SlidersHorizontal size={14} />
                                </button>
                                <SpeechPortalMenu open={isSettingsOpen} anchorRef={settingsBtnRef} isDark={isDark} menuWidth={268} maxHeight={480}>
                                    <div
                                        className="space-y-3 px-2 py-2"
                                        data-speech-seed-audio-settings
                                        onMouseDown={(e) => e.stopPropagation()}
                                        onPointerDown={(e) => e.stopPropagation()}
                                    >
                                        {([
                                            ['能力', seedAudio15FalMode, SEED_AUDIO_15_FAL_MODES.map((m) => [m.id, m.name]), (v: string) => saveSettings({ seedAudio15FalMode: v })],
                                            ...(seedAudio15FalMode === 'video-translation'
                                                ? [
                                                      ['目标语言', seedAudioVtLanguage, SEED_AUDIO_VT_FAL_LANGUAGES.map((l) => [l.id, l.name]), (v: string) => saveSettings({ seedAudioVtLanguage: v })],
                                                      ['对白增强', seedAudioVtEnhancement, SEED_AUDIO_VT_FAL_ENHANCEMENTS.map((l) => [l.id, l.name]), (v: string) => saveSettings({ seedAudioVtEnhancement: v })],
                                                  ]
                                                : []),
                                            ['输出格式', seedAudio15FalFormat, SEED_AUDIO_15_FAL_FORMATS.map((f) => [f, f.toUpperCase()]), (v: string) => saveSettings(v === 'ogg_opus' ? { seedAudio15FalFormat: v, seedAudio15FalSampleRate: 48000 } : { seedAudio15FalFormat: v })],
                                            ['采样率', String(seedAudio15FalSampleRate), (seedAudio15FalFormat === 'ogg_opus' ? [48000] : SEED_AUDIO_15_FAL_SAMPLE_RATES).map((r) => [String(r), `${r} Hz`]), (v: string) => saveSettings({ seedAudio15FalSampleRate: Number(v) })],
                                        ] as Array<[string, string, string[][], (v: string) => void]>).map(([label, value, options, onChange]) => (
                                            <div key={label} className="text-[11px]">
                                                <SpeechRoundedPick
                                                    label={tUi(label)}
                                                    value={value}
                                                    options={options.map(([id, name]) => ({ value: id, label: name }))}
                                                    isDark={isDark}
                                                    mutedClass={isDark ? 'text-white/70' : mutedText}
                                                    onChange={onChange}
                                                />
                                            </div>
                                        ))}
                                        {seedAudio15FalModeSupportsProsody(seedAudio15FalMode) ? (
                                            <>
                                                <label className="block text-[11px]">
                                                    <span className={isDark ? 'text-white/70' : mutedText}>
                                                        {tUi("语速 ")}{mapSeedAudioUiRateToFalSpeed(seedRateDraft?.speech ?? seedAudioSpeechRate).toFixed(2)}x
                                                    </span>
                                                    <input
                                                        type="range"
                                                        min={-50}
                                                        max={100}
                                                        step={1}
                                                        value={seedRateDraft?.speech ?? seedAudioSpeechRate}
                                                        onChange={(e) => {
                                                            const v = clampSeedAudioFalSpeechRate(e.target.value);
                                                            setSeedRateDraft((prev) => ({
                                                                speech: v,
                                                                loudness: prev?.loudness ?? seedAudioLoudnessRate,
                                                                pitch: prev?.pitch ?? seedAudioPitchRate,
                                                            }));
                                                        }}
                                                        onPointerUp={() => {
                                                            const d = seedRateDraftRef.current;
                                                            if (!d) return;
                                                            saveSettings({
                                                                seedAudioSpeechRate: d.speech,
                                                                seedAudioLoudnessRate: d.loudness,
                                                                seedAudioPitchRate: d.pitch,
                                                            });
                                                        }}
                                                        className="mt-1 w-full accent-blue-500"
                                                        onMouseDown={(e) => e.stopPropagation()}
                                                        onPointerDown={(e) => e.stopPropagation()}
                                                    />
                                                </label>
                                                <label className="block text-[11px]">
                                                    <span className={isDark ? 'text-white/70' : mutedText}>
                                                        {tUi("音量 ")}{mapSeedAudioUiRateToFalVolume(seedRateDraft?.loudness ?? seedAudioLoudnessRate).toFixed(2)}x
                                                    </span>
                                                    <input
                                                        type="range"
                                                        min={-50}
                                                        max={100}
                                                        step={1}
                                                        value={seedRateDraft?.loudness ?? seedAudioLoudnessRate}
                                                        onChange={(e) => {
                                                            const v = clampSeedAudioFalLoudnessRate(e.target.value);
                                                            setSeedRateDraft((prev) => ({
                                                                speech: prev?.speech ?? seedAudioSpeechRate,
                                                                loudness: v,
                                                                pitch: prev?.pitch ?? seedAudioPitchRate,
                                                            }));
                                                        }}
                                                        onPointerUp={() => {
                                                            const d = seedRateDraftRef.current;
                                                            if (!d) return;
                                                            saveSettings({
                                                                seedAudioSpeechRate: d.speech,
                                                                seedAudioLoudnessRate: d.loudness,
                                                                seedAudioPitchRate: d.pitch,
                                                            });
                                                        }}
                                                        className="mt-1 w-full accent-blue-500"
                                                        onMouseDown={(e) => e.stopPropagation()}
                                                        onPointerDown={(e) => e.stopPropagation()}
                                                    />
                                                </label>
                                                <label className="block text-[11px]">
                                                    <span className={isDark ? 'text-white/70' : mutedText}>
                                                        {tUi("音调 ")}{seedRateDraft?.pitch ?? seedAudioPitchRate}
                                                    </span>
                                                    <input
                                                        type="range"
                                                        min={-12}
                                                        max={12}
                                                        step={1}
                                                        value={seedRateDraft?.pitch ?? seedAudioPitchRate}
                                                        onChange={(e) => {
                                                            const v = clampSeedAudioFalPitchRate(e.target.value);
                                                            setSeedRateDraft((prev) => ({
                                                                speech: prev?.speech ?? seedAudioSpeechRate,
                                                                loudness: prev?.loudness ?? seedAudioLoudnessRate,
                                                                pitch: v,
                                                            }));
                                                        }}
                                                        onPointerUp={() => {
                                                            const d = seedRateDraftRef.current;
                                                            if (!d) return;
                                                            saveSettings({
                                                                seedAudioSpeechRate: d.speech,
                                                                seedAudioLoudnessRate: d.loudness,
                                                                seedAudioPitchRate: d.pitch,
                                                            });
                                                        }}
                                                        className="mt-1 w-full accent-blue-500"
                                                        onMouseDown={(e) => e.stopPropagation()}
                                                        onPointerDown={(e) => e.stopPropagation()}
                                                    />
                                                </label>
                                            </>
                                        ) : null}
                                        {seedAudio15FalMode === 'video-translation' ? (
                                            <>
                                                <label className="block text-[11px]">
                                                    <span className={isDark ? 'text-white/70' : mutedText}>{tUi("目标字幕 SRT 链接（可选）")}</span>
                                                    <input
                                                        type="text"
                                                        value={seedAudioVtSubtitleUrl}
                                                        placeholder="https://.../subtitles.srt"
                                                        onChange={(e) => saveSettings({ seedAudioVtSubtitleUrl: e.target.value })}
                                                        className={`mt-1 w-full rounded border px-2 py-1 text-xs outline-none ${isDark ? 'border-white/20 bg-transparent text-white placeholder:text-white/30' : 'border-zinc-300 bg-transparent text-zinc-900 placeholder:text-zinc-400'}`}
                                                        onMouseDown={(e) => e.stopPropagation()}
                                                        onPointerDown={(e) => e.stopPropagation()}
                                                    />
                                                </label>
                                                <div className="block text-[11px]">
                                                    <span className={`${isDark ? 'text-white/70' : mutedText} mb-1 block`}>
                                                        {tUi("术语表（与字幕链接互斥）")}
                                                    </span>
                                                    {seedAudioVtSubtitleUrl ? (
                                                        <div className={`text-[10px] ${isDark ? 'text-white/45' : 'text-zinc-400'}`}>
                                                            {tUi("已填写目标字幕链接，术语表将自动跳过")}
                                                        </div>
                                                    ) : (
                                                        <div className="space-y-1.5">
                                                            {seedAudioVtGlossaries.map((entry, idx) => (
                                                                <div key={idx} className="flex items-center gap-1">
                                                                    <input
                                                                        type="text"
                                                                        value={entry.source}
                                                                        placeholder={tUi("原词")}
                                                                        onChange={(e) => {
                                                                            const next = seedAudioVtGlossaries.map((g, i) =>
                                                                                i === idx ? { ...g, source: e.target.value } : g,
                                                                            );
                                                                            saveSettings({ seedAudioVtGlossaries: next });
                                                                        }}
                                                                        className={`min-w-0 flex-1 rounded border px-1.5 py-1 text-xs outline-none ${isDark ? 'border-white/20 bg-transparent text-white' : 'border-zinc-300 bg-transparent text-zinc-900'}`}
                                                                        onMouseDown={(e) => e.stopPropagation()}
                                                                        onPointerDown={(e) => e.stopPropagation()}
                                                                    />
                                                                    <input
                                                                        type="text"
                                                                        value={entry.target}
                                                                        placeholder={tUi("译词")}
                                                                        onChange={(e) => {
                                                                            const next = seedAudioVtGlossaries.map((g, i) =>
                                                                                i === idx ? { ...g, target: e.target.value } : g,
                                                                            );
                                                                            saveSettings({ seedAudioVtGlossaries: next });
                                                                        }}
                                                                        className={`min-w-0 flex-1 rounded border px-1.5 py-1 text-xs outline-none ${isDark ? 'border-white/20 bg-transparent text-white' : 'border-zinc-300 bg-transparent text-zinc-900'}`}
                                                                        onMouseDown={(e) => e.stopPropagation()}
                                                                        onPointerDown={(e) => e.stopPropagation()}
                                                                    />
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            saveSettings({
                                                                                seedAudioVtGlossaries: seedAudioVtGlossaries.filter((_, i) => i !== idx),
                                                                            });
                                                                        }}
                                                                        className={`rounded p-1 ${isDark ? 'hover:bg-zinc-700 text-white/70' : 'hover:bg-zinc-100 text-zinc-500'}`}
                                                                    >
                                                                        <X size={12} />
                                                                    </button>
                                                                </div>
                                                            ))}
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    saveSettings({
                                                                        seedAudioVtGlossaries: [...seedAudioVtGlossaries, { source: '', target: '' }],
                                                                    });
                                                                }}
                                                                className={`${dropdownBtn} flex w-full items-center justify-center gap-1 rounded border px-2 py-1 text-[10px]`}
                                                            >
                                                                <Plus size={12} />
                                                                {tUi("添加术语")}
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            </>
                                        ) : null}
                                        <label className="flex items-center justify-between gap-2 text-[11px]">
                                            <span className={isDark ? 'text-white/70' : mutedText}>{tUi("安全审核")}</span>
                                            <input
                                                type="checkbox"
                                                checked={seedAudioEnableSafetyChecker}
                                                onChange={(e) => saveSettings({ seedAudioEnableSafetyChecker: e.target.checked })}
                                                onMouseDown={(e) => e.stopPropagation()}
                                            />
                                        </label>
                                        {seedAudioVtVideoUrl || seedAudioVtSubtitlesUrl || seedAudioVtSourceSubtitlesUrl || seedAudio15FalStems.length > 0 ? (
                                            <div className="flex flex-wrap gap-2 text-[11px]">
                                                {seedAudioVtVideoUrl ? (
                                                    <a href={seedAudioVtVideoUrl} target="_blank" rel="noreferrer" className={`rounded-full border px-2.5 py-1 transition-colors ${isDark ? 'border-white/20 text-white/85 hover:bg-white/10' : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'}`}>
                                                        {tUi("打开配音视频")}
                                                    </a>
                                                ) : null}
                                                {seedAudioVtSubtitlesUrl ? (
                                                    <a href={seedAudioVtSubtitlesUrl} target="_blank" rel="noreferrer" className={`rounded-full border px-2.5 py-1 transition-colors ${isDark ? 'border-white/20 text-white/85 hover:bg-white/10' : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'}`}>
                                                        {tUi("目标语言字幕")}
                                                    </a>
                                                ) : null}
                                                {seedAudioVtSourceSubtitlesUrl ? (
                                                    <a href={seedAudioVtSourceSubtitlesUrl} target="_blank" rel="noreferrer" className={`rounded-full border px-2.5 py-1 transition-colors ${isDark ? 'border-white/20 text-white/85 hover:bg-white/10' : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'}`}>
                                                        {tUi("源语言字幕")}
                                                    </a>
                                                ) : null}
                                                {seedAudio15FalStems.map((s) => (
                                                    <a
                                                        key={s.url}
                                                        href={s.url}
                                                        target="_blank"
                                                        rel="noreferrer"
                                                        title={s.description || s.name}
                                                        className={`rounded-full border px-2.5 py-1 transition-colors ${isDark ? 'border-white/20 text-white/85 hover:bg-white/10' : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'}`}
                                                    >
                                                        {s.name}
                                                    </a>
                                                ))}
                                            </div>
                                        ) : null}
                                    </div>
                                </SpeechPortalMenu>
                            </div>
                            </>
                        ) : isSeedAudioSoon ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative shrink-0" data-model-select-area>
                                <button
                                    ref={settingsBtnRef}
                                    type="button"
                                    title={tUi("Seed Audio 1.5 参数")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isSettingsOpen ? null : { nodeId: node.id, type: 'speech-settings' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`rounded border p-1.5 ${dropdownBtn}`}
                                >
                                    <SlidersHorizontal size={14} />
                                </button>
                                <SpeechPortalMenu open={isSettingsOpen} anchorRef={settingsBtnRef} isDark={isDark} menuWidth={240} maxHeight={420}>
                                    <div
                                        className="space-y-3 px-2 py-2"
                                        data-speech-seed-audio-settings
                                        onMouseDown={(e) => e.stopPropagation()}
                                        onPointerDown={(e) => e.stopPropagation()}
                                    >
                                        {([
                                            ['能力', seedAudioSoonMode, SEED_AUDIO_SOON_MODES.map((m) => [m.id, m.name]), (v: string) => saveSettings({ seedAudioSoonMode: v })],
                                            ...(seedAudioSoonMode === 'video-dubbing'
                                                ? [
                                                      ['目标语言', seedAudioVtLanguage, SEED_AUDIO_VT_FAL_LANGUAGES.map((l) => [l.id, l.name]), (v: string) => saveSettings({ seedAudioVtLanguage: v })],
                                                      ['对白增强', seedAudioVtEnhancement, SEED_AUDIO_VT_FAL_ENHANCEMENTS.map((l) => [l.id, l.name]), (v: string) => saveSettings({ seedAudioVtEnhancement: v })],
                                                  ]
                                                : []),
                                            ['格式', seedAudioSoonFormat, SEED_AUDIO_SOON_FORMATS.map((f) => [f, f.toUpperCase()]), (v: string) => saveSettings(v === 'ogg_opus' ? { seedAudioSoonFormat: v, seedAudioSoonSampleRate: 48000 } : { seedAudioSoonFormat: v })],
                                            ['采样率', String(seedAudioSoonSampleRate), (seedAudioSoonFormat === 'ogg_opus' ? [48000] : SEED_AUDIO_SOON_SAMPLE_RATES).map((r) => [String(r), `${r} Hz`]), (v: string) => saveSettings({ seedAudioSoonSampleRate: Number(v) })],
                                        ] as Array<[string, string, string[][], (v: string) => void]>).map(([label, value, options, onChange]) => (
                                            <div key={label} className="text-[11px]">
                                                <SpeechRoundedPick
                                                    label={tUi(label)}
                                                    value={value}
                                                    options={options.map(([id, name]) => ({ value: id, label: name }))}
                                                    isDark={isDark}
                                                    mutedClass={isDark ? 'text-white/70' : mutedText}
                                                    onChange={onChange}
                                                />
                                            </div>
                                        ))}
                                        {seedAudioVtVideoUrl || seedAudioVtSubtitlesUrl || seedAudioSoonStems.length > 1 ? (
                                            <div className="flex flex-wrap gap-2 text-[11px]">
                                                {seedAudioVtVideoUrl ? (
                                                    <a href={seedAudioVtVideoUrl} target="_blank" rel="noreferrer" className={`rounded-full border px-2.5 py-1 transition-colors ${isDark ? 'border-white/20 text-white/85 hover:bg-white/10' : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'}`}>
                                                        {tUi("打开配音视频")}
                                                    </a>
                                                ) : null}
                                                {seedAudioVtSubtitlesUrl ? (
                                                    <a href={seedAudioVtSubtitlesUrl} target="_blank" rel="noreferrer" className={`rounded-full border px-2.5 py-1 transition-colors ${isDark ? 'border-white/20 text-white/85 hover:bg-white/10' : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'}`}>
                                                        {tUi("字幕")}
                                                    </a>
                                                ) : null}
                                                {seedAudioSoonStems.length > 1
                                                    ? seedAudioSoonStems.map((s) => (
                                                          <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className={`rounded-full border px-2.5 py-1 transition-colors ${isDark ? 'border-white/20 text-white/85 hover:bg-white/10' : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'}`}>
                                                              {s.name}
                                                          </a>
                                                      ))
                                                    : null}
                                            </div>
                                        ) : null}
                                    </div>
                                </SpeechPortalMenu>
                            </div>
                            </>
                        ) : isSeedAudioVt ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative shrink-0" data-model-select-area>
                                <button
                                    ref={settingsBtnRef}
                                    type="button"
                                    title={tUi("视频翻译参数")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isSettingsOpen ? null : { nodeId: node.id, type: 'speech-settings' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`rounded border p-1.5 ${dropdownBtn}`}
                                >
                                    <SlidersHorizontal size={14} />
                                </button>
                                <SpeechPortalMenu open={isSettingsOpen} anchorRef={settingsBtnRef} isDark={isDark} menuWidth={268} maxHeight={480}>
                                    <div
                                        className="space-y-3 px-2 py-2"
                                        data-speech-seed-audio-settings
                                        onMouseDown={(e) => e.stopPropagation()}
                                        onPointerDown={(e) => e.stopPropagation()}
                                    >
                                        {([
                                            ['目标语言', seedAudioVtLanguage, SEED_AUDIO_VT_FAL_LANGUAGES.map((l) => [l.id, l.name]), (v: string) => saveSettings({ seedAudioVtLanguage: v })],
                                            ['对白增强', seedAudioVtEnhancement, SEED_AUDIO_VT_FAL_ENHANCEMENTS.map((l) => [l.id, l.name]), (v: string) => saveSettings({ seedAudioVtEnhancement: v })],
                                            ['音轨格式', seedAudioVtFormat, SEED_AUDIO_VT_FAL_FORMATS.map((f) => [f, f.toUpperCase()]), (v: string) => saveSettings(v === 'ogg_opus' ? { seedAudioVtFormat: v, seedAudioVtSampleRate: 48000 } : { seedAudioVtFormat: v })],
                                            ['采样率', String(seedAudioVtSampleRate), (seedAudioVtFormat === 'ogg_opus' ? [48000] : SEED_AUDIO_VT_FAL_SAMPLE_RATES).map((r) => [String(r), `${r} Hz`]), (v: string) => saveSettings({ seedAudioVtSampleRate: Number(v) })],
                                        ] as Array<[string, string, string[][], (v: string) => void]>).map(([label, value, options, onChange]) => (
                                            <div key={label} className="text-[11px]">
                                                <SpeechRoundedPick
                                                    label={tUi(label)}
                                                    value={value}
                                                    options={options.map(([id, name]) => ({ value: id, label: name }))}
                                                    isDark={isDark}
                                                    mutedClass={isDark ? 'text-white/70' : mutedText}
                                                    onChange={onChange}
                                                />
                                            </div>
                                        ))}
                                        <label className="block text-[11px]">
                                            <span className={isDark ? 'text-white/70' : mutedText}>{tUi("目标字幕 SRT 链接（可选）")}</span>
                                            <input
                                                type="text"
                                                value={seedAudioVtSubtitleUrl}
                                                placeholder="https://.../subtitles.srt"
                                                onChange={(e) => saveSettings({ seedAudioVtSubtitleUrl: e.target.value })}
                                                className={`mt-1 w-full rounded border px-2 py-1 text-xs outline-none ${isDark ? 'border-white/20 bg-transparent text-white placeholder:text-white/30' : 'border-zinc-300 bg-transparent text-zinc-900 placeholder:text-zinc-400'}`}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                onPointerDown={(e) => e.stopPropagation()}
                                            />
                                        </label>
                                        <div className="block text-[11px]">
                                            <span className={`${isDark ? 'text-white/70' : mutedText} mb-1 block`}>
                                                {tUi("术语表（与字幕链接互斥）")}
                                            </span>
                                            {seedAudioVtSubtitleUrl ? (
                                                <div className={`text-[10px] ${isDark ? 'text-white/45' : 'text-zinc-400'}`}>
                                                    {tUi("已填写目标字幕链接，术语表将自动跳过")}
                                                </div>
                                            ) : (
                                                <div className="space-y-1.5">
                                                    {seedAudioVtGlossaries.map((entry, idx) => (
                                                        <div key={idx} className="flex items-center gap-1">
                                                            <input
                                                                type="text"
                                                                value={entry.source}
                                                                placeholder={tUi("原词")}
                                                                onChange={(e) => {
                                                                    const next = seedAudioVtGlossaries.map((g, i) =>
                                                                        i === idx ? { ...g, source: e.target.value } : g,
                                                                    );
                                                                    saveSettings({ seedAudioVtGlossaries: next });
                                                                }}
                                                                className={`min-w-0 flex-1 rounded border px-1.5 py-1 text-xs outline-none ${isDark ? 'border-white/20 bg-transparent text-white' : 'border-zinc-300 bg-transparent text-zinc-900'}`}
                                                                onMouseDown={(e) => e.stopPropagation()}
                                                                onPointerDown={(e) => e.stopPropagation()}
                                                            />
                                                            <input
                                                                type="text"
                                                                value={entry.target}
                                                                placeholder={tUi("译词")}
                                                                onChange={(e) => {
                                                                    const next = seedAudioVtGlossaries.map((g, i) =>
                                                                        i === idx ? { ...g, target: e.target.value } : g,
                                                                    );
                                                                    saveSettings({ seedAudioVtGlossaries: next });
                                                                }}
                                                                className={`min-w-0 flex-1 rounded border px-1.5 py-1 text-xs outline-none ${isDark ? 'border-white/20 bg-transparent text-white' : 'border-zinc-300 bg-transparent text-zinc-900'}`}
                                                                onMouseDown={(e) => e.stopPropagation()}
                                                                onPointerDown={(e) => e.stopPropagation()}
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    saveSettings({
                                                                        seedAudioVtGlossaries: seedAudioVtGlossaries.filter((_, i) => i !== idx),
                                                                    });
                                                                }}
                                                                className={`rounded p-1 ${isDark ? 'hover:bg-zinc-700 text-white/70' : 'hover:bg-zinc-100 text-zinc-500'}`}
                                                            >
                                                                <X size={12} />
                                                            </button>
                                                        </div>
                                                    ))}
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            saveSettings({
                                                                seedAudioVtGlossaries: [...seedAudioVtGlossaries, { source: '', target: '' }],
                                                            });
                                                        }}
                                                        className={`${dropdownBtn} flex w-full items-center justify-center gap-1 rounded border px-2 py-1 text-[10px]`}
                                                    >
                                                        <Plus size={12} />
                                                        {tUi("添加术语")}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                        <label className="flex items-center justify-between gap-2 text-[11px]">
                                            <span className={isDark ? 'text-white/70' : mutedText}>{tUi("安全审核")}</span>
                                            <input
                                                type="checkbox"
                                                checked={seedAudioVtSafetyChecker}
                                                onChange={(e) => saveSettings({ seedAudioEnableSafetyChecker: e.target.checked })}
                                                onMouseDown={(e) => e.stopPropagation()}
                                            />
                                        </label>
                                        {seedAudioVtVideoUrl || seedAudioVtSubtitlesUrl || seedAudioVtSourceSubtitlesUrl ? (
                                            <div className="flex flex-wrap gap-2 text-[11px]">
                                                {seedAudioVtVideoUrl ? (
                                                    <a href={seedAudioVtVideoUrl} target="_blank" rel="noreferrer" className={`rounded-full border px-2.5 py-1 transition-colors ${isDark ? 'border-white/20 text-white/85 hover:bg-white/10' : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'}`}>
                                                        {tUi("打开配音视频")}
                                                    </a>
                                                ) : null}
                                                {seedAudioVtSubtitlesUrl ? (
                                                    <a href={seedAudioVtSubtitlesUrl} target="_blank" rel="noreferrer" className={`rounded-full border px-2.5 py-1 transition-colors ${isDark ? 'border-white/20 text-white/85 hover:bg-white/10' : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'}`}>
                                                        {tUi("目标语言字幕")}
                                                    </a>
                                                ) : null}
                                                {seedAudioVtSourceSubtitlesUrl ? (
                                                    <a href={seedAudioVtSourceSubtitlesUrl} target="_blank" rel="noreferrer" className={`rounded-full border px-2.5 py-1 transition-colors ${isDark ? 'border-white/20 text-white/85 hover:bg-white/10' : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'}`}>
                                                        {tUi("源语言字幕")}
                                                    </a>
                                                ) : null}
                                            </div>
                                        ) : null}
                                    </div>
                                </SpeechPortalMenu>
                            </div>
                            </>
                        ) : isSeedAudio ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative shrink-0" data-model-select-area>
                                <button
                                    ref={settingsBtnRef}
                                    type="button"
                                    title={tUi("Seed Audio 参数")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setSeedFormatPickerOpen(false);
                                        setSeedSampleRatePickerOpen(false);
                                        setActiveDropdown(isSettingsOpen ? null : { nodeId: node.id, type: 'speech-settings' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`rounded border p-1.5 ${dropdownBtn}`}
                                >
                                    <SlidersHorizontal size={14} />
                                </button>
                                <SpeechPortalMenu open={isSettingsOpen} anchorRef={settingsBtnRef} isDark={isDark} menuWidth={isSeedAudioFal ? 260 : 240} maxHeight={isSeedAudioFal ? 480 : 360}>
                                    <div className="space-y-3 px-2 py-2" data-speech-seed-audio-settings>
                                        {isSeedAudioFal ? (
                                            <>
                                                <div className="text-[11px]" onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                                                    <SpeechRoundedPick
                                                        label={tUi("预设音色")}
                                                        value={SEED_AUDIO_FAL_PRESET_VOICES.some((v) => v.id === seedAudioFalVoice) ? seedAudioFalVoice : ''}
                                                        options={SEED_AUDIO_FAL_PRESET_VOICES.map((v) => ({ value: v.id, label: v.name }))}
                                                        isDark={isDark}
                                                        mutedClass={isDark ? 'text-white/70' : mutedText}
                                                        onChange={(v) => saveSettings({ seedAudioFalVoice: v })}
                                                    />
                                                </div>
                                                <label className="block text-[11px]">
                                                    <span className={isDark ? 'text-white/70' : mutedText}>{tUi("音色 / 克隆音色 ID（可选）")}</span>
                                                    <input
                                                        type="text"
                                                        value={seedAudioFalVoice}
                                                        placeholder={tUi("留空自动，或填预设名 / 克隆 ID")}
                                                        onChange={(e) => saveSettings({ seedAudioFalVoice: e.target.value })}
                                                        className={`mt-1 w-full rounded border px-2 py-1 text-xs outline-none ${isDark ? 'border-white/20 bg-transparent text-white placeholder:text-white/30' : 'border-zinc-300 bg-transparent text-zinc-900 placeholder:text-zinc-400'}`}
                                                        onMouseDown={(e) => e.stopPropagation()}
                                                        onPointerDown={(e) => e.stopPropagation()}
                                                    />
                                                </label>
                                            </>
                                        ) : null}
                                        <div className="block text-[11px]" data-model-select-area>
                                            <span className={`${isDark ? 'text-white/70' : mutedText} mb-1 block`}>{tUi("输出格式")}</span>
                                            <button
                                                ref={seedFormatBtnRef}
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setSeedSampleRatePickerOpen(false);
                                                    setSeedFormatPickerOpen((v) => !v);
                                                }}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                className={`flex w-full items-center justify-between rounded border px-2 py-1.5 text-xs ${dropdownBtn}`}
                                            >
                                                <span>{seedAudioFormat.toUpperCase()}</span>
                                                <ChevronDown size={12} className="opacity-60" />
                                            </button>
                                            <SpeechPortalMenu
                                                open={seedFormatPickerOpen}
                                                anchorRef={seedFormatBtnRef}
                                                isDark={isDark}
                                                menuWidth={160}
                                                scrollKey={seedAudioFormat}
                                            >
                                                {SEED_AUDIO_FAL_FORMATS.map((f) => (
                                                    <button
                                                        key={f}
                                                        type="button"
                                                        {...(seedAudioFormat === f ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            saveSettings({ seedAudioFormat: f });
                                                            setSeedFormatPickerOpen(false);
                                                        }}
                                                        className={speechModelItemClass(isDark, seedAudioFormat === f)}
                                                    >
                                                        <span className="text-xs">{f.toUpperCase()}</span>
                                                        {seedAudioFormat === f ? <Check size={12} className="text-green-500" /> : null}
                                                    </button>
                                                ))}
                                            </SpeechPortalMenu>
                                        </div>
                                        <div className="block text-[11px]" data-model-select-area>
                                            <span className={`${isDark ? 'text-white/70' : mutedText} mb-1 block`}>{tUi("采样率")}</span>
                                            <button
                                                ref={seedSampleRateBtnRef}
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setSeedFormatPickerOpen(false);
                                                    setSeedSampleRatePickerOpen((v) => !v);
                                                }}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                className={`flex w-full items-center justify-between rounded border px-2 py-1.5 text-xs ${dropdownBtn}`}
                                            >
                                                <span>{seedAudioSampleRate} Hz</span>
                                                <ChevronDown size={12} className="opacity-60" />
                                            </button>
                                            <SpeechPortalMenu
                                                open={seedSampleRatePickerOpen}
                                                anchorRef={seedSampleRateBtnRef}
                                                isDark={isDark}
                                                menuWidth={160}
                                                maxHeight={280}
                                                scrollKey={String(seedAudioSampleRate)}
                                            >
                                                {SEED_AUDIO_FAL_SAMPLE_RATES.map((r) => (
                                                    <button
                                                        key={r}
                                                        type="button"
                                                        {...(seedAudioSampleRate === r ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            saveSettings({ seedAudioSampleRate: r });
                                                            setSeedSampleRatePickerOpen(false);
                                                        }}
                                                        className={speechModelItemClass(isDark, seedAudioSampleRate === r)}
                                                    >
                                                        <span className="text-xs">{r} Hz</span>
                                                        {seedAudioSampleRate === r ? <Check size={12} className="text-green-500" /> : null}
                                                    </button>
                                                ))}
                                            </SpeechPortalMenu>
                                        </div>
                                        <label className="block text-[11px]">
                                            <span className={isDark ? 'text-white/70' : mutedText}>
                                                {tUi("语速 ")}{seedRateDraft?.speech ?? seedAudioSpeechRate}
                                            </span>
                                            <input
                                                type="range"
                                                min={-50}
                                                max={100}
                                                step={1}
                                                value={seedRateDraft?.speech ?? seedAudioSpeechRate}
                                                onChange={(e) => {
                                                    const v = clampSeedAudioFalSpeechRate(e.target.value);
                                                    setSeedRateDraft((prev) => ({
                                                        speech: v,
                                                        loudness: prev?.loudness ?? seedAudioLoudnessRate,
                                                        pitch: prev?.pitch ?? seedAudioPitchRate,
                                                    }));
                                                }}
                                                onPointerUp={() => {
                                                    const d = seedRateDraftRef.current;
                                                    if (!d) return;
                                                    saveSettings({
                                                        seedAudioSpeechRate: d.speech,
                                                        seedAudioLoudnessRate: d.loudness,
                                                        seedAudioPitchRate: d.pitch,
                                                    });
                                                }}
                                                className="mt-1 w-full accent-blue-500"
                                                onMouseDown={(e) => e.stopPropagation()}
                                                onPointerDown={(e) => e.stopPropagation()}
                                            />
                                        </label>
                                        <label className="block text-[11px]">
                                            <span className={isDark ? 'text-white/70' : mutedText}>
                                                {tUi("音量 ")}{seedRateDraft?.loudness ?? seedAudioLoudnessRate}
                                            </span>
                                            <input
                                                type="range"
                                                min={-50}
                                                max={100}
                                                step={1}
                                                value={seedRateDraft?.loudness ?? seedAudioLoudnessRate}
                                                onChange={(e) => {
                                                    const v = clampSeedAudioFalLoudnessRate(e.target.value);
                                                    setSeedRateDraft((prev) => ({
                                                        speech: prev?.speech ?? seedAudioSpeechRate,
                                                        loudness: v,
                                                        pitch: prev?.pitch ?? seedAudioPitchRate,
                                                    }));
                                                }}
                                                onPointerUp={() => {
                                                    const d = seedRateDraftRef.current;
                                                    if (!d) return;
                                                    saveSettings({
                                                        seedAudioSpeechRate: d.speech,
                                                        seedAudioLoudnessRate: d.loudness,
                                                        seedAudioPitchRate: d.pitch,
                                                    });
                                                }}
                                                className="mt-1 w-full accent-blue-500"
                                                onMouseDown={(e) => e.stopPropagation()}
                                                onPointerDown={(e) => e.stopPropagation()}
                                            />
                                        </label>
                                        <label className="block text-[11px]">
                                            <span className={isDark ? 'text-white/70' : mutedText}>
                                                {tUi("音调 ")}{seedRateDraft?.pitch ?? seedAudioPitchRate}
                                            </span>
                                            <input
                                                type="range"
                                                min={-12}
                                                max={12}
                                                step={1}
                                                value={seedRateDraft?.pitch ?? seedAudioPitchRate}
                                                onChange={(e) => {
                                                    const v = clampSeedAudioFalPitchRate(e.target.value);
                                                    setSeedRateDraft((prev) => ({
                                                        speech: prev?.speech ?? seedAudioSpeechRate,
                                                        loudness: prev?.loudness ?? seedAudioLoudnessRate,
                                                        pitch: v,
                                                    }));
                                                }}
                                                onPointerUp={() => {
                                                    const d = seedRateDraftRef.current;
                                                    if (!d) return;
                                                    saveSettings({
                                                        seedAudioSpeechRate: d.speech,
                                                        seedAudioLoudnessRate: d.loudness,
                                                        seedAudioPitchRate: d.pitch,
                                                    });
                                                }}
                                                className="mt-1 w-full accent-blue-500"
                                                onMouseDown={(e) => e.stopPropagation()}
                                                onPointerDown={(e) => e.stopPropagation()}
                                            />
                                        </label>
                                        {isSeedAudioFal ? (
                                            <>
                                                <label className="flex items-center justify-between gap-2 text-[11px]">
                                                    <span className={isDark ? 'text-white/70' : mutedText}>{tUi("多语言模型")}</span>
                                                    <input
                                                        type="checkbox"
                                                        checked={seedAudioFalMultilingual}
                                                        onChange={(e) => saveSettings({ seedAudioFalMultilingual: e.target.checked })}
                                                        onMouseDown={(e) => e.stopPropagation()}
                                                    />
                                                </label>
                                                <label className="flex items-center justify-between gap-2 text-[11px]">
                                                    <span className={isDark ? 'text-white/70' : mutedText}>{tUi("安全审核")}</span>
                                                    <input
                                                        type="checkbox"
                                                        checked={seedAudioEnableSafetyChecker}
                                                        onChange={(e) => saveSettings({ seedAudioEnableSafetyChecker: e.target.checked })}
                                                        onMouseDown={(e) => e.stopPropagation()}
                                                    />
                                                </label>
                                            </>
                                        ) : null}
                                    </div>
                                </SpeechPortalMenu>
                            </div>
                            </>
                        ) : isGrokVoice ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative max-w-[110px] min-w-[88px] shrink-0" data-model-select-area>
                                <button
                                    ref={voiceBtnRef}
                                    type="button"
                                    title={tUi("回复音色")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isVoiceOpen ? null : { nodeId: node.id, type: 'speech-voice' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`${dropdownBtn} flex w-full items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                                >
                                    <span className="truncate">{tUi(grokVoiceLabel)}</span>
                                </button>
                                <SpeechPortalMenu open={isVoiceOpen} anchorRef={voiceBtnRef} isDark={isDark} menuWidth={220} maxHeight={360} scrollKey={grokVoiceId || 'default'}>
                                    {GROK_VOICE_FAL_VOICE_OPTIONS.map((v) => (
                                        <div
                                            key={v.id || 'default'}
                                            className={`flex w-full items-center gap-1 rounded px-1 py-0.5 ${
                                                grokVoiceId === v.id ? (isDark ? 'bg-zinc-800' : 'bg-zinc-100') : ''
                                            }`}
                                        >
                                            <button
                                                type="button"
                                                {...(grokVoiceId === v.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    saveSettings({ voiceId: v.id });
                                                    setActiveDropdown(null);
                                                }}
                                                className={`flex min-w-0 flex-1 items-center gap-2 rounded px-1.5 py-1.5 text-left transition-colors ${
                                                    isDark ? 'hover:bg-zinc-800 text-white' : 'hover:bg-zinc-100 text-zinc-900'
                                                }`}
                                            >
                                                <span className="truncate text-xs font-medium">{v.name}</span>
                                                {grokVoiceId === v.id ? <Check size={12} className="ml-auto shrink-0 text-green-500" /> : null}
                                            </button>
                                            <button
                                                type="button"
                                                title={tUi("试听音色")}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    void handleVoicePreview(v.id || 'eve');
                                                }}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                className={`shrink-0 rounded p-1.5 transition-colors ${
                                                    isDark ? 'hover:bg-zinc-700 text-white/80' : 'hover:bg-zinc-200 text-zinc-600'
                                                }`}
                                            >
                                                {voicePreviewLoadingId === (v.id || 'eve') ? (
                                                    <Loader2 size={12} className="animate-spin" />
                                                ) : voicePreviewPlayingId === (v.id || 'eve') ? (
                                                    <Square size={12} />
                                                ) : (
                                                    <Play size={12} />
                                                )}
                                            </button>
                                        </div>
                                    ))}
                                </SpeechPortalMenu>
                            </div>
                            </>
                        ) : isQwenTts ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative max-w-[110px] min-w-[88px] shrink-0" data-model-select-area>
                                <button
                                    ref={voiceBtnRef}
                                    type="button"
                                    title={tUi("音色")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isVoiceOpen ? null : { nodeId: node.id, type: 'speech-voice' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`${dropdownBtn} flex w-full items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                                >
                                    <span className="truncate">{tUi(qwenVoiceLabel)}</span>
                                </button>
                                <SpeechPortalMenu open={isVoiceOpen} anchorRef={voiceBtnRef} isDark={isDark} menuWidth={240} maxHeight={360} scrollKey={qwenVoiceId}>
                                    {qwenVoiceOptions.map((v) => (
                                        <div
                                            key={v.id}
                                            className={`flex w-full items-center gap-1 rounded px-1 py-0.5 ${
                                                qwenVoiceId === v.id ? (isDark ? 'bg-zinc-800' : 'bg-zinc-100') : ''
                                            }`}
                                        >
                                            <button
                                                type="button"
                                                {...(qwenVoiceId === v.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    saveSettings({ voiceId: v.id });
                                                    setActiveDropdown(null);
                                                }}
                                                className={`flex min-w-0 flex-1 items-center gap-2 rounded px-1.5 py-1.5 text-left transition-colors ${
                                                    isDark ? 'hover:bg-zinc-800 text-white' : 'hover:bg-zinc-100 text-zinc-900'
                                                }`}
                                            >
                                                <span className="truncate text-xs font-medium">{v.name}</span>
                                                {qwenVoiceId === v.id ? <Check size={12} className="ml-auto shrink-0 text-green-500" /> : null}
                                            </button>
                                            <button
                                                type="button"
                                                title={tUi("试听音色")}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    void handleVoicePreview(v.id);
                                                }}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                className={`shrink-0 rounded p-1.5 transition-colors ${
                                                    isDark ? 'hover:bg-zinc-700 text-white/80' : 'hover:bg-zinc-200 text-zinc-600'
                                                }`}
                                            >
                                                {voicePreviewLoadingId === v.id ? (
                                                    <Loader2 size={12} className="animate-spin" />
                                                ) : voicePreviewPlayingId === v.id ? (
                                                    <Square size={12} />
                                                ) : (
                                                    <Play size={12} />
                                                )}
                                            </button>
                                        </div>
                                    ))}
                                </SpeechPortalMenu>
                            </div>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative max-w-[88px] min-w-[64px] shrink-0" data-model-select-area>
                                <button
                                    ref={languageBtnRef}
                                    type="button"
                                    title={tUi("语言")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isLanguageOpen ? null : { nodeId: node.id, type: 'speech-language' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`${dropdownBtn} flex w-full items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                                >
                                    <span className="truncate">{tUi(qwenLanguageLabel)}</span>
                                </button>
                                <SpeechPortalMenu open={isLanguageOpen} anchorRef={languageBtnRef} isDark={isDark} menuWidth={160} maxHeight={320} scrollKey={qwenLanguageId}>
                                    {qwenLanguageOptions.map((opt) => (
                                        <button
                                            key={opt.id}
                                            type="button"
                                            {...(qwenLanguageId === opt.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                saveSettings({ qwenTtsLanguage: opt.id });
                                                setActiveDropdown(null);
                                            }}
                                            className={speechModelItemClass(isDark, qwenLanguageId === opt.id)}
                                        >
                                            <span className="text-xs">{opt.name}</span>
                                            {qwenLanguageId === opt.id ? <Check size={12} className="text-green-500" /> : null}
                                        </button>
                                    ))}
                                </SpeechPortalMenu>
                            </div>
                            </>
                        ) : isRunwareAudio ? (
                            runwareVoices.length ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative max-w-[130px] min-w-[88px] shrink-0" data-model-select-area>
                                <button
                                    ref={voiceBtnRef}
                                    type="button"
                                    title={tUi("音色")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isVoiceOpen ? null : { nodeId: node.id, type: 'speech-voice' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`${dropdownBtn} flex w-full items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                                >
                                    <span className="truncate">{runwareVoiceLabel}</span>
                                </button>
                                <SpeechPortalMenu open={isVoiceOpen} anchorRef={voiceBtnRef} isDark={isDark} menuWidth={260} maxHeight={360} scrollKey={runwareVoiceId}>
                                    {runwareVoices.map((v) => (
                                        <button
                                            key={v.id}
                                            type="button"
                                            {...(runwareVoiceId === v.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                saveSettings({ voiceId: v.id });
                                                setActiveDropdown(null);
                                            }}
                                            className={`flex w-full min-w-0 items-center gap-2 rounded px-2 py-1.5 text-left transition-colors ${
                                                runwareVoiceId === v.id ? (isDark ? 'bg-zinc-800' : 'bg-zinc-100') : ''
                                            } ${isDark ? 'hover:bg-zinc-800 text-white' : 'hover:bg-zinc-100 text-zinc-900'}`}
                                        >
                                            <span className="truncate text-xs font-medium">{v.name}</span>
                                            {runwareVoiceId === v.id ? <Check size={12} className="ml-auto shrink-0 text-green-500" /> : null}
                                        </button>
                                    ))}
                                </SpeechPortalMenu>
                            </div>
                            </>
                            ) : null
                        ) : isHeygen ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative max-w-[110px] min-w-[88px] shrink-0" data-model-select-area>
                                <button
                                    ref={voiceBtnRef}
                                    type="button"
                                    title={seedAudioReferenceRows.some((row) => row.mediaType === 'audio')
                                        ? tUi("已连接参考音频，库音色不会生效")
                                        : tUi("音色")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isVoiceOpen ? null : { nodeId: node.id, type: 'speech-voice' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`${dropdownBtn} flex w-full items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                                >
                                    <span className="truncate">{tUi(heygenVoiceLabel)}</span>
                                </button>
                                <SpeechPortalMenu open={isVoiceOpen} anchorRef={voiceBtnRef} isDark={isDark} menuWidth={220} maxHeight={360} scrollKey={heygenVoiceId}>
                                    {HEYGEN_VOICE_FAL_VOICE_OPTIONS.map((v) => (
                                        <div
                                            key={v.id}
                                            className={`flex w-full items-center gap-1 rounded px-1 py-0.5 ${
                                                heygenVoiceId === v.id ? (isDark ? 'bg-zinc-800' : 'bg-zinc-100') : ''
                                            }`}
                                        >
                                            <button
                                                type="button"
                                                {...(heygenVoiceId === v.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    saveSettings({ voiceId: v.id });
                                                    setActiveDropdown(null);
                                                }}
                                                className={`flex min-w-0 flex-1 items-center gap-2 rounded px-1.5 py-1.5 text-left transition-colors ${
                                                    isDark ? 'hover:bg-zinc-800 text-white' : 'hover:bg-zinc-100 text-zinc-900'
                                                }`}
                                            >
                                                <span className="truncate text-xs font-medium">{v.name}</span>
                                                {heygenVoiceId === v.id ? <Check size={12} className="ml-auto shrink-0 text-green-500" /> : null}
                                            </button>
                                            <button
                                                type="button"
                                                title={tUi("试听音色")}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    void handleVoicePreview(v.id);
                                                }}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                className={`shrink-0 rounded p-1.5 transition-colors ${
                                                    isDark ? 'hover:bg-zinc-700 text-white/80' : 'hover:bg-zinc-200 text-zinc-600'
                                                }`}
                                            >
                                                {voicePreviewLoadingId === v.id ? (
                                                    <Loader2 size={12} className="animate-spin" />
                                                ) : voicePreviewPlayingId === v.id ? (
                                                    <Square size={12} />
                                                ) : (
                                                    <Play size={12} />
                                                )}
                                            </button>
                                        </div>
                                    ))}
                                </SpeechPortalMenu>
                            </div>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative max-w-[88px] min-w-[64px] shrink-0" data-model-select-area>
                                <button
                                    ref={languageBtnRef}
                                    type="button"
                                    title={tUi("语言")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isLanguageOpen ? null : { nodeId: node.id, type: 'speech-language' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`${dropdownBtn} flex w-full items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                                >
                                    <span className="truncate">{tUi(heygenLanguageLabel)}</span>
                                </button>
                                <SpeechPortalMenu open={isLanguageOpen} anchorRef={languageBtnRef} isDark={isDark} menuWidth={180} maxHeight={360} scrollKey={heygenLanguageId}>
                                    {HEYGEN_VOICE_FAL_LANGUAGE_OPTIONS.map((opt) => (
                                        <button
                                            key={opt.id}
                                            type="button"
                                            {...(heygenLanguageId === opt.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                saveSettings({ heygenVoiceLanguage: opt.id });
                                                setActiveDropdown(null);
                                            }}
                                            className={speechModelItemClass(isDark, heygenLanguageId === opt.id)}
                                        >
                                            <span className="text-xs">{opt.name}</span>
                                            {heygenLanguageId === opt.id ? <Check size={12} className="text-green-500" /> : null}
                                        </button>
                                    ))}
                                </SpeechPortalMenu>
                            </div>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative shrink-0" data-model-select-area>
                                <button
                                    ref={settingsBtnRef}
                                    type="button"
                                    title={tUi("表现力 {0}", heygenExpressiveness.toFixed(2))}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isSettingsOpen ? null : { nodeId: node.id, type: 'speech-settings' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`rounded border p-1.5 ${dropdownBtn}`}
                                >
                                    <SlidersHorizontal size={14} />
                                </button>
                                <SpeechPortalMenu open={isSettingsOpen} anchorRef={settingsBtnRef} isDark={isDark} menuWidth={220} maxHeight={160}>
                                    <label className="block px-2 py-2 text-[11px]" onMouseDown={(e) => e.stopPropagation()}>
                                        <span className={isDark ? 'text-white/70' : mutedText}>
                                            {tUi("表现力 {0}", heygenExpressiveness.toFixed(2))}
                                        </span>
                                        <input
                                            type="range"
                                            min={0}
                                            max={1}
                                            step={0.05}
                                            value={heygenExpressiveness}
                                            onChange={(e) => saveSettings({ heygenExpressiveness: Number(e.target.value) })}
                                            onMouseDown={(e) => e.stopPropagation()}
                                            onPointerDown={(e) => e.stopPropagation()}
                                            className="mt-2 w-full"
                                        />
                                    </label>
                                </SpeechPortalMenu>
                            </div>
                            </>
                        ) : isGeminiTts ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative max-w-[110px] min-w-[88px] shrink-0" data-model-select-area>
                                <button
                                    ref={voiceBtnRef}
                                    type="button"
                                    title={geminiSpeakers.length > 0 ? tUi("多人配音开启时忽略单人音色") : tUi("音色")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isVoiceOpen ? null : { nodeId: node.id, type: 'speech-voice' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`${dropdownBtn} flex w-full items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                                >
                                    <span className="truncate">{geminiSpeakers.length > 0 ? tUi("多人 {0}", geminiSpeakers.length) : geminiVoiceLabel}</span>
                                </button>
                                <SpeechPortalMenu open={isVoiceOpen} anchorRef={voiceBtnRef} isDark={isDark} menuWidth={240} maxHeight={360} scrollKey={geminiVoiceId}>
                                    {GEMINI_31_FLASH_TTS_FAL_VOICE_OPTIONS.map((v) => (
                                        <div
                                            key={v.id}
                                            className={`flex w-full items-center gap-1 rounded px-1 py-0.5 ${
                                                geminiVoiceId === v.id ? (isDark ? 'bg-zinc-800' : 'bg-zinc-100') : ''
                                            }`}
                                        >
                                            <button
                                                type="button"
                                                {...(geminiVoiceId === v.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    saveSettings({ voiceId: v.id });
                                                    setActiveDropdown(null);
                                                }}
                                                className={`flex min-w-0 flex-1 items-center gap-2 rounded px-1.5 py-1.5 text-left transition-colors ${
                                                    isDark ? 'hover:bg-zinc-800 text-white' : 'hover:bg-zinc-100 text-zinc-900'
                                                }`}
                                            >
                                                <span className="truncate text-xs font-medium">{v.name}</span>
                                                {geminiVoiceId === v.id ? <Check size={12} className="ml-auto shrink-0 text-green-500" /> : null}
                                            </button>
                                            <button
                                                type="button"
                                                title={tUi("试听音色")}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    void handleVoicePreview(v.id);
                                                }}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                className={`shrink-0 rounded p-1.5 transition-colors ${
                                                    isDark ? 'hover:bg-zinc-700 text-white/80' : 'hover:bg-zinc-200 text-zinc-600'
                                                }`}
                                            >
                                                {voicePreviewLoadingId === v.id ? (
                                                    <Loader2 size={12} className="animate-spin" />
                                                ) : voicePreviewPlayingId === v.id ? (
                                                    <Square size={12} />
                                                ) : (
                                                    <Play size={12} />
                                                )}
                                            </button>
                                        </div>
                                    ))}
                                </SpeechPortalMenu>
                            </div>
                            {isGemini31Tts ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative max-w-[88px] min-w-[64px] shrink-0" data-model-select-area>
                                <button
                                    ref={languageBtnRef}
                                    type="button"
                                    title={tUi("语言")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isLanguageOpen ? null : { nodeId: node.id, type: 'speech-language' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`${dropdownBtn} flex w-full items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                                >
                                    <span className="truncate">{tUi(geminiLanguageLabel)}</span>
                                </button>
                                <SpeechPortalMenu open={isLanguageOpen} anchorRef={languageBtnRef} isDark={isDark} menuWidth={220} maxHeight={360} scrollKey={geminiLanguageId}>
                                    {GEMINI_31_FLASH_TTS_FAL_LANGUAGE_OPTIONS.map((opt) => (
                                        <button
                                            key={opt.id}
                                            type="button"
                                            {...(geminiLanguageId === opt.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                saveSettings({ geminiTtsLanguage: opt.id });
                                                setActiveDropdown(null);
                                            }}
                                            className={speechModelItemClass(isDark, geminiLanguageId === opt.id)}
                                        >
                                            <span className="text-xs">{opt.name}</span>
                                            {geminiLanguageId === opt.id ? <Check size={12} className="text-green-500" /> : null}
                                        </button>
                                    ))}
                                </SpeechPortalMenu>
                            </div>
                            </>
                            ) : null}
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative shrink-0" data-model-select-area>
                                <button
                                    ref={settingsBtnRef}
                                    type="button"
                                    title={tUi("语音参数")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isSettingsOpen ? null : { nodeId: node.id, type: 'speech-settings' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`rounded border p-1.5 ${dropdownBtn}`}
                                >
                                    <SlidersHorizontal size={14} />
                                </button>
                                <SpeechPortalMenu open={isSettingsOpen} anchorRef={settingsBtnRef} isDark={isDark} menuWidth={260} maxHeight={420}>
                                    <div className="space-y-3 px-2 py-2" data-speech-seed-audio-settings>
                                        <label className="block text-[11px]">
                                            <span className={`${isDark ? 'text-white/70' : mutedText} mb-1 block`}>{tUi("风格指令")}</span>
                                            <textarea
                                                value={geminiStyleInstructions}
                                                placeholder={tUi("如：用温暖、口语化的语气说")}
                                                onChange={(e) => saveSettings({ geminiTtsStyleInstructions: e.target.value })}
                                                className={`h-14 w-full resize-none rounded border px-2 py-1.5 text-xs outline-none ${
                                                    isDark
                                                        ? 'border-white/20 bg-[#1f1f1f] text-white placeholder:text-white/35'
                                                        : 'border-zinc-200 bg-white text-zinc-900 placeholder:text-zinc-400'
                                                }`}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                onPointerDown={(e) => e.stopPropagation()}
                                            />
                                        </label>
                                        {isGemini31Tts ? (
                                        <>
                                        <label className="block text-[11px]">
                                            <span className={isDark ? 'text-white/70' : mutedText}>{tUi("随机性 ")}{geminiTemperature}</span>
                                            <input
                                                type="range"
                                                min={0}
                                                max={2}
                                                step={0.1}
                                                value={geminiTemperature}
                                                onChange={(e) => saveSettings({
                                                    geminiTtsTemperature: resolveGemini31FlashTtsFalTemperature(e.target.value),
                                                })}
                                                className="mt-1 w-full accent-blue-500"
                                                onMouseDown={(e) => e.stopPropagation()}
                                                onPointerDown={(e) => e.stopPropagation()}
                                            />
                                        </label>
                                        <div className="block text-[11px]" data-model-select-area>
                                            <span className={`${isDark ? 'text-white/70' : mutedText} mb-1 block`}>{tUi("输出格式")}</span>
                                            <button
                                                ref={geminiFormatBtnRef}
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setGeminiFormatPickerOpen((v) => !v);
                                                }}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                className={`flex w-full items-center justify-between rounded border px-2 py-1.5 text-xs ${dropdownBtn}`}
                                            >
                                                <span>{tUi(geminiOutputFormatLabel)}</span>
                                                <ChevronDown size={12} className="opacity-60" />
                                            </button>
                                            <SpeechPortalMenu
                                                open={geminiFormatPickerOpen}
                                                anchorRef={geminiFormatBtnRef}
                                                isDark={isDark}
                                                menuWidth={160}
                                                scrollKey={geminiOutputFormat}
                                            >
                                                {GEMINI_31_FLASH_TTS_FAL_FORMAT_OPTIONS.map((opt) => (
                                                    <button
                                                        key={opt.id}
                                                        type="button"
                                                        {...(geminiOutputFormat === opt.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            saveSettings({ geminiTtsOutputFormat: opt.id });
                                                            setGeminiFormatPickerOpen(false);
                                                        }}
                                                        className={speechModelItemClass(isDark, geminiOutputFormat === opt.id)}
                                                    >
                                                        <span className="text-xs">{opt.name}</span>
                                                        {geminiOutputFormat === opt.id ? <Check size={12} className="text-green-500" /> : null}
                                                    </button>
                                                ))}
                                            </SpeechPortalMenu>
                                        </div>
                                        </>
                                        ) : null}
                                        <div className="block text-[11px]">
                                            <span className={`${isDark ? 'text-white/70' : mutedText} mb-1 block`}>{isGemini38Tts ? tUi("双人对话") : tUi("多人配音")}</span>
                                            {isGemini38Tts ? (
                                                <p className={`mb-1.5 ${isDark ? 'text-white/45' : 'text-zinc-500'}`}>
                                                    {tUi("恰好两个说话人。正文每行写成「说话人: 台词」，否则按单人音色朗读。")}</p>
                                            ) : null}
                                            <div className="space-y-1.5">
                                                {geminiSpeakers.map((speaker, index) => (
                                                    <div key={index} className="flex items-center gap-1">
                                                        <input
                                                            value={speaker.speaker_id}
                                                            placeholder={tUi("说话人")}
                                                            onChange={(e) => {
                                                                const next = geminiSpeakers.map((item, i) =>
                                                                    i === index ? { ...item, speaker_id: e.target.value } : item,
                                                                );
                                                                saveSettings({ geminiTtsSpeakers: next });
                                                            }}
                                                            className={`min-w-0 flex-1 rounded border px-1.5 py-1 text-xs outline-none ${
                                                                isDark
                                                                    ? 'border-white/20 bg-[#1f1f1f] text-white'
                                                                    : 'border-zinc-200 bg-white text-zinc-900'
                                                            }`}
                                                            onMouseDown={(e) => e.stopPropagation()}
                                                            onPointerDown={(e) => e.stopPropagation()}
                                                        />
                                                        <RoundedSelect isDark={isDark}
                                                            value={speaker.voice}
                                                            onValueChange={(selectedValue) => {
                                                                const next = geminiSpeakers.map((item, i) =>
                                                                    i === index ? { ...item, voice: resolveGemini31FlashTtsFalVoice(selectedValue) } : item,
                                                                );
                                                                saveSettings({ geminiTtsSpeakers: next });
                                                            }}
                                                            className={`max-w-[92px] rounded border px-1 py-1 text-[10px] outline-none ${
                                                                isDark
                                                                    ? 'border-white/20 bg-[#1f1f1f] text-white'
                                                                    : 'border-zinc-200 bg-white text-zinc-900'
                                                            }`}
                                                            onMouseDown={(e) => e.stopPropagation()}
                                                            onPointerDown={(e) => e.stopPropagation()}
                                                        >
                                                            {GEMINI_31_FLASH_TTS_FAL_VOICE_OPTIONS.map((v) => (
                                                                <option key={v.id} value={v.id}>{v.id}</option>
                                                            ))}
                                                        </RoundedSelect>
                                                        <button
                                                            type="button"
                                                            title={tUi("移除说话人")}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                saveSettings({
                                                                    geminiTtsSpeakers: geminiSpeakers.filter((_, i) => i !== index),
                                                                });
                                                            }}
                                                            className={`rounded p-1 ${isDark ? 'hover:bg-zinc-700 text-white/70' : 'hover:bg-zinc-100 text-zinc-500'}`}
                                                        >
                                                            <X size={12} />
                                                        </button>
                                                    </div>
                                                ))}
                                                {isGemini38Tts && geminiSpeakers.length >= 2 ? null : (
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        if (isGemini38Tts && geminiSpeakers.length >= 2) return;
                                                        const next: Gemini31FlashTtsFalSpeaker[] = [
                                                            ...geminiSpeakers,
                                                            {
                                                                speaker_id: geminiSpeakers.length === 0 ? 'Host' : 'Guest',
                                                                voice: geminiVoiceId || GEMINI_31_FLASH_TTS_FAL_DEFAULT_VOICE,
                                                            },
                                                        ];
                                                        saveSettings({
                                                            geminiTtsSpeakers: isGemini38Tts
                                                                ? resolveGemini38FlashTtsFalSpeakers(next)
                                                                : next,
                                                        });
                                                    }}
                                                    className={`${dropdownBtn} flex w-full items-center justify-center gap-1 rounded border px-2 py-1 text-[10px]`}
                                                >
                                                    <Plus size={12} />
                                                    {tUi("添加说话人")}</button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </SpeechPortalMenu>
                            </div>
                            </>
                        ) : taskMode === 'voice-design' ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                            <div className="relative shrink-0" data-model-select-area>
                                <button
                                    ref={settingsBtnRef}
                                    type="button"
                                    title={tUi("试听文案")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setActiveDropdown(isSettingsOpen ? null : { nodeId: node.id, type: 'speech-settings' });
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className={`rounded border p-1.5 ${dropdownBtn}`}
                                >
                                    <SlidersHorizontal size={14} />
                                </button>
                                <SpeechPortalMenu open={isSettingsOpen} anchorRef={settingsBtnRef} isDark={isDark} menuWidth={240} maxHeight={220}>
                                    <div className="space-y-2 px-2 py-2">
                                        <label className="block text-[11px]">
                                            <span className={isDark ? 'text-white/70' : mutedText}>{tUi("试听文案")}</span>
                                            <textarea
                                                value={designPreviewText}
                                                onChange={(e) => saveSettings({ speechDesignPreviewText: e.target.value.slice(0, 500) })}
                                                rows={3}
                                                className={`mt-1 w-full resize-none rounded border px-2 py-1.5 text-xs outline-none ${
                                                    isDark
                                                        ? 'border-white/20 bg-transparent text-white placeholder-white/40'
                                                        : 'border-zinc-300 bg-transparent text-zinc-900 placeholder-zinc-400'
                                                }`}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                onPointerDown={(e) => e.stopPropagation()}
                                            />
                                        </label>
                                    </div>
                                </SpeechPortalMenu>
                            </div>
                            </>
                        ) : taskMode === 'voice-clone' ? (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />

                            {!isComflyMinimax && <>
                            <input
                                ref={cloneFileRef}
                                type="file"
                                accept="audio/*,.mp3,.m4a,.wav"
                                className="hidden"
                                onChange={(e) => {
                                    const picked = e.target.files?.[0] || null;
                                    void handleCloneFilePick(picked);
                                    e.target.value = '';
                                }}
                            />
                            <button
                                type="button"
                                disabled={showGeneratingUi || cloneSourceLoading}
                                title={cloneSourceName
                                    ? tUi("复刻音频：{0}", cloneSourceName)
                                    : tUi("上传复刻音频（10秒–5分钟）")}
                                onClick={(e) => { e.stopPropagation(); cloneFileRef.current?.click(); }}
                                onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                                onDrop={(e) => {
                                    e.preventDefault(); e.stopPropagation();
                                    void handleCloneFilePick(e.dataTransfer.files?.[0] || null);
                                }}
                                onMouseDown={(e) => e.stopPropagation()}
                                className={`${dropdownBtn} flex max-w-[7.5rem] min-w-[5.5rem] shrink-0 items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                            >
                                {cloneSourceLoading ? <Loader2 size={12} className="shrink-0 animate-spin" /> : <Upload size={12} className="shrink-0" />}
                                <span className="truncate">{cloneSourceLoading ? tUi("读取音频…") : cloneSourceName || tUi("上传或拖入音频")}</span>
                            </button>
                            </>}

                            {!isComflyMinimax && connectedCloneSource && <button
                                type="button"
                                disabled={showGeneratingUi || cloneSourceLoading}
                                title={tUi("使用已连接的音频：{0}", connectedCloneSource.name)}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setCloneSourceLoading(true);
                                    void (async () => {
                                        try {
                                            const blob = await getBlobFromUrl(connectedCloneSource.url);
                                            setCloneSourceLoading(false);
                                            await handleCloneFilePick(new File([blob], connectedCloneSource.name, { type: blob.type }));
                                        } catch (err) {
                                            setCloneSourceLoading(false);
                                            alert(tUi(formatMinimaxSpeechError(err)));
                                        }
                                    })();
                                }}
                                onMouseDown={(e) => e.stopPropagation()}
                                className={`${dropdownBtn} shrink-0 rounded border px-1.5 py-1 text-[10px]`}
                            >{tUi("使用连接音频")}</button>}

                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />

                            <span
                                title={cloneVoiceId
                                    ? tUi("音色 ID：{0}", cloneVoiceId)
                                    : tUi("音色 ID：上传后自动生成，也可在参数里修改")}
                                className={`shrink-0 font-mono text-[10px] ${
                                    isDark ? 'text-white/55' : 'text-zinc-500'
                                }`}
                            >
                                {cloneVoiceId
                                    ? `id ${cloneVoiceId.slice(0, 5)}...`
                                    : 'id …'}
                            </span>
                            </>
                        ) : (
                            <>
                            <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />

                            <div className="relative max-w-[110px] min-w-[88px] shrink-0" data-model-select-area>
                            <button
                                ref={voiceBtnRef}
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveDropdown(isVoiceOpen ? null : { nodeId: node.id, type: 'speech-voice' });
                                }}
                                onMouseDown={(e) => e.stopPropagation()}
                                className={`${dropdownBtn} flex w-full items-center gap-1 rounded border px-1.5 py-1 text-[10px]`}
                            >
                                <span className={`h-4 w-4 shrink-0 rounded-full bg-gradient-to-br ${voicePreset.gradient}`} />
                                <span className="truncate">{voicePreset.name}</span>
                            </button>
                            <SpeechPortalMenu open={isVoiceOpen} anchorRef={voiceBtnRef} isDark={isDark} menuWidth={220} maxHeight={360} scrollKey={voiceId}>
                                {voiceOptions.map(v => (
                                    <div
                                        key={v.id}
                                        className={`flex w-full items-center gap-1 rounded px-1 py-0.5 ${
                                            voiceId === v.id ? (isDark ? 'bg-zinc-800' : 'bg-zinc-100') : ''
                                        }`}
                                    >
                                        <button
                                            type="button"
                                            {...(voiceId === v.id ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                saveSettings({ voiceId: v.id });
                                                setActiveDropdown(null);
                                            }}
                                            className={`flex min-w-0 flex-1 items-center gap-2 rounded px-1.5 py-1.5 text-left transition-colors ${
                                                isDark ? 'hover:bg-zinc-800 text-white' : 'hover:bg-zinc-100 text-zinc-900'
                                            }`}
                                        >
                                            <span className={`h-5 w-5 shrink-0 rounded-full bg-gradient-to-br ${v.gradient}`} />
                                            <span className="truncate text-xs font-medium">{v.name}</span>
                                            {voiceId === v.id ? <Check size={12} className="ml-auto shrink-0 text-green-500" /> : null}
                                        </button>
                                        <button
                                            type="button"
                                            title={tUi("试听音色")}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                void handleVoicePreview(v.id);
                                            }}
                                            onMouseDown={(e) => e.stopPropagation()}
                                            className={`shrink-0 rounded p-1.5 transition-colors ${
                                                isDark ? 'hover:bg-zinc-700 text-white/80' : 'hover:bg-zinc-200 text-zinc-600'
                                            }`}
                                        >
                                            {voicePreviewLoadingId === v.id ? (
                                                <Loader2 size={12} className="animate-spin" />
                                            ) : voicePreviewPlayingId === v.id ? (
                                                <Square size={12} />
                                            ) : (
                                                <Play size={12} />
                                            )}
                                        </button>
                                    </div>
                                ))}
                            </SpeechPortalMenu>
                        </div>

                        <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />

                        <div className="relative shrink-0" data-model-select-area>
                            <button
                                ref={settingsBtnRef}
                                type="button"
                                title={tUi("语音参数")}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveDropdown(isSettingsOpen ? null : { nodeId: node.id, type: 'speech-settings' });
                                }}
                                onMouseDown={(e) => e.stopPropagation()}
                                className={`rounded border p-1.5 ${dropdownBtn}`}
                            >
                                <SlidersHorizontal size={14} />
                            </button>
                            <SpeechPortalMenu open={isSettingsOpen} anchorRef={settingsBtnRef} isDark={isDark} menuWidth={220} maxHeight={320}>
                                <div className="space-y-3 px-2 py-2">
                                    <label className="block text-[11px]">
                                        <span className={isDark ? 'text-white/70' : mutedText}>{tUi("语速 ")}{(node.settings?.speechSpeed as number) ?? 1}</span>
                                        <input type="range" min={0.5} max={2} step={0.1} value={(node.settings?.speechSpeed as number) ?? 1}
                                            onChange={(e) => saveSettings({ speechSpeed: parseFloat(e.target.value) })}
                                            className="mt-1 w-full"
                                            onMouseDown={(e) => e.stopPropagation()}
                                            onPointerDown={(e) => e.stopPropagation()} />
                                    </label>
                                    <label className="block text-[11px]">
                                        <span className={isDark ? 'text-white/70' : mutedText}>{tUi("音量 ")}{(node.settings?.speechVol as number) ?? 1}</span>
                                        <input type="range" min={0.1} max={10} step={0.1} value={(node.settings?.speechVol as number) ?? 1}
                                            onChange={(e) => saveSettings({ speechVol: parseFloat(e.target.value) })}
                                            className="mt-1 w-full"
                                            onMouseDown={(e) => e.stopPropagation()}
                                            onPointerDown={(e) => e.stopPropagation()} />
                                    </label>
                                    <label className="block text-[11px]">
                                        <span className={isDark ? 'text-white/70' : mutedText}>{tUi("语调 ")}{(node.settings?.speechPitch as number) ?? 0}</span>
                                        <input type="range" min={-12} max={12} step={1} value={(node.settings?.speechPitch as number) ?? 0}
                                            onChange={(e) => saveSettings({ speechPitch: parseInt(e.target.value, 10) })}
                                            className="mt-1 w-full"
                                            onMouseDown={(e) => e.stopPropagation()}
                                            onPointerDown={(e) => e.stopPropagation()} />
                                    </label>
                                        <label className="block text-[11px]" data-speech-emotion-picker>
                                            <span className={`${isDark ? 'text-white/70' : mutedText} mb-1 block`}>{tUi("情绪")}</span>
                                            <button
                                                ref={emotionBtnRef}
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setEmotionPickerOpen((v) => !v);
                                                }}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                className={`flex w-full items-center justify-between rounded border px-2 py-1.5 text-xs ${dropdownBtn}`}
                                            >
                                                <span>{MINIMAX_EMOTIONS.find(em => em.value === emotion)?.label || tUi("自动")}</span>
                                            </button>
                                            <SpeechPortalMenu open={emotionPickerOpen} anchorRef={emotionBtnRef} isDark={isDark} menuWidth={160} scrollKey={emotion || 'auto'}>
                                                {MINIMAX_EMOTIONS.map(em => (
                                                    <button
                                                        key={em.value || 'auto'}
                                                        type="button"
                                                        {...(emotion === em.value ? { [DROPDOWN_OPTION_SELECTED_ATTR]: 'true' as const } : {})}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            saveSettings({ emotion: em.value });
                                                            setEmotionPickerOpen(false);
                                                        }}
                                                        className={speechModelItemClass(isDark, emotion === em.value)}
                                                    >
                                                        <span className="text-xs">{tUi(em.label)}</span>
                                                        {emotion === em.value ? <Check size={12} className="text-green-500" /> : null}
                                                    </button>
                                                ))}
                                            </SpeechPortalMenu>
                                        </label>
                                </div>
                            </SpeechPortalMenu>
                        </div>
                            </>
                        )}

                        <span className="qiaodoumayi-aux-submit-wrap ml-auto inline-flex shrink-0 items-center gap-1.5">
                            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] ${mutedText}`}>
                                {isSeedAudio || isSeedAudio15Fal ? `${charCount}/${charLimit}` : tUi("{0}字", charCount)}
                            </span>
                            <button
                                type="button"
                                disabled={!canSubmit}
                                onClick={handleGenerate}
                                onMouseDown={(e) => e.stopPropagation()}
                                className={`qiaodoumayi-aux-submit rounded-md border p-1.5 transition-all active:scale-95 ${
                                    !canSubmit
                                        ? isDark
                                            ? 'cursor-not-allowed border-white/15 text-white/40'
                                            : 'cursor-not-allowed border-zinc-200 text-zinc-400'
                                        : isDark
                                          ? 'border-white/30 bg-transparent text-white hover:bg-white/5'
                                          : 'border-gray-300 bg-transparent text-gray-900 hover:bg-black/5'
                                }`}
                                title={tUi("运行")}
                            >
                                {showGeneratingUi ? (
                                    <Loader2 size={12} className="animate-spin shrink-0" />
                                ) : (
                                    <ArrowUp size={16} strokeWidth={2.4} className="shrink-0" aria-hidden />
                                )}
                            </button>
                        </span>
                    </div>
                    </>
                    )}
                </div>
                </div>
            ) : null}
        </div>
    );
};

export default GenSpeechNodeInline;
