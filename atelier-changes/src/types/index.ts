// 核心类型定义
import type { CustomMediaProtocol } from '../config/customMediaProtocol';
import type { LocalGenerationSettings } from '../utils/localGenerationOptions';
import type { MetasoH3Settings } from '../hooks/useGeneration/minimaxH3MetasoRequestAdapter';
import type { DirectorLookConfig } from '../config/directorToolbox';

export type Theme = 'dark' | 'light';

export type NodeType = 
    | 'input-image' 
    | 'text-node' 
    | 'novel-input' 
    | 'video-input' 
    | 'video-timeline'
    | 'video-analyze'
    | 'shot-breakdown'
    | 'script-parse'
    | 'storyboard-node' 
    | 'gen-image' 
    | 'gen-video' 
    | 'motion-control'
    | 'virtual-try-on'
    | 'video-relight'
    | 'gen-music'
    | 'gen-speech'
    | 'image-compare'
    | 'image-tile'
    | 'preview' 
    | 'local-save'
    | 'extract-characters-scenes'
    | 'character-description'
    | 'scene-description'
    | 'create-character'
    | 'create-scene'
    | 'generate-character-video'
    | 'generate-scene-video'
    | 'generate-character-image'
    | 'generate-scene-image'
    | 'camera-movement'
    | 'professional-camera'
    | 'custom-agent'
    | 'canvas-node' // 【新增】画板节点
    | 'rh-app' // 【新增】RH 应用节点
    | 'rh-comfy' // 【新增】RH ComfyUI 工作流节点
    | 'jimeng-super-resolution' // 【新增】即梦官方 智能超清（4K/8K）
    | 'topaz-upscale' // 【新增】Topaz 高清放大
    | 'image-wash' // 本地质感增强
    | 'image-upscale' // 本地图像放大
    | 'fal-rembg' // 【新增】Fal 去除背景（浮层设置，对齐高清放大）
    | 'layer-decomposition' // 图片分解（壳层 chrome 仍识别；旧工程可能含此类型）
    | 'table-editor-node' // 【新增】Chat表格解析节点 - 解析文本整理成时间段/镜头/画面描述等表格
    | 'storyboard-chart-node' // 【新增】分镜图表 - 多宫格表格+AI绘画，支持@引用
    | 'doodle-canvas' // 【新增】涂鸦画板 - 手绘涂鸦后导出为图片发送到画布
    | 'director-3d' // 【新增】3D导演台 - 虚拟分镜搭建入口
    | 'previs-stage' // 预演片场 - 对话编排场景与镜头组合
    | 'gen-3d' // 3D 生成节点（Hunyuan Fal / Tripo / WorldLabs，全屏预览）
    | 'world-3d' // 3D世界（Fal Abot World 实时漫游）
    | 'three-d-studio' // 3D 片场入口节点
    | 'inpaint-crop'  // 【新增】裁剪局部重绘 - 根据选区裁剪图像，输出裁剪图+stitcher元数据
    | 'inpaint-stitch' // 【新增】无缝拼回 - 将重绘后的裁剪块拼回原图
    | 'global-perspective'; // 【新增】全局视角 - 等距圆柱全景图球面浏览（本地 WebGL，无付费接口）

/** character = UI「通用」：仅机位+空间映射；architecture = 建筑/室内专用映射 */
export type SceneMode = 'character' | 'architecture';

// 【新增】画板相关类型定义（从 huaban/types.ts 复用）
export interface StrokeData {
    id: string;
    points: {x: number, y: number}[];
    color: string;
    width: number;
    opacity: number;
    x: number; 
    y: number;
    rotation: number;
    scale: number;
    layerId?: string; // 【新增】所属图层ID
}

export interface TextData {
    id: string;
    x: number;
    y: number;
    content: string;
    color: string;
    fontFamily: 'sans' | 'serif' | 'mono' | 'script';
    fontSize: 'S' | 'M' | 'L' | 'XL';
    align: 'left' | 'center' | 'right';
    opacity: number;
    width?: number;
    scale?: number; // 【新增】文本缩放比例（默认 1.0）
    layerId?: string; // 【新增】所属图层ID
}

export interface ImageData {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    src: string;
    opacity: number;
    rotation: number;
    /** 水平翻转 */
    flipHorizontal?: boolean;
    /** 垂直翻转 */
    flipVertical?: boolean;
    contentWidth?: number;
    contentHeight?: number;
    contentX?: number;
    contentY?: number;
    layerId?: string; // 【新增】所属图层ID
}

// 【新增】几何图形类型
export type ShapeType = 'rectangle' | 'circle' | 'triangle' | 'line';
export type ShapeFillMode = 'stroke' | 'fill'; // 描边或填充

export interface ShapeData {
    id: string;
    type: ShapeType;
    x: number;
    y: number;
    width: number;
    height: number;
    color: string;
    fillMode: ShapeFillMode;
    strokeWidth: number;
    opacity: number;
    rotation: number;
    layerId?: string; // 【新增】所属图层ID
}

// 【新增】火柴人关节点
export interface StickFigureJoint {
    x: number;
    y: number;
}

// 【新增】火柴人数据
export interface StickFigureData {
    id: string;
    x: number; // 整体位置
    y: number;
    scale: number; // 整体缩放
    color: string;
    strokeWidth: number;
    opacity: number;
    layerId?: string; // 【新增】所属图层ID
    // 关节点（相对于 x, y 的偏移）
    joints: {
        head: StickFigureJoint;
        neck: StickFigureJoint;
        leftShoulder: StickFigureJoint;
        rightShoulder: StickFigureJoint;
        leftElbow: StickFigureJoint;
        rightElbow: StickFigureJoint;
        leftHand: StickFigureJoint;
        rightHand: StickFigureJoint;
        waist: StickFigureJoint;
        leftHip: StickFigureJoint;
        rightHip: StickFigureJoint;
        leftKnee: StickFigureJoint;
        rightKnee: StickFigureJoint;
        leftFoot: StickFigureJoint;
        rightFoot: StickFigureJoint;
    };
}

// 【新增】图层信息
export interface LayerInfo {
    id: string;
    name: string;
    visible: boolean;
    locked: boolean;
    zIndex: number; // 图层顺序，数字越大越靠前
}

export interface CanvasData {
    strokes: StrokeData[];
    maskStrokes?: StrokeData[];
    textElements: TextData[];
    images: ImageData[];
    shapes?: ShapeData[]; // 【新增】几何图形
    stickFigures?: StickFigureData[]; // 【新增】火柴人
    layers?: LayerInfo[]; // 【新增】图层信息
    backgroundColor: string;
    aspectRatio: string;
    width: number;
    height: number;
    sourceImageUrl?: string;
}

/** 多角度面板：主体 / 摄像头只改发送水平角的符号；立方体预览始终跟手。 */
export type MultiAngleViewMode = 'subject' | 'camera';

