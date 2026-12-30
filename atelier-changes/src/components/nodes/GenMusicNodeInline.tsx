import { resolveModelConfigApiKey } from '../../utils/savedApiKeys';
import React, { useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { 
    ArrowUp, Loader2, 
    FileMusic, X, SlidersHorizontal
} from 'lucide-react';
import type { CanvasNode, Connection } from '../../types';
import type { ApiConfig } from '../../config/api.types';
import { AudioStripPlayer, InputImageAudioToolbar, InputImageAudioCropPanel, GenerationNodeOverlay } from '../UI';
import { apiService } from '../../services/api.service';
import type { MusicGenerationRequest } from '../../services/api.service';
import { DEFAULT_SUNO_MODEL_ID, getSunoOfficialModelParam, getSunoPromptLimit, getSunoStyleLimit, getSunoTitleLimit, isSunoOfficialCompatibleBaseUrl } from '../../config/api.constants';
import { ELEVENLABS_MUSIC_FAL_LENGTH_MAX_SEC, ELEVENLABS_MUSIC_FAL_LENGTH_MIN_SEC, isElevenlabsMusicFalModel } from '../../utils/elevenlabsMusicFal';
import { GEMINI_WEB_MUSIC_MODEL, geminiMusicControls } from '../../config/geminiWebMusic';
import { resolveGenNodeTextFromUpstream } from '../../utils/genNodeUpstreamText';
import { NodeParamDropdown } from '../UI/NodeParamDropdown';
import {
    MINIMAX_MUSIC_FAL_MAX_LYRICS,
    MINIMAX_MUSIC_FAL_MAX_PROMPT,
    MINIMAX_MUSIC_FAL_MIN_PROMPT,
    isMinimaxMusicFalModel,
} from '../../utils/minimaxMusicFal';
import { scrollDropdownMenuToSelected } from '../../utils/dropdownScrollToSelected';
import { setNodeGeneratingVisual } from '../../utils/canvasNodeGeneratingVisual';
import { useNodeRuntimeGenerating } from '../../stores/taskRuntimeStore';
import { PromptExpandButton } from './PromptExpandButton';
import { PromptComposerScrollShell } from './PromptComposerScrollShell';
import { CanvasReferencePickerButton } from './genImageVideo/CanvasReferencePickerButton';
import { AudioNodeSceneModelSelect } from './audio/AudioNodeSceneModelSelect';
import { AudioLyricModeSelect } from './audio/AudioLyricModeSelect';
import { AudioDurationSelect } from './audio/AudioDurationSelect';
import { getJimengCliAudioModel, isJimengCliMusicModel, JIMENG_CLI_MUSIC_MAX_SEC, JIMENG_CLI_MUSIC_MIN_SEC } from '../../utils/jimengCliAudio';
import { useGenPromptLiveCanvasView } from '../../hooks/useGenPromptLiveCanvasView';
import { useFloatingPromptPanelBoundary } from '../../hooks/useFloatingPromptPanelBoundary';
import { useApplyCanvasLockedUiScale } from '../../hooks/useApplyCanvasLockedUiScale';
import { usePromptScrollContainer } from '../../hooks/usePromptScrollContainer';
import {
    buildGenNodeRegenerateClearPatch,
    genNodeHasDisplayContent,
} from '../../utils/compactGenVersions';
import {
    buildGenMusicAudioStripSuccessUpdate,
    clampAudioStripWidth,
    heightForAudioStripWidth,
    INPUT_IMAGE_AUDIO_STRIP_SIZE,
    INPUT_IMAGE_AUDIO_TOOLBAR_TOP_OFFSET_PX,
    getInputImageAudioFormatLabel,
    probeAudioDurationSeconds,
    isSunoStreamingAudioUrl,
} from '../../utils/inputImageAudioStrip';
import { downloadAudioToUserFolder } from '../../utils/audioToMp3';
import { generateNodeDownloadFileName } from '../../utils/downloadFileName';
import { resolveNodeDownloadUrl } from '../../utils/globalOssMaterial';
import { showAppToast } from '../../utils/appToastBridge';
import { pickGenAudioPlaybackUrl } from '../../utils/globalOssMaterial';
import { selectCanvasNodeForInteraction } from '../../utils/canvasSelectionGuard';
import { setGenPromptPanelOpen } from '../../utils/genPromptPanelOpenStore';
import { yieldToMain } from '../../utils/yieldToMain';
import {
    buildMusicLyricModeSettingsPatch,
    getMusicLyricMode,
    readMusicLengthSec,
    resolveCanvasMusicModelId,
    type MusicLyricMode,
} from '../../utils/audioNodeScene';
import { getRunwareAudioTextLimit, isRunwareAudioModel } from '../../utils/runwareAudio';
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


interface GenMusicNodeInlineProps {
    node: CanvasNode;
    isDark: boolean;
    view?: { x: number; y: number; zoom: number };
    updateNode: (nodeId: string, updates: Partial<CanvasNode>) => void;
    setHistory: React.Dispatch<React.SetStateAction<any[]>>;
    apiConfigs: ApiConfig[];
    globalApiKey: string;
    generateId: () => string;
    generate?: (node: CanvasNode) => void; // 从 useGeneration 传入的生成函数
    connections?: Connection[];
    nodes?: CanvasNode[];
    setSelectedNodeId?: React.Dispatch<React.SetStateAction<string | null>>;
    setSelectedNodeIds?: React.Dispatch<React.SetStateAction<Set<string>>>;
    /** 与绘画节点共用「生成动画」开关；关闭时用简约遮罩 */
    enableGenerationNodeAnimation?: boolean;
    onStartCompactRefCanvasPick?: (nodeId: string, mode?: 'default' | 'oref' | 'sref') => void;
    compactRefCanvasPickTargetId?: string | null;
}

/** 将 Suno/网关上传错误转成可读中文（版权库命中等） */
function localizeSunoUploadError(raw: string): string {
    const msg = String(raw || '').trim();
    if (!msg) return '参考音频上传失败';
    const lower = msg.toLowerCase();
    if (
        lower.includes('matches an existing recording') ||
        lower.includes('existing recording in our catalog') ||
        lower.includes('copyright') ||
        lower.includes('catalog')
    ) {
        return (
            '参考音频被判定为曲库已有录音（版权指纹命中），无法用于续写/翻唱。\n' +
            '请换一首非商业发行、未入库的自有录音再试（例如自己录的片段或未发行 demo）。'
        );
    }
    return msg;
}

/** 从歌词首行推断标题（跳过 [Verse] 等结构标签） */
function deriveMusicTitleFromLyrics(lyricsText: string): string {
    const line = String(lyricsText || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && !/^\[[^\]]+\]$/.test(l));
    if (!line) return '';
    return line.slice(0, 80);
}

/** 风格预设：UI 展示「中文（英文）」，提交 API 仍用英文 value */
const STYLE_TAG_OPTIONS: Array<{ value: string; label: string }> = [
    { value: 'Pop', label: '流行（Pop）' },
    { value: 'Rock', label: '摇滚（Rock）' },
    { value: 'Electronic', label: '电子（Electronic）' },
    { value: 'Cinematic', label: '电影（Cinematic）' },
    { value: 'Jazz', label: '爵士（Jazz）' },
    { value: 'Classical', label: '古典（Classical）' },
    { value: 'Hip-Hop', label: '嘻哈（Hip-Hop）' },
    { value: 'Country', label: '乡村（Country）' },
    { value: 'R&B', label: '节奏蓝调（R&B）' },
    { value: 'Folk', label: '民谣（Folk）' },
];

const STYLE_TAG_VALUES = STYLE_TAG_OPTIONS.map((o) => o.value);

