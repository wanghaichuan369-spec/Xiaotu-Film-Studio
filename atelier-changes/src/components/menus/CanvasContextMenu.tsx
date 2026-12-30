import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
    ChevronRight,
    Video,
    Upload,
    Text,
    Scissors,
    LayoutGrid,
    Palette,
    Film,
    AudioLines,
    Bot,
    GitCompare,
    Grid3X3,
    Eye,
    Save,
    Cloud,
    Workflow,
    Clapperboard,
    Sparkles,
    Maximize,
    Table,
    Pencil,
    Globe,
    Settings2,
    Orbit,
    FileText,
    Shirt,
    Sun,
    Box,
    Boxes,
} from 'lucide-react';
import type { ContextMenuState } from '../../types';
import type { CanvasNode } from '../../types';
import { MIN_COMPACT_NODE_COUNT, normalizeCommonNodeTypes } from '../../utils/nodeCustomization';
import { TOOLBAR_OVERFLOW_NODE_TYPES } from '../../utils/toolbarOverflowOrder';
import { canvasPointerEventToWorld } from '../../utils/canvasRenderScale';
import { resolveCanvasCreateWorldPosition } from '../../utils/canvasCreatePosition';
import {
    COMMAND_MENU_GUTTER,
    clampCommandMenuToViewport,
    type CommandMenuPlacement,
} from '../../utils/commandMenuPlacement';
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


const COMMAND_MENU_WIDTH = 232;
const RIGHT_CLICK_PRIMARY = ['text-node', 'gen-image', 'gen-video', 'gen-music', 'input-image'];
const RIGHT_CLICK_EXTRAS = new Set(['script-parse','storyboard-menu','video-timeline','video-input','video-analyze','shot-breakdown','table-editor-node','doodle-canvas','preview','image-tile']);
const RIGHT_CLICK_LABELS: Record<string,string> = {
    'text-node': '新建文字节点', 'gen-image': '新建图片节点', 'gen-video': '新建视频节点',
    'gen-music': '新建音频节点', 'input-image': '上传素材', 'custom-agent': '新建 Agent 节点',
    'gen-3d': '新建 3D 节点',
};

interface CanvasContextMenuProps {
    contextMenu: ContextMenuState;
    setContextMenu: React.Dispatch<React.SetStateAction<ContextMenuState>>;
    isDark: boolean;
    view: { x: number; y: number; zoom: number };
    addNode: (type: string, x?: number, y?: number, sourceNodeId?: string, targetNodeId?: string, sourceNodeIds?: string[]) => string;
    nodes?: CanvasNode[];
    compactMenuTypeOrder: string[];
    onOpenNodeCustomization?: () => void;
    onOpenDirector3D?: () => void;
    /** 拉线菜单关闭或选中后，清除预览连线状态 */
    onDismissConnectionWire?: () => void;
}

const excludeToolbarOverflowNodes = (types: Set<string>): Set<string> => {
    const out = new Set(types);
    for (const type of TOOLBAR_OVERFLOW_NODE_TYPES) out.delete(type);
    return out;
};