export interface MultiAngleConfig {
    /** 面板水平旋转，-90 到 90；发送时按即梦 yaw 归一到 0–360。仍兼容旧的 0 到 360 存档。 */
    rotation: number;
    /** 垂直机位 / 即梦 pitch：-30 仰视，0 平视，60 高位俯视。 */
    tilt: number;
    /** 景别 distance：0 特写、1 中景、2 广角。字段名保留为 scale 以兼容旧项目。 */
    scale: number;
    isActive: boolean; // 是否启用
    sceneMode?: SceneMode; // 通用（机位+空间）vs 建筑/室内
    /** 主体模式水平角取反（主体右转 = 相机绕左）；摄像头模式按面板旋转原样发送。立方体预览始终跟手。 */
    viewMode?: MultiAngleViewMode;
    /** 用于区分旧版连续 zoom 数据，避免打开老项目后景别反向。 */
    angleProtocol?: 'wavespeed-v1';
}

// 【新增】标记层级类型（三层级系统）
export type MarkerLevel = 'main' | 'part' | 'detail';

// 【新增】图片标记点类型定义（三层级系统）
export interface ImageMarker {
    id: string;                    // 唯一标识
    x: number;                     // 相对于图片的 X 坐标 (0-100，百分比)
    y: number;                     // 相对于图片的 Y 坐标 (0-100，百分比)
    label: string;                 // 当前显示的标签（根据 activeLevel 动态变化）
    color: string;                 // 标记颜色
    createdAt: number;             // 创建时间戳
    
    // 【三层级标记系统】
    activeLevel: MarkerLevel;      // 当前激活的层级
    mainLabel?: string;            // 第1层：整体（如"平衡车"）
    partLabel?: string;            // 第2层：部件（如"座椅"）
    detailLabel?: string;          // 第3层：细节（如"红色锚点图案"）
    
    // 【蒙版生成】影响范围（用于生成蒙版）
    radius?: number;               // 点标记的影响半径（相对坐标 0-1）
    pathPoints?: { x: number; y: number }[];  // 自定义路径范围（多边形顶点，相对坐标 0-1）
    
    // 【AI 分析状态】
    isAnalyzing?: boolean;         // 是否正在分析中
}

// 生成图片结果
export interface GeneratedImageResult {
    id: string;
    thumbUrl: string; // 缩略图或中等尺寸 URL，用于节点内展示
    fullUrl: string;  // 大图 URL，用于放大预览
    createdAt: number;
    /** 旧存档 / OSS pack 别名，等同 fullUrl */
    url?: string;
    /** 本地缓存 assetId */
    assetId?: string;
    /** 视频增强等：generatedImages 槽位里放的是视频 */
    type?: 'image' | 'video';
}

export type Kling45FalDraft = { id: string; expiresAt?: number; model?: string };