function getStyleTagLabel(value: string): string {
    return STYLE_TAG_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

/** 折叠输入区高度与文字节点一致 */
const MUSIC_COMPOSER_COLLAPSED_PX = GEN_FLOATING_PROMPT_COLLAPSED_PX;
const MUSIC_LYRICS_FIELD_PX = 132;
const PREVIEW_CLICK_MOVE_THRESHOLD_PX = 8;

function musicModelItemClass(isDark: boolean, selected: boolean) {
    return `w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded text-left transition-colors ${
        isDark
            ? `hover:bg-zinc-800 text-white ${selected ? 'bg-zinc-800' : ''}`
            : `hover:bg-zinc-100 text-zinc-900 ${selected ? 'bg-zinc-100' : ''}`
    }`;
}

const MusicPortalMenu: React.FC<{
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
            className={`node-dropdown-menu rounded-lg shadow-xl p-1 border overflow-y-auto overscroll-contain scrollbar-hide ${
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

export const GenMusicNodeInline: React.FC<GenMusicNodeInlineProps> = ({
    node,
    isDark,
    view = { x: 0, y: 0, zoom: 1 },
    updateNode,
    setHistory,
    apiConfigs,
    globalApiKey,
    generateId,
    generate,
    connections = [],
    nodes = [],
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
    // Refs for uncontrolled textareas
    const promptRef = useRef<HTMLTextAreaElement>(null);
    const lyricsRef = useRef<HTMLTextAreaElement>(null);
    const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
    const updateTimeoutRefs = useRef<{
        prompt: ReturnType<typeof setTimeout> | null;
        lyrics: ReturnType<typeof setTimeout> | null;
    }>({ prompt: null, lyrics: null });
    const isInternalUpdateRef = useRef<{
        prompt: boolean;
        lyrics: boolean;
    }>({ prompt: false, lyrics: false });
    
    // 状态管理
    const [mode, setMode] = useState<'inspiration' | 'custom' | 'extend'>(
        (node.settings?.mode as 'inspiration' | 'custom' | 'extend') || 'inspiration'
    );
    const [prompt, setPrompt] = useState(node.prompt || '');
    const [lyrics, setLyrics] = useState((node.settings?.lyrics as string) || '');
    const [instrumentalDescription, setInstrumentalDescription] = useState(
        (node.settings?.instrumentalDescription as string) || ''
    );
    const [tags, setTags] = useState((node.settings?.tags as string) || '');
    const [title, setTitle] = useState((node.settings?.title as string) || '');
    const [model, setModel] = useState(resolveCanvasMusicModelId((node.settings?.model as string) || DEFAULT_SUNO_MODEL_ID));
    const isCustomMusic = model.startsWith('custom-workbench-music-');
    const isElevenlabsMusicFal = isElevenlabsMusicFalModel(model);
    const isMinimaxMusicFal = isMinimaxMusicFalModel(model);
    const isRunwareMusic = isRunwareAudioModel(model);
    const isJimengCliMusic = isJimengCliMusicModel(model);
    const isGeminiMusic = model === GEMINI_WEB_MUSIC_MODEL;
    const hasGeminiTextInput = (isGeminiMusic || isCustomMusic) && !prompt.trim() && !!resolveGenNodeTextFromUpstream({ nodeId: node.id, nodes, connections });
    const hideSunoMusicExtras = isCustomMusic || isRunwareMusic || isGeminiMusic || isElevenlabsMusicFal || isMinimaxMusicFal || isJimengCliMusic;
    const [activeDropdown, setActiveDropdown] = useState<{ nodeId: string; type: string } | null>(null);
    const [styleTagMode, setStyleTagMode] = useState<'none' | 'preset' | 'custom'>(() => {
        const initial = ((node.settings?.tags as string) || '').trim();
        if (!initial) return 'none';
        return STYLE_TAG_VALUES.includes(initial) ? 'preset' : 'custom';
    });
    const customStyleInputRef = useRef<HTMLInputElement>(null);
    const rootRef = useRef<HTMLDivElement>(null);
    const shellAnchorRef = useRef<HTMLDivElement>(null);
    const styleBtnRef = useRef<HTMLButtonElement>(null);
    const settingsBtnRef = useRef<HTMLButtonElement>(null);
    const previewPtrRef = useRef<{ x: number; y: number } | null>(null);
    const previewListenersRef = useRef<{ move: (e: MouseEvent) => void; up: (e: MouseEvent) => void } | null>(null);
    const [isComposerOpen, setIsComposerOpenState] = useState(
        () => Boolean(node.settings?.musicComposerOpen),
    );
    const musicPromptExpanded = Boolean(node.settings?.musicPromptExpanded);
    const [isInstrumental, setIsInstrumental] = useState((node.settings?.isInstrumental as boolean) || false);
    const [customInputKind, setCustomInputKind] = useState<'description' | 'lyrics'>(() => {
        const saved = node.settings?.musicCustomInputKind as 'description' | 'lyrics' | undefined;
        if (saved === 'description' || saved === 'lyrics') return saved;
        const initialLyrics = ((node.settings?.lyrics as string) || '').trim();
        return initialLyrics ? 'lyrics' : 'description';
    });
    const [extendTime, setExtendTime] = useState((node.settings?.extendTime as number) || 0);
    const [showExtendInput, setShowExtendInput] = useState(false);
    const [isStripSelected, setIsStripSelected] = useState(false);
    const [refAudioUsage, setRefAudioUsage] = useState<'extend' | 'cover'>(
        (node.settings?.refAudioUsage as 'extend' | 'cover') || 'extend',
    );
    const lyricModeRaw = getMusicLyricMode({ mode, isInstrumental });
    const lyricMode: MusicLyricMode = isGeminiMusic ? 'auto' : (isElevenlabsMusicFal || isJimengCliMusic) && lyricModeRaw === 'custom'
        ? 'auto'
        : lyricModeRaw;
    const musicLengthSec = readMusicLengthSec(
        node.settings,
        isElevenlabsMusicFal ? ELEVENLABS_MUSIC_FAL_LENGTH_MAX_SEC : isJimengCliMusic ? JIMENG_CLI_MUSIC_MAX_SEC : undefined,
    );
    const showDurationSelect = isElevenlabsMusicFal || isJimengCliMusic || (!hideSunoMusicExtras && ['V5_5'].includes(getSunoOfficialModelParam(model)) && lyricMode !== 'auto');
    const musicAdvancedOpen = Boolean(node.settings?.musicAdvancedOpen);
    
    // Loading 状态
    const [isExtending, setIsExtending] = useState(false);
    const [isGeneratingMV, setIsGeneratingMV] = useState(false);
    const [isGettingMIDI, setIsGettingMIDI] = useState(false);
    const [isLoadingLyrics, setIsLoadingLyrics] = useState(false);
    const [isGettingTiming, setIsGettingTiming] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const [uploadProgress, setUploadProgress] = useState(0);
    const [uploadedAudioUrl, setUploadedAudioUrl] = useState<string>('');
    const fileInputRef = useRef<HTMLInputElement>(null);
    // 连线音频触发上传时，记录已触发过的 URL，避免重复上传
    const lastUploadedConnectionUrlRef = useRef<string | null>(null);

    useEffect(() => {
        const next = (node.settings?.refAudioUsage as 'extend' | 'cover') || 'extend';
        setRefAudioUsage((prev) => (prev === next ? prev : next));
    }, [node.settings?.refAudioUsage]);

    useEffect(() => {
        const next = resolveCanvasMusicModelId((node.settings?.model as string) || DEFAULT_SUNO_MODEL_ID);
        setModel((prev) => (prev === next ? prev : next));
    }, [node.settings?.model]);

    useEffect(() => {
        setIsComposerOpenState(Boolean(node.settings?.musicComposerOpen));
    }, [node.settings?.musicComposerOpen]);

    const promptCanvasView = useGenPromptLiveCanvasView(view, isComposerOpen);
    const z = Number(promptCanvasView.zoom || 1);
    const musicComposerZoomCompScale = getCanvasLockedUiScale(z);
    const musicPromptPanelHostRef = useRef<HTMLDivElement | null>(null);
    const musicPromptBoundary = useFloatingPromptPanelBoundary({
        hostRef: musicPromptPanelHostRef,
        open: isComposerOpen && (!compactRefCanvasPickTargetId || isCanvasReferencePickActive),
        zoom: promptCanvasView.zoom,
        remeasureKey: `${Math.round(promptCanvasView.x)}:${Math.round(promptCanvasView.y)}`,
    });

    const musicComposerZoomCompRef = useRef<HTMLDivElement | null>(null);
    const musicComposerZoomCompInnerStyle = useMemo((): React.CSSProperties => ({
        transition: 'none',
    }), []);
    useApplyCanvasLockedUiScale(musicComposerZoomCompRef, '50% 0%', isComposerOpen);

    const handleComposerHostWheel = useCallback((e: React.WheelEvent) => {
        e.stopPropagation();
        const scrollEl = (e.currentTarget as HTMLElement).querySelector('[data-scrollable="true"]') as HTMLElement | null;
        if (!scrollEl) return;
        const maxScroll = scrollEl.scrollHeight - scrollEl.clientHeight;
        if (maxScroll <= 0) return;
        e.preventDefault();
        scrollEl.scrollTop = Math.max(0, Math.min(maxScroll, scrollEl.scrollTop + e.deltaY));
    }, []);

    const clearPreviewPointerListeners = useCallback(() => {
        const listeners = previewListenersRef.current;
        if (!listeners) return;
        window.removeEventListener('mousemove', listeners.move);
        window.removeEventListener('mouseup', listeners.up);
        previewListenersRef.current = null;
        previewPtrRef.current = null;
    }, []);

    const patchSettings = useCallback((patch: Record<string, unknown>) => {
        updateNode(node.id, { settings: patch });
    }, [node.id, updateNode]);

    const setComposerOpen = useCallback((open: boolean) => {
        setIsComposerOpenState(open);
        setGenPromptPanelOpen(node.id, open);
        patchSettings({ musicComposerOpen: open });
        if (!open) {
            setActiveDropdown((prev) => (prev?.nodeId === node.id ? null : prev));
        }
    }, [node.id, patchSettings]);

    const shouldFocusComposerRef = useRef(false);

    const applyLyricMode = useCallback((next: MusicLyricMode) => {
        const patch = buildMusicLyricModeSettingsPatch(next);
        if (next === 'auto') {
            setMode('inspiration');
            setIsInstrumental(false);
        } else if (next === 'instrumental') {
            setMode('custom');
            setIsInstrumental(true);
            if (!instrumentalDescription.trim() && prompt.trim()) {
                setInstrumentalDescription(prompt);
                patch.instrumentalDescription = prompt;
            }
        } else {
            setMode('custom');
            setIsInstrumental(false);
            setCustomInputKind('lyrics');
        }
        patchSettings(patch);
        setActiveDropdown(null);
        if (next === 'custom') {
            shouldFocusComposerRef.current = true;
            setComposerOpen(true);
        }
    }, [instrumentalDescription, patchSettings, prompt, setComposerOpen]);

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

    const selectMusicNodeOnInteraction = useCallback(
        (forceSingle = false) => {
            selectCanvasNodeForInteraction(node.id, setSelectedNodeId, setSelectedNodeIds, 500, {
                forceSingle,
            });
        },
        [node.id, setSelectedNodeId, setSelectedNodeIds],
    );

    const openComposer = useCallback(() => {
        selectMusicNodeOnInteraction(true);
        setComposerOpen(true);
        shouldFocusComposerRef.current = true;
    }, [selectMusicNodeOnInteraction, setComposerOpen]);

    const focusComposerTextareaAtEnd = useCallback((textarea: HTMLTextAreaElement) => {
        textarea.focus({ preventScroll: true });
        const len = textarea.value.length;
        try {
            textarea.setSelectionRange(len, len);
        } catch {
            /* ignore */
        }
    }, []);

    useLayoutEffect(() => {
        if (!isComposerOpen || !shouldFocusComposerRef.current) return;
        let cancelled = false;
        let attempts = 0;
        const attemptFocus = () => {
            if (cancelled) return;
            const ta = lyricMode === 'custom'
                ? lyricsRef.current
                : lyricMode === 'instrumental'
                    ? composerTextareaRef.current
                    : promptRef.current;
            if (!ta) {
                if (attempts++ < 8) requestAnimationFrame(attemptFocus);
                return;
            }
            shouldFocusComposerRef.current = false;
            focusComposerTextareaAtEnd(ta);
        };
        attemptFocus();
        return () => {
            cancelled = true;
        };
    }, [isComposerOpen, lyricMode, focusComposerTextareaAtEnd]);

    useEffect(() => {
        const saved = node.settings?.musicCustomInputKind as 'description' | 'lyrics' | undefined;
        if (saved === 'description' || saved === 'lyrics') {
            setCustomInputKind(saved);
        }
    }, [node.settings?.musicCustomInputKind]);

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
                target.closest('[data-gen-music-external-composer]')
            ) {
                return;
            }
            setComposerOpen(false);
            if (activeDropdown?.nodeId === node.id) setActiveDropdown(null);
        };
        window.addEventListener('pointerdown', onDocPointerDown, true);
        return () => window.removeEventListener('pointerdown', onDocPointerDown, true);
    }, [isComposerOpen, activeDropdown?.nodeId, node.id, setComposerOpen]);

    useEffect(() => () => clearPreviewPointerListeners(), [clearPreviewPointerListeners]);

    const isModelOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'audio-model';
    const isSceneOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'audio-scene';
    const isLyricModeOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'music-lyric-mode';
    const isDurationOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'music-duration';
    const isStyleOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'music-style';
    const isSettingsOpen = activeDropdown?.nodeId === node.id && activeDropdown.type === 'music-settings';

    useEffect(() => {
        if (!isModelOpen && !isSceneOpen && !isLyricModeOpen && !isDurationOpen && !isStyleOpen && !isSettingsOpen) return;
        const onDocPointerDown = (evt: PointerEvent) => {
            const target = evt.target as HTMLElement | null;
            if (!target) return;
            if (
                target.closest('.node-dropdown-menu') ||
                target.closest('.node-dropdown-button') ||
                target.closest('[data-model-select-area]') ||
                target.closest('[data-gen-node-portal-dropdown]') ||
                target.closest('[data-gen-music-external-composer]')
            ) {
                return;
            }
            setActiveDropdown(null);
        };
        window.addEventListener('pointerdown', onDocPointerDown, true);
        return () => window.removeEventListener('pointerdown', onDocPointerDown, true);
    }, [isModelOpen, isSceneOpen, isLyricModeOpen, isDurationOpen, isStyleOpen, isSettingsOpen]);

    // 从连线获取参考音频（图片/视频输入、预览、生成音乐、生成语音、RH Comfy/RH 应用等带音频的节点连到本节点时，可直接作为参考音频使用）
    const isAudioUrl = (url: string) => /\.(mp3|wav|ogg|m4a|aac|flac)(\?|$)/i.test((url || '').split('?')[0]) || (url || '').startsWith('data:audio');
    const isAudioLikeUrl = (url: string) => isAudioUrl(url) || ((url || '').startsWith('blob:') && (url || '').length > 10);
    const connectedAudioItems = (() => {
        if (!connections?.length || !nodes?.length) return [] as Array<{ id: string; url: string; label: string }>;
        const incomingList = connections.filter(c => c.to === node.id && (!c.inputType || c.inputType === 'default'));
        const out: Array<{ id: string; url: string; label: string }> = [];
        const seen = new Set<string>();
        for (const conn of incomingList) {
            const source = nodes.find(n => n.id === conn.from);
            if (!source) continue;
            let audioUrl = '';
            if (source.type === 'gen-music' || source.type === 'gen-speech') {
                audioUrl = (source.settings?.audioUrl as string) || (typeof source.content === 'string' ? source.content : '');
            } else if (source.type === 'rh-comfy' || source.type === 'rh-app') {
                const content = (source.content as string) || '';
                if (content && isAudioUrl(content)) audioUrl = content;
            } else if (source.type === 'preview') {
                const pt = (source.previewType as string) || (source.settings?.previewType as string);
                const content = (source.content as string) || '';
                if (pt === 'audio' && content) audioUrl = content;
                else if (content && isAudioLikeUrl(content)) audioUrl = content;
            } else if (source.type === 'input-image') {
                const content = (source.content as string) || '';
                const settingsAudio = (source.settings?.audioUrl as string) || '';
                const isAudioMedia = (source.settings?.mediaType as string) === 'audio' || (source.previewType as string) === 'audio';
                if (settingsAudio) audioUrl = settingsAudio;
                else if (content && (isAudioUrl(content) || (isAudioMedia && (content || '').startsWith('blob:')))) audioUrl = content;
            }
            if (!audioUrl && source.content && typeof source.content === 'string') {
                const c = source.content as string;
                if (isAudioLikeUrl(c)) audioUrl = c;
            }
            const trimmed = String(audioUrl || '').trim();
            if (!trimmed || seen.has(trimmed)) continue;
            seen.add(trimmed);
            const label = String(source.nodeName || source.settings?.title || source.settings?.uploadedFileName || '已连接').trim() || '已连接';
            out.push({ id: `conn:${source.id}`, url: trimmed, label });
        }
        return out;
    })();
    const connectedAudioUrl = connectedAudioItems[0]?.url || '';
    
    // 同步外部变化到 DOM
    useEffect(() => {
        if (isInternalUpdateRef.current.prompt) {
            isInternalUpdateRef.current.prompt = false;
            return;
        }
        const externalValue = node.prompt || '';
        if (promptRef.current && promptRef.current.value !== externalValue) {
            promptRef.current.value = externalValue;
            setPrompt(externalValue);
        }
    }, [node.prompt]);
    
    useEffect(() => {
        if (isInternalUpdateRef.current.lyrics) {
            isInternalUpdateRef.current.lyrics = false;
            return;
        }
        const externalValue = (node.settings?.lyrics as string) || '';
        setLyrics((prev) => (prev === externalValue ? prev : externalValue));
        if (lyricsRef.current && lyricsRef.current.value !== externalValue) {
            lyricsRef.current.value = externalValue;
        }
    }, [node.settings?.lyrics]);
    
    // 清理定时器并保存当前输入值
    useEffect(() => {
        return () => {
            Object.values(updateTimeoutRefs.current).forEach(timeout => {
                if (timeout) clearTimeout(timeout);
            });
            
            // 立即保存所有当前值
            const updates: Record<string, any> = {};
            let hasChanges = false;
            
            if (promptRef.current) {
                const currentValue = promptRef.current.value;
                const savedValue = node.prompt || '';
                if (currentValue !== savedValue) {
                    updates.prompt = currentValue;
                    hasChanges = true;
                }
            }
            
            if (lyricsRef.current) {
                const currentValue = lyricsRef.current.value;
                const savedValue = (node.settings?.lyrics as string) || '';
                if (currentValue !== savedValue && currentValue.trim()) {
                    if (!updates.settings) updates.settings = {};
                    updates.settings.lyrics = currentValue;
                    hasChanges = true;
                }
            }
            
            if (hasChanges) {
                updateNode(node.id, updates);
            }
        };
    }, [node.id, node.prompt, node.settings, updateNode]);

    const runtimeGenerating = useNodeRuntimeGenerating(node.id);
    const isGenerating = runtimeGenerating || Boolean(node.isGenerating || node.settings?.isGenerating);
    const showGeneratingUi = isGenerating;
    const savedGeminiTrack = isGeminiMusic && typeof node.content === 'string' && node.content.startsWith('local-asset://') ? node.content : '';
    const audioUrl = (node.settings?.audioUrl as string) || savedGeminiTrack;
    const clipId = (node.settings?.clipId as string) || '';
    const generatedLyrics = (node.settings?.generatedLyrics as string) || '';
    const musicTitle = (node.settings?.musicTitle as string) || '';
    const musicDuration = useMemo(() => {
        const d = node.settings?.duration;
        if (typeof d === 'number' && Number.isFinite(d) && d > 0) return d;
        if (typeof d === 'string') {
            const n = parseFloat(String(d).replace(/[^\d.]/g, ''));
            if (Number.isFinite(n) && n > 0) return n;
        }
        return undefined;
    }, [node.settings?.duration]);
    const audioAssetId =
        clipId ||
        (typeof node.settings?._audioAssetId === 'string' ? node.settings._audioAssetId : '') ||
        savedGeminiTrack.slice('local-asset://'.length);
    const ossRemoteUrl =
        typeof node.settings?._ossRemoteUrl === 'string'
            ? String(node.settings._ossRemoteUrl).trim()
            : '';
    const globalOssUrlOnly = Boolean(
        node.settings?._globalOssUrlOnly || node.settings?._ossUrlOnlyMode,
    );
    const remotePlaybackLocked = Boolean(
        (ossRemoteUrl.startsWith('http://') || ossRemoteUrl.startsWith('https://')) ||
            (audioUrl.startsWith('http://') || audioUrl.startsWith('https://')) ||
            globalOssUrlOnly,
    );
    const [playbackUrl, setPlaybackUrl] = useState(() =>
        ossRemoteUrl || audioUrl,
    );

    const remoteWaveformUrl = useMemo(() => {
        if (audioUrl.startsWith('http://') || audioUrl.startsWith('https://')) return audioUrl;
        if (ossRemoteUrl.startsWith('http://') || ossRemoteUrl.startsWith('https://')) return ossRemoteUrl;
        const pb = playbackUrl || '';
        if (pb.startsWith('http://') || pb.startsWith('https://')) return pb;
        return '';
    }, [audioUrl, ossRemoteUrl, playbackUrl]);

    /** 播放优先 Suno/CDN 直链，OSS 仅作持久化；避免上传完成后切源导致卡顿 */
    const effectivePlaybackUrl = useMemo(() => {
        const apiUrl =
            audioUrl.startsWith('http://') || audioUrl.startsWith('https://') ? audioUrl : '';
        const pb =
            playbackUrl.startsWith('http://') || playbackUrl.startsWith('https://') ? playbackUrl : '';
        const oss =
            ossRemoteUrl.startsWith('http://') || ossRemoteUrl.startsWith('https://') ? ossRemoteUrl : '';
        return apiUrl || pb || oss || playbackUrl || audioUrl;
    }, [ossRemoteUrl, audioUrl, playbackUrl]);

    useEffect(() => {
        let cancelled = false;
        const resolvePlayback = async () => {
            if (!audioUrl && !ossRemoteUrl) {
                setPlaybackUrl('');
                return;
            }
            const { pickGenAudioPlaybackUrl } = await import('../../utils/globalOssMaterial');
            const remotePreferred = pickGenAudioPlaybackUrl(ossRemoteUrl, audioUrl, null);
            if (remotePreferred.startsWith('http://') || remotePreferred.startsWith('https://')) {
                if (!cancelled) setPlaybackUrl(remotePreferred);
                return;
            }

            if (globalOssUrlOnly) {
                if (!cancelled) setPlaybackUrl(remotePreferred || ossRemoteUrl || audioUrl);
                return;
            }

            if (audioUrl.startsWith('blob:') || audioUrl.startsWith('data:')) {
                setPlaybackUrl(audioUrl);
                return;
            }

            if (audioAssetId) {
                try {
                    const { assetStore } = await import('../../utils/assetStore');
                    await assetStore.init();
                    const cached = await assetStore.getAssetUrl(audioAssetId);
                    if (!cancelled && cached && (!cached.startsWith('blob:') || audioUrl.startsWith('local-asset://'))) {
                        setPlaybackUrl(cached);
                        return;
                    }
                    const { localCacheManager } = await import('../../hooks/useCacheDirectory');
                    await localCacheManager.ensureRestored();
                    if (localCacheManager.hasAsset(audioAssetId)) {
                        const diskUrl = await localCacheManager.readAssetAsUrl(audioAssetId);
                        if (!cancelled && diskUrl && !diskUrl.startsWith('blob:')) {
                            setPlaybackUrl(diskUrl);
                            return;
                        }
                    }
                } catch {
                    /* 回退远程 URL */
                }
            }
            if (!cancelled) setPlaybackUrl(audioUrl || ossRemoteUrl);
        };
        void resolvePlayback();
        return () => {
            cancelled = true;
        };
    }, [audioUrl, audioAssetId, ossRemoteUrl, globalOssUrlOnly]);

    useEffect(() => {
        if (!audioAssetId || remotePlaybackLocked) return;
        let unsub: (() => void) | undefined;
        void import('../../utils/assetStore').then(({ assetStore }) => {
            unsub = assetStore.addListener((savedId) => {
                if (savedId !== audioAssetId) return;
                void assetStore.getAssetUrl(savedId).then((url) => {
                    if (!url) return;
                    if (url.startsWith('blob:')) {
                        const remote = pickGenAudioPlaybackUrl(ossRemoteUrl, audioUrl, null);
                        if (remote.startsWith('http://') || remote.startsWith('https://')) return;
                    }
                    setPlaybackUrl(url);
                });
            });
        });
        return () => {
            unsub?.();
        };
    }, [audioAssetId, ossRemoteUrl, audioUrl]);
    const musicAudioCropMode = Boolean(node.settings?.musicAudioCropMode);

    useEffect(() => {
        if (musicAudioCropMode) return;
        const probeUrl = remoteWaveformUrl || effectivePlaybackUrl;
        if (!/^https?:\/\//i.test(probeUrl)) return;
        let cancelled = false;
        void probeAudioDurationSeconds(probeUrl).then((d) => {
            if (!cancelled && d && d > 0) {
                if (musicDuration && Math.abs(d - musicDuration) < 0.5) return;
                if (
                    musicDuration &&
                    d + 0.5 < musicDuration &&
                    isSunoStreamingAudioUrl(probeUrl)
                ) {
                    return;
                }
                patchSettings({ duration: d });
            }
        });
        return () => {
            cancelled = true;
        };
    }, [musicDuration, musicAudioCropMode, remoteWaveformUrl, effectivePlaybackUrl, patchSettings]);

    const audioPlaybackRate =
        typeof node.settings?.musicAudioPlaybackRate === 'number'
            ? (node.settings.musicAudioPlaybackRate as number)
            : 1;
    const uploadedAudioUrlFromSettings = (node.settings?.uploadedAudioUrl as string) || '';
    const uploadedFileName = (node.settings?.uploadedFileName as string) || '';
    
    // 优先显示连线传入的参考音频（如 RH Comfy），否则显示本节点上传的参考音频
    const displayUploadedAudioUrl = connectedAudioUrl || uploadedAudioUrlFromSettings || uploadedAudioUrl;
    
    // 判断是否已生成（不包括上传的参考音频）
    const hasGenerated = !!audioUrl;

    useEffect(() => {
        if (!generatedLyrics.trim() || lyrics.trim()) return;
        isInternalUpdateRef.current.lyrics = true;
        setCustomInputKind('lyrics');
        setLyrics(generatedLyrics);
        // 灵感模式生成完成后若已回填歌词，切到自定义以便看到歌词
        if (mode === 'inspiration') {
            setMode('custom');
        }
    }, [generatedLyrics, lyrics, mode]);

    useEffect(() => {
        if (!audioUrl || musicAudioCropMode || isGenerating) return;
        const contentUrl =
            (audioUrl.startsWith('http://') || audioUrl.startsWith('https://') ? audioUrl : '') ||
            pickGenAudioPlaybackUrl(ossRemoteUrl, audioUrl, null) ||
            audioUrl;
        if (contentUrl.startsWith('blob:')) return;
        const stripW = clampAudioStripWidth(node.width || INPUT_IMAGE_AUDIO_STRIP_SIZE.width);
        const targetH = heightForAudioStripWidth(stripW);
        const currentH = node.height ?? 280;
        if (currentH <= targetH + 8 && Math.abs((node.width ?? stripW) - stripW) <= 8) return;
        updateNode(node.id, buildGenMusicAudioStripSuccessUpdate(node, {
            isGenerating: false,
            content: contentUrl,
            settings: {
                ...(node.settings || {}),
                audioUrl: contentUrl.startsWith('http') ? contentUrl : audioUrl,
            },
        }));
    }, [audioUrl, ossRemoteUrl, musicAudioCropMode, isGenerating, node.id, node.width, node.height, updateNode]);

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
            updateNode(node.id, {
                content: url,
                settings: {
                    musicAudioFormat: format,
                    audioUrl: url,
                },
            });
            showAppToast('success', `已转换为 ${format}`);
        },
        [node.id, updateNode],
    );

    const handleAudioCropConfirm = useCallback(
        (blob: Blob) => {
            const url = URL.createObjectURL(blob);
            patchSettings({ musicAudioCropMode: false, audioUrl: url });
            updateNode(node.id, { content: url, settings: { musicAudioCropMode: false, audioUrl: url } });
        },
        [node.id, patchSettings, updateNode],
    );

    const handleShellClickMouseDown = useCallback(
        (e: React.MouseEvent) => {
            if (e.button !== 0 || showGeneratingUi) return;
            selectMusicNodeOnInteraction();
            if (audioUrl) setIsStripSelected(true);
            const target = e.target as HTMLElement;
            if (target.closest('[data-audio-strip-interactive]')) return;
            if (target.closest('[data-input-image-audio-toolbar]')) return;
            if (target.closest('[data-gen-node-portal-dropdown]')) return;
            if (target.closest('[data-gen-music-external-composer]')) return;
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
        [audioUrl, clearPreviewPointerListeners, showGeneratingUi, openComposer, selectMusicNodeOnInteraction],
    );

    const effectiveLyricsText = useMemo(
        () => lyrics.trim() || generatedLyrics.trim(),
        [lyrics, generatedLyrics],
    );

    /**
     * 发送按钮可用性：只看「主输入」是否已填，避免标题藏在设置里、风格未选时按钮一直灰掉。
     * 风格/标题仍在 handleGenerate 里校验（缺风格会提示；标题可自动补全）。
     */
    const canSubmit = useMemo(() => {
        if (showGeneratingUi) return false;
        if (hasGeminiTextInput) return true;
        if (isRunwareMusic) {
            if (lyricMode === 'instrumental') return Boolean(instrumentalDescription.trim() || prompt.trim());
            if (lyricMode === 'custom') return Boolean(effectiveLyricsText);
            return Boolean(prompt.trim());
        }
        if (isElevenlabsMusicFal || isMinimaxMusicFal || isJimengCliMusic) {
            if (lyricMode === 'instrumental') {
                return Boolean(instrumentalDescription.trim() || prompt.trim());
            }
            if (isMinimaxMusicFal && lyricMode === 'custom') {
                return Boolean(prompt.trim() && effectiveLyricsText);
            }
            return Boolean(prompt.trim());
        }
        if (lyricMode === 'auto') return Boolean(prompt.trim());
        if (mode === 'extend') return true;
        if (lyricMode === 'instrumental') {
            return Boolean(tags.trim() || instrumentalDescription.trim() || prompt.trim());
        }
        return Boolean(effectiveLyricsText || prompt.trim());
    }, [
        showGeneratingUi,
        hasGeminiTextInput,
        isElevenlabsMusicFal,
        isMinimaxMusicFal,
        isRunwareMusic,
        isJimengCliMusic,
        lyricMode,
        mode,
        prompt,
        instrumentalDescription,
        effectiveLyricsText,
        tags,
    ]);

    const submitBlockedReason = useMemo(() => {
        if (showGeneratingUi) return '生成中…';
        if (canSubmit) return '';
        if (lyricMode === 'auto') return '请先填写音乐描述';
        if (lyricMode === 'instrumental') return '请填写风格或音乐描述';
        return '请先填写歌词';
    }, [showGeneratingUi, canSubmit, lyricMode]);    
    // 获取状态文字说明
    const getStatusText = () => {
        if (showGeneratingUi) {
            if (mode === 'extend') return '续写中';
            return '生成中';
        }
        if (hasGenerated) return '已完成';
        return '空闲';
    };

    // 保存设置到节点
    const saveSettings = useCallback(() => {
        updateNode(node.id, {
            prompt: lyricMode === 'instrumental' ? (node.prompt || '') : prompt,
            settings: {
                mode,
                lyrics: lyricMode === 'custom' ? lyrics : ((node.settings?.lyrics as string) || ''),
                musicCustomInputKind: customInputKind,
                instrumentalDescription,
                tags,
                title,
                model,
                isInstrumental,
                extendTime,
                refAudioUsage,
                musicLengthSec,
            },
        });
    }, [node.id, node.prompt, node.settings, lyricMode, mode, prompt, lyrics, customInputKind, instrumentalDescription, tags, title, model, isInstrumental, extendTime, refAudioUsage, musicLengthSec, updateNode]);

    const clearReferenceAudio = useCallback(() => {
        setUploadedAudioUrl('');
        lastUploadedConnectionUrlRef.current = null;
        if (mode === 'extend') {
            setMode('inspiration');
            setShowExtendInput(false);
        }
        patchSettings({
            uploadedAudioUrl: '',
            uploadedFileName: '',
            uploadedAudioId: '',
            continueClipId: '',
            continueAudioPublicUrl: '',
            ...(mode === 'extend' ? { mode: 'inspiration' } : {}),
        });
    }, [mode, patchSettings]);

    // 生成音乐 - 使用 useGeneration 中的 generateMusic 函数
    const handleGenerate = useCallback(() => {
        if (isCustomMusic) {
            if (!generate || showGeneratingUi) return;
            setNodeGeneratingVisual(node.id,true);
            generate({...node,prompt:lyricMode==='instrumental' ? instrumentalDescription||prompt : prompt,
                settings:{...node.settings,model,lyrics:lyricMode==='custom'?effectiveLyricsText:'',musicLengthSec,
                    isInstrumental:lyricMode==='instrumental',instrumentalDescription}});
            return;
        }
        const customMode = mode === 'custom' || mode === 'extend';
        if (!hideSunoMusicExtras && refAudioUsage === 'cover') {
            const hasCoverRef = Boolean(
                String(node.settings?.continueClipId || '').trim() ||
                    /^https:\/\//i.test(String(node.settings?.continueAudioPublicUrl || '').trim()),
            );
            if (!hasCoverRef) {
                alert(tUi("翻唱复刻请先上传或连接参考音频"));
                return;
            }
        }

        // 自定义模式标题可藏在设置里：未填时自动补全，避免发送键长期灰色
        let resolvedTitle = title.trim();
        if (!hideSunoMusicExtras && customMode && !resolvedTitle) {
            const fromLyrics = !isInstrumental
                ? deriveMusicTitleFromLyrics(lyrics || generatedLyrics || prompt)
                : '';
            const fromPrompt = (isInstrumental ? instrumentalDescription : prompt).trim().slice(0, 40);
            resolvedTitle = fromLyrics || fromPrompt || '未命名音乐';
            setTitle(resolvedTitle);
        }

        const falPrompt = (lyricMode === 'instrumental' ? (instrumentalDescription || prompt) : prompt).trim();
        if (isElevenlabsMusicFal || isGeminiMusic) {
            if (!falPrompt && !hasGeminiTextInput) {
                alert(tUi("请输入音乐描述"));
                return;
            }
        } else if (isJimengCliMusic) {
            if (!falPrompt) {
                alert(tUi("请输入音乐描述"));
                return;
            }
            const maxChars = getJimengCliAudioModel(model)!.maxChars;
            if (falPrompt.length > maxChars) {
                alert(tUi("音乐描述最多 {0} 字符（当前 {1}）", maxChars, falPrompt.length));
                return;
            }
        } else if (isRunwareMusic) {
            const lyricsText = lyricMode === 'custom' ? (lyrics.trim() || generatedLyrics.trim()) : '';
            if (lyricMode === 'custom' && !lyricsText) {
                alert(tUi("请输入歌词"));
                return;
            }
            if (!lyricsText && !falPrompt) {
                alert(tUi("请输入音乐描述"));
                return;
            }
            const promptMax = getRunwareAudioTextLimit(model);
            if (promptMax && falPrompt.length > promptMax) {
                alert(tUi("音乐描述最多 {0} 字符（当前 {1}）", promptMax, falPrompt.length));
                return;
            }
            const lyricsMax = getRunwareAudioTextLimit(model, true);
            if (lyricsMax && lyricsText.length > lyricsMax) {
                alert(tUi("歌词最多 {0} 字符（当前 {1}）", lyricsMax, lyricsText.length));
                return;
            }
        } else if (isMinimaxMusicFal) {
            if (!falPrompt) {
                alert(tUi("请输入音乐描述"));
                return;
            }
            if (falPrompt.length < MINIMAX_MUSIC_FAL_MIN_PROMPT) {
                alert(tUi("风格描述至少 {0} 个字符", MINIMAX_MUSIC_FAL_MIN_PROMPT));
                return;
            }
            if (falPrompt.length > MINIMAX_MUSIC_FAL_MAX_PROMPT) {
                alert(tUi("风格描述最多 {0} 个字符", MINIMAX_MUSIC_FAL_MAX_PROMPT));
                return;
            }
            if (lyricMode === 'custom') {
                const lyricsText = lyrics.trim() || generatedLyrics.trim();
                if (!lyricsText) {
                    alert(tUi("请输入歌词"));
                    return;
                }
                if (lyricsText.length > MINIMAX_MUSIC_FAL_MAX_LYRICS) {
                    alert(tUi("歌词最多 {0} 字符（当前 {1}）", MINIMAX_MUSIC_FAL_MAX_LYRICS, lyricsText.length));
                    return;
                }
            }
        } else if (!customMode) {
            if (!prompt.trim()) {
                alert(tUi("请输入音乐描述"));
                return;
            }
            const limit = getSunoPromptLimit(model, false);
            if (prompt.trim().length > limit) {
                alert(tUi("灵感描述最多 {0} 字符", limit));
                return;
            }
        } else if (isInstrumental) {
            const styleText = [tags, instrumentalDescription || prompt].map((s) => String(s || '').trim()).filter(Boolean).join(', ');
            if (!styleText) {
                alert(tUi("自定义纯音乐请填写风格或音乐描述"));
                return;
            }
            if (styleText.length > getSunoStyleLimit(model)) {
                alert(tUi("风格最多 {0} 字符", getSunoStyleLimit(model)));
                return;
            }
            if (resolvedTitle.length > getSunoTitleLimit(model)) {
                alert(tUi("标题最多 {0} 字符", getSunoTitleLimit(model)));
                return;
            }
        } else {
            // 自定义非纯音乐：主文案（歌词 或 「音乐描述」入口写的长文）都按官方 customMode prompt 上限
            const lyricsText = lyrics.trim() || generatedLyrics.trim() || prompt.trim();
            if (!lyricsText) {
                alert(tUi("请输入歌词"));
                return;
            }
            if (!tags.trim()) {
                alert(tUi("请先选择或填写风格（工具栏「请选择风格」）"));
                return;
            }
            // 官方：V4=3000，V4.5+/V5/V5.5=5000（不是灵感模式的旧 500）
            const limit = getSunoPromptLimit(model, true);
            if (lyricsText.length > limit) {
                alert(tUi("自定义歌词最多 {0} 字符（当前 {1}）", limit, lyricsText.length));
                return;
            }
            if (tags.trim().length > getSunoStyleLimit(model)) {
                alert(tUi("风格最多 {0} 字符", getSunoStyleLimit(model)));
                return;
            }
            if (resolvedTitle.length > getSunoTitleLimit(model)) {
                alert(tUi("标题最多 {0} 字符", getSunoTitleLimit(model)));
                return;
            }
        }

        if (!generate) {
            console.error('[GenMusic] generate function is not available');
            alert(tUi("生成功能未初始化，请刷新页面重试"));
            return;
        }

        // 与绘画节点一致：点击瞬间更新 DOM 和任务状态，不等 generateMusic 异步提交。
        setNodeGeneratingVisual(node.id, true);

        const shouldClearMusicPreview = genNodeHasDisplayContent(node);
        const musicClearPatch = shouldClearMusicPreview
            ? buildGenNodeRegenerateClearPatch(node)
            : null;
        const baseSettings = {
            ...((musicClearPatch?.settings ?? node.settings) as Record<string, unknown>),
            mode,
            // 自定义模式下主文案一律进 lyrics（官方 customMode.prompt = 歌词）；「音乐描述」入口也映射过去
            lyrics:
                isMinimaxMusicFal || isRunwareMusic
                    ? (lyricMode === 'custom' ? (lyrics.trim() || generatedLyrics.trim()) : '')
                    : mode === 'custom' && !isInstrumental
                    ? (lyrics.trim() || generatedLyrics.trim() || prompt.trim())
                    : ((node.settings?.lyrics as string) || ''),
            musicCustomInputKind: customInputKind,
            instrumentalDescription: isInstrumental
                ? (instrumentalDescription.trim() || prompt.trim())
                : instrumentalDescription,
            tags,
            title: resolvedTitle,
            model,
            isInstrumental,
            extendTime,
            musicLengthSec,
            ...(mode === 'extend' && clipId
                ? { continueClipId: clipId, continueAt: 0 }
                : {}),
            ...(refAudioUsage === 'cover'
                ? {
                      refAudioUsage: 'cover' as const,
                      ...(String(node.settings?.continueClipId || '').trim()
                          ? { continueClipId: String(node.settings?.continueClipId).trim() }
                          : {}),
                      ...(String(node.settings?.continueAudioPublicUrl || '').trim()
                          ? {
                                continueAudioPublicUrl: String(
                                    node.settings?.continueAudioPublicUrl,
                                ).trim(),
                            }
                          : {}),
                  }
                : { refAudioUsage }),
            isGenerating: true,
            progress: 0,
            error: null,
        };
        updateNode(node.id, {
            ...(musicClearPatch
                ? {
                      content: musicClearPatch.content,
                      errorMsg: musicClearPatch.errorMsg,
                  }
                : {}),
            prompt:
                hideSunoMusicExtras
                    ? falPrompt
                    : mode === 'inspiration' || (mode === 'custom' && !isInstrumental && customInputKind === 'description')
                    ? prompt
                    : node.prompt || '',
            isGenerating: true,
            errorMsg: undefined,
            settings: baseSettings,
        });

        // 调用 useGeneration 中的 generateMusic 函数
        try {
            generate({
                ...node,
                ...(musicClearPatch
                    ? {
                          content: musicClearPatch.content,
                          errorMsg: musicClearPatch.errorMsg,
                      }
                    : {}),
                prompt:
                    hideSunoMusicExtras
                        ? falPrompt
                        : lyricMode === 'instrumental' ? (node.prompt || '') : prompt,
                isGenerating: true,
                settings: baseSettings,
            });
        } catch (error: any) {
            console.error('[GenMusic] Generate error:', error);
            setNodeGeneratingVisual(node.id, false);
            updateNode(node.id, { isGenerating: false, errorMsg: error.message || '生成失败，请检查控制台' });
            alert(tUi(error.message || '生成失败，请检查控制台'));
        }
    }, [
        isCustomMusic, showGeneratingUi, effectiveLyricsText,
        mode,
        prompt,
        lyrics,
        generatedLyrics,
        instrumentalDescription,
        isInstrumental,
        customInputKind,
        tags,
        title,
        model,
        clipId,
        refAudioUsage,
        extendTime,
        musicLengthSec,
        lyricMode,
        isElevenlabsMusicFal,
        isGeminiMusic,
        hasGeminiTextInput,
        isMinimaxMusicFal,
        isRunwareMusic,
        isJimengCliMusic,
        hideSunoMusicExtras,
        node,
        generate,
        updateNode,
    ]);
    // 续写音乐
    const handleExtend = useCallback(async () => {
        if (!audioUrl || !clipId) {
            alert(tUi("请先生成音乐"));
            return;
        }

        // 显示输入框让用户输入续写时间
        setShowExtendInput(true);
    }, [audioUrl, clipId]);

    // 确认续写
    const handleConfirmExtend = useCallback(async () => {
        if (!clipId || extendTime < 0) {
            alert(tUi("请输入有效的续写时间（秒）"));
            return;
        }

        setIsExtending(true);
        setShowExtendInput(false);
        
        try {
            const config = apiConfigs.find(c => c.id === model || c.id.includes('suno'));
            const apiKey = resolveModelConfigApiKey(config, globalApiKey);
            const baseUrl = (config?.url || 'https://ai.comfly.org').replace(/\/+$/, '');

            if (!apiKey) {
                alert(tUi("请先配置 API Key"));
                setIsExtending(false);
                return;
            }

            apiService.updateConfig(baseUrl, apiKey, apiConfigs);

            const styleText = [tags, isInstrumental ? instrumentalDescription : '']
                .map((s) => String(s || '').trim())
                .filter(Boolean)
                .join(', ');

            if (!title.trim()) {
                alert(tUi("续写请填写标题"));
                setIsExtending(false);
                return;
            }
            if (!styleText) {
                alert(tUi("续写请填写风格"));
                setIsExtending(false);
                return;
            }
            if (!isInstrumental && !(lyrics || prompt).trim()) {
                alert(tUi("续写请填写歌词或描述"));
                setIsExtending(false);
                return;
            }

            const response = await apiService.extendMusic({
                prompt: isInstrumental ? '' : (lyrics || prompt || ''),
                title: title.trim(),
                tags: styleText,
                continue_at: extendTime,
                continue_clip_id: clipId,
                make_instrumental: isInstrumental,
                model,
                defaultParamFlag: true,
            });

            if (!response.success || !response.data?.task_id) {
                throw new Error(response.error || '续写失败');
            }

            // 更新节点状态，开始轮询
            const extendClearPatch = genNodeHasDisplayContent(node)
                ? buildGenNodeRegenerateClearPatch(node)
                : null;
            updateNode(node.id, {
                ...(extendClearPatch
                    ? {
                          content: extendClearPatch.content,
                          errorMsg: extendClearPatch.errorMsg,
                      }
                    : {}),
                isGenerating: true,
                errorMsg: undefined,
                settings: {
                    ...((extendClearPatch?.settings ?? node.settings) as Record<string, unknown>),
                    mode: 'extend',
                    continueClipId: clipId,
                    continueAt: extendTime,
                    remoteTaskId: response.data.task_id,
                },
            });

            // 调用 generate 函数进行轮询
            if (generate) {
                const extendNode = {
                    ...node,
                    ...(extendClearPatch
                        ? {
                              content: extendClearPatch.content,
                              errorMsg: extendClearPatch.errorMsg,
                          }
                        : {}),
                    isGenerating: true,
                    settings: {
                        ...((extendClearPatch?.settings ?? node.settings) as Record<string, unknown>),
                        mode: 'extend',
                        continueClipId: clipId,
                        continueAt: extendTime,
                        remoteTaskId: response.data.task_id,
                    },
                };
                generate(extendNode);
            }
        } catch (error: any) {
            console.error('[Extend Music] Error:', error);
            alert(tUi(error.message || '续写失败'));
        } finally {
            setIsExtending(false);
        }
    }, [clipId, extendTime, lyrics, prompt, title, tags, instrumentalDescription, isInstrumental, model, apiConfigs, globalApiKey, node, generate, updateNode]);


    // 生成 MV
    const handleGenerateMV = useCallback(async () => {
        if (!audioUrl || !clipId) {
            alert(tUi("请先生成音乐"));
            return;
        }

        setIsGeneratingMV(true);
        try {
            // TODO: 调用 api-294760478.md 接口
            await new Promise(resolve => setTimeout(resolve, 2000));
            alert(tUi("MV 生成功能开发中"));
        } catch (error) {
            console.error('[Generate MV] Error:', error);
        } finally {
            setIsGeneratingMV(false);
        }
    }, [audioUrl, clipId]);

    // 获取 MIDI
    const handleGetMIDI = useCallback(async () => {
        if (!audioUrl || !clipId) {
            alert(tUi("请先生成音乐"));
            return;
        }

        setIsGettingMIDI(true);
        try {
            // TODO: 调用 api-361692095.md 接口
            await new Promise(resolve => setTimeout(resolve, 2000));
            alert(tUi("MIDI 下载功能开发中"));
        } catch (error) {
            console.error('[Get MIDI] Error:', error);
        } finally {
            setIsGettingMIDI(false);
        }
    }, [audioUrl, clipId]);

    // 获取节奏分析（Timing）
    const handleGetTiming = useCallback(async () => {
        if (!clipId) {
            alert(tUi("请先生成音乐"));
            return;
        }

        setIsGettingTiming(true);
        try {
            const config = apiConfigs.find(c => c.id === model || c.id.includes('suno'));
            const apiKey = resolveModelConfigApiKey(config, globalApiKey);
            const baseUrl = (config?.url || 'https://ai.comfly.org').replace(/\/+$/, '');

            if (!apiKey) {
                alert(tUi("请先配置 API Key"));
                setIsGettingTiming(false);
                return;
            }

            apiService.updateConfig(baseUrl, apiKey, apiConfigs);
            
            const response = await apiService.getMusicTiming(clipId, model);

            if (!response.success || !response.data) {
                throw new Error(response.error || '获取节奏分析失败');
            }

            // 将时间线数据存储到节点的 metadata 中
            updateNode(node.id, {
                settings: {
                    ...node.settings,
                    timingData: response.data,
                }
            });

            // 导出节奏分析数据为 JSON
            const timingJson = JSON.stringify(response.data, null, 2);
            const blob = new Blob([timingJson], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `timing_${clipId}.json`;
            link.click();
            URL.revokeObjectURL(url);

            alert(tUi("节奏分析数据已保存并导出为 JSON 文件"));
        } catch (error: any) {
            console.error('[Get Timing] Error:', error);
            alert(tUi(error.message || '获取节奏分析失败'));
        } finally {
            setIsGettingTiming(false);
        }
    }, [clipId, model, apiConfigs, globalApiKey, node, updateNode]);

    // 统一上传流程：支持手动选文件 或 连线音频自动触发（走上传模式，显示上传进度）
    const uploadAudioFile = useCallback(async (file: File) => {
        const config = apiConfigs.find(c => c.id === model || c.id.includes('suno'));
        const apiKey = resolveModelConfigApiKey(config, globalApiKey);
        const baseUrl = (config?.url || 'https://ai.comfly.org').replace(/\/+$/, '');
        const usage = (refAudioUsage || 'extend') as 'extend' | 'cover';
        const useOfficial = isSunoOfficialCompatibleBaseUrl(baseUrl);

        if (!apiKey) {
            alert(tUi("请先配置 API Key"));
            return;
        }

        apiService.updateConfig(baseUrl, apiKey, apiConfigs);

        const localAudioUrl = URL.createObjectURL(file);
        setUploadedAudioUrl(localAudioUrl);

        // 官方翻唱：需要公网 HTTPS uploadUrl（优先全局 OSS；连线 https 在 effect 里直接写入）
        if (useOfficial && usage === 'cover') {
            const { isGlobalOssUploadEnabled, uploadFileToGlobalMaterialMusicOss } = await import(
                '../../utils/mediaHostingOss'
            );
            if (!isGlobalOssUploadEnabled()) {
                throw new Error(
                    '官方翻唱需要公网 HTTPS 音频。请开启全局 OSS 后重新上传，或连接可访问的 https 音频链接。',
                );
            }
            setUploadProgress(10);
            const publicUrl = await uploadFileToGlobalMaterialMusicOss(file);
            setUploadProgress(100);
            if (!publicUrl || !/^https:\/\//i.test(publicUrl)) {
                throw new Error('OSS 上传未返回可用的 https 地址');
            }
            const keepMode = mode === 'extend' ? 'inspiration' : mode;
            updateNode(node.id, {
                settings: {
                    ...node.settings,
                    continueAudioPublicUrl: publicUrl,
                    uploadedAudioUrl: localAudioUrl,
                    uploadedFileName: file.name,
                    refAudioUsage: 'cover',
                    mode: keepMode,
                },
            });
            if (mode === 'extend') setMode(keepMode);
            setShowExtendInput(false);
            alert(tUi("参考音频已就绪（翻唱复刻）。请填写描述/风格后点击生成。"));
            return;
        }

        const extension = file.name.split('.').pop() || 'mp3';
        const signatureResponse = await apiService.getAudioUploadSignature(extension, model);
        if (!signatureResponse.success || !signatureResponse.data) {
            throw new Error(signatureResponse.error || '获取上传签名失败');
        }

        const { id: audioId, url: uploadUrl, fields } = signatureResponse.data;

        setUploadProgress(0);
        const uploadSuccess = await apiService.uploadAudioToS3(uploadUrl, fields, file, (progress) => {
            setUploadProgress(progress);
        });
        if (!uploadSuccess) {
            throw new Error('上传文件到 S3 失败');
        }
        setUploadProgress(100);

        const finishResponse = await apiService.reportUploadFinish(audioId, file.name, model);
        if (!finishResponse.success) {
            throw new Error(finishResponse.error || '报告上传完毕失败');
        }

        // 文件已到 S3（进度 100%）；接下来轮询服务端转码/就绪。
        // 网关文档状态为 completed（不是歌曲那边的 complete）。
        const isUploadReady = (status: string) => {
            const s = String(status || '').trim().toLowerCase();
            return s === 'completed' || s === 'complete' || s === 'success' || s === 'ready' || s === 'done';
        };
        const isUploadFailed = (status: string) => {
            const s = String(status || '').trim().toLowerCase();
            return s === 'failed' || s === 'error' || s === 'fail';
        };

        let uploadStatus = 'processing';
        let attempts = 0;
        const maxAttempts = 40;
        let lastStatusError = '';

        while (!isUploadReady(uploadStatus) && attempts < maxAttempts) {
            await new Promise(resolve => setTimeout(resolve, 2500));
            const statusResponse = await apiService.getUploadStatus(audioId, model);
            if (!statusResponse.success || !statusResponse.data) {
                lastStatusError = statusResponse.error || '查询上传状态失败';
                console.warn('[Upload Audio] status poll failed:', lastStatusError);
                attempts++;
                continue;
            }
            uploadStatus = statusResponse.data.status || '';
            console.log('[Upload Audio] status:', uploadStatus, statusResponse.data);
            if (statusResponse.data.error_message) {
                throw new Error(localizeSunoUploadError(String(statusResponse.data.error_message)));
            }
            if (isUploadFailed(uploadStatus)) {
                throw new Error(
                    localizeSunoUploadError(`上传处理失败（status=${uploadStatus}）`),
                );
            }
            if (isUploadReady(uploadStatus)) {
                const initResponse = await apiService.initializeAudioClip(audioId, model);
                if (!initResponse.success || !initResponse.data) {
                    throw new Error(initResponse.error || '初始化音频文件失败');
                }
                const nextClipId = initResponse.data.clip_id;
                if (usage === 'cover') {
                    const keepMode = mode === 'extend' ? 'inspiration' : mode;
                    updateNode(node.id, {
                        settings: {
                            ...node.settings,
                            continueClipId: nextClipId,
                            uploadedAudioId: audioId,
                            uploadedAudioUrl: localAudioUrl,
                            uploadedFileName: file.name,
                            refAudioUsage: 'cover',
                            mode: keepMode,
                        },
                    });
                    if (mode === 'extend') setMode(keepMode);
                    setShowExtendInput(false);
                    alert(tUi("参考音频已就绪（翻唱复刻）。请填写描述/风格后点击生成。"));
                } else {
                    updateNode(node.id, {
                        settings: {
                            ...node.settings,
                            continueClipId: nextClipId,
                            uploadedAudioId: audioId,
                            uploadedAudioUrl: localAudioUrl,
                            uploadedFileName: file.name,
                            refAudioUsage: 'extend',
                            mode: 'extend',
                        },
                    });
                    setMode('extend');
                    setShowExtendInput(true);
                    alert(tUi("上传成功！音频已显示在节点上，请设置续写参数后点击\"续写音乐\"按钮"));
                }
                return;
            }
            attempts++;
        }

        if (!isUploadReady(uploadStatus)) {
            throw new Error(
                `上传处理超时（最后状态: ${uploadStatus || '未知'}${lastStatusError ? `，${lastStatusError}` : ''}）。文件已传到 100%，但服务端未返回 completed。`,
            );
        }
    }, [model, apiConfigs, globalApiKey, node, updateNode, refAudioUsage, mode]);

    // 音频上传续写（6个步骤）
    const handleUploadAudio = useCallback(async () => {
        fileInputRef.current?.click();
    }, []);

    const handleFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        if (!file.type.startsWith('audio/') && !file.name.match(/\.(mp3|wav|ogg|m4a|aac|flac)$/i)) {
            alert(tUi("请选择音频文件（mp3, wav, ogg, m4a, aac, flac）"));
            return;
        }

        setIsUploading(true);
        try {
            await uploadAudioFile(file);
        } catch (error: any) {
            console.error('[Upload Audio] Error:', error);
            alert(tUi(error.message || '音频上传失败'));
            setUploadedAudioUrl('');
        } finally {
            setIsUploading(false);
            setUploadProgress(0);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    }, [uploadAudioFile]);

    // 当有连线音频时自动走上传模式：拉取音频并上传，显示「上传中...」和进度条，完成后显示「已上传音频」（须在 uploadAudioFile 定义之后）
    useEffect(() => {
        if (!connectedAudioUrl) {
            lastUploadedConnectionUrlRef.current = null;
            return;
        }
        if (lastUploadedConnectionUrlRef.current === connectedAudioUrl) return;

        lastUploadedConnectionUrlRef.current = connectedAudioUrl;

        // 官方翻唱：连线已是公网 https 时可直接作为 uploadUrl，无需再走 Comfly 上传链
        const config = apiConfigs.find(c => c.id === model || c.id.includes('suno'));
        const baseUrl = (config?.url || 'https://ai.comfly.org').replace(/\/+$/, '');
        if (
            refAudioUsage === 'cover' &&
            isSunoOfficialCompatibleBaseUrl(baseUrl) &&
            /^https:\/\//i.test(connectedAudioUrl)
        ) {
            updateNode(node.id, {
                settings: {
                    ...node.settings,
                    continueAudioPublicUrl: connectedAudioUrl,
                    uploadedAudioUrl: connectedAudioUrl,
                    refAudioUsage: 'cover',
                    mode: mode === 'extend' ? 'inspiration' : mode,
                },
            });
            if (mode === 'extend') setMode('inspiration');
            setUploadedAudioUrl(connectedAudioUrl);
            return;
        }

        setIsUploading(true);

        (async () => {
            try {
                const res = await fetch(connectedAudioUrl);
                if (!res.ok) throw new Error('获取连线音频失败');
                const blob = await res.blob();
                const path = connectedAudioUrl.split('?')[0] || '';
                const ext = (path.split('.').pop() || 'mp3').toLowerCase();
                const safeExt = /^(mp3|wav|ogg|m4a|aac|flac)$/i.test(ext) ? ext : 'mp3';
                const file = new File([blob], `reference.${safeExt}`, { type: blob.type || 'audio/mpeg' });
                await uploadAudioFile(file);
            } catch (err: any) {
                console.error('[Connected audio upload]', err);
                lastUploadedConnectionUrlRef.current = null;
                alert(tUi(err?.message || '连线音频上传失败'));
            } finally {
                setIsUploading(false);
                setUploadProgress(0);
            }
        })();
    }, [connectedAudioUrl, uploadAudioFile, refAudioUsage, apiConfigs, model, node, updateNode, mode]);

    // 加载歌词
    const handleLoadLyrics = useCallback(async () => {
        if (!clipId) return;
        
        setIsLoadingLyrics(true);
        try {
            const config = apiConfigs.find(c => c.id === model || c.id.includes('suno'));
            const apiKey = resolveModelConfigApiKey(config, globalApiKey);
            const baseUrl = (config?.url || 'https://ai.comfly.org').replace(/\/+$/, '');

            apiService.updateConfig(baseUrl, apiKey, apiConfigs);

            // 使用 clipId 作为 task_id 查询
            const statusResponse = await apiService.getMusicTaskStatus(clipId, model);
            
            if (statusResponse.success && statusResponse.data?.data && Array.isArray(statusResponse.data.data) && statusResponse.data.data.length > 0) {
                const songData = statusResponse.data.data[0];
                const lyrics = songData.metadata?.prompt || '';
                
                if (lyrics) {
                    updateNode(node.id, {
                        settings: {
                            ...node.settings,
                            generatedLyrics: lyrics
                        }
                    });
                }
            }
        } catch (error) {
            console.error('[Load Lyrics] Error:', error);
        } finally {
            setIsLoadingLyrics(false);
        }
    }, [clipId, model, apiConfigs, globalApiKey, node.id, node.settings, updateNode]);

    const styleTagButtonLabel = (() => {
        const trimmed = tags.trim();
        if (styleTagMode === 'preset' && trimmed) return getStyleTagLabel(trimmed);
        if (styleTagMode === 'custom') return '自定义';
        return '请选择风格';
    })();

    const mutedText = isDark ? 'text-zinc-400' : 'text-zinc-500';
    const dropdownBtn = isDark
        ? 'node-dropdown-button bg-transparent hover:bg-white/5 text-white border-white/30'
        : 'node-dropdown-button bg-transparent hover:bg-black/5 text-gray-900 border-gray-300';
    const composerPromptExpanded = musicPromptExpanded;
    const composerScrollValue = lyricMode === 'instrumental' ? instrumentalDescription : prompt;
    const composerCharLimit = isRunwareMusic
        ? getRunwareAudioTextLimit(model, lyricMode === 'custom')
        : isMinimaxMusicFal
        ? (lyricMode === 'custom' ? MINIMAX_MUSIC_FAL_MAX_LYRICS : MINIMAX_MUSIC_FAL_MAX_PROMPT)
        : isJimengCliMusic ? getJimengCliAudioModel(model)!.maxChars
        : isElevenlabsMusicFal || isGeminiMusic ? 0 : getSunoPromptLimit(model, lyricMode !== 'auto');
    const composerCharCount = lyricMode === 'custom'
        ? (lyrics.trim() || generatedLyrics.trim() || prompt).length
        : composerScrollValue.length;

    const {
        scrollContainerRef: composerScrollContainerRef,
        wrapperClass: promptWrapperClass,
        wrapperStyle: promptWrapperStyle,
        onShellTransitionEnd: onComposerShellTransitionEnd,
        armHeightTransition: armComposerHeightTransition,
        showExpandControl: showComposerExpandControl,
        textareaScrollClass: composerTextareaScrollClass,
        isOverflowing: isComposerOverflowing,
        measureExpandedMaxHeight: measureComposerExpandedMaxHeight,
    } = usePromptScrollContainer({
        textareaRef: composerTextareaRef,
        value: composerScrollValue,
        expanded: composerPromptExpanded,
        collapsedHeightPx: MUSIC_COMPOSER_COLLAPSED_PX,
        expandedMinPx: 200,
        remeasureKey: `${Math.round(promptCanvasView.x)}:${Math.round(promptCanvasView.y)}:${promptCanvasView.zoom}:${musicComposerZoomCompScale}:${lyricMode}-${composerScrollValue.length}-${isComposerOpen}-${isGenerating}`,
    });

    const composerTextareaClass = `relative block w-full min-w-0 min-h-full resize-none bg-transparent p-2 text-sm leading-6 outline-none whitespace-pre-wrap break-words ${composerTextareaScrollClass} ${
        isDark ? 'text-zinc-100 placeholder-zinc-500' : 'text-zinc-900 placeholder-zinc-400'
    }`;

    const musicExpandButton = showComposerExpandControl ? (
        <PromptExpandButton
            expanded={composerPromptExpanded}
            isDark={isDark}
            onToggle={() => {
                const next = !musicPromptExpanded;
                armComposerHeightTransition();
                patchSettings({ musicPromptExpanded: next });
                if (next) {
                    window.requestAnimationFrame(() => {
                        window.requestAnimationFrame(measureComposerExpandedMaxHeight);
                    });
                }
            }}
        />
    ) : null;

    const bindPromptComposerRef = useCallback((el: HTMLTextAreaElement | null) => {
        (promptRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
        composerTextareaRef.current = el;
    }, []);

    const bindLyricsComposerRef = useCallback((el: HTMLTextAreaElement | null) => {
        (lyricsRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
    }, []);

    const bindInstrumentalComposerRef = useCallback((el: HTMLTextAreaElement | null) => {
        composerTextareaRef.current = el;
    }, []);

    const promptPlaceholder = lyricMode === 'instrumental'
        ? '描述你想要的纯音乐，例如：轻快的夏日城市流行乐'
        : lyricMode === 'custom'
            ? (isMinimaxMusicFal
                ? '描述曲风、情绪与场景（必填）'
                : '描述曲风、情绪与场景（可选；未填歌词时将作为歌词发送）')
            : '描述你想要的音乐';

    const renderComposerTextarea = () => {
        if (lyricMode === 'instrumental') {
            return (
                <textarea
                    ref={bindInstrumentalComposerRef}
                    data-prompt-editor-area="true"
                    value={instrumentalDescription}
                    onChange={(e) => {
                        const v = e.target.value;
                        setInstrumentalDescription(v);
                        updateNode(node.id, { settings: { ...node.settings, instrumentalDescription: v } });
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                    placeholder={tUi(promptPlaceholder)}
                    className={composerTextareaClass}
                />
            );
        }
        return (
            <textarea
                ref={bindPromptComposerRef}
                data-node-type="gen-music"
                data-node-id={node.id}
                data-prompt-editor-area="true"
                value={prompt}
                onChange={(e) => {
                    const newValue = e.target.value;
                    setPrompt(newValue);
                    isInternalUpdateRef.current.prompt = true;
                    if (updateTimeoutRefs.current.prompt) clearTimeout(updateTimeoutRefs.current.prompt);
                    updateTimeoutRefs.current.prompt = setTimeout(() => {
                        updateNode(node.id, { prompt: newValue });
                    }, 50);
                }}
                onBlur={(e) => {
                    const currentValue = e.target.value;
                    if (updateTimeoutRefs.current.prompt) clearTimeout(updateTimeoutRefs.current.prompt);
                    updateNode(node.id, { prompt: currentValue });
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                placeholder={tUi(promptPlaceholder)}
                className={composerTextareaClass}
            />
        );
    };

    const lyricsTextareaClass = `relative block w-full min-h-[120px] max-h-[220px] resize-none bg-transparent px-2 py-1.5 text-sm leading-6 outline-none whitespace-pre-wrap break-words overflow-y-auto rh-scroll-minimal ${
        isDark ? 'text-zinc-100 placeholder-zinc-500' : 'text-zinc-900 placeholder-zinc-400'
    }`;

    const refAudioLabel = connectedAudioUrl
        ? '已连接'
        : (uploadedFileName || node.settings?.uploadedFileName || node.settings?.continueClipId || '参考音频');
    const hasReferenceAudio = Boolean(displayUploadedAudioUrl) || isUploading || Boolean(node.settings?.continueClipId || node.settings?.continueAudioPublicUrl);

    return (
        <div ref={rootRef} className="relative h-full w-full overflow-visible pointer-events-none bg-transparent text-zinc-100">
            <input ref={fileInputRef} type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac" onChange={handleFileSelect} className="hidden" />

            {audioUrl && isStripSelected && !showGeneratingUi ? (
                <div
                    className="pointer-events-auto absolute left-1/2 z-[120] -translate-x-1/2"
                    data-gen-music-audio-toolbar-wrap
                    style={{ top: `-${INPUT_IMAGE_AUDIO_TOOLBAR_TOP_OFFSET_PX}px` }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <InputImageAudioToolbar
                        isDark={isDark}
                        node={node}
                        audioUrl={audioUrl}
                        playbackRate={audioPlaybackRate}
                        onPlaybackRateChange={(rate) => patchSettings({ musicAudioPlaybackRate: rate })}
                        onCropClick={() => patchSettings({ musicAudioCropMode: true })}
                        onFormatConverted={handleAudioFormatConverted}
                        onDownload={() => { void handleAudioDownload(); }}
                    />
                </div>
            ) : null}

            <div
                ref={shellAnchorRef}
                data-aux-gen-preview
                className={`pointer-events-auto relative flex h-full min-h-0 flex-col overflow-hidden rounded-2xl ${audioUrl ? 'p-0' : 'p-3'}`}
                onMouseDown={audioUrl ? handleShellClickMouseDown : undefined}
            >
                {/* 生成动画铺满节点壳，避免 p-3 露出底色形成「假边框」 */}
                {showGeneratingUi ? (
                    <div
                        data-aux-gen-progress-layer
                        className="absolute inset-0 z-30 overflow-hidden pointer-events-auto rounded-2xl"
                        onDoubleClick={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            openComposer();
                        }}
                    >
                        <GenerationNodeOverlay
                            seed={node.id}
                            isDark={isDark}
                            label={mode === 'extend' ? tUi("续写中…") : tUi("生成中…")}
                        />
                    </div>
                ) : null}
                <div className="relative flex flex-1 min-h-0 w-full flex-col">
                    <div
                        className={`relative flex flex-1 min-h-0 w-full flex-col ${
                            showGeneratingUi || !audioUrl
                                ? 'items-center justify-center'
                                : 'items-stretch'
                        } ${!audioUrl && !showGeneratingUi ? 'pointer-events-none select-none' : ''}`}
                    >
                        {showGeneratingUi ? null : node.errorMsg && !audioUrl ? (
                            <div className="px-3 text-center pointer-events-auto">
                                <div className="mb-1 text-xs font-medium text-red-400">{tUi("生成失败")}</div>
                                <div className="text-[11px] leading-relaxed text-red-400/90 line-clamp-6 break-words">{node.errorMsg}</div>
                            </div>
                        ) : audioUrl ? (
                            <div className="flex h-full w-full min-h-0 items-stretch">
                                {musicAudioCropMode ? (
                                    <InputImageAudioCropPanel
                                        audioUrl={audioUrl}
                                        isDark={isDark}
                                        onCancel={() => patchSettings({ musicAudioCropMode: false })}
                                        onConfirm={handleAudioCropConfirm}
                                    />
                                ) : (
                                    <AudioStripPlayer
                                        playbackId={node.id}
                                        audioUrl={effectivePlaybackUrl}
                                        waveformSourceUrl={remoteWaveformUrl || undefined}
                                        isDark={isDark}
                                        className="h-full w-full min-h-[72px]"
                                        playbackRate={audioPlaybackRate}
                                        initialDuration={musicDuration}
                                        onDurationResolved={(d) => {
                                            if (!musicDuration || musicDuration <= 0) {
                                                patchSettings({ duration: d });
                                                return;
                                            }
                                            if (Math.abs(d - musicDuration) < 0.5) return;
                                            if (
                                                d + 0.5 < musicDuration &&
                                                isSunoStreamingAudioUrl(effectivePlaybackUrl)
                                            ) {
                                                return;
                                            }
                                            patchSettings({ duration: d });
                                        }}
                                        cornerLabel={musicTitle.trim() || undefined}
                                        formatLabel={getInputImageAudioFormatLabel(
                                            effectivePlaybackUrl,
                                            undefined,
                                            node.settings?.musicAudioFormat as string | undefined,
                                        )}
                                    />
                                )}
                            </div>
                        ) : (
                            <div className="flex items-end gap-0.5 h-6 opacity-30 pointer-events-none">
                                {[4, 7, 5, 9, 6, 8, 4, 7, 5].map((h, i) => (
                                    <div key={i} className={`w-0.5 rounded-full ${isDark ? 'bg-white/50' : 'bg-zinc-500'}`} style={{ height: `${h * 3}px` }} />
                                ))}
                            </div>
                        )}
                    </div>
                    {!showGeneratingUi && !musicAudioCropMode ? (
                        <div
                            data-gen-music-preview-overlay
                            className={`absolute inset-0 z-10 ${
                                audioUrl
                                    ? 'pointer-events-none'
                                    : 'pointer-events-auto cursor-grab active:cursor-grabbing'
                            }`}
                            onMouseDown={audioUrl ? undefined : handleShellClickMouseDown}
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
                    ref={musicPromptPanelHostRef}
                    data-gen-prompt-panel-host
                    data-gen-prompt-panel="true"
                    data-floating-placement={musicPromptBoundary.offset.placement}
                    data-gen-music-external-composer
                    className={`${GEN_FLOATING_PROMPT_PANEL_HOST_CLASS}${compactRefCanvasPickTargetId && !isCanvasReferencePickActive ? ' hidden' : ''}`}
                    style={{ ...GEN_FLOATING_PROMPT_PANEL_HOST_STYLE, ...musicPromptBoundary.style }}
                    onMouseDown={(e) => {
                        selectMusicNodeOnInteraction();
                        e.stopPropagation();
                    }}
                    onWheel={handleComposerHostWheel}
                >
                <div
                    data-qiaodoumayi-aux-composer="music"
                    data-gen-prompt-panel="true"
                    ref={musicComposerZoomCompRef}
                    className={`qiaodoumayi-aux-gen-composer gen-prompt-panel-enter ${GEN_FLOATING_PROMPT_PANEL_CARD_CLASS} overflow-hidden ${
                        isDark ? `${GEN_FLOATING_PROMPT_CARD_SURFACE_DARK} text-zinc-100` : `${GEN_FLOATING_PROMPT_CARD_SURFACE_LIGHT} text-zinc-900`
                    }`}
                    style={musicComposerZoomCompInnerStyle}
                >
                        {!composerBodyReady ? (
                        <div
                            className="w-full"
                            style={{ minHeight: MUSIC_COMPOSER_COLLAPSED_PX }}
                            aria-hidden
                        />
                    ) : (
                    <>
                    {hideSunoMusicExtras ? null : (
                    <div className="mb-2 flex min-h-9 items-center gap-1.5">
                        <CanvasReferencePickerButton
                            isDark={isDark}
                            active={isCanvasReferencePickActive}
                            title={tUi("从画布选择参考音频节点")}
                            onClick={handleStartCanvasReferencePick}
                        />
                        <button
                            type="button"
                            title={tUi("上传参考音频")}
                            disabled={isUploading}
                            onClick={(e) => { e.stopPropagation(); handleUploadAudio(); }}
                            onMouseDown={(e) => e.stopPropagation()}
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${dropdownBtn} ${isUploading ? 'opacity-50' : ''}`}
                        >
                            {isUploading ? <Loader2 size={14} className="animate-spin" /> : <FileMusic size={14} />}
                        </button>
                        {hasReferenceAudio ? (
                            <div className={`flex min-w-0 flex-1 items-center gap-1 rounded-md border px-2 py-1 ${
                                isDark ? 'border-white/15 bg-white/[0.04]' : 'border-zinc-200 bg-zinc-50'
                            }`}>
                                <span className={`min-w-0 truncate text-[11px] ${isDark ? 'text-zinc-200' : 'text-zinc-700'}`}>
                                    {isUploading
                                        ? (uploadProgress >= 100 ? tUi("处理中…") : tUi("上传中 {0}%", uploadProgress))
                                        : String(refAudioLabel)}
                                </span>
                                {!connectedAudioUrl && !isUploading ? (
                                    <button
                                        type="button"
                                        title={tUi("移除参考音频")}
                                        onClick={(e) => { e.stopPropagation(); clearReferenceAudio(); }}
                                        onMouseDown={(e) => e.stopPropagation()}
                                        className={`ml-auto shrink-0 rounded p-0.5 ${mutedText} hover:opacity-80`}
                                    >
                                        <X size={12} />
                                    </button>
                                ) : null}
                            </div>
                        ) : (
                            <span className={`min-w-0 flex-1 truncate text-[11px] ${mutedText}`}>{tUi("参考音频（可选）")}</span>
                        )}
                        {hasReferenceAudio ? (
                            <div className={`flex shrink-0 overflow-hidden rounded-md border ${isDark ? 'border-white/15' : 'border-zinc-200'}`}>
                                {([
                                    { id: 'extend' as const, label: '续写' },
                                    { id: 'cover' as const, label: '翻唱' },
                                ]).map((opt) => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setRefAudioUsage(opt.id);
                                            patchSettings({ refAudioUsage: opt.id });
                                        }}
                                        onMouseDown={(e) => e.stopPropagation()}
                                        className={`px-2 py-1 text-[10px] ${
                                            refAudioUsage === opt.id
                                                ? isDark ? 'bg-white/15 text-white' : 'bg-zinc-200 text-zinc-900'
                                                : mutedText
                                        }`}
                                    >
                                        {tUi(opt.label)}
                                    </button>
                                ))}
                            </div>
                        ) : null}
                        {musicExpandButton ? (
                            <div className="ml-auto shrink-0 self-center">{musicExpandButton}</div>
                        ) : null}
                    </div>
                    )}
                        <div className={`qiaodoumayi-aux-prompt-group ${GEN_FLOATING_PROMPT_PROMPT_GROUP_CLASS}`}>
                            <div className={`qiaodoumayi-aux-prompt-inner ${GEN_FLOATING_PROMPT_PROMPT_INNER_CLASS}`}>
                                <PromptComposerScrollShell
                                    wrapperClass={promptWrapperClass}
                                    wrapperStyle={promptWrapperStyle}
                                    onTransitionEnd={onComposerShellTransitionEnd}
                                    scrollContainerRef={composerScrollContainerRef}
                                    showExpandButton={false}
                                    isOverflowing={isComposerOverflowing}
                                    expandButton={musicExpandButton}
                                >
                                    {renderComposerTextarea()}
                                </PromptComposerScrollShell>
                            </div>
                        </div>
                        <div
                            className={`grid transition-[grid-template-rows] duration-300 ${
                                lyricMode === 'custom' ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                            }`}
                        >
                            <div className="min-h-0 overflow-hidden">
                                <div className={`mx-1 mt-1 border-t pt-2 ${isDark ? 'border-[#323232]' : 'border-zinc-200'}`}>
                                    <div className="mb-1 px-1">
                                        <span className={`text-[11px] font-medium ${mutedText}`}>{tUi("歌词")}</span>
                                    </div>
                                    <textarea
                                        ref={bindLyricsComposerRef}
                                        data-node-type="gen-music-lyrics"
                                        data-node-id={node.id}
                                        data-prompt-editor-area="true"
                                        value={lyrics}
                                        onChange={(e) => {
                                            const newValue = e.target.value;
                                            setLyrics(newValue);
                                            isInternalUpdateRef.current.lyrics = true;
                                            if (updateTimeoutRefs.current.lyrics) clearTimeout(updateTimeoutRefs.current.lyrics);
                                            updateTimeoutRefs.current.lyrics = setTimeout(() => saveSettings(), 50);
                                        }}
                                        onBlur={() => {
                                            if (updateTimeoutRefs.current.lyrics) clearTimeout(updateTimeoutRefs.current.lyrics);
                                            saveSettings();
                                        }}
                                        onMouseDown={(e) => e.stopPropagation()}
                                        onPointerDown={(e) => e.stopPropagation()}
                                        placeholder={tUi("输入歌词内容...")}
                                        className={lyricsTextareaClass}
                                        style={{ minHeight: MUSIC_LYRICS_FIELD_PX }}
                                    />
                                </div>
                            </div>
                        </div>

                    {mode === 'extend' && (
                        <div className={`mt-2 rounded border px-2 py-1 text-[10px] ${isDark ? 'border-white/30 text-zinc-300' : 'border-gray-300 text-zinc-600'}`}>
                            {tUi("正在基于上个片段扩展…")}</div>
                    )}

                    <div data-node-header-toolbar className="qiaodoumayi-aux-gen-toolbar mt-2 flex h-14 min-w-0 items-center justify-between gap-2">
                        <div className="qiaodoumayi-aux-gen-params flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-visible overscroll-contain rh-scroll-minimal [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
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

                        <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />

                        {isCustomMusic && <input type="number" min={1} max={3600} step={1} placeholder="秒数" aria-label="音乐时长（秒）"
                            className="w-16 rounded border border-current/25 bg-transparent px-1 py-1 text-xs"
                            value={String(node.settings?.workbenchDuration||'')} onChange={e=>patchSettings({workbenchDuration:e.target.value})}
                            onPointerDown={e=>e.stopPropagation()} />}
                        {isGeminiMusic ? geminiMusicControls.map(({ key, label, options }) => (
                            <NodeParamDropdown key={key} scopeId={node.id} dropdownType={key} ariaLabel={label} buttonTitle={label}
                                isDark={isDark} disabled={showGeneratingUi} activeDropdown={activeDropdown} setActiveDropdown={setActiveDropdown}
                                value={String(node.settings?.[key] || options[0][0])} menuPlacement="auto" maxMenuHeight={320}
                                options={options.map(([value]) => ({ value, label: value === '自定义' ? `${label} · 自定义` : value }))}
                                onSelect={value => patchSettings({ [key]: value })} />
                        )) : <AudioLyricModeSelect
                            nodeId={node.id}
                            lyricMode={lyricMode}
                            isDark={isDark}
                            disabled={showGeneratingUi}
                            dropdownBtnClass={dropdownBtn}
                            activeDropdown={activeDropdown}
                            setActiveDropdown={setActiveDropdown}
                            onChange={applyLyricMode}
                            modes={isElevenlabsMusicFal || isJimengCliMusic ? (['auto', 'instrumental'] as const) : undefined}
                        />}

                        {!hideSunoMusicExtras && lyricMode !== 'auto' ? (
                            <>
                                <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                                <div className="relative max-w-[5.5rem] min-w-[4rem] shrink-0" data-model-select-area>
                                    <button ref={styleBtnRef} type="button"
                                        onClick={(e) => { e.stopPropagation(); setActiveDropdown(isStyleOpen ? null : { nodeId: node.id, type: 'music-style' }); }}
                                        onMouseDown={(e) => e.stopPropagation()}
                                        className={`${dropdownBtn} flex h-8 w-full items-center gap-1 rounded border px-1.5 text-[10px]`}>
                                        <span className="truncate">{styleTagButtonLabel}</span>
                                    </button>
                                    <MusicPortalMenu open={isStyleOpen} anchorRef={styleBtnRef} isDark={isDark} menuWidth={220} maxHeight={320} scrollKey={tags || styleTagMode}>
                                        <button type="button" onClick={(e) => { e.stopPropagation(); setStyleTagMode('none'); setTags(''); saveSettings(); setActiveDropdown(null); }}
                                            className={musicModelItemClass(isDark, styleTagMode === 'none')}>
                                            <span className="text-xs">{tUi("请选择风格")}</span>
                                        </button>
                                        {STYLE_TAG_OPTIONS.map((opt) => (
                                            <button key={opt.value} type="button"
                                                onClick={(e) => { e.stopPropagation(); setStyleTagMode('preset'); setTags(opt.value); saveSettings(); setActiveDropdown(null); }}
                                                className={musicModelItemClass(isDark, styleTagMode === 'preset' && tags === opt.value)}>
                                                <span className="text-xs">{tUi(opt.label)}</span>
                                            </button>
                                        ))}
                                        <button type="button" onClick={(e) => {
                                            e.stopPropagation(); setStyleTagMode('custom'); setActiveDropdown(null);
                                            requestAnimationFrame(() => customStyleInputRef.current?.focus());
                                        }} className={musicModelItemClass(isDark, styleTagMode === 'custom')}>
                                            <span className="text-xs">{tUi("自定义")}</span>
                                        </button>
                                    </MusicPortalMenu>
                                </div>
                            </>
                        ) : null}

                        {showDurationSelect ? (
                            <>
                                <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />
                                <AudioDurationSelect
                                    nodeId={node.id}
                                    valueSec={musicLengthSec}
                                    isDark={isDark}
                                    disabled={showGeneratingUi}
                                    dropdownBtnClass={dropdownBtn}
                                    activeDropdown={activeDropdown}
                                    setActiveDropdown={setActiveDropdown}
                                    onChange={(sec) => patchSettings({ musicLengthSec: sec })}
                                    minSec={isElevenlabsMusicFal ? ELEVENLABS_MUSIC_FAL_LENGTH_MIN_SEC : isJimengCliMusic ? JIMENG_CLI_MUSIC_MIN_SEC : 1}
                                    maxSec={isElevenlabsMusicFal ? ELEVENLABS_MUSIC_FAL_LENGTH_MAX_SEC : isJimengCliMusic ? JIMENG_CLI_MUSIC_MAX_SEC : undefined}
                                />
                            </>
                        ) : null}

                        {hideSunoMusicExtras ? null : (
                            <>
                        <div className={`h-4 w-px shrink-0 ${isDark ? 'bg-white/15' : 'bg-zinc-300'}`} />

                        <button
                            ref={settingsBtnRef}
                            type="button"
                            title={tUi("高级设置")}
                            onClick={(e) => {
                                e.stopPropagation();
                                patchSettings({ musicAdvancedOpen: !musicAdvancedOpen });
                            }}
                            onMouseDown={(e) => e.stopPropagation()}
                            className={`${dropdownBtn} h-8 w-8 shrink-0 rounded border p-0 ${
                                musicAdvancedOpen ? (isDark ? 'bg-white/10' : 'bg-zinc-100') : ''
                            }`}
                        >
                            <SlidersHorizontal size={14} className="mx-auto" />
                        </button>
                            </>
                        )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                            {composerCharLimit > 0 && composerCharCount >= composerCharLimit * 0.9 ? (
                                <span className={`whitespace-nowrap text-xs ${
                                    composerCharCount > composerCharLimit
                                        ? 'font-semibold text-red-400'
                                        : mutedText
                                }`}>
                                    {composerCharCount}/{composerCharLimit}
                                </span>
                            ) : null}
                            <button type="button" disabled={!canSubmit}
                                onClick={(e) => { e.stopPropagation(); handleGenerate(); }}
                                onMouseDown={(e) => e.stopPropagation()}
                                className={`qiaodoumayi-aux-submit ml-0.5 shrink-0 rounded-md border p-1.5 transition-all active:scale-95 ${
                                    !canSubmit
                                        ? isDark ? 'cursor-not-allowed border-white/15 text-white/40' : 'cursor-not-allowed border-zinc-200 text-zinc-400'
                                        : isDark ? 'border-white/30 text-white hover:bg-white/5' : 'border-gray-300 text-gray-900 hover:bg-black/5'
                                }`}
                                title={
                                    submitBlockedReason
                                        || (hideSunoMusicExtras
                                            ? tUi("运行")
                                            : (mode === 'extend' ? tUi("续写音乐") : !tags.trim() && lyricMode !== 'auto'
                                            ? tUi("运行（请先选择风格）")
                                            : tUi("运行")))
                                }>
                                {showGeneratingUi ? <Loader2 size={12} className="animate-spin" /> : <ArrowUp size={16} strokeWidth={2.4} />}
                            </button>
                        </div>
                    </div>

                    {hideSunoMusicExtras ? null : (
                    <div className={`overflow-hidden transition-[max-height] duration-300 ${
                        musicAdvancedOpen ? 'max-h-96' : 'max-h-0'
                    }`}>
                        <div className={`space-y-3 p-4 text-xs ${isDark ? 'bg-white/5' : 'bg-zinc-50'}`}>
                            <label className="block">
                                <span className={`${mutedText} mb-1 block`}>
                                    {tUi("标题")}{lyricMode !== 'auto' ? tUi("（必填，未填将自动补全）") : tUi("（可选）")}
                                </span>
                                <input type="text" value={title} onChange={(e) => { setTitle(e.target.value); saveSettings(); }} placeholder={tUi("音乐标题")}
                                    className={`w-full rounded border px-2 py-1.5 text-xs outline-none ${isDark ? 'border-white/30 bg-transparent text-white' : 'border-gray-300 text-gray-900'}`}
                                    onMouseDown={(e) => e.stopPropagation()} />
                            </label>
                            {styleTagMode === 'custom' && (
                                <label className="block">
                                    <span className={`${mutedText} mb-1 block`}>{tUi("自定义风格")}</span>
                                    <input ref={customStyleInputRef} type="text" value={tags}
                                        onChange={(e) => { setTags(e.target.value); saveSettings(); }}
                                        placeholder={tUi("例如：pop, electronic, rock")}
                                        className={`w-full rounded border px-2 py-1.5 text-xs outline-none ${isDark ? 'border-white/30 bg-transparent text-white' : 'border-gray-300 text-gray-900'}`}
                                        onMouseDown={(e) => e.stopPropagation()} />
                                </label>
                            )}
                        </div>
                    </div>
                    )}
                    </>
                    )}
                </div>
                </div>
            ) : null}
        </div>
    );
};