const IMAGE_INPUT_IMAGE_ONLY_TYPES = new Set([
    'text-node', 'gen-image', 'gen-video', 'gen-3d', 'world-3d',
    'motion-control', 'custom-agent', 'image-compare', 'image-tile', 'inpaint-menu', 'jimeng-super-resolution',
    'preview', 'global-perspective', 'local-save', 'gen-music',
]);
/** 图片类素材拉线 / 绘画节点出线：不含「+」更多工具里已有的节点；单独露出「无缝拼回」 */
const IMAGE_GEN_DRAG_OUTPUT_TYPES = excludeToolbarOverflowNodes((() => {
    const s = new Set(IMAGE_INPUT_IMAGE_ONLY_TYPES);
    s.delete('inpaint-menu');
    s.add('inpaint-stitch');
    return s;
})());
IMAGE_GEN_DRAG_OUTPUT_TYPES.add('image-wash');
IMAGE_GEN_DRAG_OUTPUT_TYPES.add('image-upscale');
const IMAGE_INPUT_VIDEO_ONLY_TYPES = (() => {
    const types = excludeToolbarOverflowNodes(new Set(['text-node', 'gen-video', 'video-input', 'video-analyze', 'custom-agent', 'motion-control', 'local-save']));
    types.add('shot-breakdown');
    return types;
})();
const IMAGE_INPUT_AUDIO_ONLY_TYPES = new Set(['gen-music', 'local-save']);
const TEXT_NODE_OUTPUT_TYPES = new Set(['text-node', 'table-editor-node', 'script-parse', 'gen-image', 'gen-video', 'gen-3d', 'world-3d', 'motion-control', 'custom-agent', 'gen-music']);
const VIDEO_NODE_OUTPUT_TYPES = new Set(['video-analyze', 'shot-breakdown']);
const VIDEO_ANALYZE_OUTPUT_TYPES = new Set<string>([]);
const SHOT_BREAKDOWN_OUTPUT_TYPES = new Set(['text-node', 'gen-image', 'gen-video', 'gen-music']);
const SCRIPT_PARSE_OUTPUT_TYPES = new Set(['text-node', 'gen-image', 'gen-video']);
const STORYBOARD_NODE_OUTPUT_TYPES = new Set(['gen-image', 'gen-video', 'motion-control']);
const STORYBOARD_CHART_NODE_OUTPUT_TYPES = new Set(['preview']);
const GEN_IMAGE_OUTPUT_TYPES = IMAGE_GEN_DRAG_OUTPUT_TYPES;
const GEN_3D_OUTPUT_TYPES = new Set<string>();
const GEN_3D_REVERSE_INPUT_TYPES = excludeToolbarOverflowNodes(
    new Set(['input-image', 'text-node', 'gen-image', 'preview']),
);
const GEN_VIDEO_OUTPUT_TYPES = (() => {
    const types = excludeToolbarOverflowNodes(new Set(['text-node', 'gen-video', 'video-input', 'video-analyze', 'custom-agent', 'motion-control', 'local-save']));
    types.add('shot-breakdown');
    return types;
})();
/** 绘画节点左侧「+」松手创建：可作上游参考/提示的节点 */
const GEN_IMAGE_REVERSE_INPUT_TYPES = excludeToolbarOverflowNodes(
    new Set([
        'input-image',
        'text-node',
        'gen-image',
        'gen-video',
        'custom-agent',
        'preview',
        'video-input',
        'motion-control',
    ]),
);
/** 视频节点左侧「+」松手创建：可作上游参考/提示的节点 */
const GEN_VIDEO_REVERSE_INPUT_TYPES = excludeToolbarOverflowNodes(
    new Set([
        'input-image',
        'text-node',
        'gen-image',
        'gen-video',
        'custom-agent',
        'preview',
        'video-input',
        'video-analyze',
        'motion-control',
    ]),
);
/** 上传节点左侧「+」松手创建：可作上游的节点（与绘画入线集接近） */
const INPUT_IMAGE_REVERSE_INPUT_TYPES = excludeToolbarOverflowNodes(
    new Set([
        'input-image',
        'text-node',
        'gen-image',
        'gen-video',
        'custom-agent',
        'preview',
        'video-input',
    ]),
);
const MOTION_CONTROL_OUTPUT_TYPES = new Set(['preview']);
/** Agent 拉线菜单顺序：文本 / 绘画 / 视频 / Agent；不走自定义常用与显示更多 */
const CUSTOM_AGENT_OUTPUT_TYPE_ORDER = [
    'text-node',
    'table-editor-node',
    'gen-image',
    'gen-video',
    'custom-agent',
] as const;
const RH_APP_OR_COMFY_OUTPUT_TYPES = new Set(['preview', 'inpaint-stitch', 'global-perspective']);
const JIMENG_SUPER_RESOLUTION_OUTPUT_TYPES = new Set(['preview', 'global-perspective']);
const INPAINT_CROP_OUTPUT_TYPES = new Set(['gen-image']);
const INPAINT_STITCH_OUTPUT_TYPES = new Set(['preview', 'global-perspective', 'local-save']);
const GEN_AUDIO_OUTPUT_TYPES = new Set(['preview', 'local-save', 'gen-music']);
const PREVIEW_OUTPUT_TYPES = new Set(['gen-image', 'gen-video', 'gen-3d', 'world-3d', 'motion-control', 'virtual-try-on', 'video-relight', 'inpaint-stitch', 'global-perspective', 'local-save']);

const NODE_TYPES = [
    { type: 'input-image', label: '上传', description: '支持图片、视频和音频', icon: Upload },
    { type: 'text-node', label: '文本', description: '编写脚本、文案与提示词', icon: Text },
    { type: 'video-timeline', label: '剪辑时间线', description: '剪切、修整并预览视频片段', icon: Film, hideInCreateMenu: true },
    { type: 'video-input', label: '视频抽帧', description: '从视频中提取关键帧', icon: Video, hideInCreateMenu: true },
    { type: 'video-analyze', label: '视频拆解', description: '分析视频镜头与画面内容', icon: Scissors, hideInCreateMenu: true },
    { type: 'shot-breakdown', label: '逐帧拉片', description: '拆解视频的风格、运镜与音频', icon: Clapperboard, hideInCreateMenu: true },
    { type: 'script-parse', label: '脚本解析', description: '把剧本拆成镜头、资产与双轨提示词', icon: FileText, hideInCreateMenu: true },
    { type: 'storyboard-menu', label: '分镜表', description: '组织镜头并批量生成内容', icon: LayoutGrid, isSubmenu: true, hideInCreateMenu: true },
    { type: 'table-editor-node', label: '表格编辑', description: '用表格整理结构化内容', icon: Table, hideInCreateMenu: true },
    { type: 'doodle-canvas', label: '涂鸦画板', description: '绘制草图与局部标注', icon: Pencil, hideInCreateMenu: true },
    { type: 'director-3d', label: '3D导演台', description: '设计机位、镜头与空间关系', icon: Orbit, hideInCreateMenu: true },
    { type: 'gen-image', label: '绘画', description: '使用模型生成或编辑图片', icon: Palette },
    { type: 'gen-video', label: '视频', description: '使用模型生成动态画面', icon: Video },
    { type: 'gen-3d', label: '3D', description: '生成 3D 物体或世界，并全屏预览', icon: Box },
    { type: 'world-3d', label: '3D世界', description: '实时漫游 Fal 世界，支持移动和镜头', icon: Boxes },
    { type: 'gen-music', label: '音频', description: '生成语音、音乐与音效', icon: AudioLines },
    { type: 'gen-speech', label: '音频', description: '生成语音、音乐与音效', icon: AudioLines, hideInCreateMenu: true },
    { type: 'custom-agent', label: 'Agent', description: '串联工具自动执行创作任务', icon: Bot },
    { type: 'comfy-ui', label: 'Comfy UI', description: '连接并运行 Comfy 工作流', icon: Workflow, isSubmenu: true, hideInCreateMenu: true },
    { type: 'image-compare', label: '对比', description: '用分割滑杆对照两张图片的差异', icon: GitCompare },
    { type: 'image-tile', label: '图片平铺', description: '把上游图片当贴图重复铺开预览', icon: Grid3X3, hideInCreateMenu: true },
    { type: 'global-perspective', label: '全局视角', description: '扩展画面并统一整体透视', icon: Globe, hideInCreateMenu: true },
    { type: 'inpaint-menu', label: '局部重绘', description: '修改选区并融合回原图', icon: Scissors, isSubmenu: true },
    { type: 'inpaint-stitch', label: '无缝拼回', description: '将重绘结果无缝融合回原图', icon: Scissors, hideInCreateMenu: true },
    { type: 'image-wash', label: '质感增强', description: '本地增强质感，拖动查看前后对比', icon: Sparkles, hideInCreateMenu: true },
    { type: 'image-upscale', label: '图像放大', description: '本地分块重绘，放大图片并补充细节', icon: Maximize, hideInCreateMenu: true },
    { type: 'jimeng-super-resolution', label: '智能超清', description: '放大图片并增强清晰度', icon: Sparkles, hideInCreateMenu: true },
    { type: 'virtual-try-on', label: '商品合图', description: '把服装、产品或多张参考图，合到人物画面上', icon: Shirt, hideInCreateMenu: true },
    { type: 'video-relight', label: '光照重置', description: '用参考图重置视频光照或风格', icon: Sun, hideInCreateMenu: true },
    { type: 'preview', label: '预览与拼图', description: '集中查看上游生成结果，支持拼图', icon: Eye, hideInCreateMenu: true },
    { type: 'local-save', label: '指定保存', description: '把结果保存到指定目录', icon: Save, hideInCreateMenu: true },
];