export interface NodeSettings extends LocalGenerationSettings, MetasoH3Settings {
    kling45FalDraft?: Kling45FalDraft;
    kling45FalDraftInput?: string;
    kling45FalDraftMode?: boolean;
    geminiVideoReceipt?: import('../config/geminiWebModels').GeminiVideoReceipt;
    flowResultReceipt?: { project: string; mediaId: string; prompt: string };
    /** Harness reserves a SQL history row before dispatching the shared image generator. */
    harnessImageHistoryId?: string;
    geminiMusicReceipt?: import('../config/geminiWebMusic').GeminiMusicReceipt;
    modelId?: string;
    model?: string;      // 绘画/对话模型 ID
    ratio?: string;
    batchSize?: number;  // 批量生成数量（gen-image）
    resolution?: string;
    /** 视频为 "5s" 等；音频节点为秒数 */
    duration?: string | number;
    /** 统一音频节点场景：语音 / 音乐 / 音效。生成仍走 gen-speech 或 gen-music 的现有 API */
    audioScene?: 'speech' | 'music' | 'sfx';
    jimengCliVoiceId?: string;
    jimengCliVoiceModel?: string;
    /** MiniMax H3 Max - Fal：Turbo（无图文生，有参考图则图生） */
    h3MaxFalTurbo?: boolean;
    /** MiniMax H3 Image - Fal：Highspeed 端点 */
    h3ImageFalHighspeed?: boolean;
    /** MiniMax H3 Max - Fal：导演模式（WMA WebRTC 实时流） */
    h3MaxFalDirector?: boolean;
    /** MiniMax H3 Max - Fal：相机控制（单图 + 关键帧机位） */
    h3MaxFalCameraControls?: boolean;
    /** MiniMax H3 Max - Fal：相机控制关键帧 */
    h3MaxFalCameraTrajectory?: Array<{
        time: number;
        azimuth: number;
        elevation: number;
        distance: number;
    }>;
    /** MiniMax H3 Max - Fal：口型同步（单图 + 音频） */
    h3MaxFalLipSync?: boolean;
    /** MiniMax H3 Max - Fal：口型同步是否转写音频引导对口型，默认 true */
    h3MaxFalLipSyncTranscription?: boolean;
    /** MiniMax H3 Max - Fal：画幅扩展（源视频 + 目标比例） */
    h3MaxFalReframe?: boolean;
    /** MiniMax H3 Max - Fal：参考导演（带参考图的 WMA 实时流） */
    h3MaxFalReferenceDirector?: boolean;
    /** Fal Wan 3.0 Prime：enable_thinking */
    enableThinking?: boolean;
    mjMode?: string;
    mjVersion?: string;
    mjThinking?: boolean;
    mjTile?: 'off' | 'both' | 'x' | 'y';
    /** V9 单独保存不同范围或写法的参数，切换版本不覆盖旧设置。 */
    mjV9Iw?: number;
    mjV9Raw?: boolean;
    mjV9Hd?: boolean;
    mjV9Mode?: 'fast' | 'relax';
    /** Soon Midjourney-v9 画质档位：1K（4张~1K）/ 2K（4张~2K）/ 4K（1张~6K） */
    mjV9Quality?: '1K' | '2K' | '4K';
    /** Soon Midjourney-v9 操作模式：generate（常规生图）/ blend（多图融图 2–5 张） */
    mjV9Action?: 'generate' | 'blend';
    mjOref?: string;
    mjSref?: string;
    mjOw?: number;
    /** 第三方 MJ：风格权重 --sw */
    mjSw?: number;
    /** 第三方 MJ：风格参考版本 --sv */
    mjSv?: number;
    /** 第三方 MJ：垫图权重 --iw */
    mjIw?: number;
    /** 第三方 MJ：风格化 --stylize */
    mjStylize?: number;
    /** 第三方 MJ：多样性 --chaos */
    mjChaos?: number;
    /** 第三方 MJ：怪异度 --weird */
    mjWeird?: number;
    /** 第三方 MJ：原始模式 --style raw */
    mjRaw?: boolean;
    /** 第三方 MJ：原生高清 --hd（V8+） */
    mjHd?: boolean;
    /** 第三方 MJ：质量 --q */
    mjQuality?: string;
    /** 第三方 MJ 高级设置：面板展开（参考图分类 + 其他参数） */
    mjAdvancedOpen?: boolean;
    /** 第三方 MJ：图片提示词槽稳定 key 列表（垫图前缀），最多 4 */
    mjImageKeys?: string[];
    /** 第三方 MJ：风格槽（--sref）稳定 key 列表，最多 4 */
    mjStyleKeys?: string[];
    /** 第三方 MJ：主体槽（--oref）稳定 key，最多 1 */
    mjSubjectKey?: string;
    /** MJ 其他参数（发送时追加到 prompt 后缀，如 --profile xxx；常用项已有控件） */
    mjExtraParams?: string;
    autoSave?: boolean;
    serverUrl?: string;
    serverStatus?: string;
    subfolder?: string;
    lastSavedUrls?: string[];
    lastSaved?: string;
    savedFiles?: unknown[];
    // custom-agent 节点专用
    systemPrompt?: string;
    userPrompt?: string;
    outputContent?: string;
    modelStage1?: string;
    modelStage2?: string;
    inputMedia?: Array<{url: string, type: 'image'|'video'}>;
    // 3D 角度控制（用于 image-input 节点）
    multiAngle?: MultiAngleConfig;
    /**
     * 工具分发下游隔离：存在该字段时，仅继承名单内的上游工具状态（空数组=全部不继承）。
     * 未设置时保持手动画线的旧行为（灯光/角度/标记等一并继承）。
     */
    acceptedUpstreamTools?: Array<'lighting' | 'angle' | 'textEdit' | 'moveObject' | 'markers' | 'portraitTexture' | 'moodAdjust'>;
    // Sora2 角色客串
    characterId?: string;
    // 生成图片预览（用于 gen-image 节点）
    generatedImages?: GeneratedImageResult[];
    /** 3D 节点：asset=网格物体，world=场景/世界 */
    threeDOutputType?: 'asset' | 'world';
    threeDNodeRole?: 'resource' | 'source-asset' | string;
    threeDMaterial?: 'geometry' | 'texture' | 'pbr';
    threeDFaceCount?: number;
    threeDInputImageType?: 'flat' | 'pano';
    isPano?: boolean;
    threedMeta?: Record<string, unknown>;
    threeDSourceNodeId?: string;
    threeDSourceKind?: 'panorama' | 'world-object' | 'world-scene';
    threeDSourceSnapshot?: Record<string, unknown>;
    pendingThreeDRequest?: Record<string, unknown>;
    /** 3D世界：内置预设名。空字符串表示默认世界 */
    abotPreset?: string;
    /** 3D世界会话进行中，远景不要卸掉节点 */
    abotWorldLive?: boolean;
    // 【新增】画板数据（用于 canvas-node 节点）
    canvasData?: CanvasData;
    /** 图片输入：在画布上隐藏预览（仅保留节点边框），减轻 GPU 压力；不影响 content 与下游连线 */
    inputImagePreviewHidden?: boolean;
    /** 生图/生视频节点：提示词输入区是否纵向展开（持久化在节点 settings，默认 false） */
    promptInputExpanded?: boolean;
    /** 图片输入节点：画布内改图提示词区是否纵向展开 */
    editImagePromptExpanded?: boolean;
    /** 文字节点 AI composer：提示词区是否纵向展开 */
    textNodeComposerPromptExpanded?: boolean;
    /**
     * 文字节点：查看上游文字后的本地显示稿。
     * 仅影响本节点展示/复制/编辑，不写回上游，也不参与下游文字聚合。
     */
    textNodeDisplayText?: string;
    /** Project intelligence: explicit lifecycle role for a media asset. */
    projectAssetRole?: 'reference' | 'candidate_output' | 'selected_output' | 'canonical_reference' | 'archived';
    /** Project intelligence: user-defined version or design-option group. */
    projectVersionGroup?: string;
    /** Project intelligence: concise human review note for the asset. */
    projectAssetNote?: string;
    /** qiaodomayi-style color pins: hex ids such as F0606B. A node may belong to multiple groups. */
    colorPins?: string[];
    /** 图片对比：分割滑杆位置 0–100，默认 50；叠加模式表示右侧不透明度 */
    comparePos?: number;
    /** 图片对比：交换左右输入（不改连线） */
    compareSwapped?: boolean;
    /** 图片对比：滑动 / 并排 / 叠加 / 点按 */
    compareMode?: 'slider' | 'sideBySide' | 'overlay' | 'tap';
    /** 图片对比：点按模式当前显示右侧 */
    compareTapShowB?: boolean;
    /** 平铺：当前贴图下标 */
    tileSceneIndex?: number;
    /** 平铺：贴图列表（含实测尺寸，供全屏/下载） */
    tileScenes?: Array<{
        id: string;
        url: string;
        label: string;
        thumbnailUrl?: string;
        width?: number;
        height?: number;
        sourceNodeId?: string;
    }>;
    /** 平铺：当前贴图 url（与 content 同步，给通用下载用） */
    imageUrl?: string;
    thumbnailUrl?: string;
    images?: string[];
    /** 平铺：是否已有贴图 */
    generated?: boolean;
    /** Seedance 合规校验：过程态（始终写） */
    privateMaterialValidation?: {
        privateMaterialAssetId?: string;
        localAssetId?: string;
        sourceSha256?: string;
        status?: string;
        sourceUrl?: string;
        submittedAt?: string;
        expiresAt?: string;
        failureMessage?: string;
    };
    /** Seedance 合规校验：仅 Active 时写入 */
    seedancePrivateMaterial?: {
        privateMaterialAssetId: string;
        assetId: string;
        sourceSha256: string;
        localAssetId: string;
        sourceUrl: string;
        validatedAt: string;
        expiresAt?: string;
    };
    /** 生成节点导演工具箱：配色、风格与自定义色板。 */
    directorLook?: DirectorLookConfig;
    [key: string]: unknown;
}

/** 可编辑参数（ComfyUI 工作流） */
export interface ComfyEditableParam {
    nodeId: string;
    fieldName: string;
    fieldValue: string;
    fieldType: string;
    description: string;
}

// RH 应用库项（用于侧边栏快速调用，支持工作流和 AI 应用）
export interface RhAppLibraryItem {
    id: string;
    /** 类型：workflow=ComfyUI工作流，app=RH AI应用（默认） */
    type?: 'workflow' | 'app';
    webappId: string; // AI 应用用；工作流时存 workflowId
    webappName: string; // AI 应用用；工作流时存默认名称
    customName?: string; // 用户自定义名称
    covers: Array<{ thumbnailUri?: string; url?: string }>;
    nodeInfoListTemplate?: unknown[];
    rhParamValues?: Record<string, string>;
    createdAt: number;
    // 工作流专用字段（type='workflow' 时）
    comfyEditableParams?: ComfyEditableParam[];
    comfyRawWorkflowJson?: string;
    rhUseOverseas?: boolean;
    /** 工作流图片预览（仅持久化 http 链接，不存 blob） */
    rhComfyUploadPreviews?: Record<string, string>;
}

// 可灵主体接口
export interface KlingSubject {
    id: string; // 本地ID，实际上就是 element_id 的字符串形式
    name: string; // 主体名称
    type: string; // 标签/类型（人物、动物、物品等）
    description: string; // 主体描述
    mainImage: string; // 主参考图 URL
    auxiliaryImages: string[]; // 其他视角图，1-3张
    createdAt?: string; // 创建时间
    /** 创建渠道：第三方 Comfly 可灵 */
    channel?: 'comfly';
    // API返回的额外字段
    element_id?: string; // API返回的主体ID（字符串类型，避免大数精度丢失）
    ownedBy?: string; // 所有者
    tagList?: Array<{ // 标签列表
        id: string;
        name: string;
        description: string;
    }>;
}

export interface CanvasNode {
    teaching?: boolean;
    id: string;
    type: NodeType;
    x: number;
    y: number;
    width: number;
    height: number;
    content?: string;
    prompt?: string;
    settings?: NodeSettings;
    isMasking?: boolean;
    maskContent?: string;
    previewType?: 'image' | 'video' | 'audio';
    frames?: Array<{ time: number; url: string }>;
    shots?: StoryboardShot[];
    // 节点名称（用于显示和导出文件命名）
    nodeName?: string;
    /** Project intelligence metadata persisted with the node itself. */
    projectAssetRole?: 'reference' | 'candidate_output' | 'selected_output' | 'canonical_reference' | 'archived';
    projectVersionGroup?: string;
    projectAssetNote?: string;
    // 本地文件路径（相对于自动保存根目录，如 images/filename.png）
    _localFilePath?: string;
    // 【性能优化】缩略图 URL，用于 medium 质量渲染
    thumbnailUrl?: string;
    // 【性能优化】视频封面图 URL，用于 low 质量渲染
    videoPosterUrl?: string;
    // 视频输入节点属性
    videoFileName?: string;
    videoMeta?: { duration: number; w: number; h: number };
    selectedKeyframes?: Array<{ url: string; time: number }>;
    extractingFrames?: boolean;
    // 视频分析节点属性
    isGenerating?: boolean;
    errorMsg?: string;
    analysisResults?: Array<{
        scene_index?: number;
        time_range?: string;
        keyframes?: Array<{
            type?: 'prev' | 'current' | 'next';
            time: number;
            description?: string;
            mj_prompt?: string;
            jimeng_prompt?: string;
        }>;
    }>;
    // 预览节点多图/多视频属性
    previewMjImages?: string[];
    previewMjVideos?: string[];  // 【新增】MJ视频4宫格支持
    selectedPreviewImage?: string;
    selectedPreviewVideo?: string;  // 【新增】选中的视频
    // 【打包修复】预览节点 assetId，用于打包后从 IndexedDB 取原图（内存映射可能丢失）
    _contentAssetId?: string;
    _previewMjAssetIds?: (string | undefined)[];  // 与 previewMjImages 索引对齐，未下载的为 undefined
    _selectedImageAssetId?: string;
    _selectedVideoAssetId?: string;
    // 【新增】图片标记数据（用于 input-image 节点）
    markers?: ImageMarker[];
}

export interface Connection {
    id: string;
    from: string;
    to: string;
    inputType?: 'default' | 'oref' | 'sref' | 'veo_start' | 'veo_end' | 'agent_meta_prompt' | 'agent_user_input' | (string & {});  // string 支持 rh_str_0 等按字段独立连接
    /** Semantic role of a reference edge for project lineage review. */
    referenceRole?: 'primary' | 'character' | 'pet' | 'scene' | 'style' | 'supplementary';
    /** 展开打组右侧「+」创建的组输出连接：数据层仅一条线，但下游按该列表读取多张素材 */
    fromGroupId?: string;
    fromGroupNodeIds?: string[];
}