const STORYBOARD_SUBMENU = [
    { type: 'storyboard-node', label: '分镜视表', description: '编辑镜头列表与生成设置', icon: LayoutGrid },
    { type: 'storyboard-chart-node', label: '分镜图表', description: '用图表方式整理镜头内容', icon: LayoutGrid },
];
const INPAINT_SUBMENU = [
    { type: 'inpaint-crop', label: '裁剪局部重绘', description: '裁剪选区并生成新的局部内容', icon: Scissors },
    { type: 'inpaint-stitch', label: '无缝拼回', description: '把局部结果自然融合回原图', icon: Scissors },
];
const COMFY_UI_SUBMENU = [
    { type: 'rh-app', label: 'RH 应用', description: '运行已经发布的 RH 应用', icon: Cloud },
    { type: 'rh-comfy', label: 'RH ComfyUI', description: '连接 RH 托管的 Comfy 工作流', icon: Workflow },
];

type NodeTypeMenuItem = (typeof NODE_TYPES)[number];

const getCompactDisplayTypes = (
    visibleDisplayTypes: NodeTypeMenuItem[],
    compactMenuTypeOrder: string[],
): NodeTypeMenuItem[] => {
    const orderForCompact = normalizeCommonNodeTypes(compactMenuTypeOrder);
    const compactDisplayTypes = orderForCompact
        .map((typeId) => visibleDisplayTypes.find((v) => v.type === typeId))
        .filter((v): v is NodeTypeMenuItem => Boolean(v));
    const compactShownTypes = new Set(compactDisplayTypes.map((x) => x.type));

    for (const item of visibleDisplayTypes) {
        if (compactDisplayTypes.length >= MIN_COMPACT_NODE_COUNT || compactDisplayTypes.length >= visibleDisplayTypes.length) break;
        if (!compactShownTypes.has(item.type)) {
            compactDisplayTypes.push(item);
            compactShownTypes.add(item.type);
        }
    }

    return compactDisplayTypes;
};