export interface HistoryItem {
    /** Nano Banana 3 svg-layering：可下载的分层 SVG 文件地址（画布只显示 PNG 预览） */
    nb3SvgUrl?: string;
    flowResultReceipt?: NodeSettings['flowResultReceipt'];
    flowDownloadPending?: boolean;
    geminiVideoReceipt?: import('../config/geminiWebModels').GeminiVideoReceipt;
    teaching?: boolean;
    /** 生成时所在的画布项目 ID，供生成历史「仅当前项目」筛选；旧记录没有此字段。 */
    projectId?: string;
    /** 言绘中的画布工具任务；只保存路由信息，不保存密钥。 */
    studioImageTool?: { sessionId: string; sourceNodeId: string; requestId: string; tool: string; modelId: string; dismissed?: boolean };
    harnessImage?: {
        toolbox?: { id: string; parameters: Record<string, unknown>; files?: import('../features/toolbox/toolboxArtifacts').ToolboxFile[]; details?: unknown };
        duration?: string; videoMode?: string;
        workspaceRoot?: string;
        workspaceSaveState?: 'pending' | 'saved' | 'error';
        workspaceFiles?: string[];
        workspaceSaveError?: string;
        scope: string;
        messageId: string;
        requestId: string;
        modelId: string;
        ratio: string;
        resolution: string;
        phase: 'queued' | 'running';
        prompt?: string;
        references?: number[];
        referenceMessageId?: string;
        quality?: string;
        background?: string;
        moderation?: string;
        geminiMusicReceipt?: import('../config/geminiWebMusic').GeminiMusicReceipt;
        geminiImageFormat?: string;
        reasoningEffort?: string;
        platformGroup?: string;
        retryOf?: string;
        shotId?: string;
        /** 成图要落入的项目文件夹，如 角色/岛主、道具/满级孵化器。 */
        outputDir?: string;
        referencePaths?: string[];
        /** 参考图在工作区里的副本路径（对话附件会存到 inputs/attachments），发送到画布时据此连线。 */
        referenceFiles?: string[];
        startFrame?: number;
        endFrame?: number;
    };
    id: string;
    type: 'image' | 'video' | 'audio' | '3d';
    url: string;
    originalUrl?: string;
    prompt?: string;
    /** 展示用时间；排序请用 timestamp / startTime（避免仅 HH:mm:ss 无法跨日排序） */
    time: string;
    status: 'generating' | 'completed' | 'failed';
    progress: number;
    modelName: string;
    width?: number;
    height?: number;
    ratio?: string;
    remoteTaskId?: string;
    /** 即梦官方任务状态与最近一次查询时间；不将轮询次数当成进度百分比。 */
    jimengStatus?: { message: string; checkedAt?: number };
    /** Fal 3D 等：刷新时拼 /fal/{falModelPath}/requests/{id} */
    falModelPath?: string;
    kling45FalDraft?: Kling45FalDraft;
    /** Sora2：创建角色 from_task 须与接口返回的 task_id 一致（如 video_xxx）；完成后由轮询写入 */
    characterSourceTaskId?: string;
    /** Kling 轮询类型：动作迁移 / 图生视频 / 文生视频（历史刷新须与提交路径一致） */
    klingTaskType?: 'motion-control' | 'image2video' | 'text2video';
    /** 动作迁移这一轮的角色图、动作视频和参数，供结果卡缩略图与重新编辑。 */
    motionRecipe?: {
        image?: string;
        videoUrl?: string;
        videoPoster?: string;
        model?: string;
        quality?: 'std' | 'pro' | '4k';
        orientation?: 'image' | 'video';
        keepSound?: 'yes' | 'no';
        watermark?: boolean;
    };
    /** MJ 任务实际提交速度，供后续查询使用。 */
    mjMode?: string;
    apiConfig?: {
        soonChannelGroup?: string;
        /** Soon 任务提交时的 x-studio-request-model（如 Midjourney-v9），供历史刷新复用正确查询端点与请求头 */
        soonRequestModel?: string;
        customProtocol?: CustomMediaProtocol;
        localComfy?: { providerId: string };
        modelId: string;
        baseUrl: string;
        apiKey: string;
    };
    sourceNodeId?: string;
    /** 从「使用上游节点生成」发起时，仅结果展示在该预览节点；失败时用于通知预览清除「正在生成」 */
    targetPreviewId?: string;
    startTime?: number;
    durationMs?: number;
    generationTime?: string; // 生成时长（格式化字符串，如 "111.5s"）
    errorMsg?: string;
    mjImages?: string[];
    mjThumbnails?: string[];
    /** MJ 四宫格本地/云端分图 assetId（与 mjImages 槽位对齐） */
    _mjAssetIds?: string[];
    selectedMjImageIndex?: number;
    mjRatio?: string;
    mjNeedsSplit?: boolean;
    mjOriginalUrl?: string;
    mjImageInfo?: Array<{ width: number; height: number; ratio: string } | null>;
    // 【性能优化】缩略图 URL
    thumbnailUrl?: string;
    /** 3D 网格格式（glb/obj），历史预览与下载用，避免无后缀 Fal URL 被当成贴图 */
    threeDFormat?: string;
    /** 3D 附加文件（OBJ/MTL/贴图等），打包下载完整模型 */
    threeDFiles?: Array<{ format: string; url: string; fileName?: string }>;
    // 【性能优化】视频封面图 URL
    videoPosterUrl?: string;
    localCacheUrl?: string;
    localFilePath?: string;
    // 音频相关属性
    audioUrl?: string;
    duration?: number; // 音频时长（秒）
    lyrics?: string; // 歌词
    musicTitle?: string; // 歌曲标题
    clipId?: string; // Suno clip_id
    /** Suno 音频本地缓存 ID（与 _assetId 同步写入，供历史面板恢复） */
    _audioAssetId?: string;
    /** 是否为纯音乐（非唱歌） */
    isInstrumental?: boolean;
    /** 绝对时间戳，用于历史列表排序 */
    timestamp?: number;
    /** RH ComfyUI 是否使用海外地址（runninghub.ai） */
    rhUseOverseas?: boolean;
    /** 关联的 assetStore ID（用于从 IndexedDB 恢复，RH ComfyUI 刷新后保存） */
    _assetId?: string;
    _localCacheReady?: boolean;
    /** 已备份到用户 OSS（生成历史云端冷读） */
    ossUploaded?: boolean;
    /** 全局 OSS：原图/视频仅存 OSS URL；列表缩略图可走本地 thumbnails/preview_{id} */
    _globalOssUrlOnly?: boolean;
    /** 紧凑节点双击等：灯箱直连已解析的 images/ HTTPS，跳过整图 blob 冷读 */
    preferDisplayUrls?: boolean;
    /** 本地列表缩略图 asset（preview_{id}，与 useCacheDirectory 一致） */
    _thumbnailAssetId?: string;
    _ossRemoteUrl?: string;
    _ossThumbnailUrl?: string;
    /** 分镜图表批量/单格生成时对应的宫格索引 */
    chartCellIndex?: number;
    /** 历史条目可选元数据；旧数据可能带 connected/flat 标记，不参与列表过滤。 */
    canvasMode?: 'connected' | 'flat';
    /** 工具箱生成记录的来源，用于各工具的历史筛选。 */
    studioStoryboardCellId?: string;
    studioTool?: 'sketch-ui-psd' | 'layer-split' | 'image-extract' | 'svg-editor' | 'parallax-poster' | 'blueprint-editor' | 'image-brush' | 'collage-studio' | 'sticker-maker' | 'form-fill' | 'smart-object-edit' | 'sprite-hop' | 'see-through' | 'eight-directions' | 'scene-generation' | 'pixel-character' | 'starter-character' | 'hd2d-character' | 'effect-library' | 'tile-adjust' | 'sprite-sheet-adjust' | 'gif-merge' | 'hd2d-optimize' | 'character-actions' | 'image-matte' | 'pixel-optimize' | 'image-process' | 'layer-composer' | 'spine-lab' | 'video-frames' | 'free-sequence' | 'map-stitch' | 'map-border-expand' | 'terrain-editor' | 'asset-flow' | 'frame-tween' | 'cutout-repair' | 'character-parts' | 'local-edit' | 'dual-alpha' | 'product' | 'relight' | 'instruct' | 'tile' | 'pattern' | 'image-wash' | 'image-upscale' | 'media-download' | 'file-convert' | 'storyboard-image' | 'storyboard-video' | 'interior-design' | 'product-clone' | 'photocraft' | import('../features/commerce/listingSuite').ListingToolId;
    /** Local editable PhotoCraft project paired with the flattened history image. */
    photoCraftProjectAssetId?: string;
    /** Authenticated cloud object reference; credentials stay in the shared hosting settings. */
    photoCraftCloudProject?: { key: string; scope: string; sha256: string; size: number };
    commerce?: import('../features/commerce/commerce').CommerceRecipe;
    listingSuite?: import('../features/commerce/listingSuite').ListingRecipe;
    interiorDesign?: import('../features/interiorDesign/interiorDesign').InteriorRecipe;
    videoFrames?: import('../features/videoFrames/videoFrames').FrameRecipe;
    freeSequence?: import('../features/freeSequence/freeSequence').SequenceRecipe;
    spriteHop?: import('../features/spriteHop/spriteHop').SpriteHopRecipe;
    starterCharacter?: import('../features/starterCharacter/starterCharacter').StarterRecipe;
    hd2dCharacter?: import('../features/hd2dCharacter/hd2dCharacter').Hd2dRecipe;
    effectLibrary?: import('../features/effectLibrary/effectLibrary').EffectRecipe;
    tileAdjust?: import('../features/tileAdjust/tileAdjust').TileRecipe;
    spriteSheetAdjust?: import('../features/spriteSheetAdjust/spriteSheetAdjust').SpriteRecipe;
    gifMerge?: import('../features/gifMerge/gifMerge').GifMergeRecipe;
    hd2dOptimize?: import('../features/hd2dOptimize/hd2dOptimize').Hd2dRecipe;
    mapStitch?: import('../features/mapStitch/mapStitch').MapRecipe;
    mapBorderExpand?: import('../features/mapBorderExpand/mapBorderExpand').MapBorderRecipe;
    terrainEditor?: import('../features/terrainEditor/terrain').TerrainRecipe;
    proceduralTerrain?: import('../features/terrainEditor/proceduralTerrain').ProceduralTerrainRecipe;
    layerComposer?: import('../features/layerComposer/layerComposer').ComposerRecipe;
    spineLab?: { project: import('../features/spineLab/spineLab').SpineProject; clipId: string; time: number; animate: boolean };
    imageProcess?: import('../features/gameImageProcess/gameImageProcess').ProcessRecipe;
    assetFlow?: import('../features/assetFlow/assetFlow').FlowRecipe;
    frameTween?: import('../features/frameTween/frameTween').TweenRecipe;
    pixelOptimize?: import('../features/pixelOptimize/pixelOptimize').PixelRecipe;
    imageMatte?: import('../features/imageMatte/imageMatte').MatteRecipe;
    sceneGeneration?: import('../features/sceneGeneration/sceneGeneration').SceneRecipe;
    eightDirections?: import('../features/eightDirections/EightDirectionsWorkspace').EightDirectionsRecord;
    pixelCharacter?: import('../features/pixelCharacter/pixelCharacter').PixelCharacterRecipe;
    characterActions?: import('../features/characterActions/characterActions').ActionRecipe;
    localEditProject?: import('../features/localEdit/localEdit').LocalEditProject;
    cutoutRepairProject?: import('../features/cutoutRepair/cutoutRepair').RepairProject;
    studioFalRecipe?: import('../app/studioShell/studioFalTools').FalToolRecipe;
    /** 同一次拆分的图层共用这个 id。 */
    layerSplitGroupId?: string;
    /** 同一次拆分里的图层顺序，从 0 开始。 */
    layerSplitIndex?: number;
    /** 拆分结果的实际图层数，冷历史索引中也保留。 */
    layerSplitCount?: number;
}

/** Chat Agent 模式下单条助手消息的执行阶段 */
export type ChatAgentStatus = 'thinking' | 'executing' | 'waiting_choice' | 'done';

export interface ChatAgentAskQuestion {
    id: string;
    question: string;
    mode?: 'single' | 'multiple';
    options?: Array<{ id: string; label: string }>;
    rationale?: string;
    axis?: string;
}

export interface ChatAgentPendingChoice {
    toolCallId: string;
    question: string;
    choices: Array<{ id: string; label: string; hint?: string }>;
    choiceType?: string;
    questions?: ChatAgentAskQuestion[];
    resolvedChoiceId?: string;
    resolvedLabel?: string;
}

export interface ChatAgentToolStep {
    id: string;
    tool: string;
    action?: string;
    summary: string;
    ok: boolean;
    status?: 'running' | 'done' | 'error';
    /** Cursor 式命令行，如 get_canvas_state() */
    command?: string;
    exitCode?: number | null;
    /** Successfully read local file, for transcript previews. */
    readPath?: string;
    /** 结果摘要，如 12 nodes · 5 connections */
    meta?: string;
    /** run_generation 等动作的目标节点 */
    targetNodeId?: string;
    /** batch_actions 内触发的全部生成节点 */
    submittedNodeIds?: string[];
    /** 本次视觉读取的节点，不代表提交了生成任务。 */
    analyzedNodeIds?: string[];
    /** 推理/说明预览 */
    preview?: string;
    /** 生成动作的可视回执，用于在聊天里展示 qiaodomayi 式生成卡片。 */
    generation?: ChatAgentGenerationReceipt;
    /** 一次工具调用提交了多张时，按节点各一张卡。 */
    generations?: ChatAgentGenerationReceipt[];
    /** todowrite 写入的任务快照（替换式，消息里只保留最新一份）。 */
    taskSnapshot?: import('../utils/taskProgress.util').AgentTaskSnapshot;
}

export interface ChatAgentGenerationReceipt {
    nodeId: string;
    /** Split-output semantic key. Used to collapse duplicate create/run receipts for one deliverable. */
    outputKey?: 'ui' | 'character' | string;
    title: string;
    prompt: string;
    status: 'prepared' | 'submitted' | 'error';
    model?: string;
    /** 原始模型 ID，用于解析供应商 Logo。 */
    modelId?: string;
    ratio?: string;
    resolution?: string;
    quality?: string;
    /** 该节点一次提交的张数，底栏显示为 Nx。 */
    quantity?: number;
    referenceIndexes: number[];
    referenceRoles: ChatAgentReferenceRoleLabel[];
    referenceBindings?: Array<{ nodeId: string; role: ChatAgentReferenceRoleLabel; refId?: string }>;
    design?: import('../utils/canvasAgentImageDesign').CanvasAgentImageDesign;
    revisionOf?: import('../utils/canvasAgentImageDesign').CanvasAgentImageRevision;
    durationSeconds?: number;
}

export type ChatAgentReferenceRoleLabel = 'style' | 'character' | 'primary' | 'supplementary';

export interface ChatAgentReferenceAsset {
    index: number;
    name: string;
    /** 原始画布节点，用于准确回显 @节点 引用。 */
    sourceNodeId?: string;
    preview?: string;
    url?: string;
    /** 本地缓存附件 ID：预览 URL 被剥离后仍可解析缩略图 */
    assetId?: string;
    role: ChatAgentReferenceRoleLabel;
}

/** 对话附图分析后的参考池条目：语义标题，不看乱文件名。 */
export interface ChatAgentReferencePoolItem {
    id: string;
    assetId: string;
    refId: string;
    title: string;
    preview?: string;
    url?: string;
    role: ChatAgentReferenceRoleLabel;
    rank: 'primary' | 'secondary';
    usage: string;
    facts: string;
    source?: 'this_turn' | 'history';
    /** L3：本轮 gen_image 是否实际引用了这条 */
    consumed?: boolean;
    /** L3：本轮实际用途，例如「本轮视觉：手绘贺岁猫」 */
    consumedUsage?: string;
}

export type ChatAgentMindTraceKind = 'thought' | 'plan' | 'observe' | 'execute' | 'ask';