export const CanvasContextMenu: React.FC<CanvasContextMenuProps> = ({
    contextMenu, setContextMenu, isDark, view, addNode, nodes = [], compactMenuTypeOrder, onOpenNodeCustomization, onOpenDirector3D, onDismissConnectionWire,
}) => {
    useUiLanguage();
    const [isExpanded, setIsExpanded] = useState(false);
    const [showComfyUiSubmenu, setShowComfyUiSubmenu] = useState(false);
    const [showStoryboardSubmenu, setShowStoryboardSubmenu] = useState(false);
    const [showInpaintSubmenu, setShowInpaintSubmenu] = useState(false);
    /** 子菜单/离开延迟用 ref，避免 hover 时 setState 重渲染整棵菜单 */
    const hideTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const menuHideTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const autoHideTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const createGuardRef = useRef(false);
    const [placement, setPlacement] = useState<CommandMenuPlacement | null>(null);
    const [menuMotionReady, setMenuMotionReady] = useState(false);
    const AUTO_HIDE_MS = 500;

    const sourceNodeIdEarly = contextMenu.sourceNodeId ?? contextMenu.sourceNodeIds?.[0];
    const isDragConnectionMenuEarly = Boolean(
        sourceNodeIdEarly || contextMenu.targetNodeId || (contextMenu.sourceNodeIds && contextMenu.sourceNodeIds.length > 0),
    );
    const isCreateMenuEarly = !isDragConnectionMenuEarly;

    useLayoutEffect(() => {
        if (!contextMenu.visible) {
            setIsExpanded(false);
            setPlacement(null);
            setMenuMotionReady(false);
            createGuardRef.current = false;
            if (hideTimeoutRef.current) {
                clearTimeout(hideTimeoutRef.current);
                hideTimeoutRef.current = null;
            }
            if (menuHideTimeoutRef.current) {
                clearTimeout(menuHideTimeoutRef.current);
                menuHideTimeoutRef.current = null;
            }
            return;
        }
        setIsExpanded(false);
        createGuardRef.current = false;
    }, [contextMenu.visible]);

    useEffect(() => {
        if (!contextMenu.visible) return;
        setShowComfyUiSubmenu(false);
        setShowStoryboardSubmenu(false);
        setShowInpaintSubmenu(false);
        // 拉线松手后的创建菜单：不自动消失，需点击桌面 / 选菜单项 / Esc
        if (isDragConnectionMenuEarly || contextMenu.fromBlankRightClick) {
            const dismissMenu = () => {
                setContextMenu((prev) => ({ ...prev, visible: false }));
                if (isDragConnectionMenuEarly) onDismissConnectionWire?.();
            };
            const onKeyDown = (e: KeyboardEvent) => {
                if (e.key !== 'Escape') return;
                dismissMenu();
            };
            const onPointerDownOutside = (e: PointerEvent) => {
                const el = e.target as HTMLElement | null;
                if (menuRef.current?.contains(el)) return;
                if (el?.closest?.('[data-connection-drop-menu]')) return;
                dismissMenu();
            };
            window.addEventListener('keydown', onKeyDown, true);
            // 触屏松手后约 300ms 会补发 mouse pointerdown，0ms 会把刚弹出的菜单立刻关掉
            const listenTimer = window.setTimeout(() => {
                window.addEventListener('pointerdown', onPointerDownOutside, true);
            }, isDragConnectionMenuEarly ? 450 : 0);
            return () => {
                window.removeEventListener('keydown', onKeyDown, true);
                window.clearTimeout(listenTimer);
                window.removeEventListener('pointerdown', onPointerDownOutside, true);
            };
        }
        const onGlobalMouseMove = (e: MouseEvent) => {
            const el = document.elementFromPoint(e.clientX, e.clientY);
            const isInsideMenu = menuRef.current && el && menuRef.current.contains(el);
            if (isInsideMenu) {
                if (autoHideTimeoutRef.current) { clearTimeout(autoHideTimeoutRef.current); autoHideTimeoutRef.current = null; }
                return;
            }
            if (autoHideTimeoutRef.current) return;
            autoHideTimeoutRef.current = setTimeout(() => {
                autoHideTimeoutRef.current = null;
                setContextMenu(prev => ({ ...prev, visible: false }));
                setShowComfyUiSubmenu(false); setShowStoryboardSubmenu(false); setShowInpaintSubmenu(false);
            }, AUTO_HIDE_MS);
        };
        window.addEventListener('mousemove', onGlobalMouseMove, { passive: true });
        return () => {
            window.removeEventListener('mousemove', onGlobalMouseMove);
            if (autoHideTimeoutRef.current) { clearTimeout(autoHideTimeoutRef.current); autoHideTimeoutRef.current = null; }
        };
    }, [contextMenu.visible, contextMenu.fromBlankRightClick, isDragConnectionMenuEarly, setContextMenu, onDismissConnectionWire]);

    const updateMenuPlacement = useCallback(() => {
        const el = menuRef.current;
        if (!el || !contextMenu.visible) return;
        const next = clampCommandMenuToViewport({
            anchorX: contextMenu.x,
            anchorY: contextMenu.y,
            menuWidth: el.offsetWidth || COMMAND_MENU_WIDTH,
            menuHeight: el.scrollHeight,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
        });
        setPlacement((prev) => (
            prev
            && prev.left === next.left
            && prev.top === next.top
            && prev.maxHeight === next.maxHeight
            && prev.transformOrigin === next.transformOrigin
                ? prev
                : next
        ));
    }, [contextMenu.visible, contextMenu.x, contextMenu.y]);

    useLayoutEffect(() => {
        if (!contextMenu.visible) return;
        updateMenuPlacement();
        const el = menuRef.current;
        const observer = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateMenuPlacement) : null;
        if (el) observer?.observe(el);
        setMenuMotionReady(true);
        window.addEventListener('resize', updateMenuPlacement);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', updateMenuPlacement);
        };
    }, [contextMenu.visible, updateMenuPlacement, isExpanded]);

    if (!contextMenu.visible) return null;

    const sourceNodeId = contextMenu.sourceNodeId ?? contextMenu.sourceNodeIds?.[0];
    const sourceNode = sourceNodeId ? nodes.find((n) => n.id === sourceNodeId) : undefined;
    const targetNodeIdOnly = !sourceNodeId && !(contextMenu.sourceNodeIds && contextMenu.sourceNodeIds.length > 0)
        ? contextMenu.targetNodeId
        : undefined;
    const targetNodeOnly = targetNodeIdOnly
        ? nodes.find((n) => n.id === targetNodeIdOnly)
        : undefined;
    const isGenImageReverseTarget = targetNodeOnly?.type === 'gen-image';
    const isGenVideoReverseTarget = targetNodeOnly?.type === 'gen-video';
    const isGen3dReverseTarget = targetNodeOnly?.type === 'gen-3d';
    const isWorld3dReverseTarget = targetNodeOnly?.type === 'world-3d';
    const isInputImageReverseTarget = targetNodeOnly?.type === 'input-image';
    const savedMediaType = sourceNode?.type === 'input-image' ? (sourceNode.settings?.mediaType as 'image' | 'video' | 'audio' | undefined) : undefined;
    const content = typeof sourceNode?.content === 'string' ? sourceNode.content : '';
    const contentLower = content.toLowerCase();
    const isVideoByUrl = content.length > 0 && (contentLower.includes('video') || contentLower.includes('.mp4'));
    const isAudioByUrl = content.length > 0 && (contentLower.startsWith('data:audio') || contentLower.includes('.mp3') || contentLower.includes('.wav') || contentLower.includes('.ogg') || contentLower.includes('.m4a') || contentLower.includes('.aac') || contentLower.includes('.flac') || contentLower.includes('audio'));
    const isImageInputWithImage = sourceNode?.type === 'input-image' && content.length > 0 && (savedMediaType === 'image' || (!savedMediaType && !isVideoByUrl && !isAudioByUrl));
    const isImageInputWithVideo = sourceNode?.type === 'input-image' && content.length > 0 && (savedMediaType === 'video' || (!savedMediaType && isVideoByUrl));
    const isImageInputWithAudio = sourceNode?.type === 'input-image' && content.length > 0 && (savedMediaType === 'audio' || (!savedMediaType && !isVideoByUrl && isAudioByUrl));
    const isTextNodeSource = sourceNode?.type === 'text-node';
    const isVideoNodeSource = sourceNode?.type === 'video-input';
    const isVideoAnalyzeSource = sourceNode?.type === 'video-analyze';
    const isShotBreakdownSource = sourceNode?.type === 'shot-breakdown';
    const isScriptParseSource = sourceNode?.type === 'script-parse';
    const isStoryboardNodeSource = sourceNode?.type === 'storyboard-node';
    const isStoryboardChartNodeSource = sourceNode?.type === 'storyboard-chart-node';
    const isGenImageSource = (sourceNode?.type === 'gen-image' || sourceNode?.type === 'image-wash' || sourceNode?.type === 'image-upscale');
    const isGen3dSource = sourceNode?.type === 'gen-3d';
    const isMotionControlSource = sourceNode?.type === 'motion-control';
    const isVideoRelightSource = sourceNode?.type === 'video-relight';
    const isGenVideoOnlySource = sourceNode?.type === 'gen-video';
    const isCustomAgentSource = sourceNode?.type === 'custom-agent';
    const isInputImageSource = sourceNode?.type === 'input-image';
    const isRhAppOrComfySource = sourceNode?.type === 'rh-app' || sourceNode?.type === 'rh-comfy';
    const isJimengSuperResolutionSource = sourceNode?.type === 'jimeng-super-resolution' || sourceNode?.type === 'virtual-try-on';
    const isInpaintCropSource = sourceNode?.type === 'inpaint-crop';
    const isInpaintStitchSource = sourceNode?.type === 'inpaint-stitch';
    const isGenAudioSource = sourceNode?.type === 'gen-speech' || sourceNode?.type === 'gen-music';
    const isPreviewSource = sourceNode?.type === 'preview';
    const previewContent = typeof sourceNode?.content === 'string' ? sourceNode.content : '';
    const previewContentLower = previewContent.toLowerCase();
    const previewMjImages = (sourceNode?.previewMjImages as string[] | undefined) || [];
    const previewMjVideos = (sourceNode?.previewMjVideos as string[] | undefined) || [];
    const previewIsVideoByUrl = previewContent.length > 0 && (previewContentLower.startsWith('data:video') || /\.(mp4|webm|mov|m4v)(\?|$)/i.test(previewContent.split('?')[0]) || previewContentLower.includes('force_video_display=true') || /\/video\//i.test(previewContent) || (previewContentLower.includes('video') && !previewContentLower.includes('preview')));
    const previewIsAudioByUrl = previewContent.length > 0 && (previewContentLower.startsWith('data:audio') || /\.(mp3|wav|ogg|m4a|aac|flac)(\?|$)/i.test(previewContentLower));
    const hasExplicitPreviewImage = previewMjImages.length > 0;
    const isPreviewWithVideo = isPreviewSource && (sourceNode?.previewType === 'video' || previewMjVideos.length > 0 || (!hasExplicitPreviewImage && previewIsVideoByUrl));
    const isPreviewWithAudio = isPreviewSource && (sourceNode?.previewType === 'audio' || previewIsAudioByUrl);
    const isPreviewWithImage = isPreviewSource && !isPreviewWithVideo && !isPreviewWithAudio && (sourceNode?.previewType === 'image' || hasExplicitPreviewImage || previewContent.length > 0);
    const displayTypes = isImageInputWithImage || isPreviewWithImage ? NODE_TYPES.filter((item) => IMAGE_GEN_DRAG_OUTPUT_TYPES.has(item.type))
        : isImageInputWithVideo || isPreviewWithVideo ? NODE_TYPES.filter((item) => IMAGE_INPUT_VIDEO_ONLY_TYPES.has(item.type))
            : isImageInputWithAudio || isPreviewWithAudio ? NODE_TYPES.filter((item) => IMAGE_INPUT_AUDIO_ONLY_TYPES.has(item.type))
                : isTextNodeSource ? NODE_TYPES.filter((item) => TEXT_NODE_OUTPUT_TYPES.has(item.type))
                    : isVideoNodeSource ? NODE_TYPES.filter((item) => VIDEO_NODE_OUTPUT_TYPES.has(item.type))
                        : isVideoAnalyzeSource ? NODE_TYPES.filter((item) => VIDEO_ANALYZE_OUTPUT_TYPES.has(item.type))
                            : isShotBreakdownSource ? NODE_TYPES.filter((item) => SHOT_BREAKDOWN_OUTPUT_TYPES.has(item.type))
                            : isScriptParseSource ? NODE_TYPES.filter((item) => SCRIPT_PARSE_OUTPUT_TYPES.has(item.type))
                            : isStoryboardNodeSource ? NODE_TYPES.filter((item) => STORYBOARD_NODE_OUTPUT_TYPES.has(item.type))
                                : isStoryboardChartNodeSource ? NODE_TYPES.filter((item) => STORYBOARD_CHART_NODE_OUTPUT_TYPES.has(item.type))
                                    : isGenImageSource ? NODE_TYPES.filter((item) => GEN_IMAGE_OUTPUT_TYPES.has(item.type))
                                    : isGen3dSource ? NODE_TYPES.filter((item) => GEN_3D_OUTPUT_TYPES.has(item.type))
                                        : isMotionControlSource || isVideoRelightSource ? NODE_TYPES.filter((item) => MOTION_CONTROL_OUTPUT_TYPES.has(item.type))
                                            : isGenVideoOnlySource ? NODE_TYPES.filter((item) => GEN_VIDEO_OUTPUT_TYPES.has(item.type))
                                                : isCustomAgentSource
                                                    ? CUSTOM_AGENT_OUTPUT_TYPE_ORDER
                                                        .map((typeId) => NODE_TYPES.find((item) => item.type === typeId))
                                                        .filter((item): item is NodeTypeMenuItem => Boolean(item))
                                                    : isRhAppOrComfySource ? NODE_TYPES.filter((item) => RH_APP_OR_COMFY_OUTPUT_TYPES.has(item.type))
                                                        : isJimengSuperResolutionSource ? NODE_TYPES.filter((item) => JIMENG_SUPER_RESOLUTION_OUTPUT_TYPES.has(item.type))
                                                            : isInpaintCropSource ? NODE_TYPES.filter((item) => INPAINT_CROP_OUTPUT_TYPES.has(item.type))
                                                                : isInpaintStitchSource ? NODE_TYPES.filter((item) => INPAINT_STITCH_OUTPUT_TYPES.has(item.type))
                                                                    : isGenAudioSource ? NODE_TYPES.filter((item) => GEN_AUDIO_OUTPUT_TYPES.has(item.type))
                                                                    : isPreviewSource ? NODE_TYPES.filter((item) => PREVIEW_OUTPUT_TYPES.has(item.type))
                                                                        : isGenImageReverseTarget
                                                                            ? NODE_TYPES.filter((item) => GEN_IMAGE_REVERSE_INPUT_TYPES.has(item.type))
                                                                            : isGenVideoReverseTarget
                                                                                ? NODE_TYPES.filter((item) => GEN_VIDEO_REVERSE_INPUT_TYPES.has(item.type))
                                                                                : isInputImageReverseTarget
                                                                                    ? NODE_TYPES.filter((item) =>
                                                                                          INPUT_IMAGE_REVERSE_INPUT_TYPES.has(item.type),
                                                                                      )
                                                                                    : isGen3dReverseTarget || isWorld3dReverseTarget
                                                                                        ? NODE_TYPES.filter((item) => GEN_3D_REVERSE_INPUT_TYPES.has(item.type))
                                                                                    : NODE_TYPES;

    const isCreateMenu = isCreateMenuEarly;
    const visibleDisplayTypes = displayTypes.filter((item) => {
        if (item.type === 'comfy-ui') return false;
        if (contextMenu.fromBlankRightClick && RIGHT_CLICK_EXTRAS.has(item.type)) return true;
        return !isCreateMenu || !(item as { hideInCreateMenu?: boolean }).hideInCreateMenu;
    });
    const skipCompactConnectionMenu =
        isTextNodeSource ||
        isGenImageSource ||
        isGenVideoOnlySource ||
        isGenImageReverseTarget ||
        isGenVideoReverseTarget ||
        isInputImageReverseTarget ||
        isCustomAgentSource ||
        isImageInputWithImage ||
        isImageInputWithVideo ||
        isPreviewWithImage ||
        isPreviewWithVideo;
    const shouldUseCompactMenu = !isExpanded && !skipCompactConnectionMenu;
    const preferred = contextMenu.fromBlankRightClick ?
        [...new Set([...RIGHT_CLICK_PRIMARY,...compactMenuTypeOrder])] : compactMenuTypeOrder;
    const compactDisplayTypes: NodeTypeMenuItem[] = shouldUseCompactMenu ? getCompactDisplayTypes(visibleDisplayTypes, preferred)
        : contextMenu.fromBlankRightClick ? visibleDisplayTypes.flatMap((item): NodeTypeMenuItem[] => {
            if (item.type === 'storyboard-menu') return STORYBOARD_SUBMENU;
            if (item.type === 'inpaint-menu') return INPAINT_SUBMENU;
            return [item];
        }) : visibleDisplayTypes;
    const compactShownTypes = new Set(compactDisplayTypes.map((x) => x.type));
    const hasHiddenNodeTypes = visibleDisplayTypes.some((v) => !compactShownTypes.has(v.type));
    const hasMoreOptions = shouldUseCompactMenu && !isInputImageSource && hasHiddenNodeTypes;
    const canCustomizeMenu = !isInputImageSource && Boolean(onOpenNodeCustomization);
    // 默认菜单不放「自定义常用」；有「显示更多」时，展开后再显示。没有更多节点时仍留在当前菜单，避免入口消失。
    const showCustomizeRow = canCustomizeMenu && (isExpanded || (shouldUseCompactMenu && !hasHiddenNodeTypes));

    const closeMenu = () => {
        setContextMenu((prev) => ({ ...prev, visible: false }));
        setShowComfyUiSubmenu(false);
        setShowStoryboardSubmenu(false);
        setShowInpaintSubmenu(false);
        setIsExpanded(false);
        if (isDragConnectionMenuEarly) onDismissConnectionWire?.();
    };

    const position = {
        x: placement?.left ?? contextMenu.x,
        y: placement?.top ?? contextMenu.y,
    };

    /** 始终使用菜单打开时记录的鼠标世界坐标；菜单布局避让不能改变节点创建点。 */
    const resolveCreateNodeWorldPos = () => {
        const worldFromPointer = resolveCanvasCreateWorldPosition(
            contextMenu,
            (clientX, clientY) => canvasPointerEventToWorld(clientX, clientY, view),
        );
        return {
            x: worldFromPointer?.x ?? 100,
            y: worldFromPointer?.y ?? 100,
        };
    };

    const handleCreateNode = (type: string) => {
        if (createGuardRef.current) return;
        createGuardRef.current = true;
        const { x: worldX, y: worldY } = resolveCreateNodeWorldPos();
        addNode(
            type,
            worldX,
            worldY,
            contextMenu.sourceNodeId || undefined,
            contextMenu.targetNodeId || undefined,
            contextMenu.sourceNodeIds || undefined,
        );
        closeMenu();
    };

    /** 拉线松手落在菜单项上时 click 不会触发（mousedown 在「+」上），需 mouseup 创建 */
    const handleCreateNodePointer = (type: string) => (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.button === 0) handleCreateNode(type);
    };

    const handleExpandMore = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (menuHideTimeoutRef.current) {
            clearTimeout(menuHideTimeoutRef.current);
            menuHideTimeoutRef.current = null;
        }
        if (autoHideTimeoutRef.current) {
            clearTimeout(autoHideTimeoutRef.current);
            autoHideTimeoutRef.current = null;
        }
        setIsExpanded(true);
    };

    const handleSubmenuEnter = () => {
        if (hideTimeoutRef.current) {
            clearTimeout(hideTimeoutRef.current);
            hideTimeoutRef.current = null;
        }
    };
    const handleSubmenuLeave = (submenuType: 'comfy' | 'storyboard' | 'inpaint') => {
        if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current);
        hideTimeoutRef.current = setTimeout(() => {
            hideTimeoutRef.current = null;
            if (submenuType === 'comfy') setShowComfyUiSubmenu(false);
            if (submenuType === 'storyboard') setShowStoryboardSubmenu(false);
            if (submenuType === 'inpaint') setShowInpaintSubmenu(false);
        }, 200);
    };
    const handleMouseLeaveMenu = () => {
        if (isDragConnectionMenuEarly || contextMenu.fromBlankRightClick) return;
        if (menuHideTimeoutRef.current) clearTimeout(menuHideTimeoutRef.current);
        menuHideTimeoutRef.current = setTimeout(() => {
            menuHideTimeoutRef.current = null;
            setContextMenu(prev => ({ ...prev, visible: false }));
            setShowComfyUiSubmenu(false); setShowStoryboardSubmenu(false); setShowInpaintSubmenu(false);
        }, AUTO_HIDE_MS);
    };
    const handleMouseEnterMenu = () => {
        if (menuHideTimeoutRef.current) {
            clearTimeout(menuHideTimeoutRef.current);
            menuHideTimeoutRef.current = null;
        }
        if (autoHideTimeoutRef.current) {
            clearTimeout(autoHideTimeoutRef.current);
            autoHideTimeoutRef.current = null;
        }
    };

    const isDragConnectionMenu = !isCreateMenu;
    const menuSurfaceClass = [
        'sketch-menu canvas-node-menu canvas-command-menu sketch-menu--portal-fixed',
        menuMotionReady
            ? (isDragConnectionMenu ? 'canvas-command-menu-zoom-in' : 'sketch-menu-enter')
            : '',
        'w-[232px]',
        isDark ? 'sketch-menu-dark' : '',
    ].filter(Boolean).join(' ');
    const submenuSurfaceClass = `sketch-menu canvas-node-menu canvas-command-menu sketch-menu-submenu w-[216px] ${isDark ? 'sketch-menu-dark' : ''} sketch-menu-enter`;
    const menuItemClass = 'sketch-menu-item sketch-menu-item--node w-full text-left';
    const menuItemWithArrowClass = `${menuItemClass} sketch-menu-item--truncate`;
    const menuIconProps = { size: 18 as const, strokeWidth: 1.75 as const, className: 'sketch-menu-icon' };
    const menuArrowProps = { size: 14 as const, strokeWidth: 1.75 as const, className: 'sketch-menu-arrow' };

    const renderMenuItemCopy = (label: string, description?: string) => (
        <span className="sketch-menu-item-copy">
            <span className="sketch-menu-item-label">{label}</span>
            {description ? <span className="sketch-menu-item-description">{description}</span> : null}
        </span>
    );

    const renderNodeTypeItem = (item: NodeTypeMenuItem) => {
                        const isSubmenuItem = Boolean((item as { isSubmenu?: boolean }).isSubmenu);
                        const isComfyUi = isSubmenuItem && item.type === 'comfy-ui';
                        const isStoryboardMenu = isSubmenuItem && item.type === 'storyboard-menu';
                        const isInpaintMenu = isSubmenuItem && item.type === 'inpaint-menu';
                        const storyboardSubmenuItems = isVideoAnalyzeSource || isShotBreakdownSource ? STORYBOARD_SUBMENU.filter((s) => s.type === 'storyboard-node') : STORYBOARD_SUBMENU;
                        if (isStoryboardMenu || isInpaintMenu || isComfyUi) {
                            const submenu = isStoryboardMenu ? storyboardSubmenuItems : isInpaintMenu ? INPAINT_SUBMENU : COMFY_UI_SUBMENU;
                            const key = isStoryboardMenu ? 'storyboard' : isInpaintMenu ? 'inpaint' : 'comfy';
                            const open = isStoryboardMenu ? showStoryboardSubmenu : isInpaintMenu ? showInpaintSubmenu : showComfyUiSubmenu;
                            return (
                                <div
                                    key={item.type}
                                    className="sketch-menu-item-has-submenu"
                                    onMouseEnter={() => {
                                        handleSubmenuEnter();
                                        setShowComfyUiSubmenu(isComfyUi);
                                        setShowStoryboardSubmenu(isStoryboardMenu);
                                        setShowInpaintSubmenu(isInpaintMenu);
                                    }}
                                    onMouseLeave={() => handleSubmenuLeave(key as 'comfy' | 'storyboard' | 'inpaint')}
                                >
                                    <button
                                        type="button"
                                        className={`${menuItemWithArrowClass}${open ? ' active' : ''}`}
                                        data-testid={`canvas-context-menu-item-${item.type}`}
                                    >
                                        <span className="sketch-menu-item-icon-box">
                                            <item.icon {...menuIconProps} />
                                        </span>
                                        <span className="sketch-menu-item-copy">
                                            <span className="sketch-menu-item-label">{tUi(item.label)}</span>
                                            <span className="sketch-menu-item-description">{tUi(item.description)}</span>
                                        </span>
                                        <ChevronRight {...menuArrowProps} />
                                    </button>
                                    {open && (
                                        <div
                                            className={submenuSurfaceClass}
                                            onMouseEnter={handleSubmenuEnter}
                                            onMouseLeave={() => handleSubmenuLeave(key as 'comfy' | 'storyboard' | 'inpaint')}
                                        >
                                            <div className="sketch-menu-inner">
                                                {submenu.map((sub) => (
                                                    <button
                                                        key={sub.type}
                                                        type="button"
                                                        className={menuItemClass}
                                                        onMouseUp={handleCreateNodePointer(sub.type)}
                                                        onClick={handleCreateNodePointer(sub.type)}
                                                        data-testid={`canvas-context-submenu-item-${sub.type}`}
                                                    >
                                                        <span className="sketch-menu-item-icon-box">
                                                            <sub.icon {...menuIconProps} />
                                                        </span>
                                                        <span className="sketch-menu-item-copy">
                                                            <span className="sketch-menu-item-label">{tUi(sub.label)}</span>
                                                            <span className="sketch-menu-item-description">{tUi(sub.description)}</span>
                                                        </span>
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        }
                        return (
                            <button
                                key={item.type}
                                type="button"
                                className={menuItemClass}
                                onMouseUp={handleCreateNodePointer(item.type)}
                                onClick={handleCreateNodePointer(item.type)}
                                data-testid={`canvas-context-menu-item-${item.type}`}
                            >
                                <span className="sketch-menu-item-icon-box">
                                    <item.icon {...menuIconProps} />
                                </span>
                                {renderMenuItemCopy(item.label, item.description)}
                            </button>
                        );
    };

    const menu = (
        <div
            ref={menuRef}
            data-command-menu={isCreateMenu ? 'true' : undefined}
            data-connection-drop-menu={isDragConnectionMenu ? 'true' : undefined}
            data-testid="canvas-context-command-menu"
            data-workbench-create={contextMenu.fromBlankRightClick || undefined}
            className={menuSurfaceClass}
            style={{
                left: position.x,
                top: position.y,
                width: contextMenu.fromBlankRightClick ? 208 : COMMAND_MENU_WIDTH,
                maxHeight: placement?.maxHeight ?? Math.max(0, window.innerHeight - COMMAND_MENU_GUTTER * 2),
                transformOrigin: placement?.transformOrigin ?? 'top left',
                visibility: menuMotionReady ? 'visible' : 'hidden',
                contain: 'layout style',
            }}
            onContextMenu={e=>e.preventDefault()}
            onWheelCapture={(e) => e.stopPropagation()}
            onMouseEnter={handleMouseEnterMenu}
            onMouseLeave={handleMouseLeaveMenu}
            onMouseDown={(e) => e.stopPropagation()}
        >
            <div className="sketch-menu-inner">
                {compactDisplayTypes.map((entry)=>renderNodeTypeItem(
                    contextMenu.fromBlankRightClick && RIGHT_CLICK_LABELS[entry.type]
                        ? {...entry,label:RIGHT_CLICK_LABELS[entry.type]} : entry))}
                {isCreateMenu && (
                    <button type="button" className={menuItemClass} data-testid="canvas-model-settings"
                        onClick={(event)=>{ event.stopPropagation(); closeMenu(); window.dispatchEvent(new CustomEvent('workbench-models')); }}>
                        <span className="sketch-menu-item-icon-box"><Settings2 {...menuIconProps}/></span>
                        {renderMenuItemCopy('模型与 API','连接自己的模型服务')}
                    </button>
                )}
                {showCustomizeRow && (
                    <button
                        type="button"
                        className={menuItemClass}
                        onClick={(e) => { e.stopPropagation(); onOpenNodeCustomization?.(); }}
                    >
                        <span className="sketch-menu-item-icon-box">
                            <Settings2 {...menuIconProps} />
                        </span>
                        {renderMenuItemCopy('自定义常用', '选择菜单优先显示的节点')}
                    </button>
                )}
                {hasMoreOptions && (
                    <button type="button" className={menuItemClass} onClick={handleExpandMore}>
                        <span className="sketch-menu-item-icon-box">
                            <ChevronRight {...menuIconProps} />
                        </span>
                        {renderMenuItemCopy(
                            '显示更多选项',
                            isCreateMenu ? '展开全部可创建的节点' : '展开全部可连接的节点',
                        )}
                    </button>
                )}
            </div>
        </div>
    );

    if (typeof document === 'undefined') return menu;
    return createPortal(menu, document.body);
};

export default CanvasContextMenu;