export interface ChatAgentMindTraceItem {
    id: string;
    kind: ChatAgentMindTraceKind;
    label: string;
    command?: string;
    meta?: string;
    preview?: string;
    ok?: boolean;
    status?: 'running' | 'done' | 'error';
    startedAt?: number;
    endedAt?: number;
}

export interface ChatMessageQuote {
    messageId: string;
    role: 'user' | 'assistant';
    /** 输入框预览用短摘要 */
    snippet: string;
    /** 发给模型的完整引用正文 */
    fullContent: string;
}

export interface ChatMessage {
    openRouterReply?: import('../utils/openRouterResponse').OpenRouterReplyInfo;
    /** Codex 完成轮次的上下文检查点，随消息 JSON/SQLite 持久化。 */
    codexChat?: import('../utils/codexChat').CodexChatCheckpoint;
    codexUsage?: import('../utils/codexChat').CodexChatUsage;
    id: string;
    role: 'user' | 'assistant';
    content: string;
    files?: ChatFile[];
    /** 本条用户消息引用的上文 */
    quotedFrom?: ChatMessageQuote;
    /** 本条助手消息实际使用的模型 id，用于按条显示对应模型头像 */
    modelId?: string;
    timestamp?: number;
    /** Agent 模式：当前执行阶段 */
    agentStatus?: ChatAgentStatus;
    /** Agent 模式：已执行的工具步骤 */
    toolSteps?: ChatAgentToolStep[];
    /** Agent 模式：当前正在执行的步骤（Cursor 式过程展示） */
    agentPendingStep?: Pick<ChatAgentToolStep, 'id' | 'tool' | 'action' | 'summary'>;
    /** Agent 模式：本轮模型推理摘要（tool call 前的 assistant 文本） */
    agentReasoning?: string;
    /** Agent 模式：状态副标题（当前工具/动作） */
    agentStatusDetail?: string;
    /** Agent 模式：Cursor 式细粒度 trace */
    agentMindTrace?: ChatAgentMindTraceItem[];
    /** Agent 模式：开始时间戳（用于 Thought for Ns） */
    agentStartedAt?: number;
    /** Agent 模式：结束时间戳；与 agentStartedAt 一起得到真实操作时长 */
    agentEndedAt?: number;
    /** Agent 模式：等待用户点选的选项 */
    agentPendingChoice?: ChatAgentPendingChoice;
    /** Agent 模式：本条回复使用的 Skill id（来自 Skill 库） */
    appliedSkillId?: string;
    /** Agent 模式：本条回复使用的 Skill 名称 */
    appliedSkillName?: string;
    /** Agent 模式：联想时间线是否折叠（持久化 UI） */
    agentMindCollapsed?: boolean;
    /** 助手正文是否折叠为 3 行 */
    contentFolded?: boolean;
    /** Agent 方案/选项长正文（冻结，避免后续轮次被短状态覆盖） */
    agentPlanContent?: string;
    /** 用户消息是否展开全文 */
    userContentExpanded?: boolean;
    /** 已点击快捷回复，隐藏选项条 */
    agentQuickRepliesDismissed?: boolean;
    /** Agent 创作项目快照，用于显示本轮计划与任务推进。 */
    agentCreativeProject?: import('../utils/chatAgentCreativeProject').ChatAgentCreativeProject;
    /** 统一生产运行快照：作用范围、任务、审批、变更集与精简事件日志。 */
    agentProductionRun?: import('../utils/productionRun').ProductionRun;
    /** qiaodomayi 式任务清单：todowrite 或由画布 API / 创作计划推导。 */
    agentTaskSnapshot?: import('../utils/taskProgress.util').AgentTaskSnapshot;
    /** 本轮参考图的稳定快照，供生成卡片显示缩略图与职责标签。 */
    agentReferenceAssets?: ChatAgentReferenceAsset[];
    /** Local Skill：本轮已落盘文件的精简回执（不含全文 / 完整 diff）。 */
    localSkillEdits?: ChatLocalSkillFileEdit[];
    /** Skill 制作：等待用户点选的结构化问题 */
    skillCreatorQuestions?: import('../utils/skillCreator').SkillCreatorQuestion[];
    /** Skill 制作：用户已提交的方向答案 */
    skillCreatorAnswerText?: string;
    /** 问询点选后留下的 Q:/A: 记忆 */
    agentAskAnswerText?: string;
    /** Skill 制作：已写出的 SKILL.md */
    skillArtifact?: import('../utils/skillCreator').ChatSkillArtifact;
}

export interface ChatFile {
    name: string;
    url?: string;
    content?: string;
    /** 展示用 URL（本地稳态路径或全局 OSS 模式下的公网 URL） */
    preview?: string;
    /** 全局 OSS 公网原图；灯箱优先于本地 blob / asset 协议 */
    _ossRemoteUrl?: string;
    /** 本地资源缓存 / IndexedDB 中的附件 ID，用于避免在会话 JSON 中长期保存 base64 */
    _assetId?: string;
    type: string;
    isImage?: boolean;
    isVideo?: boolean;
    isAudio?: boolean;
    isPDF?: boolean;
    isDoc?: boolean;
    isExcel?: boolean;
    isCode?: boolean;
    fileExt?: string;
    /** 框选拉片节点写入对话的元数据芯片 */
    _chipKind?: string;
    _canvasNodeId?: string;
}

export type ChatSessionMode = 'normal' | 'skill' | 'agent' | 'local-skill';

/** Local Skill 落盘回执：路径、行统计，以及供界面逐行展开的 compact diff。 */
export interface ChatLocalSkillFileEdit {
    toolCallId?: string;
    undoId: string;
    /** Atomic disk transaction identifier for diagnostics. */
    transactionId?: string;
    atomic?: boolean;
    path: string;
    relPath: string;
    added: number;
    removed: number;
    created?: boolean;
    undone?: boolean;
    /** Unified diff excerpt for DeepSeek-style streaming write preview. */
    preview?: string;
}

export function isChatPrefsPopoverMode(mode?: ChatSessionMode | null): boolean {
    return mode === 'agent' || mode === 'local-skill';
}

export interface ChatSession {
    teaching?: boolean;
    id: string;
    title: string;
    messages: ChatMessage[];
    /** 会话所属模式：普通 / Skill 制作 / 画布 Agent / 本地 Skill 工作区。 */
    mode?: ChatSessionMode;
    /** Local Skill 绑定的本机 Skill 包根目录。 */
    localSkillRootPath?: string;
    /** Local Skill 权限：工作区沙箱 / 帮我批准 / 完全访问。 */
    localSkillPermission?: import('../utils/localSkillPermission').LocalSkillPermissionMode;
    /** Agent 会话绑定的画布项目；普通 Chat/Skill 会话可为空。 */
    projectId?: string | null;
    /** 同一会话切换项目后的上下文起点；此前消息仅用于展示，不再发送给 Agent。 */
    projectMessageStartIndex?: number;
    /** 与本画布会话绑定的创作计划；随聊天会话一起持久化。 */
    agentCreativeProject?: import('../utils/chatAgentCreativeProject').ChatAgentCreativeProject;
    /** 当前画布生产运行；消息中也保存快照，确保 SQLite 路径可恢复。 */
    agentProductionRun?: import('../utils/productionRun').ProductionRun;
    /** 会话级上下文日志（markdown）：主体/风格锚点、最近成品、已确认选择；每轮启动时注入系统提示。 */
    agentContextLog?: string;
    /** 对话附图打标签后的参考池，供文件抽屉和 Agent 回读。 */
    agentReferencePool?: ChatAgentReferencePoolItem[];
    /** 本对话绑定的画布 Skill；新对话为空，不跨对话继承。 */
    agentActiveSkillId?: string;
    /** 本对话实际使用的 Chat 模型。底栏和上下文缓存跟它，不跟后来新加的官方模型。 */
    chatModelId?: string;
    /** 官渠 DeepSeek / MiMo 最近一轮 usage，供底栏上下文圈显示 */
    officialContextUsage?: {
        promptTokens: number;
        cacheHitTokens: number;
        cacheMissTokens: number;
    };
}

export interface PromptItem {
    id: string;
    name: string;
    prompt: string;
}

export interface Character {
    id: string;
    name: string;
    imageUrl: string;  // Blob URL 或 HTTP URL
    description?: string;
    localCacheUrl?: string;
    localFilePath?: string;
    _assetId?: string;  // 关联的 assetStore ID（用于从 IndexedDB 恢复）
}

/** 资源库（Ai Role Library）单张素材的角色视角类型 */
export type AiRoleAssetType =
    | 'main'
    | 'front'
    | 'side'
    | 'back'
    | 'expression'
    | 'detail'
    | 'other';

export interface AiRoleLibraryAssetRef {
    id: string;
    name: string;
    path: string;
    kind: 'image';
    roleAssetType: AiRoleAssetType;
    label?: string;
}

export interface AiRoleLibraryItem {
    id: string;
    name: string;
    /** 叶子分类路径，如 ['当代现实','校园青春'] */
    categoryPath: string[];
    tags: string[];
    attributes: Record<string, string>;
    description?: string;
    demeanorPrompt?: string;
    /** 着装 / 造型等提示 */
    costumePrompt?: string;
    assets: AiRoleLibraryAssetRef[];
    createdAt: number;
    updatedAt: number;
}

/** 绑定已有素材时来自历史 / 画布的外部图源 */
export interface AiRoleExternalSource {
    id: string;
    label: string;
    url: string;
    /** 非 blob 的缩略图 URL（优先展示，避免失效 blob） */
    thumbnailUrl?: string;
    /** 画布 / 节点侧 IndexedDB 资源 id，便于 fetch 失败时取原图 */
    sourceAssetId?: string | null;
}

export interface StoryboardShot {
    id: string;
    scene_number: string;
    shot_number: string;
    shot_type: string;
    camera_angle: string;
    camera_movement: string;
    description: string;
    dialogue: string;
    sound_effects: string;
    duration: string;
    image_url?: string;
    video_url?: string;
}

export interface ViewState {
    x: number;
    y: number;
    zoom: number;
}

export interface ContextMenuState {
    fromBlankRightClick?: boolean;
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
    /** 拉线在空白处松手后弹出的创建菜单：预览线停在落点，仅点击桌面/选菜单项/Esc 关闭 */
    stickyConnectionMenu?: boolean;
}

export interface HistoryContextMenuState extends ContextMenuState {
    item: HistoryItem | null;
}

export interface ProgressState {
    visible: boolean;
    progress: number;
    status: string;
    type: 'import' | 'export';
}

export interface LocalServerConfig {
    imageSavePath: string;
    videoSavePath: string;
    convertPngToJpg: boolean;
    jpgQuality: number;
    pilAvailable?: boolean;
}

// 节点组相关类型
export interface NodeGroup {
    id: string;
    name: string;
    color: string;
    nodeIds: string[]; // 组内节点ID列表
    /** 是否处于「预览/折叠显示节点内容」状态（小眼睛按钮控制） */
    previewCollapsed?: boolean;
    /** 收纳态：为 true 时组内节点不参与画布渲染，仅保留连线与数据，用于节约性能 */
    collapsed?: boolean;
    /** 收纳态时，收纳夹在画布上的位置（可拖动） */
    collapsedX?: number;
    collapsedY?: number;
    /** 折叠展示：folder=收纳夹 | card=叠卡（默认 folder 兼容旧数据） */
    stackMode?: 'folder' | 'card';
    /** 叠卡展开时还原各节点布局 */
    stackRestoreLayout?: Array<{
        nodeId: string;
        x: number;
        y: number;
        width: number;
        height: number;
    }>;
    /** 打组氛围框（世界坐标）；未设置时由组内节点自动计算 */
    frameX?: number;
    frameY?: number;
    frameWidth?: number;
    frameHeight?: number;
    createdAt: number;
    updatedAt: number;
}

// 预设颜色（与参考图一致）
export const GROUP_COLORS = [
    '#ffffff', // 白色
    '#ef4444', // 红色
    '#f97316', // 橙色
    '#eab308', // 黄色
    '#22c55e', // 绿色
    '#06b6d4', // 青色
    '#3b82f6', // 蓝色
    '#8b5cf6', // 紫色
];

// ===== 本地缓存 manifest 类型 =====

export interface ManifestAsset {
    fileName: string;       // 相对路径，如 "images/20260209_a1b2c3d4.png"
    mimeType: string;
    size: number;
    cachedAt: number;
    remoteUrl?: string;
    contentHash?: string;   // 内容指纹，用于去重（相同内容不重复保存）
    /**
     * Phase3-A：临时 OSS 恢复元数据（带 expiresAt）。
     * 禁止把其中 URL 当作节点主展示 / 长期历史预览 / 离线恢复主源。
     */
    temporaryOssRestore?: {
        url: string;
        objectKey?: string;
        temporary: true;
        expiresAt?: number;
        cleanupToken?: string;
        recordedAt: number;
    };
}

export interface ManifestFile {
    version: string;
    /** Monotonic local write revision. Older manifests omit it and are treated as revision 0. */
    revision?: number;
    /** Asset ids deleted since older revisions, used to merge concurrent window writes safely. */
    deletedAssetIds?: string[];
    createdAt: string;
    updatedAt: string;
    assets: Record<string, ManifestAsset>;  // key = assetId
}

// 旧的类型定义（保留兼容性）
export interface CanvasGroup {
    id: string;
    label: string;
    color: string;
    nodeIds: string[];
    x: number;
    y: number;
    width: number;
    height: number;
    rect: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
}

export interface PendingGroup {
    nodeIds: string[];
    color: string;
    x: number;
    y: number;
    width: number;
    height: number;
    rect: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
}
