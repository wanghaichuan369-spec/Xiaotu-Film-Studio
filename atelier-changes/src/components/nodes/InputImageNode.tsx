import { useEraserModelSettings } from './inputImage/editor/useEraserModelSettings';
import { useCanvasHoverPlayback } from '../../app/canvasNodes/useCanvasHoverPlayback';
import { useCanvasSelectedPlayback } from '../../app/canvasNodes/useCanvasSelectedPlayback';
import { useCanvasNodePointerHover } from '../../app/canvasNodes/useCanvasNodePointerHover';
import { useFloatingToolbarPresence } from '../../app/canvasNodes/useFloatingToolbarPresence';
import { useCanvasNodeThumbSrc } from '../../hooks/useCanvasNodeThumbSrc';
import { startExpandImageTask, type ExpandImageTask } from '../../app/generation/expandImage/expandImagePublication';
import { captureRefreshCanvasWrites } from '../../app/generation/generationDocumentCanvasWrites';
import type { ExpandSubmissionContext } from '../../app/generation/expandImage/expandImageSubmission';
import { prepareErasedEditImageLayers } from "./inputImage/editor/prepareErasedEditImageLayers";
import { syncEditImageCompositePreview } from "./inputImage/editor/syncEditImageCompositePreview";
import { useEditImageMentionCandidates } from "./inputImage/editor/useEditImageMentionCandidates";

import { useEditImageModelPresentation } from './inputImage/editor/useEditImageModelPresentation';
import { useEditImageCompositeCommands } from './inputImage/editor/useEditImageCompositeCommands';
import { useEditImageReferenceList, useEditImageReferenceCommands } from './inputImage/editor/useEditImageReferences';
import { runInputImageEdit } from './inputImage/editor/runInputImageEdit';
import { useEditImageModelDefaults } from './inputImage/editor/useEditImageModelDefaults';
import type { InputImageNodeProps } from './inputImage/inputImageNodeTypes';
import { LayerSplitBoardNode } from './layerSplit/LayerSplitBoardNode';
import { ImageFusionBoardNode } from './imageFusion/ImageFusionBoardNode';
export type { InputImageNodeProps } from './inputImage/inputImageNodeTypes';
import { dispatchInputImageTool, type InputImageToolDispatchOptions } from "./inputImage/tools/dispatchInputImageTool";
import { InputImageColorPanels } from "./inputImage/tools/InputImageColorPanels";
import { useInputImageColorCommands } from "./inputImage/tools/useInputImageColorCommands";
import { InputImageAnglePanel, InputImageMovePanel, InputImageLightPanel, InputImagePortraitTexturePanel, InputImageMoodAdjustPanel, InputImagePanoramaPanel } from "./inputImage/tools/InputImageSpatialPanels";
import { RelightLivePreview } from "../UI/lightControl/RelightLivePreview";
import { relightPreviewMatchesOriginal } from "../UI/lightControl/relightLiveParams";
import { useInputImageSpatialCommands } from "./inputImage/tools/useInputImageSpatialCommands";
import { InputImageSplitPanels } from "./inputImage/tools/InputImageSplitPanels";
import { isNodeShellSideToolHit } from "../Canvas/canvasNodeWrapperHitTest";
import { useLayerSplit } from "./layerSplit/useLayerSplit";
import { LayerSplitPanel, LayerSplitMarqueeOverlay } from "./layerSplit/LayerSplitPanel";
import { useInputImageColorAdjustSource, useInputImageLutSource } from "./inputImage/media/useInputImageColorSources";
import { useInputImageToolShell } from "./inputImage/tools/useInputImageToolShell";
import { useInputImageToolSession } from "./inputImage/tools/useInputImageToolSession";
import { FaceRetouchDialog } from "../../features/faceRetouch/FaceRetouchDialog";
import { placeRetouchedImage } from "../../features/faceRetouch/placeResult";
import { useInputImageToolExclusion } from "./inputImage/tools/useInputImageToolExclusion";
import { useInputImageTextEdit } from "./inputImage/textEdit/useInputImageTextEdit";
import { useInputImageMarkers } from "./inputImage/markers/useInputImageMarkers";
import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
  useSyncExternalStore,
  memo,
} from "react";
import { createPortal, flushSync } from "react-dom";
import {
  Image as ImageIcon,
  Loader2,
  PenTool,
  MapPin,
  Lightbulb,
  Edit3,
  SlidersHorizontal,
  Scissors,
  Eraser,
  Film,
  Video,
  Move,
  Wand2,
  Trash2,
  Camera,
  MoreHorizontal,
  Download,
  Expand,
  Globe2,
  Grid3X3,
  Highlighter,
  LayoutGrid,
  ImageMinus,
} from "lucide-react";
import {
  AudioStripPlayer,
  InputImageAudioToolbar,
  InputImageAudioCropPanel,
} from "../UI";
import { downloadAudioAsMp3 } from "../../utils/audioToMp3";
import { showAppToast } from "../../utils/appToastBridge";
import {
  buildApiRequestFailureMessage,
  sanitizeGenerationApiErrorMessage,
} from "../../utils/apiGenerationErrorMessage";
import {
  INPUT_IMAGE_AUDIO_STRIP_SIZE,
  INPUT_IMAGE_AUDIO_TOOLBAR_TOP_OFFSET_PX,
  heightForAudioStripWidth,
} from "../../utils/inputImageAudioStrip";
import { readShotBreakdownClipWindow } from "../../utils/shotBreakdown";
import type {
  CanvasNode,
  MultiAngleConfig,
  Connection,
  CanvasData,
  ImageMarker,
  HistoryItem,
} from "../../types";
import { thumbnailStore } from "../../utils/thumbnailStore";
import { calcInputImageNodeDisplaySize } from "../../utils/imageOptimizer";
import { contentStore } from "../../utils/contentStore";
import { useInputImageMediaCommands } from "./inputImage/media/useInputImageMediaCommands";
import { importSelectedFile } from "./inputImage/media/fileImportEvents";
import {
  InputImageEmptyUploadButton,
  InputImageEmptyUploadHints,
  InputImageUploadBusyOverlay,
  InputImageUploadingState,
} from "./inputImage/InputImageUploadChrome";
import { canvasUploadAccept } from "../../utils/uploadFileMetadata";
import { useEditLayerHistory } from "./inputImage/layerHistory/useEditLayerHistory";
import { useLayerEraserSave } from "./inputImage/editWorkspace/useLayerEraserSave";
import { useInputMediaPaste } from "./inputImage/media/useInputMediaPaste";



import { useEditImageTask } from "../../app/generation/editImage/useEditImageTask";


import type { ApiConfig } from "../../config/api.types";
import {
  useLazyContent,
  invalidateLazyContentCacheForRef,
} from "../../hooks/useLazyContent";
import { createLogger } from "../../utils/logger";
import { getCanvasPanning, getLatestCanvasView, isCanvasViewInteracting, subscribeCanvasInteractionSettled } from "../../utils/canvasDragState";
import {
  canvasOriginalDisplayEdge,
  estimateCanvasOriginalBytes,
  getCanvasOriginalDecodeBudgetRev,
  releaseCanvasOriginalDecode,
  retainCanvasOriginalDecode,
  subscribeCanvasOriginalDecodeBudget,
} from "../../utils/canvasOriginalDecodeBudget";
import { createNode } from "../../utils/nodeFactory";
import { createLinkedImageInfoJsonNode } from "../../utils/imageInfoJson";
import { saveAnnotationAsDownstreamGenImage } from "../../utils/imageAnnotationSave";
import type { ImageAnnotationDocument } from "../../utils/imageAnnotationTypes";
import { requestCompactGenPromptAutoOpen } from "../../utils/compactGenPromptAutoOpen";
import {
  PORTRAIT_TEXTURE_NODE_NAME,
  type PortraitTextureSettings,
} from "../../utils/portraitTexture";
import {
  addMoodFaceFromBox,
  MOOD_ADJUST_NODE_NAME,
  normalizeMoodAdjustSettings,
  selectMoodFaceId,
  type MoodAdjustSettings,
} from "../../utils/moodAdjust";
import { MoodFaceBoxOverlay } from "../UI/MoodFaceBoxOverlay";
import {
  generateId,
  isTrustedSessionBlobUrl,
  releaseTransientBlobUrlIfUnprotected,
  type CropRect,
} from "../../utils/helpers";
import {
  executeGridSplitToNodes,
  executeFreeSplitToNodes,
  executeQuickGridSplitToNodes,
} from "../../utils/inputImageGridSplitActions";
import {
  buildExpandCompletionHistoryItem,
  buildEraseResultInputImagePatch,
  createEraseResultInputImageNode,
  getErasePreviewNodeName,
  isAuxImageResultInputImageNode,
  isAuxImageResultPending,
  isEraseResultInputImageNode,
  pickAuxGenerationOverlaySrc,
  shouldHideAuxPendingSourcePreview,
  prepareExpandPreviewDisplayUrls,
} from "../../utils/expandResultPreview";
import { xianyiRemoveBackgroundHttp } from "../../utils/xianyiRmbg";
import { getCanvasImageLoadingProps } from "../../utils/canvasImageDecodePriority";
import { canvasCapsuleToolbarClass } from "../../utils/selectionFrameStyles";
import { GenerationNodeOverlay } from "../UI/GenerationNodeOverlay";
import { setNodeGeneratingVisual } from "../../utils/canvasNodeGeneratingVisual";

import { MarkerLayer } from "./MarkerLayer";
import { CropSelectOverlay, type CropSelection } from "./CropSelectOverlay";
import { getLocalCropRecommendation } from "../../utils/cropAspectRatioRecommend";


import { referenceStripSlotTag } from "../../utils/referenceStripAtTag";
import {
  buildGenPromptTextAfterAtMentionSelect,
  dispatchGenPromptAtMentionApply,
} from "../../utils/atMentionPromptApply";


import { canvasNodePrefersOssDomDisplay, deriveInputImageOssOriginalUrl, ensureOssCanvasThumbDisplayUrl, getInputImageDisplayUrl, getInputImageOssRemoteUrl, isGlobalOssUrlOnlyNode, isInputImageGlobalOssCanvasNode, isLikelyImageDisplayUrl, isOssPublicHttpUrl, normalizeOssPublicHttpUrl, CROP_SPLIT_PENDING_SETTING_KEY, OSS_REMOTE_URL_SETTING_KEY, OSS_THUMBNAIL_URL_SETTING_KEY, OSS_UPLOADING_SETTING_KEY, pickInputImageOriginalLazyRef, pickInputImageOssOriginalUrl, probeHttpImageDimensionsForLayout, isLikelyOssThumbnailPixelSize, resolveGlobalOssThumbnailToOriginalUrl, resolveInputImageNodeContentForCrop } from "../../utils/globalOssMaterial";
import { getInputImageNodeMediaType, pickInputImageFullShellSeedDisplayUrl, resolveProjectCardThumbUrl } from "../../utils/canvasNodeThumbUrl";
import { shouldPreserveAnimatedImageDisplay } from "../../utils/animatedImageDisplay";
import { markCanvasNodeFullShellPainted } from "./CanvasLightShellBridge";
import { stashUploadLightboxMotion } from "./inputImage/UploadFullscreenView";
import {
  getRememberedCanvasNodeMediaSrc,
  rememberCanvasNodeMediaSrc,
  subscribeRememberedCanvasNodeMediaForNode,
} from "../../utils/canvasNodeMediaMemory";
import { resolveInputImageEditLightboxFromNodeSettings, patchInputImageAssetSettings } from "../../utils/editImageHistoryLocalCache";
import {
  LOCAL_CACHE_ASSET_SETTING_KEY,
  probeLocalOriginalImageDimensions,
} from "../../utils/historyLocalAssetResolve";
import { coerceCanvasMediaUrl, isVideoUrl } from "../../utils/image";
import {
  getCoverDisplayRectLocal,
  imageBoundsToCoverOverlayStyle,
  editImageLayerToOverlayStyle,
  getImageContainRectInBounds,
  imageFitRectToNodeDisplayRect,
  pointerEventToNaturalInCover,
  clampEditImageLayerBounds,
  type ImageBoundsRect,
} from "../../utils/imageCoverLayout";
import { EditImageRegionGeneratingOverlay } from "./EditImageRegionGeneratingOverlay";
import { prepareMergedEditImageLayers } from "./inputImage/editor/prepareMergedEditImageLayers";

import { getModelProviderDisplayLabel, truncateLabelHead3 } from "../../config/api.constants";
import { apiConfigManager } from "../../config";

import { shouldShowGatewayKeyPicker } from "../../utils/platformGroupTokens";
import { useOpenRouterSendPlatform } from "../../hooks/usePlatformGroupTokens";
import {
  saveModelSettings,
} from "../../utils/modelSettingsMemory";
import { resolveNodeApiKey } from "../../utils/nodeApiKeyResolver";
import {
  scrollDropdownMenuToSelected,
  DROPDOWN_OPTION_SELECTED_ATTR,
  DROPDOWN_OPTION_KEY_ATTR,
  GPT_IMAGE_2_MODEL_FAMILY_IDS,
  measureDropdownMenuMinWidth,
} from "../../utils/dropdownScrollToSelected";
import {
  compactGenImageOssToolbarLabel,
} from "../../utils/genImageToolbarLayout";
import { useDropdownScrollToSelected } from "../../hooks/useDropdownScrollToSelected";
import { STORAGE_KEYS } from "../../config/nodeDefaults";

import {
  applyOriginalImageDragExport,
  buildImageDragExportFileName,
  pickCanvasNodeOriginalExportUrl,
  preloadCanvasNodeDragExportBlob,
} from "../../utils/canvasImageDragExport";

import {
  type LightingSettings,
} from "../UI/LightControlPanel";
import { useInputImageToolOriginalUrl } from "../../hooks/useInputImageToolOriginalUrl";
import {
  resolveInputImageContentForLightbox,
  buildInputImageLightboxPayload,
} from "../../utils/inputImageLightbox";
import {
  markCompactLightboxHandled,
  makeLocalAssetLightboxUrl,
} from "../../utils/compactGenVersions";
import { subscribeMediaBlobInvalidation } from "../../utils/mediaBlobInvalidation";
import { colorAdjustToCssFilter } from "../../utils/colorAdjustProcessor";
import { mergeLutColorState } from "../../utils/lutProcessor";
import { MarkerEditPanel } from "../UI/MarkerEditPanel";
import { TextEditPanel } from "./TextEditPanel";
import { getDisplaySafeImageUrlSync } from "../../utils/blobSerialization";
import { extractResultUrls, parseErrorMessage, parseStatus, isPollTaskFailed, isPollTaskPendingStatus, isPollResponseStillInFlight, isTerminalSuccessStatus, isPollTaskTerminalFailureStatus } from "../../hooks/useGeneration/helpers";
import {
  fetchWithTauriProxy,
  isTauriEnvironment,
} from "../../utils/tauriProxy";
import {
  isGlobalOssUploadEnabled,
  isMediaHostingOssConfigured,
  isMediaHostingConfigured,
  getMediaHostingProvider,
  getMediaHostingNodeToggleLabel,
  getMediaHostingNodeToggleTitle,
  MEDIA_HOSTING_OSS_CONFIG_CHANGED_EVENT,
  type MediaHostingProvider,
} from "../../utils/mediaHostingOss";
import { SimpleVideoPlayer } from "../UI/SimpleVideoPlayer";
import { getNodeMediaFillClass, getViewportMediaShellClass } from "../../utils/viewportMediaShell";
import { useOssThumbZone } from "../../contexts/OssThumbViewportContext";
import { shouldShowOssViewportPlaceholder } from "../../utils/ossThumbViewport";
import { useMediaNodeLabelDeferEffect } from "../../utils/mediaNodeLabelDefer";
import {
  isCanvasLocalCacheMode,
  isTauriLocalOriginalImageUrl,
  isTauriLocalPreviewDisplayUrl,
} from "../../utils/canvasStorageMode";
import { cloneImageUrlToOwnedBlobUrl } from "../../utils/image";
import {
  pollFalUntilImages,
  throwIfFalTaskFailed,
} from "../../utils/falComflyApi";
import {
  resolveNanoBananaProComflyApiModelName,
  isGptImage2FalModel,
  isNanoBanana2FalModel,
  isGemini31FlashImageFalModel,
  isNanoBananaFalModel,
  isMuseImageFalModel,
} from "../../config/api.constants";
import {
  GPT_IMAGE_2_FAL_EDIT_API_PATH,
  resolveGptImage2FalImageUrls,
} from "../../utils/gptImage2Fal";
import {
  isGptImage2ApiModel,
  isGptImage2OfficialFormatModel,
  isGptImage2OfficialSizeUiModel,
  GPT_IMAGE_2_API_QUALITY_LABELS,
  GPT_IMAGE_2_API_QUALITY_OPTIONS,
  resolveGptImage2ApiQuality,
} from "../../utils/gptImage2OfficialSize";
import {
  NANO_BANANA_2_FAL_EDIT_API_PATH,
  resolveNanoBanana2FalAspectRatio,
  resolveNanoBanana2FalResolution,
} from "../../utils/nanoBanana2Fal";
import {
  NANO_BANANA_2_FLASH_FAL_EDIT_API_PATH,
  resolveGemini31FlashImageFalAspectRatio,
  resolveGemini31FlashImageFalResolution,
} from "../../utils/nanoBanana2FlashFal";
import {
  NANO_BANANA_FAL_EDIT_API_PATH,
  resolveNanoBananaFalAspectRatio,
} from "../../utils/nanoBananaFal";
import {
  resolveFalEnableWebSearch,
  resolveFalSafetyTolerance,
} from "../../utils/falNanoBananaCommon";
import { buildExpandToolImageConfigList, buildEditImageConfigList } from "../../utils/paintToolModelIds";

import { runLocalPreviewWork } from "../../utils/localPreviewWorkQueue";
import {
  extractFrameFromVideo,
  persistExtractedFrameForInputImage,
  stabilizeBlobUrlForVideoExtraction,
} from "../../utils/videoFrameExtract";
import { useVideoLutPreview } from "../../features/videoLut/useVideoLutPreview";

import { EditImageLayerStack } from "./inputImage/editWorkspace/EditImageLayerStack";
import { EditImageLayersPanel } from "./inputImage/layerPanel/EditImageLayersPanel";
import { areInputImageNodePropsEqual } from "./inputImageNodeMemo";
import { EditImagePortalMenu, EditImageEraserToolbar, EditImageLayerMoveSurface, EditImageLayerEraserMask, EDIT_IMAGE_RATIO_OPTIONS, type EditImageLayerRecord } from "./inputImage/inputImageEditImagePrimitives";
import {
  ERASER_MARK_PRESETS,
  DEFAULT_ERASER_SAVE_META,
} from "./inputImage/inputImageEraserConstants";
import { resolveEditImageDefaultModelId, paintToolDropdownBtnClass } from "./inputImage/utils/inputImageEditImageHelpers";
import {
  loadEraserResultWithDimensions,
  runSmartEraseWithMask,
} from "../../utils/smartEraseApi";
import { buildInputImageEditToolbarApi } from "./inputImage/buildInputImageEditToolbarApi";
import { buildInputImageEraserToolbarApi } from "./inputImage/buildInputImageEraserToolbarApi";
import { buildInputImageTopToolbarApi } from "./inputImage/buildInputImageTopToolbarApi";
import { InputImageEditBottomPanelLazy } from "./inputImage/InputImageEditBottomPanelLazy";
import { EditImageCanvasWorkspace } from "./inputImage/EditImageCanvasWorkspace";
import { EditImageTaskProgress } from "./inputImage/EditImageTaskProgress";
import { InputImageEraserToolPanelLazy } from "./inputImage/InputImageEraserToolPanelLazy";
import { InputImageTopToolbarLazy } from "./inputImage/InputImageTopToolbarLazy";
import { VideoFrameCapturePanel } from "./VideoFrameCapturePanel";
import { VideoDepthDialogLazy } from "../../features/videoDepth/VideoDepthDialogLazy";
import { ImageDepthProgressLazy } from "../../features/videoDepth/ImageDepthProgressLazy";
import { LocalMattingProgressLazy } from "../../features/localMatting/LocalMattingProgressLazy";
import { ImageCutoutLazy } from "../../features/imageCutout/ImageCutoutLazy";
import { JimengCutoutLazy } from "../../features/jimengCutout/JimengCutoutLazy";
import { JimengInterpolationLazy } from "../../features/jimengInterpolation/JimengInterpolationLazy";
import { JimengRecreateLazy } from "../../features/jimengRecreate/JimengRecreateLazy";
import { VideoAspectCropLazy } from "../../features/videoAspectCrop/VideoAspectCropLazy";
import { VideoTrimLazy } from "../../features/videoTrim/VideoTrimLazy";
import { VideoReverseLazy } from "../../features/videoReverse/VideoReverseLazy";
import { VideoExtractAudioLazy } from "../../features/videoExtractAudio/VideoExtractAudioLazy";
import { VideoCompressLazy } from "../../features/videoCompress/VideoCompressLazy";
import { VideoToGifLazy } from "../../features/videoToGif/VideoToGifLazy";
import { GenMediaAnnotationEditorLazy } from "./genImageVideo/GenMediaAnnotationEditorLazy";
import { CropSelectFullscreenEditorLazy } from "./genImageVideo/CropSelectFullscreenEditorLazy";
import { getCanvasZoomBandOpacity } from "../../utils/canvasZoomBandOpacity";
import { tUi, useUiLanguage } from '../../i18n/uiLanguage';


const logger = createLogger("InputImageNode");



function pickInputImageLightboxAssetId(node: CanvasNode): string {
  const st = (node.settings || {}) as Record<string, unknown>;
  return (
    (typeof st._localCacheAssetId === "string" &&
      st._localCacheAssetId.trim()) ||
    (typeof st._contentAssetId === "string" && st._contentAssetId.trim()) ||
    (typeof st._assetId === "string" && st._assetId.trim()) ||
    ""
  );
}

/** 橡皮工具模型名称回退：与智能扩图展示命名对齐（当配置未填写 modelName 时使用） */
const ERASER_MODEL_NAME_FALLBACK: Record<string, string> = {
  "nano-banana": "Nano Banana",
  "nano-banana-2": "Nano Banana Pro",
  "gemini-3.1-flash-image-preview": "Nano Banana 2",
  "gemini-nano-banana-2.1": "Nano Banana 2.1",
  "gemini-nano-banana-2.1-fal": "Nano Banana 2.1 - Fal",
  "gemini-nano-banana-3": "Nano Banana 3",
  "nano-banana-3-fal": "Nano Banana 3 - Fal",
  "gemini-3.1-flash-lite-image": "Nano Banana 2 Lite",
  "gpt-image": "GPT-4o Image",
  "gpt-image-1.5": "GPT Image 1.5",
  "gpt-image-2": "GPT Image 2",
  "gpt-image-2.5-sunburst": "GPT Image 2.5 Pro",
  "gpt-image-2.5-flare": "GPT Image 2.5 Fast",
  "gpt-image-2.6-sunburst": "GPT Image 2.6 Pro",
  "gpt-image-2.6-flare": "GPT Image 2.6 Fast",
  "gpt-image-2-all": "GPT Image 2 -All",
  "nano-banana-fal": "Nano Banana - Fal",
  "gemini-3.1-flash-image-preview-fal": "Nano Banana 2 - Fal",
  "gemini-3.1-flash-lite-image-fal": "Nano Banana 2 Lite - Fal",
  "nano-banana-2-fal": "Nano Banana Pro - Fal",
  "gpt-image-2-fal": "GPT Image 2 - Fal",
  "gpt-image-2.5-sunburst-fal": "GPT Image 2.5 Pro - Fal",
  "gpt-image-2.5-flare-fal": "GPT Image 2.5 Fast - Fal",
  "gpt-image-2.6-sunburst-fal": "GPT Image 2.6 Pro - Fal",
  "gpt-image-2.6-flare-fal": "GPT Image 2.6 Fast - Fal",
  "muse-image-fal": "Muse-Image - Fal",
  "mai-image-2.5-pro-fal": "MAI Image 2.5 Pro - Fal",
  "fibo-2-generate-fal": "Fibo 2.0 - Fal",
  "qwen-image-3-fal": "Qwen Image 3 - Fal",
  "minimax-h3-image-fal": "MiniMax H3 Image - Fal",
  "kling-v4-image-fal": "Kling Image V4 - Fal",
  "kling-v4-long-image-fal": "Kling V4 Long Image - Fal",
  "seedream-5.0-lite-fal": "Seedream 5.0 Lite - Fal",
  "seedream-5.0-pro-fal": "Seedream 5.0 Pro - Fal",
  "seedream-5.0-pro-us-fal": "Seedream 5.0 Pro US - Fal",
  "seedream-5.5-fal": "Seedream 5.5 - Fal",
  "grok-imagine-image-fal": "Grok-Imagine - Fal",
  "grok-imagine-image-quality-fal": "Grok-Quality - Fal",
  "grok-imagine-image-2.0-fal": "Grok-Imagine 2.0 - Fal",
  "wan-3.0": "Wan 3.0",
  "wan-3.0-prime": "Wan 3.0",
  "wan-3.0-fal": "Wan 3.0 Prime - Fal",
  "happy-horse-fal": "Happy Horse 1.0 - Fal",
  "vidu-q3-mix-fal": "Vidu Q3 Mix - Fal",
  "vidu-q3-turbo-fal": "Vidu Q3 Turbo - Fal",
  "vidu-q3-pro-fal": "Vidu Q3 Pro - Fal",
  "vidu-q4-fal": "Vidu Q4 - Fal",
  "seedance-2.0-fal": "Seedance 2.0 - Fal",
  "seedance-2.5-fal": "Seedance 2.5 - Fal",
  "seedance-2.5-fal-draft": "Seedance 2.5 草稿 - Fal",
  "seedance-2.5-flash-fal": "Seedance 2.5 Flash - Fal",
  "seedance-2.6-fal": "Seedance 2.6 - Fal",
  "seedance-2.0-fast-fal": "Seedance 2.0 Flash - Fal",
  "seedance-2.0-mini-fal": "Seedance 2.0 Mini - Fal",
};


const InputImageNodeComponent: React.FC<InputImageNodeProps> = ({
  documentSession,
  toolEntry,
  node,
  isDark,
  updateNode,
  viewZoom,
  view,
  canvasRef,
  canvasPortalRef,
  renderQuality = "high", // 默认高质量
  mediaContentInView = true,
  setInputImageContextMenu,
  setLightboxItem,
  setLightboxOpen,
  nodes,
  connections,
  setNodes,
  setConnections,
  setSelectedNodeId,
  setSelectedNodeIds,
  generateId: generateIdProp,
  apiConfigs = [],
  globalApiKey = "",
  setHistory,
  runEditImage,
  runExpandImage,
  setCroppingNodeId,
  visibleImageConfigs = [],
  expandImageConfigs,
  isCompactMode = false,
  isCompactUiMode = false,
  onCompactModeImageClick,
  hideAllInputImagePreviews = false,
  resolveMaterialLibraryDrop,
  getConnectedInputImages,
  getConnectedInputItems,
  materialLibraryTree = null,
  getMaterialLibraryPreviewUrl,
  activeDropdown = null,
  setActiveDropdown,
  selectedNodeId,
  focusEditActiveSourceNodeId = null,
  onStartCompactRefCanvasPick,
  compactRefCanvasPickTargetId = null,
  onDownloadSelected,
}) => {
    const uiLanguage = useUiLanguage();
  const {
    angle: [isAnglePanelOpen, setIsAnglePanelOpen],
    marker: [isMarkerMode, setIsMarkerMode],
    annotation: [isAnnotationOpen, setIsAnnotationOpen],
    crop: [isCropSelectMode, setIsCropSelectMode],
    eraser: [isEraserToolOpen, setIsEraserToolOpen],
    eraserPainting: [isEraserPainting, setIsEraserPainting],
    edit: [isEditImageToolOpen, setIsEditImageToolOpen],
    menu: [isToolsMenuOpen, setIsToolsMenuOpen],
    light: [isLightPanelOpen, setIsLightPanelOpen],
    portraitTexture: [isPortraitTexturePanelOpen, setIsPortraitTexturePanelOpen],
    faceRetouch: [isFaceRetouchOpen, setIsFaceRetouchOpen],
    moodAdjust: [isMoodAdjustPanelOpen, setIsMoodAdjustPanelOpen],
    move: [isMoveObjectPanelOpen, setIsMoveObjectPanelOpen],
    color: [isColorAdjustPanelOpen, setIsColorAdjustPanelOpen],
    lut: [isLutColorPanelOpen, setIsLutColorPanelOpen],
    videoDepth: [isVideoDepthDialogOpen, setIsVideoDepthDialogOpen],
    videoAspectCrop: [isVideoAspectCropOpen, setIsVideoAspectCropOpen],
    videoTrim: [isVideoTrimOpen, setIsVideoTrimOpen],
    videoReverse: [isVideoReverseOpen, setIsVideoReverseOpen],
    videoExtractAudio: [isVideoExtractAudioOpen, setIsVideoExtractAudioOpen],
    videoCompress: [isVideoCompressOpen, setIsVideoCompressOpen],
    videoToGif: [isVideoToGifOpen, setIsVideoToGifOpen],
    panorama: [isPanoramaPanelOpen, setIsPanoramaPanelOpen],
    grid: [isGridSplitModalOpen, setIsGridSplitModalOpen],
    gridSource: [gridSplitSourceUrl, setGridSplitSourceUrl],
    freeSplit: [isFreeSplitModalOpen, setIsFreeSplitModalOpen],
    freeSplitSource: [freeSplitSourceUrl, setFreeSplitSourceUrl],
    expand: [expandModalOpen, setExpandModalOpen],
    expandSource: [expandModalImageUrl, setExpandModalImageUrl],
    compare: [showCompareView, setShowCompareView],
    colorPreview: [colorAdjustPreviewParams, setColorAdjustPreviewParams],
    closeGridSplit, closeFreeSplit,
  } = useInputImageToolSession();
  const toolEntryOpened = useRef(false);
  useEffect(() => {
    if (toolEntry?.active === false) {
      setIsEraserToolOpen(false);
      setIsEraserPainting(false);
      setIsAnglePanelOpen(false);
      setIsEditImageToolOpen(false);
      return;
    }
    if (!toolEntry || toolEntryOpened.current) return;
    toolEntryOpened.current = true;
    if (toolEntry.tool === 'eraser') setIsEraserToolOpen(true);
    else if (toolEntry.tool === 'angle') setIsAnglePanelOpen(true);
    else {
      setEditImageMode('region');
      if (toolEntry.tool === 'repair') setEditImagePrompt('修复选中区域的模糊、瑕疵和细节，保持人物、构图、颜色与原图一致，避免改变未选中的内容。');
      setIsEditImageToolOpen(true);
    }
  }, [toolEntry, setIsEraserToolOpen, setIsEraserPainting, setIsAnglePanelOpen, setIsEditImageToolOpen]);
  const toolEntryWasVisible = useRef(false);
  const toolEntryVisible = toolEntry?.tool === 'angle' ? isAnglePanelOpen
    : toolEntry?.tool === 'eraser' ? isEraserToolOpen : isEditImageToolOpen;
  useEffect(() => {
    if (!toolEntry || toolEntry.active === false) return;
    if (toolEntryVisible) toolEntryWasVisible.current = true;
    else if (toolEntryWasVisible.current) {
      toolEntryWasVisible.current = false;
      toolEntry.onClose?.();
    }
  }, [toolEntry, toolEntryVisible]);
  const [moodDetectUi, setMoodDetectUi] = useState({ analyzing: false, picking: false });
  useEffect(() => {
    if (!isMoodAdjustPanelOpen) setMoodDetectUi({ analyzing: false, picking: false });
  }, [isMoodAdjustPanelOpen]);
  useEffect(() => {
    if (
      isPortraitTexturePanelOpen || isMoodAdjustPanelOpen || isColorAdjustPanelOpen ||
      isLightPanelOpen || isAnnotationOpen || isEraserToolOpen || isLutColorPanelOpen || isPanoramaPanelOpen
    ) setIsFaceRetouchOpen(false);
  }, [
    isPortraitTexturePanelOpen, isMoodAdjustPanelOpen, isColorAdjustPanelOpen, isLightPanelOpen,
    isAnnotationOpen, isEraserToolOpen, isLutColorPanelOpen, isPanoramaPanelOpen, setIsFaceRetouchOpen,
  ]);
  const moodAdjustDraft = useMemo(
    () => normalizeMoodAdjustSettings(node.settings?.moodAdjust),
    [node.settings?.moodAdjust],
  );
  const layerSplit = useLayerSplit({
    node,
    isImage: true,
    nodes,
    setNodes,
    setConnections,
    documentSession,
    setHistory,
    generateId: generateIdProp ?? generateId,
    setCroppingNodeId,
    resolveImageUrl: async () =>
      (await resolveInputImageNodeContentForCrop(node)) || "",
  });
  const isFocusEditActiveSource = focusEditActiveSourceNodeId === node.id;
  const [isDragging, setIsDragging] = useState(false);
  useEffect(() => {
    const resetFileDragHighlight = () => setIsDragging(false);
    window.addEventListener("dragend", resetFileDragHighlight, true);
    window.addEventListener("drop", resetFileDragHighlight, true);
    return () => {
      window.removeEventListener("dragend", resetFileDragHighlight, true);
      window.removeEventListener("drop", resetFileDragHighlight, true);
    };
  }, []);
  // 轻壳 → 完整节点时，mousedown 已落在 Thumb 上，本地选中需跟画布选中同步，否则工具栏要点第二次才出
  const [isSelected, setIsSelected] = useState(
    () => selectedNodeId === node.id,
  );
  // 顶栏跟画布选中，不跟本地 isSelected：侧边拖入后点击落在轻壳/外壳上会被当成外部点击，本地态会立刻被关掉
  const isCanvasSelected = selectedNodeId === node.id;
  const showSelectionChrome = isCanvasSelected || isSelected;
  const [isExtractingFrames, setIsExtractingFrames] = useState(false); // 【视频首尾帧】提取中
  const [isVideoFrameExtractOpen, setIsVideoFrameExtractOpen] = useState(false); // 【视频帧】提取方式菜单
  const [isCustomFrameCaptureOpen, setIsCustomFrameCaptureOpen] = useState(false);
  const [isJimengInterpolationOpen, setIsJimengInterpolationOpen] = useState(false);
  const [isJimengRecreateOpen, setIsJimengRecreateOpen] = useState(false);
  const handleExtractCustomFrames = useCallback(() => {
    setIsJimengInterpolationOpen(false);
    setIsJimengRecreateOpen(false);
    setIsVideoTrimOpen(false);
    setIsVideoReverseOpen(false);
    setIsVideoExtractAudioOpen(false);
    setIsVideoCompressOpen(false);
    setIsVideoToGifOpen(false);
    setIsVideoAspectCropOpen(false);
    setIsCustomFrameCaptureOpen(true);
  }, []);
  const [inputVideoFrameReady, setInputVideoFrameReady] = useState(false);
  /** 视频：默认只挂封面，悬停挂播放器；移出 1000ms 再卸 */
  const [eraserMaskBlob, setEraserMaskBlob] = useState<Blob | null>(null); // 【智能擦除】原图+彩色涂抹的合成图 PNG
  const [eraserSaveMeta, setEraserSaveMeta] = useState<{
    markColorNamesZh: string[];
  }>(() => ({ ...DEFAULT_ERASER_SAVE_META }));
  const [eraserBrushWidth, setEraserBrushWidth] = useState(32); // 【新增】笔刷大小
  const eraserImageConfigList = useMemo(
    () => buildEditImageConfigList(expandImageConfigs ?? apiConfigs),
    [
      expandImageConfigs,
      apiConfigs,
    ],
  );
  const {
    eraserModelId,
    setEraserModelId,
    eraserRatio,
    setEraserRatio,
    eraserResolution,
    setEraserResolution,
    eraserGptImageQuality,
    setEraserGptImageQuality,
    eraserGenSettings,
    setEraserGenSettings,
    eraserResolutionOptions,
    applyEraserModelSelection,
  } = useEraserModelSettings(node, updateNode, eraserImageConfigList, isEraserToolOpen);
  const [eraserGenUseAliyunOss, setEraserGenUseAliyunOss] = useState(() =>
    Boolean(
      (node.settings as Record<string, unknown> | undefined)?.genUseAliyunOss,
    ),
  );
  const [eraserGlobalOssEnabled, setEraserGlobalOssEnabled] = useState(() =>
    isGlobalOssUploadEnabled(),
  );
  const [eraserOssConfigured, setEraserOssConfigured] = useState(() =>
    isMediaHostingConfigured(),
  );
  const [eraserMediaHostingLabel, setEraserMediaHostingLabel] = useState(() =>
    getMediaHostingNodeToggleLabel(getMediaHostingProvider()),
  );
  const [isErasing, setIsErasing] = useState(false);
  const [eraseError, setEraseError] = useState<string | null>(null);
  const [editImageModelId, setEditImageModelId] = useState<string>("");
  const [editImageMode, setEditImageMode] = useState<"whole" | "region">(
    "whole",
  );
  const [editImageRatio, setEditImageRatio] = useState<string>("Auto");
  const [editImageResolution, setEditImageResolution] =
    useState<string>("Auto");
  const [editImageGenUseAliyunOss, setEditImageGenUseAliyunOss] = useState(() =>
    Boolean(
      (node.settings as Record<string, unknown> | undefined)?.genUseAliyunOss,
    ),
  );
  const [editImageGlobalOssEnabled, setEditImageGlobalOssEnabled] = useState(
    () => isGlobalOssUploadEnabled(),
  );
  const [editImageOssConfigured, setEditImageOssConfigured] = useState(() =>
    isMediaHostingConfigured(),
  );
  const [editImageMediaHostingLabel, setEditImageMediaHostingLabel] = useState(
    () => getMediaHostingNodeToggleLabel(getMediaHostingProvider()),
  );
  const [editImageMediaHostingProvider, setEditImageMediaHostingProvider] =
    useState<MediaHostingProvider>(() => getMediaHostingProvider());
  const [eraserMediaHostingProvider, setEraserMediaHostingProvider] =
    useState<MediaHostingProvider>(() => getMediaHostingProvider());
  const nodeSettingsRef = useRef(node.settings);
  useEffect(() => {
    nodeSettingsRef.current = node.settings;
  }, [node.settings]);
  const [editImagePrompt, setEditImagePrompt] = useState<string>("");
  const [editImagePromptExpandControl, setEditImagePromptExpandControl] =
    useState<React.ReactNode>(null);
  const [editImageLayerOpacity, setEditImageLayerOpacity] = useState(100);
  /** 局部模式：用户完成一次有效框选后才为 true（推荐比例条 / 底部面板） */
  const [editImageRegionConfirmed, setEditImageRegionConfirmed] =
    useState(false);
  const editImagePromptRef = useRef<HTMLDivElement>(null);
  const editImageModelBtnRef = useRef<HTMLButtonElement>(null);
  const editImageQualityBtnRef = useRef<HTMLButtonElement>(null);
  const editImageGpt2FmtBtnRef = useRef<HTMLButtonElement>(null);
  const eraserModelBtnRef = useRef<HTMLButtonElement>(null);
  const eraserResolutionBtnRef = useRef<HTMLButtonElement>(null);
  const dropdownCloseSuppressUntilRef = useRef(0);
  const suppressDropdownCloseBriefly = useCallback(() => {
    dropdownCloseSuppressUntilRef.current = performance.now() + 120;
  }, []);
  const editImageBottomAnchorRef = useRef<HTMLDivElement>(null);
  const editImageToolsAnchorRef = useRef<HTMLDivElement>(null);
  const editImageLayersAnchorRef = useRef<HTMLDivElement>(null);
  const editImageWheelContainerRef = useRef<HTMLDivElement>(null);
  const { snapshot: editImageTaskState, claim: claimEditTask, channel: editImageTaskChannel } = useEditImageTask(documentSession, node.id);
  const isEditingImage = editImageTaskState.busy;
  const [editImageError, setEditImageError] = useState<string | null>(null);
  const [editImageLayersPanelOpen, setEditImageLayersPanelOpen] =
    useState(true);
  const [selectedEditLayerId, setSelectedEditLayerId] = useState<string | null>(
    null,
  );
  const [isEditImageEraserPainting, setIsEditImageEraserPainting] =
    useState(false);
  const [isEditImageLayerMoveMode, setIsEditImageLayerMoveMode] =
    useState(false);
  const [editImageLayerDragPreview, setEditImageLayerDragPreview] = useState<{
    layerId: string;
    bounds: ImageBoundsRect;
  } | null>(null);
  const [editImageLayerEraserBlob, setEditImageLayerEraserBlob] =
    useState<Blob | null>(null);
  const [editImageEraserOpacity, setEditImageEraserOpacity] = useState(85);
  const [editImageEraserFeather, setEditImageEraserFeather] = useState(24);
  const editImageGeneratingSelection = editImageTaskState.selection;
  const [isMergingEditLayers, setIsMergingEditLayers] = useState(false);
  const [editImageEraserResetKey, setEditImageEraserResetKey] = useState(0);
  const [editImageEraserReadyLayerKey, setEditImageEraserReadyLayerKey] =
    useState<string | null>(null);
  const [isEditImageLayerErasing, setIsEditImageLayerErasing] = useState(false);
  const editLayerHistory = useEditLayerHistory({ node, document: documentSession, setNodes, updateNode,
    onHistoryApplied: () => {
      setEditImageEraserReadyLayerKey(null);
      setEditImageEraserResetKey((k) => k + 1);
    },
  });
  const prepareEditLayerSave = useLayerEraserSave({
    node, document: documentSession, replace: editLayerHistory.replaceContent, report: setEditImageError,
  });
  const editLayersCanUndo = editLayerHistory.canUndo;
  const editLayersCanRedo = editLayerHistory.canRedo;
  const { markers, isMarkerEditOpen, editingMarkerId, editingMarkerSnapshot,
    handleMarkersChange, handleMarkerEdit, handleMarkerSave, handleMarkerLevelChange,
    closeMarkerEditor } = useInputImageMarkers(node, updateNode);
  const { isTextEditPanelOpen, setIsTextEditPanelOpen, handleTextEditStateChange,
    clearTextEditSaved } = useInputImageTextEdit(node, updateNode);
  /** 扩图模态：cloneImageUrlToOwnedBlobUrl 产生的自持有 blob URL，关闭时需显式 revoke */
  const expandModalOwnedBlobRef = useRef<string | null>(null);
  const [expandGenerating, setExpandGenerating] = useState(false);
  const [isXianyiRembgProcessing, setIsXianyiRembgProcessing] = useState(false);
  const [isImageDepthProcessing, setIsImageDepthProcessing] = useState(false);
  const [isImageCutoutOpen, setIsImageCutoutOpen] = useState(false);
  const [isLocalMattingProcessing, setIsLocalMattingProcessing] = useState(false);
  const [isJimengCutoutOpen, setIsJimengCutoutOpen] = useState(false);
  const pendingExpandRef = useRef<ExpandImageTask | null>(null);

  const isToolbarHoveredRef = useRef(false); // 顶部工具条悬停：抑制节点 X / 连线「+」（ref 避免悬停触发整树重渲染）
  const [appliedContent, setAppliedContent] = useState<string | null>(null); // 应用调色后的结果，在父节点 state 同步前先显示此内容
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 }); // 【新增】容器实际尺寸
  const [actualImageSize, setActualImageSize] = useState({
    width: 0,
    height: 0,
  }); // 【新增】实际图片尺寸（naturalWidth/Height）
  // 【移植旧版本】移除视频缩略图相关state
  const [canvasDisplaySrc, setCanvasDisplaySrc] = useState<string | null>(null); // 【性能】blob URL 大图的画布显示用缩略图
  const [canvasDisplayPending, setCanvasDisplayPending] = useState(() =>
    Boolean(
      (node.settings as Record<string, unknown> | undefined)
        ?._useCanvasPreviewDisplay ||
      (node.settings as Record<string, unknown> | undefined)
        ?._tableEditorSourceNodeId,
    ),
  );
  const canvasDisplaySrcRef = useRef<string | null>(null); // 用于 cleanup revoke
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nodeRef = useRef<HTMLDivElement>(null);
  const imageContainerRef = useRef<HTMLDivElement>(null); // 【新增】图片容器引用
  const imageElementRef = useRef<HTMLImageElement>(null); // 【裁剪框选】图片元素引用，用于精确坐标换算
  const lastImageContentRef = useRef<string | null>(null); // 【新增】记录上一次的图片内容
  /** 已尝试把 preview 像素 imageSize 纠正为原图尺寸的 content key，避免探测失败时死循环 */
  const thumbSizeFixAttemptedRef = useRef<string | null>(null);
  const latestNodeSettingsRef = useRef(node.settings);
  latestNodeSettingsRef.current = node.settings;
  /** 异步测尺寸回调写回前比对，防止换图后旧图的迟到结果覆盖新框 */
  const latestNodeContentRef = useRef(node.content);
  latestNodeContentRef.current = node.content;
  const dragExportBlobRef = useRef<Blob | null>(null);
  /** Alt 按住时才允许拖出桌面，避免与画布拖节点冲突 */
  const [isAltKeyHeld, setIsAltKeyHeld] = useState(false);
  const lastAppliedResultRef = useRef<string | null>(null); // 上次应用调色的 resultDataUrl，用于判断 node.content 变化是否来自应用
  const videoRef = useRef<HTMLVideoElement | null>(null); // 【视频帧】读取播放器当前播放时间
  const videoFrameExtractMenuRef = useRef<HTMLButtonElement | null>(null);
  const toolsMenuRef = useRef<HTMLButtonElement | null>(null);

  // 图片输入节点：画布常态用 preview（约 512px），编辑/抠图/擦除时按需原图；灯箱仍直读 contentStore 原图
  const disableThumbnailCreationOnImport = Boolean(
    node.settings?.disableThumbnailCreationOnImport,
  );
  const localInputImagePreviewHidden = Boolean(
    (node.settings as Record<string, unknown>)?.inputImagePreviewHidden,
  );
  const inputImagePreviewHidden =
    localInputImagePreviewHidden || hideAllInputImagePreviews;
  const useCanvasPreviewDisplay = Boolean(
    (node.settings as Record<string, unknown>)?._useCanvasPreviewDisplay ||
    (node.settings as Record<string, unknown>)?._tableEditorSourceNodeId,
  );
  const preserveAnimatedDisplay = useMemo(
    () => shouldPreserveAnimatedImageDisplay(node),
    [node.content, node.nodeName, node.settings],
  );
  /** 裁切/标记/调色/擦除等需要原图像素；画布浏览态仅用 preview（约 512px）减轻 GPU 与内存 */
  const needsOriginalPixels = useMemo(
    () =>
      isFocusEditActiveSource ||
      isMarkerMode ||
      isAnnotationOpen ||
      isCropSelectMode ||
      isVideoAspectCropOpen ||
      isEditImageToolOpen ||
      isEditingImage ||
      isEditImageEraserPainting ||
      isEraserToolOpen ||
      isEraserPainting ||
      isLightPanelOpen ||
      isPortraitTexturePanelOpen ||
      isMoodAdjustPanelOpen ||
      isTextEditPanelOpen ||
      isMoveObjectPanelOpen ||
      isColorAdjustPanelOpen ||
      isLutColorPanelOpen ||
      isPanoramaPanelOpen ||
      isGridSplitModalOpen ||
      isFreeSplitModalOpen ||
      expandModalOpen ||
      layerSplit.isActive ||
      layerSplit.isSubmitting,
    [
      isFocusEditActiveSource,
      isMarkerMode,
      isAnnotationOpen,
      isCropSelectMode,
      isVideoAspectCropOpen,
      isEditImageToolOpen,
      isEditingImage,
      isEditImageEraserPainting,
      isEraserToolOpen,
      isEraserPainting,
      isLightPanelOpen,
      isPortraitTexturePanelOpen,
      isMoodAdjustPanelOpen,
      isTextEditPanelOpen,
      isMoveObjectPanelOpen,
      isColorAdjustPanelOpen,
      isLutColorPanelOpen,
      isPanoramaPanelOpen,
      isGridSplitModalOpen,
      isFreeSplitModalOpen,
      expandModalOpen,
      layerSplit.isActive,
      layerSplit.isSubmitting,
    ],
  );
  const [animatedOriginalAllowed, setAnimatedOriginalAllowed] = useState(false);
  const originalBudgetRev = useSyncExternalStore(
    subscribeCanvasOriginalDecodeBudget,
    getCanvasOriginalDecodeBudgetRev,
    getCanvasOriginalDecodeBudgetRev,
  );
  /** 轻壳已经画出的地址。旧项目完整壳的 content 链可能还是空的，顶栏仍要跟着这张图出现。 */
  const subscribeRememberedThumb = useCallback(
    (onStoreChange: () => void) => subscribeRememberedCanvasNodeMediaForNode(node.id, onStoreChange),
    [node.id],
  );
  const rememberedThumbUrl = useSyncExternalStore(
    subscribeRememberedThumb,
    () => getRememberedCanvasNodeMediaSrc(node.id),
    () => "",
  );
  // 本地缓存的画面经常只活在轻壳。完整壳用同一条地址，工具面板才能和 OSS 一样打开。
  const canvasThumb = useCanvasNodeThumbSrc(node);
  const loadCanvasOriginal =
    needsOriginalPixels || (preserveAnimatedDisplay && animatedOriginalAllowed);
  useEffect(() => {
    if (!preserveAnimatedDisplay && !needsOriginalPixels) {
      releaseCanvasOriginalDecode(node.id);
      setAnimatedOriginalAllowed(false);
      return;
    }
    const sync = () => {
      if (!needsOriginalPixels && isCanvasViewInteracting()) return;
      const view = getLatestCanvasView();
      const dpr = typeof window !== "undefined" ? window.devicePixelRatio : 1;
      const edge = canvasOriginalDisplayEdge(node.width || 0, node.height || 0, view.zoom, dpr);
      const bytes = estimateCanvasOriginalBytes(node.width || 0, node.height || 0);
      const ok = retainCanvasOriginalDecode(node.id, needsOriginalPixels, edge, bytes);
      const next = needsOriginalPixels || ok;
      setAnimatedOriginalAllowed((prev) => (prev === next ? prev : next));
    };
    sync();
    return subscribeCanvasInteractionSettled(sync);
  }, [preserveAnimatedDisplay, needsOriginalPixels, node.id, node.width, node.height, originalBudgetRev]);
  useEffect(() => () => releaseCanvasOriginalDecode(node.id), [node.id]);
  const preferEagerImageDecode = useMemo(
    () => selectedNodeId === node.id || isSelected || needsOriginalPixels,
    [selectedNodeId, node.id, isSelected, needsOriginalPixels],
  );
  const canvasImageLoadingProps = useMemo(
    () => getCanvasImageLoadingProps(preferEagerImageDecode),
    [preferEagerImageDecode],
  );
  // Embedded tools already own decoded-safe original pixels; keep Canvas cache resolution out of this session.
  const toolImageSource = toolEntry ? node.content || undefined : undefined;
  const shouldLoadInputImageMedia =
    !toolImageSource && !localInputImagePreviewHidden && !hideAllInputImagePreviews;
  const blobRecoveryAssetIds = useMemo(() => {
    const st = node.settings as
      | {
          _localCacheAssetId?: string;
          _assetId?: string;
          _contentAssetId?: string;
        }
      | undefined;
    const id =
      (node as { _contentAssetId?: string })._contentAssetId ||
      st?._localCacheAssetId ||
      st?._contentAssetId ||
      st?._assetId;
    return id ? [id] : undefined;
  }, [node.settings, (node as { _contentAssetId?: string })._contentAssetId]);

  const localCacheAssetId = blobRecoveryAssetIds?.[0];

  const settingsBlobFallback = useMemo(() => {
    const u = String(
      (node.settings as Record<string, unknown> | undefined)?._blobUrl || "",
    ).trim();
    if (u.startsWith("blob:") && !isTrustedSessionBlobUrl(u)) return "";
    if (u.startsWith("blob:") || u.startsWith("data:image")) return u;
    return "";
  }, [node.settings]);

  const canvasDisplayPreviewUrl = useMemo(() => {
    const u = String(
      (node.settings as Record<string, unknown> | undefined)
        ?._canvasDisplayPreviewUrl || "",
    ).trim();
    if (!u) return "";
    if (u.startsWith("blob:") && !isTrustedSessionBlobUrl(u)) return "";
    if (u.startsWith("blob:") || u.startsWith("data:image")) return u;
    // 本地缓存：轻壳写入的 convertFileSrc preview 必须可直接绑 <img>
    if (isTauriLocalPreviewDisplayUrl(u)) return u;
    if (isTauriLocalOriginalImageUrl(u)) return "";
    return "";
  }, [node.settings]);

  const [localCacheDisplayUrl, setLocalCacheDisplayUrl] = useState<
    string | null
  >(() => {
    // 轻壳升完整壳：首帧沿用轻壳同源缩略图，避免空态「选择文件」再闪原图
    if (!isCanvasLocalCacheMode()) return null;
    return pickInputImageFullShellSeedDisplayUrl(node) || null;
  });
  const [localCacheOriginalUrl, setLocalCacheOriginalUrl] = useState<
    string | null
  >(null);
  const [localCacheDisplayPending, setLocalCacheDisplayPending] =
    useState(false);
  const [localCacheOriginalPending, setLocalCacheOriginalPending] =
    useState(false);
  const [localCacheResolveAttempted, setLocalCacheResolveAttempted] =
    useState(false);
  const localCacheDisplayUrlRef = useRef<string | null>(null);
  const lastGoodDisplayUrlRef = useRef("");
  const [mediaBlobEpoch, setMediaBlobEpoch] = useState(0);

  useEffect(
    () => subscribeMediaBlobInvalidation(() => setMediaBlobEpoch((e) => e + 1)),
    [],
  );

  const clearLocalCacheDisplayRef = useCallback(() => {
    localCacheDisplayUrlRef.current = null;
  }, []);

  /** 本地缓存模式：只绑 preview；交互中延期解析，避免平移时读盘原图 */
  useEffect(() => {
    if (!localCacheAssetId || !shouldLoadInputImageMedia) {
      clearLocalCacheDisplayRef();
      setLocalCacheDisplayUrl(null);
      setLocalCacheDisplayPending(false);
      setLocalCacheResolveAttempted(false);
      return;
    }

    let cancelled = false;
    setLocalCacheDisplayPending(true);

    const runResolve = () => {
      if (cancelled) return;
      void (async () => {
        try {
          const { localCacheManager } =
            await import("../../hooks/useCacheDirectory");
          await localCacheManager.ensureRestored();
          if (!localCacheManager.isAvailable()) {
            return;
          }
          const { ensureLocalPreviewDisplayUrl } =
            await import("../../utils/historyLocalAssetResolve");
          const mediaKind = String(
            (node.settings as { mediaType?: string } | undefined)?.mediaType ||
              "",
          ).trim();
          // 视频：只解析封面图，禁止把 mp4 convertFileSrc 当展示 URL
          const nextUrl = await ensureLocalPreviewDisplayUrl(
            localCacheAssetId,
            {
              maxDim: 256,
              allowVideoOriginal: mediaKind !== "video",
            },
          );
          if (cancelled) return;
          if (nextUrl?.startsWith("blob:")) {
            localCacheDisplayUrlRef.current = nextUrl;
            const { registerDisplayUrlAssetId } =
              await import("../../utils/helpers");
            registerDisplayUrlAssetId(nextUrl, localCacheAssetId);
          }
          // 无 preview 时保留轻壳种子，禁止升壳后清空再闪空态
          setLocalCacheDisplayUrl(
            nextUrl ||
              pickInputImageFullShellSeedDisplayUrl(node) ||
              getRememberedCanvasNodeMediaSrc(node.id) ||
              null,
          );
          // 图片/视频都把盘上 preview 写回 settings，供下游参考条 syncDisplay 秒显（对齐 19-特稳）
          if (nextUrl) {
            rememberCanvasNodeMediaSrc(node.id, nextUrl);
            const existingPreview = String(
              (node.settings as Record<string, unknown> | undefined)
                ?._canvasDisplayPreviewUrl || "",
            ).trim();
            if (existingPreview !== nextUrl) {
              const { isTauriLocalPreviewDisplayUrl } =
                await import("../../utils/canvasStorageMode");
              const { acceptCanvasLightShellDisplayUrl } =
                await import("../../utils/canvasDisplayLoadPolicy");
              const safePreview =
                (isTauriLocalPreviewDisplayUrl(nextUrl) ? nextUrl : "") ||
                acceptCanvasLightShellDisplayUrl(nextUrl);
              if (!safePreview) {
                /* preview 未就绪或非轻壳 URL：只更新 React 展示态 */
              } else if (mediaKind === "video") {
                const { isLikelyImageDisplayUrl } =
                  await import("../../utils/globalOssMaterial");
                if (isLikelyImageDisplayUrl(safePreview)) {
                  const existingPoster = String(
                    node.videoPosterUrl ||
                      (node.settings as Record<string, unknown> | undefined)
                        ?.videoPosterUrl ||
                      "",
                  ).trim();
                  const shouldWritePoster =
                    !existingPoster ||
                    existingPoster === safePreview ||
                    !isLikelyImageDisplayUrl(existingPoster);
                  updateNode(node.id, {
                    ...(shouldWritePoster
                      ? { videoPosterUrl: safePreview }
                      : {}),
                    settings: {
                      ...(node.settings || {}),
                      ...(shouldWritePoster
                        ? { videoPosterUrl: safePreview }
                        : {}),
                      _canvasDisplayPreviewUrl: safePreview,
                      _useCanvasPreviewDisplay: true,
                    },
                  });
                }
              } else {
                updateNode(node.id, {
                  settings: {
                    ...(node.settings || {}),
                    _canvasDisplayPreviewUrl: safePreview,
                    _useCanvasPreviewDisplay: true,
                  },
                });
              }
            }
          }
        } catch {
          // 解析失败时保留轻壳种子，避免升壳后闪「选择文件」空态
          if (!cancelled) {
            const seed =
              pickInputImageFullShellSeedDisplayUrl(node) ||
              getRememberedCanvasNodeMediaSrc(node.id) ||
              null;
            setLocalCacheDisplayUrl(seed);
          }
        } finally {
          if (!cancelled) {
            setLocalCacheDisplayPending(false);
            setLocalCacheResolveAttempted(true);
          }
        }
      })();
    };

    let unsubInteract: (() => void) | undefined;
    void import("../../utils/canvasDragState").then(
      ({ isCanvasViewInteracting, subscribeCanvasViewInteracting }) => {
        if (cancelled) return;
        if (isCanvasViewInteracting()) {
          unsubInteract = subscribeCanvasViewInteracting((active) => {
            if (!active) runResolve();
          });
          return;
        }
        runResolve();
      },
    );

    return () => {
      cancelled = true;
      unsubInteract?.();
    };
  }, [
    localCacheAssetId,
    mediaContentInView,
    renderQuality,
    shouldLoadInputImageMedia,
    node.id,
    (node.settings as { mediaType?: string } | undefined)?.mediaType,
    isCanvasLocalCacheMode(),
    mediaBlobEpoch,
  ]);

  /** 已解析的 React 预览态写回 settings，让下游连线参考条能 syncDisplay（避免只活在组件 state） */
  const settingsCanvasPreviewUrl = String(
    (node.settings as Record<string, unknown> | undefined)
      ?._canvasDisplayPreviewUrl || "",
  ).trim();
  useEffect(() => {
    if (
      !isCanvasLocalCacheMode() ||
      !localCacheAssetId ||
      !localCacheDisplayUrl
    )
      return;
    if (settingsCanvasPreviewUrl === localCacheDisplayUrl) return;
    let cancelled = false;
    void (async () => {
      try {
        const { isTauriLocalPreviewDisplayUrl } =
          await import("../../utils/canvasStorageMode");
        const { acceptCanvasLightShellDisplayUrl } =
          await import("../../utils/canvasDisplayLoadPolicy");
        const safePreview =
          (isTauriLocalPreviewDisplayUrl(localCacheDisplayUrl)
            ? localCacheDisplayUrl
            : "") || acceptCanvasLightShellDisplayUrl(localCacheDisplayUrl);
        if (
          cancelled ||
          !safePreview ||
          settingsCanvasPreviewUrl === safePreview
        )
          return;
        updateNode(node.id, {
          settings: {
            ...(node.settings || {}),
            _canvasDisplayPreviewUrl: safePreview,
            _useCanvasPreviewDisplay: true,
          },
        });
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    localCacheAssetId,
    localCacheDisplayUrl,
    settingsCanvasPreviewUrl,
    node.id,
    node.settings,
    updateNode,
  ]);

  /** 本地缓存 + 工具态：按需读盘原图，避免工具内仍显示 256px 缩略图 */
  useEffect(() => {
    if (
      toolImageSource ||
      !localCacheAssetId ||
      !loadCanvasOriginal ||
      !isCanvasLocalCacheMode()
    ) {
      setLocalCacheOriginalUrl(null);
      setLocalCacheOriginalPending(false);
      return;
    }

    let cancelled = false;
    setLocalCacheOriginalPending(true);

    void (async () => {
      try {
        const { readLocalOriginalAssetAsUrl, resolveLocalCachedDisplayUrls } =
          await import("../../utils/historyLocalAssetResolve");
        let nextUrl = await readLocalOriginalAssetAsUrl(localCacheAssetId);
        if (!nextUrl) {
          const cached = await resolveLocalCachedDisplayUrls(localCacheAssetId);
          nextUrl = cached?.originalUrl ?? null;
        }
        if (cancelled) return;
        if (nextUrl?.startsWith("blob:")) {
          const { registerDisplayUrlAssetId } =
            await import("../../utils/helpers");
          registerDisplayUrlAssetId(nextUrl, localCacheAssetId);
        }
        setLocalCacheOriginalUrl(nextUrl);
      } catch {
        if (!cancelled) setLocalCacheOriginalUrl(null);
      } finally {
        if (!cancelled) setLocalCacheOriginalPending(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [toolImageSource, localCacheAssetId, loadCanvasOriginal, node.id, mediaBlobEpoch]);

  useEffect(() => {
    return () => {
      clearLocalCacheDisplayRef();
    };
  }, [clearLocalCacheDisplayRef]);

  const mediaCommands = useInputImageMediaCommands({
    node, connections, setNodes, updateNode, document: documentSession,
    resolveMaterialLibraryDrop,
    onIntrinsic: setActualImageSize,
    onLocalPreview: (previewUrl) => {
      localCacheDisplayUrlRef.current = previewUrl;
      setLocalCacheDisplayUrl(previewUrl);
      setLocalCacheDisplayPending(false);
      setLocalCacheResolveAttempted(true);
    },
  });
  const {
    commit: commitInputImageMediaChange,
    persistLocal: persistReplacedMediaToLocalCache,
    importClipboard: importClipboardMedia,
    importFile: importInputFile,
    importTransfer: importInputTransfer,
    pickNativeFile: pickNativeInputFile,
  } = mediaCommands;

  const uploadSettings = (node.settings as Record<string, unknown> | undefined) || {};
  const alreadyHosted =
    /^https?:\/\//i.test(String(node.content || "")) ||
    /^https?:\/\//i.test(String(uploadSettings._ossRemoteUrl || ""));
  const isOssUploading =
    Boolean(uploadSettings[OSS_UPLOADING_SETTING_KEY]) && !alreadyHosted;
  const isCropSplitPending = Boolean(
    (node.settings as Record<string, unknown> | undefined)?.[
      CROP_SPLIT_PENDING_SETTING_KEY
    ],
  );
  const clearedStaleUploadFlagsRef = useRef(false);
  useEffect(() => {
    if (clearedStaleUploadFlagsRef.current) return;
    const st = (node.settings || {}) as Record<string, unknown>;
    const stale =
      Boolean(st[OSS_UPLOADING_SETTING_KEY]) ||
      Boolean(st._dropPreviewPending) ||
      Boolean(st[CROP_SPLIT_PENDING_SETTING_KEY]);
    if (!stale) return;
    // 分辨率已经记下，说明这张图早就传完了。本地缓存打开不会走打开时清洗，标记会一直留着。
    if (!String(st.imageSize || "").trim()) return;
    clearedStaleUploadFlagsRef.current = true;
    updateNode(node.id, {
      settings: {
        ...node.settings,
        [OSS_UPLOADING_SETTING_KEY]: false,
        _dropPreviewPending: false,
        [CROP_SPLIT_PENDING_SETTING_KEY]: false,
      },
    });
  }, [node.id, node.settings, updateNode]);
  const ossUrlOnlyNode = isGlobalOssUrlOnlyNode(node);
  const ossThumbZone = useOssThumbZone(node.id);
  const ossMediaActive =
    isGlobalOssUploadEnabled() && (ossUrlOnlyNode || ossThumbZone !== "off");

  const ossThumbHttpUrl = useMemo(() => {
    if (!ossMediaActive) return "";
    const u = getInputImageDisplayUrl(node);
    if (!/^https?:\/\//i.test(u)) return "";
    // 与轻壳一致：只绑缩略/缩放链，禁止裸 images/ 原图
    return ensureOssCanvasThumbDisplayUrl(u) || "";
  }, [ossMediaActive, node]);

  /** 轻壳已显示的缩略图：升完整壳首帧与 displayContent 空窗兜底 */
  const fullShellSeedDisplayUrl = useMemo(
    () => pickInputImageFullShellSeedDisplayUrl(node),
    [
      node.id,
      node.content,
      node.thumbnailUrl,
      node.videoPosterUrl,
      node.settings,
    ],
  );

  const forceOriginalDisplay =
    isFocusEditActiveSource ||
    isMarkerMode ||
    isCropSelectMode ||
    isVideoAspectCropOpen ||
    isEraserToolOpen ||
    isLightPanelOpen ||
    isPortraitTexturePanelOpen ||
    isMoodAdjustPanelOpen ||
    isTextEditPanelOpen ||
    isMoveObjectPanelOpen ||
    isEditImageToolOpen ||
    isEditingImage ||
    layerSplit.isActive;

  const deferOssCanvasMedia =
    ossMediaActive &&
    !mediaContentInView &&
    renderQuality === "low" &&
    shouldShowOssViewportPlaceholder(ossThumbZone) &&
    !needsOriginalPixels &&
    !preserveAnimatedDisplay;

  const showOssThumbPlaceholder = deferOssCanvasMedia;

  /** 有本地 assetId 时优先读盘，避免 OSS 404 导致 <img> 黑屏 */
  const ossDirectBlockedByLocalCache =
    Boolean(localCacheAssetId) &&
    (!localCacheResolveAttempted ||
      localCacheDisplayPending ||
      Boolean(localCacheDisplayUrl));

  /** 有本地 assetId 的节点：DOM 层永不走视窗简壳藏图 */
  const preferLocalCacheDomDisplay = Boolean(localCacheAssetId);

  const useOssHttpThumbDirect =
    ossMediaActive &&
    !deferOssCanvasMedia &&
    !needsOriginalPixels &&
    !preserveAnimatedDisplay &&
    ossThumbHttpUrl.length > 0 &&
    !ossDirectBlockedByLocalCache;

  const lazyDisplayRef = toolImageSource ? undefined : ossUrlOnlyNode ? node.content || "" : node.content;
  const lazyOriginalRef = useMemo(
    () => toolImageSource ? undefined : (ossUrlOnlyNode ? pickInputImageOriginalLazyRef(node) : node.content),
    [toolImageSource, ossUrlOnlyNode, node.id, node.content, node.settings, node.type],
  );
  const settingsMediaTypeEarly = String(
    (node.settings as { mediaType?: string } | undefined)?.mediaType || "",
  ).trim();
  const lutColorOriginalEarly = String(
    (node.settings?.lutColorOriginal as string) || "",
  ).trim();
  const hasLutColorBaked =
    settingsMediaTypeEarly !== "video" &&
    settingsMediaTypeEarly !== "audio" &&
    Boolean(lutColorOriginalEarly);
  const isImageForTools =
    settingsMediaTypeEarly !== "video" && settingsMediaTypeEarly !== "audio";
  const lazyUsePreviewForMedia =
    settingsMediaTypeEarly !== "video" && !preserveAnimatedDisplay;

  // 画布常态：preview（256px）；视频节点用原 mp4，不读 preview WebP
  const {
    content: previewContent,
    isLoading: isPreviewLoading,
    hasError: previewHasError,
  } = useLazyContent(lazyDisplayRef, {
    shouldLoadContent:
      shouldLoadInputImageMedia &&
      !useOssHttpThumbDirect &&
      !deferOssCanvasMedia &&
      // 本地有 assetId 时走 ensureLocalPreview，避免对已失效的 asset.localhost content 再 fetch → 500
      !(isCanvasLocalCacheMode() && Boolean(localCacheAssetId)),
    nodeType: "input-image",
    preferConstantDisplay: true,
    renderQuality: isCanvasLocalCacheMode()
      ? renderQuality
      : mediaContentInView
        ? "high"
        : renderQuality,
    canvasNodeId: node.id,
    usePreview: lazyUsePreviewForMedia,
    useOriginal: !lazyUsePreviewForMedia,
    disableThumbnailStoreWrites:
      disableThumbnailCreationOnImport || ossUrlOnlyNode,
    blobRecoveryAssetIds,
    onBlobUrlRecovered: ossUrlOnlyNode
      ? undefined
      : (newUrl) => updateNode(node.id, { content: newUrl }),
    allowSessionBlob:
      Boolean(
        (node.settings as Record<string, unknown> | undefined)
          ?._materialLibraryPath,
      ) ||
      isTrustedSessionBlobUrl(
        String(
          (node.settings as Record<string, unknown> | undefined)?._blobUrl || "",
        ),
      ) ||
      isTrustedSessionBlobUrl(String(node.content || "")),
  });
  // 编辑/抠图/擦除等：全局 OSS 时按需加载 _ossRemoteUrl 原图
  // 【性能门控】工具打开但节点滚出视口时不解码全尺寸原图；回到视口再解码，避免大画布多节点离屏解码阻塞主线程
  const { content: lazyOriginalContent, isLoading: isOriginalLoading } =
    useLazyContent(lazyOriginalRef, {
      shouldLoadContent:
        shouldLoadInputImageMedia &&
        loadCanvasOriginal &&
        mediaContentInView,
      nodeType: "input-image",
      preferConstantDisplay: true,
      canvasNodeId: node.id,
      useOriginal: true,
      enabled:
        !toolImageSource && loadCanvasOriginal && mediaContentInView,
      disableThumbnailStoreWrites:
        disableThumbnailCreationOnImport || ossUrlOnlyNode,
      blobRecoveryAssetIds,
    });
  const originalContent = toolImageSource || lazyOriginalContent;

  const ossDirectFallback = useMemo(() => {
    if (!ossUrlOnlyNode) return "";
    if (preserveAnimatedDisplay) {
      const remote = getInputImageOssRemoteUrl(node);
      if (remote && isOssPublicHttpUrl(remote)) return remote;
      const c = typeof node.content === "string" ? node.content.trim() : "";
      if (c && isOssPublicHttpUrl(c) && !/\/thumbnails\//i.test(c)) return c;
    }
    const thumb = getInputImageDisplayUrl(node);
    if (isOssPublicHttpUrl(thumb)) {
      return ensureOssCanvasThumbDisplayUrl(thumb) || "";
    }
    const c = typeof node.content === "string" ? node.content.trim() : "";
    if (isOssPublicHttpUrl(c)) {
      return ensureOssCanvasThumbDisplayUrl(c) || "";
    }
    return "";
  }, [ossUrlOnlyNode, node, preserveAnimatedDisplay]);

  const historySelectedThumbUrl = useMemo(() => {
    const raw = String(
      (node.settings as Record<string, unknown> | undefined)
        ?._historySelectedThumbUrl || "",
    ).trim();
    if (!raw) return "";
    if (!/^https?:\/\//i.test(raw)) return raw;
    const ensured = ensureOssCanvasThumbDisplayUrl(raw);
    if (ensured) return ensured;
    if (/\/thumbnails\//i.test(raw)) {
      return normalizeOssPublicHttpUrl(raw) || raw;
    }
    return "";
  }, [node.settings]);

  const dropPreviewPending = Boolean(
    (node.settings as Record<string, unknown> | undefined)?._dropPreviewPending,
  );
  /** 有预览 URL 或仍在生成预览时，禁止把原图 blob 绑进画布展示层 */
  const blockOriginalAsCanvasDisplay =
    useCanvasPreviewDisplay &&
    !preserveAnimatedDisplay &&
    (Boolean(canvasDisplayPreviewUrl) || dropPreviewPending);

  /** 浏览态展示 URL：HTTP 必须过缩略闸门，禁止裸 images/ 原图；动图必须绑原文件 */
  const acceptBrowseDisplayUrl = useCallback(
    (url: string | undefined | null): string | undefined => {
      const u = String(url || "").trim();
      if (!u || contentStore.isContentRef(u)) return undefined;
      if (preserveAnimatedDisplay) {
        if (/\/thumbnails\//i.test(u) || /-list\.(webp|jpe?g|png)/i.test(u)) {
          return undefined;
        }
        return u;
      }
      if (/^https?:\/\//i.test(u)) {
        const ensured = ensureOssCanvasThumbDisplayUrl(u);
        if (ensured) return ensured;
        if (
          /\/images\//i.test(u) &&
          !/\/thumbnails\//i.test(u)
        ) {
          return undefined;
        }
        return u;
      }
      if (isTauriLocalOriginalImageUrl(u)) return undefined;
      return u;
    },
    [preserveAnimatedDisplay],
  );

  const animatedDisplaySrc = (() => {
    if (!preserveAnimatedDisplay || !loadCanvasOriginal) return undefined;
    const ossRemote = getInputImageOssRemoteUrl(node);
    const candidates = [
      localCacheOriginalUrl,
      originalContent,
      ossRemote,
      settingsBlobFallback,
      typeof node.content === "string" &&
      !contentStore.isContentRef(node.content)
        ? node.content
        : "",
      previewContent,
      ossDirectFallback,
    ];
    for (const candidate of candidates) {
      const u = String(candidate || "").trim();
      if (!u || contentStore.isContentRef(u)) continue;
      if (/\/thumbnails\//i.test(u) || /-list\.(webp|jpe?g|png)/i.test(u)) {
        continue;
      }
      return u;
    }
    return undefined;
  })();
  const displayContentRaw = toolImageSource || animatedDisplaySrc || (needsOriginalPixels
    ? isCanvasLocalCacheMode()
      ? (localCacheOriginalUrl ??
        originalContent ??
        (localCacheAssetId && localCacheDisplayUrl
          ? localCacheDisplayUrl
          : undefined) ??
        (fullShellSeedDisplayUrl || undefined) ??
        settingsBlobFallback ??
        undefined)
      : (originalContent ??
        (ossUrlOnlyNode
          ? undefined
          : (previewContent ??
            (historySelectedThumbUrl || undefined) ??
            (localCacheAssetId && localCacheDisplayUrl
              ? localCacheDisplayUrl
              : undefined) ??
            (fullShellSeedDisplayUrl || undefined) ??
            settingsBlobFallback ??
            (ossDirectFallback || undefined))))
    : isCanvasLocalCacheMode()
      ? // 优先用刚解析的 disk preview，避免 content/_canvasDisplayPreviewUrl 指向已删文件 → 500
        // 无 localCacheAssetId（换图刚清掉）时禁止回落旧 _canvasDisplayPreviewUrl，否则主预览卡旧图、灯箱却是新 content
        // blockOriginalAsCanvasDisplay：仍绑着 asset 时禁止回落到原图 blob
        // fullShellSeedDisplayUrl：轻壳升完整壳首帧续用已解码缩略图，避免空态闪一下
        (fullShellSeedDisplayUrl || undefined) ||
        (localCacheAssetId && localCacheDisplayUrl
          ? localCacheDisplayUrl
          : undefined) ||
        (localCacheAssetId ? canvasDisplayPreviewUrl : undefined) ||
        (blockOriginalAsCanvasDisplay && localCacheAssetId
          ? undefined
          : previewContent) ||
        (blockOriginalAsCanvasDisplay && localCacheAssetId
          ? undefined
          : settingsBlobFallback) ||
        undefined
      : historySelectedThumbUrl
        ? historySelectedThumbUrl
        : localCacheAssetId && localCacheDisplayUrl
          ? localCacheDisplayUrl
          : canvasDisplayPreviewUrl.startsWith("blob:") ||
              canvasDisplayPreviewUrl.startsWith("data:image")
            ? canvasDisplayPreviewUrl
          : useOssHttpThumbDirect
            ? ossThumbHttpUrl
            : fullShellSeedDisplayUrl ||
              canvasDisplayPreviewUrl ||
              (blockOriginalAsCanvasDisplay
                ? ossDirectFallback || undefined
                : acceptBrowseDisplayUrl(previewContent) ||
                  settingsBlobFallback ||
                  ossDirectFallback ||
                  undefined));
  const hideExpandSourceUnderlay = shouldHideAuxPendingSourcePreview(node);
  const auxPendingPlaceholderUrl = hideExpandSourceUnderlay
    ? ""
    : String(
        ((node.settings || {}) as Record<string, unknown>)
          ._auxPendingPlaceholderUrl || "",
      ).trim();
  const displayContentResolved =
    coerceCanvasMediaUrl(displayContentRaw) ??
    (typeof displayContentRaw === "string" ? displayContentRaw : undefined) ??
    (auxPendingPlaceholderUrl || undefined) ??
    undefined;
  const hasStoredMedia = Boolean(
    (typeof node.content === "string" && node.content.trim()) ||
      localCacheAssetId ||
      String(node.thumbnailUrl || "").trim() ||
      fullShellSeedDisplayUrl ||
      canvasDisplayPreviewUrl ||
      auxPendingPlaceholderUrl,
  );
  if (!hasStoredMedia) {
    lastGoodDisplayUrlRef.current = "";
  } else if (
    displayContentResolved &&
    !contentStore.isContentRef(displayContentResolved)
  ) {
    lastGoodDisplayUrlRef.current = displayContentResolved;
  }
  // 导入/反序列化后 content 偶发非 string；渲染期 startsWith 前必须规范化
  const rememberedDisplayUrl =
    rememberedThumbUrl && !contentStore.isContentRef(rememberedThumbUrl)
      ? rememberedThumbUrl
      : "";
  const canvasThumbMediaType = getInputImageNodeMediaType(node);
  const canvasThumbDisplayUrl =
    canvasThumb.src &&
    !contentStore.isContentRef(canvasThumb.src) &&
    canvasThumbMediaType !== "video" &&
    canvasThumbMediaType !== "audio"
      ? canvasThumb.src
      : "";
  const storedUploadImageSize = (() => {
    const matched = String(
      (node.settings as { imageSize?: unknown } | undefined)?.imageSize || "",
    ).match(/(\d+)\s*[×xX*]\s*(\d+)/);
    const width = matched ? Number(matched[1]) : 0;
    const height = matched ? Number(matched[2]) : 0;
    if (!width || !height) return { width: 0, height: 0 };
    return { width, height };
  })();
  const resolvedDisplayUrl =
    displayContentResolved && !contentStore.isContentRef(displayContentResolved)
      ? displayContentResolved
      : undefined;
  const displayContent =
    resolvedDisplayUrl ||
    (hasStoredMedia ? lastGoodDisplayUrlRef.current || undefined : undefined) ||
    rememberedDisplayUrl ||
    canvasThumbDisplayUrl ||
    undefined;
  const isContentLoading = needsOriginalPixels
    ? isCanvasLocalCacheMode()
      ? (isOriginalLoading || localCacheOriginalPending) && !displayContent
      : ((isOriginalLoading || (ossUrlOnlyNode && !originalContent)) &&
          !displayContent) ||
        (isPreviewLoading && !ossUrlOnlyNode && !previewContent)
    : (isPreviewLoading && !previewContent && !displayContent) ||
      (localCacheDisplayPending && !displayContent);

  // 完整壳成功展示缩略图时写入记忆，供再次降轻壳 / 升壳首帧续用（与轻壳 onMediaLoad 对齐）
  useEffect(() => {
    if (needsOriginalPixels || !displayContent) return;
    if (contentStore.isContentRef(displayContent)) return;
    rememberCanvasNodeMediaSrc(
      node.id,
      canvasDisplaySrc || displayContent,
    );
  }, [
    node.id,
    needsOriginalPixels,
    displayContent,
    canvasDisplaySrc,
  ]);
  /** 智能扩图 / 智能擦除下游结果窗（对齐图片增强预览壳，非上传空态） */
  const isEraseResultNode = isEraseResultInputImageNode(node);
  const isAuxImageResultNode = isAuxImageResultInputImageNode(node);
  /** 扩图 / 擦除下游结果节点生成中（input-image，非 preview） */
  const isExpandPending = isAuxImageResultNode && isAuxImageResultPending(node);
  const [expandProgressFadeOut, setExpandProgressFadeOut] = useState(false);
  const prevExpandPendingRef = useRef(false);
  useEffect(() => {
    if (!isExpandPending) {
      if (prevExpandPendingRef.current) setExpandProgressFadeOut(true);
      prevExpandPendingRef.current = false;
      return;
    }
    prevExpandPendingRef.current = true;
    setExpandProgressFadeOut(false);
  }, [isExpandPending]);
  useEffect(() => {
    setNodeGeneratingVisual(node.id, isExpandPending);
    return () => setNodeGeneratingVisual(node.id, false);
  }, [isExpandPending, node.id]);
  const handleExpandProgressFadeEnd = useCallback(
    (e: React.TransitionEvent) => {
      if (e.propertyName !== "opacity") return;
      setExpandProgressFadeOut(false);
    },
    [],
  );

  const uploadVisualUrl = [
    displayContent,
    canvasDisplayPreviewUrl,
    typeof node.videoPosterUrl === "string" ? node.videoPosterUrl : "",
    String(
      (node.settings as Record<string, unknown> | undefined)?.videoPosterUrl ||
        "",
    ),
  ]
    .map((u) => String(u || "").trim())
    .find((u) => isLikelyImageDisplayUrl(u));
  /** 上传中、切分占位或 OSS/引用尚未解码出可展示内容时，隐藏「选择文件」空态。
   *  OSS 上传已有本地预览/视频封面时不要整窗替换成 loading；没封面的视频走上传壳，不要黑块。 */
  const showMediaPendingState =
    (isAuxImageResultNode && !displayContent) ||
    ((isOssUploading || isCropSplitPending) && !uploadVisualUrl) ||
    (dropPreviewPending && !uploadVisualUrl) ||
    (isContentLoading && !displayContent) ||
    (hasStoredMedia && !displayContent && !uploadVisualUrl);
  const showOssUploadSweepOverlay =
    (isOssUploading || isCropSplitPending) && Boolean(uploadVisualUrl);
  useLayoutEffect(() => {
    if (!isOssUploading && !showMediaPendingState) return;
    setIsToolsMenuOpen(false);
    setIsVideoFrameExtractOpen(false);
  }, [isOssUploading, showMediaPendingState, setIsToolsMenuOpen]);
  const viewportMediaShell =
    !forceOriginalDisplay &&
    !needsOriginalPixels &&
    !useOssHttpThumbDirect &&
    !mediaContentInView &&
    renderQuality === "low" &&
    !preferLocalCacheDomDisplay &&
    (((!!displayContent || !!node.content) && !showMediaPendingState) ||
      showOssThumbPlaceholder);
  const preferOssDomDisplay =
    canvasNodePrefersOssDomDisplay(node) ||
    Boolean(ossDirectFallback) ||
    useOssHttpThumbDirect;
  const hideCanvasMediaPreview =
    !isOssUploading &&
    !dropPreviewPending &&
    !canvasDisplayPreviewUrl.startsWith("blob:") &&
    !isEditImageToolOpen &&
    !isEditingImage &&
    !preferOssDomDisplay &&
    (inputImagePreviewHidden ||
      (viewportMediaShell && !preferLocalCacheDomDisplay));
  const hasError = previewHasError;

  // 使用加载后的内容 - 注意：不要回退到 node.content，因为它可能是引用字符串
  // 应用调色后，在父 state 更新前优先显示 appliedContent，避免界面闪回未调色状态
  const effectiveDisplayContent = appliedContent ?? displayContent;
  // 调色面板打开时用于实时预览的底图（始终用原图，避免在已调色图上叠加 filter 造成累积）
  const baseImageForPreview =
    (node.settings?.lutColorOriginal as string) ||
    (node.settings?.colorAdjustOriginal as string) ||
    (isLutColorPanelOpen || isColorAdjustPanelOpen
      ? localCacheOriginalUrl || originalContent || undefined
      : undefined) ||
    (!isCanvasLocalCacheMode() || !needsOriginalPixels
      ? displayContent
      : undefined);
  // 【修复更换图片裂开】Chrome/WebView2 对 data URL 有 ~2MB 限制，超出会 ERR_INVALID_URL，转为 blob URL
  // 重要：不要在渲染阶段 revoke 旧 blob URL，否则 Image/img 还未完成加载会触发 net::ERR_FILE_NOT_FOUND
  const safeImageSrc = useMemo(() => {
    const src = effectiveDisplayContent;
    if (!src?.startsWith("data:image")) {
      return src;
    }
    if (src.length <= 2 * 1024 * 1024) {
      return src;
    }
    return getDisplaySafeImageUrlSync(src);
  }, [effectiveDisplayContent]);
  const canvasSourceImageUrl = useMemo(() => {
    const settings = (node.settings || {}) as Record<string, unknown>;
    const mediaType = String(settings.mediaType || "image").toLowerCase();
    if (mediaType !== "image") return undefined;
    const ossRemote = getInputImageOssRemoteUrl(node);
    if (typeof ossRemote === "string" && ossRemote.trim())
      return ossRemote.trim();
    if (!isCanvasLocalCacheMode()) {
      const blobOriginal =
        typeof settings._blobUrl === "string" ? settings._blobUrl.trim() : "";
      if (blobOriginal.startsWith("blob:") && isTrustedSessionBlobUrl(blobOriginal)) {
        return blobOriginal;
      }
    }
    return originalContent || displayContent || node.content || undefined;
  }, [node, originalContent, displayContent]);
  // 底图的安全 URL（调色面板打开时用于预览，避免在已调色图上叠加导致累积）
  const baseImageSafeSrc = useMemo(() => {
    const src = baseImageForPreview;
    if (!src?.startsWith("data:image")) return src;
    if (src.length <= 2 * 1024 * 1024) return src;
    return getDisplaySafeImageUrlSync(src);
  }, [baseImageForPreview]);

  const resolvedNodeImageSrc = useMemo(() => {
    if (isLutColorPanelOpen) {
      return baseImageSafeSrc || safeImageSrc;
    }
    if (
      hasLutColorBaked &&
      localCacheAssetId &&
      (localCacheDisplayUrl || settingsBlobFallback)
    ) {
      return localCacheDisplayUrl || settingsBlobFallback;
    }
    return safeImageSrc;
  }, [
    isLutColorPanelOpen,
    baseImageSafeSrc,
    safeImageSrc,
    hasLutColorBaked,
    localCacheAssetId,
    localCacheDisplayUrl,
    settingsBlobFallback,
  ]);

  const colorAdjustOriginalSetting =
    typeof node.settings?.colorAdjustOriginal === "string"
      ? node.settings.colorAdjustOriginal.trim()
      : "";
  const lutColorOriginalSetting =
    typeof node.settings?.lutColorOriginal === "string"
      ? node.settings.lutColorOriginal.trim()
      : "";

  // 当节点内容被外部替换（如拖入新图）时，清除应用调色暂存；若变化来自本次应用则保留
  useEffect(() => {
    if (node.content && node.content === lastAppliedResultRef.current) {
      lastAppliedResultRef.current = null;
      return; // 来自应用调色，不清除 appliedContent
    }
    lastAppliedResultRef.current = null;
    setAppliedContent(null);
  }, [node.content]);

  useEffect(
    () => () => {
      // Shared display URLs are owned and retired by blobSerialization, not by this node.
      if (canvasDisplaySrcRef.current?.startsWith("blob:")) {
        try {
          URL.revokeObjectURL(canvasDisplaySrcRef.current);
        } catch {
          /* ignore */
        }
      }
      canvasDisplaySrcRef.current = null;
      // 【P14】卸载时回收面板/本地缓存展示持有的自建 blob URL。
      // localCache 可能来自 registry 托管或 display 映射 → 用安全 helper 跳过托管/映射/DOM 中的 URL；
      // expandModalOwnedBlobRef 恒为 cloneImageUrlToOwnedBlobUrl 产出的自持有 URL → 直接 revoke。
      for (const owned of [
        localCacheDisplayUrlRef.current,
      ]) {
        releaseTransientBlobUrlIfUnprotected(owned);
      }
      if (expandModalOwnedBlobRef.current?.startsWith("blob:")) {
        try {
          URL.revokeObjectURL(expandModalOwnedBlobRef.current);
        } catch {
          /* ignore */
        }
      }
      localCacheDisplayUrlRef.current = null;
      expandModalOwnedBlobRef.current = null;
    },
    [],
  );

  // 【新增】监听画布点击，退出标记模式
  useEffect(() => {
    if (!isMarkerMode) return;

    const handleCanvasClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;

      // 检查是否点击在节点外部（画布空白区域）
      const isInsideNode = nodeRef.current && nodeRef.current.contains(target);

      if (!isInsideNode) {
        // 点击在节点外部，退出标记模式
        setIsMarkerMode(false);
        logger.debug("Clicked outside node, exiting marker mode");
      }
    };

    // 延迟添加监听器，避免立即触发
    const timer = setTimeout(() => {
      document.addEventListener("mousedown", handleCanvasClick);
    }, 100);

    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", handleCanvasClick);
    };
  }, [isMarkerMode]);

  // 【裁剪框选】点击节点外部退出框选模式
  useEffect(() => {
    if (!isCropSelectMode) return;
    const handleCanvasClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("[data-crop-select-fullscreen-editor]")) return;
      const isInsideNode = nodeRef.current && nodeRef.current.contains(target);
      if (!isInsideNode) setIsCropSelectMode(false);
    };
    const timer = setTimeout(
      () => document.addEventListener("mousedown", handleCanvasClick),
      100,
    );
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", handleCanvasClick);
    };
  }, [isCropSelectMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Alt") setIsAltKeyHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt") setIsAltKeyHeld(false);
    };
    const onBlur = () => setIsAltKeyHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // 【标记模式】进入后立即测量图片容器，避免 MarkerLayer 因 width=0 未挂载
  useLayoutEffect(() => {
    if (!isMarkerMode || !imageContainerRef.current) return;
    const width = imageContainerRef.current.clientWidth;
    const height = imageContainerRef.current.clientHeight;
    if (width > 0 && height > 0) {
      setContainerSize({ width, height });
    }
  }, [isMarkerMode, displayContent]);

  // 【裁剪框选】通知画布：裁剪模式下禁用该节点的拖拽/抓手
  useEffect(() => {
    const ev = new CustomEvent("cropSelectModeChange", {
      detail: isCropSelectMode || isVideoAspectCropOpen || layerSplit.isActive ? node.id : null,
    });
    window.dispatchEvent(ev);
    return () => {
      if (isCropSelectMode || isVideoAspectCropOpen || layerSplit.isActive) {
        window.dispatchEvent(
          new CustomEvent("cropSelectModeChange", { detail: null }),
        );
      }
    };
  }, [isCropSelectMode, isVideoAspectCropOpen, layerSplit.isActive, node.id]);

  // 【标记模式】通知画布：标记模式下禁用该节点拖拽（与框选裁剪一致）
  useEffect(() => {
    const ev = new CustomEvent("markerModeChange", {
      detail: isMarkerMode ? node.id : null,
    });
    window.dispatchEvent(ev);
    return () => {
      if (isMarkerMode) {
        window.dispatchEvent(
          new CustomEvent("markerModeChange", { detail: null }),
        );
      }
    };
  }, [isMarkerMode, node.id]);

  // 【标记模式】同步 settings，供 CanvasNodeWrapper 禁用拉伸/标题栏命中
  useEffect(() => {
    const sett = (node.settings || {}) as Record<string, unknown>;
    const has = Boolean(sett.markerModeActive);
    if (isMarkerMode && !has) {
      updateNode(node.id, { settings: { markerModeActive: true } });
    } else if (!isMarkerMode && has) {
      // updateNode 合并 settings：须显式 undefined 才能删掉字段（delete 无效）
      updateNode(node.id, { settings: { markerModeActive: undefined } });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMarkerMode, node.id]);

  useInputImageToolExclusion(
    { isEraserToolOpen, isAnnotationOpen, isMoveObjectPanelOpen, isTextEditPanelOpen },
    { setIsAnglePanelOpen, setIsLightPanelOpen, setIsPortraitTexturePanelOpen, setIsMoodAdjustPanelOpen, setIsMarkerMode, setIsTextEditPanelOpen, setIsMoveObjectPanelOpen, setIsCropSelectMode, setIsAnnotationOpen, setIsEraserToolOpen, setIsEraserPainting, setIsColorAdjustPanelOpen, setColorAdjustPreviewParams, setIsLutColorPanelOpen, setIsPanoramaPanelOpen },
  );

  /** 侧栏/节点内工具交互期：抑制 CanvasNodeWrapper 的 hover chrome 与左右「+」命中层（避免误触连线） */
  const suppressChromeForNodeTools = useMemo(
    () =>
      isToolsMenuOpen ||
      isMoveObjectPanelOpen ||
      isEditImageToolOpen ||
      isEditingImage ||
      isEditImageEraserPainting ||
      isEraserToolOpen ||
      isEraserPainting ||
      isAnglePanelOpen ||
      isLightPanelOpen ||
      isPortraitTexturePanelOpen ||
      isMoodAdjustPanelOpen ||
      isTextEditPanelOpen ||
      isMarkerMode ||
      isMarkerEditOpen ||
      isAnnotationOpen ||
      isCropSelectMode ||
      isVideoAspectCropOpen ||
      isColorAdjustPanelOpen ||
      isLutColorPanelOpen ||
      isPanoramaPanelOpen ||
      isGridSplitModalOpen ||
      isFreeSplitModalOpen ||
      expandModalOpen ||
      expandGenerating ||
      isToolsMenuOpen ||
      showCompareView ||
      layerSplit.isActive,
    [
      isToolsMenuOpen,
      isMoveObjectPanelOpen,
      isEditImageToolOpen,
      isEditingImage,
      isEditImageEraserPainting,
      isEraserToolOpen,
      isEraserPainting,
      isAnglePanelOpen,
      isLightPanelOpen,
      isPortraitTexturePanelOpen,
      isMoodAdjustPanelOpen,
      isTextEditPanelOpen,
      isMarkerMode,
      isMarkerEditOpen,
      isAnnotationOpen,
      isCropSelectMode,
      isVideoAspectCropOpen,
      isColorAdjustPanelOpen,
      isLutColorPanelOpen,
      isPanoramaPanelOpen,
      isGridSplitModalOpen,
      isFreeSplitModalOpen,
      expandModalOpen,
      expandGenerating,
      isToolsMenuOpen,
      showCompareView,
      layerSplit.isActive,
    ],
  );

  const syncSuppressHoverUi = useCallback(() => {
    const shouldSuppress =
      isToolbarHoveredRef.current ||
      isToolsMenuOpen ||
      isMoveObjectPanelOpen ||
      isEditImageToolOpen ||
      isEditingImage ||
      isEditImageEraserPainting ||
      isEraserToolOpen ||
      isEraserPainting ||
      isAnglePanelOpen ||
      isLightPanelOpen ||
      isPortraitTexturePanelOpen ||
      isMoodAdjustPanelOpen ||
      isTextEditPanelOpen ||
      isMarkerMode ||
      isMarkerEditOpen ||
      isCropSelectMode ||
      isVideoAspectCropOpen ||
      isColorAdjustPanelOpen ||
      isLutColorPanelOpen ||
      isPanoramaPanelOpen ||
      isGridSplitModalOpen ||
      isFreeSplitModalOpen ||
      expandModalOpen ||
      expandGenerating ||
      showCompareView ||
      layerSplit.isActive;
    const sett = (node.settings || {}) as Record<string, unknown>;
    const isOn = Boolean(sett.suppressHoverUi);
    if (shouldSuppress && !isOn) {
      updateNode(node.id, {
        settings: { ...node.settings, suppressHoverUi: true },
      });
    }
    if (!shouldSuppress && isOn) {
      updateNode(node.id, { settings: { suppressHoverUi: undefined } });
    }
  }, [
    node.id,
    node.settings,
    updateNode,
    isToolsMenuOpen,
    isMoveObjectPanelOpen,
    isEditImageToolOpen,
    isEditingImage,
    isEditImageEraserPainting,
    isEraserToolOpen,
    isEraserPainting,
    isAnglePanelOpen,
    isLightPanelOpen,
    isPortraitTexturePanelOpen,
    isMoodAdjustPanelOpen,
    isTextEditPanelOpen,
    isMarkerMode,
    isMarkerEditOpen,
    isCropSelectMode,
    isVideoAspectCropOpen,
    isColorAdjustPanelOpen,
    isLutColorPanelOpen,
    isPanoramaPanelOpen,
    isGridSplitModalOpen,
    isFreeSplitModalOpen,
    expandModalOpen,
    expandGenerating,
    showCompareView,
    layerSplit.isActive,
  ]);

  /**
   * 用一个短生命周期的 settings 标记同步到 node.settings，供 CanvasNodeWrapper 读取（关闭工具时自动撤销）。
   */
  useEffect(() => {
    syncSuppressHoverUi();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppressChromeForNodeTools, node.id]);

  useEffect(() => {
    if (!editImageModelId) return;
    if (eraserImageConfigList.some((c) => c.id === editImageModelId)) return;
    const fallback = resolveEditImageDefaultModelId(eraserImageConfigList);
    if (fallback) setEditImageModelId(fallback);
  }, [eraserImageConfigList, editImageModelId]);

  const editImageConfigList = eraserImageConfigList;
  const editImageSelection =
    (node.settings?.editImageSelection as CropSelection | undefined) ?? null;
  const editImageRatioRecommend = useMemo(() => {
    if (
      !editImageSelection ||
      editImageSelection.width < 8 ||
      !actualImageSize.width
    )
      return null;
    return getLocalCropRecommendation(
      editImageSelection.x,
      editImageSelection.y,
      editImageSelection.width,
      editImageSelection.height,
      [...EDIT_IMAGE_RATIO_OPTIONS],
      actualImageSize.width,
      actualImageSize.height,
      editImageRatio !== "Auto" ? editImageRatio : undefined,
    );
  }, [
    editImageSelection,
    actualImageSize.width,
    actualImageSize.height,
    editImageRatio,
  ]);

  const { editImageUploadedRefs, editImageConnectedRefs, editImageAllRefs,
    editImagePromptReferenceItems } = useEditImageReferenceList({ node, nodes, connections, getConnectedInputImages });
  const isCanvasReferencePickActive = compactRefCanvasPickTargetId === node.id;
  const handleStartCanvasReferencePick = useCallback(() => {
    onStartCompactRefCanvasPick?.(node.id, "default");
  }, [node.id, onStartCompactRefCanvasPick]);

  /** 改图底栏 / 视窗：始终优先展示导入原图，不用合成预览或 256px 画布缩略图 */
  const editImageSourcePreviewSrc = useMemo(() => {
    if (!isEditImageToolOpen && !isEditingImage) return "";
    const settings = (node.settings as Record<string, unknown> | undefined) || {};
    const ossRemote = getInputImageOssRemoteUrl(node) || "";
    const asStableSrc = (url?: string | null) => {
      const value = String(url || "").trim();
      return /^(https?:|data:image)/i.test(value) ? value : "";
    };
    if (ossRemote) {
      return (
        asStableSrc(originalContent) ||
        asStableSrc(localCacheOriginalUrl) ||
        ossRemote
      );
    }
    const blobOriginal = String(settings._blobUrl || "").trim();
    if (
      (blobOriginal.startsWith("blob:") && isTrustedSessionBlobUrl(blobOriginal)) ||
      blobOriginal.startsWith("data:image")
    ) {
      return blobOriginal.length <= 2 * 1024 * 1024
        ? blobOriginal
        : getDisplaySafeImageUrlSync(blobOriginal);
    }
    return (
      originalContent ||
      localCacheOriginalUrl ||
      baseImageSafeSrc ||
      (!isCanvasLocalCacheMode() ? safeImageSrc : undefined) ||
      (!isCanvasLocalCacheMode() ? displayContent : undefined) ||
      ""
    );
  }, [
    isEditImageToolOpen,
    isEditingImage,
    node,
    originalContent,
    localCacheOriginalUrl,
    baseImageSafeSrc,
    safeImageSrc,
    displayContent,
  ]);

  const editImageSourceLeadingSlot = useMemo(() => {
    if (!editImageSourcePreviewSrc) return null;
    return (
      <div className="relative shrink-0 h-9 w-9" title={tUi("当前改图底图（原图）")}>
        <div
          className={`relative flex h-9 w-9 items-center justify-center overflow-hidden rounded border ${
            isDark
              ? "border-zinc-700 bg-[#1f1f1f]/40"
              : "border-zinc-300 bg-zinc-50"
          }`}
        >
          <img
            src={editImageSourcePreviewSrc}
            alt={tUi("原图")}
            className="h-full w-full object-cover"
            draggable={false}
          />
        </div>
      </div>
    );
  }, [editImageSourcePreviewSrc, isDark, uiLanguage]);

  const { editImageAssetAtMentionCategories, editImageMergedAtMentionItems } = useEditImageMentionCandidates({
    nodeId: node.id, nodes, materialLibraryTree, getMaterialLibraryPreviewUrl,
  });

  /** 桌面画布优先进入与智能扩图一致的 world portal；无 portal 时保留节点内兼容形态。 */
  const useEditImageCanvasWorkspace = Boolean(
    isEditImageToolOpen &&
      displayContent &&
      isImageForTools &&
      !isCompactUiMode &&
      canvasPortalRef?.current,
  );
  const showEditImageBottomPanel =
    useEditImageCanvasWorkspace ||
    editImageMode === "whole" ||
    editImageRegionConfirmed;

  const resolveEditImageMediaForApi = useCallback(
    async (ref: string): Promise<string> => {
      let urls = [ref];
      try {
        const {
          resolveContentRefsForGeneration,
          resolveGenReferenceUrlsForApi,
        } = await import("../../utils/agentAliyunOssMedia");
        urls = await resolveContentRefsForGeneration(urls);
        if (isGlobalOssUploadEnabled()) {
          urls = await resolveGenReferenceUrlsForApi(urls, { useOss: true });
        } else if (!/^(https?:|blob:|data:)/i.test(urls[0] || "")) {
          await contentStore.init();
          const id = contentStore.extractId(urls[0] || ref);
          const resolved = await contentStore.get(id);
          if (resolved) urls = [resolved];
        }
      } catch {
        if (!/^(https?:|blob:|data:)/i.test(ref)) {
          try {
            await contentStore.init();
            const resolved = await contentStore.get(
              contentStore.extractId(ref),
            );
            if (resolved) return resolved;
          } catch {
            /* ignore */
          }
        }
        return ref;
      }
      return urls[0] || ref;
    },
    [],
  );

  /** 旧名兼容：避免 HMR/依赖数组仍引用 resolveEditImageRefUrl 时报 ReferenceError */
  const resolveEditImageRefUrl = resolveEditImageMediaForApi;

  const insertEditImageAtReference = useCallback((index: number) => {
    const token = referenceStripSlotTag(index + 1);
    const el = editImagePromptRef.current;
    if (!el) {
      setEditImagePrompt((prev) =>
        prev.trim() ? `${prev.trim()} ${token} ` : `${token} `,
      );
      return;
    }
    el.focus({ preventScroll: true });
    const { text, cursor } = buildGenPromptTextAfterAtMentionSelect(el, token);
    dispatchGenPromptAtMentionApply(el, {
      text,
      cursor,
      pillUpgrade: true,
    });
    setEditImagePrompt(text);
  }, []);

  const editImageExtraLayers = useMemo(
    () =>
      (
        (node.settings?.editImageLayers as
          EditImageLayerRecord[] | undefined) || []
      ).filter((l) => l?.content),
    [node.settings?.editImageLayers],
  );

  const editImageCommittedPreview =
    (node.settings?.editImageCommittedPreview as string | undefined) ||
    undefined;
  const editImageCommittedLocalAssetId =
    (node.settings?.editImageCommittedLocalAssetId as string | undefined) ||
    undefined;

  const { content: committedEditDisplayUrl } = useLazyContent(
    editImageCommittedPreview,
    {
      useThumbnail: true,
      preferConstantDisplay: true,
      nodeType: "input-image",
      canvasNodeId: node.id,
      enabled: Boolean(editImageCommittedPreview) && !isEditImageToolOpen,
    },
  );

  const [localCommittedCompositeUrl, setLocalCommittedCompositeUrl] = useState<
    string | null
  >(null);
  useEffect(() => {
    if (isEditImageToolOpen || isEditingImage) return;
    if (committedEditDisplayUrl) {
      setLocalCommittedCompositeUrl(null);
      return;
    }
    const hasCommitted =
      Boolean(editImageCommittedPreview) ||
      Boolean(editImageCommittedLocalAssetId) ||
      editImageExtraLayers.some((l) => l.name === "合并图层");
    if (!hasCommitted) {
      setLocalCommittedCompositeUrl(null);
      return;
    }
    let cancelled = false;
    void resolveInputImageEditLightboxFromNodeSettings(
      node.settings as Record<string, unknown> | undefined,
      node.id,
      editImageCommittedPreview,
      editImageCommittedLocalAssetId,
    ).then((url) => {
      if (!cancelled && url) setLocalCommittedCompositeUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [
    committedEditDisplayUrl,
    editImageCommittedLocalAssetId,
    editImageCommittedPreview,
    editImageExtraLayers,
    isEditImageToolOpen,
    isEditingImage,
    node.id,
    node.settings,
  ]);

  const committedEditCanvasUrl =
    committedEditDisplayUrl || localCommittedCompositeUrl || undefined;

  const globalBaseUrl = apiConfigManager.getGlobalBaseUrl();
  const editImagePlatformGroup = String(
    (node.settings as Record<string, unknown> | undefined)?.platformGroup || "",
  ).trim();
  const {
    editImageRatioOptions, editImageResolutionOptions, editImageActiveNodeId,
    isEditImageGpt2SizeToolbar, isEditImageToolbarCompact, editImageModelMenuRef,
    isEditImageModelDropdownOpen,
    isEditImageGpt2FmtDropdownOpen, editImageModelConfig, editImageModelDropdownKeys,
    editImageModelDropdownMenuWidth, showEditImageThirdPartyPlatformUi, editImageGpt2CustomToolbarReservedPx,
  } = useEditImageModelPresentation({
    nodeId: node.id, editImageModelId, editImageRatio, editImageResolution, editImageConfigList, activeDropdown, globalBaseUrl, editImageGlobalOssEnabled, editImageOssConfigured
  });

  const eraserModelConfig = useMemo(
    () => eraserImageConfigList.find((c) => c.id === eraserModelId),
    [eraserImageConfigList, eraserModelId],
  );
  const eraserPlatformGroup = String(
    (node.settings as Record<string, unknown> | undefined)
      ?.eraserPlatformGroup || "",
  ).trim();
  useOpenRouterSendPlatform();
  const showEraserThirdPartyPlatformUi =
    !!eraserModelConfig &&
    shouldShowGatewayKeyPicker(eraserModelConfig, globalBaseUrl);

  const eraserActiveNodeId = `${node.id}-eraser`;
  const eraserModelMenuRef = useDropdownScrollToSelected(
    activeDropdown?.nodeId === eraserActiveNodeId &&
      activeDropdown?.type === "eraser-model",
    eraserModelId,
  );
  const eraserResolutionMenuRef = useDropdownScrollToSelected(
    activeDropdown?.nodeId === eraserActiveNodeId &&
      activeDropdown?.type === "eraser-resolution",
    eraserResolution,
  );
  const isEraserModelDropdownOpen =
    activeDropdown?.nodeId === eraserActiveNodeId &&
    activeDropdown?.type === "eraser-model";
  const isEraserResolutionDropdownOpen =
    activeDropdown?.nodeId === eraserActiveNodeId &&
    activeDropdown?.type === "eraser-resolution";

  const activeEditLayer = useMemo(() => {
    if (!editImageExtraLayers.length) return null;
    if (selectedEditLayerId) {
      return (
        editImageExtraLayers.find((l) => l.id === selectedEditLayerId) ??
        editImageExtraLayers[editImageExtraLayers.length - 1]
      );
    }
    return editImageExtraLayers[editImageExtraLayers.length - 1];
  }, [editImageExtraLayers, selectedEditLayerId]);

  useEffect(() => {
    setEditImageEraserReadyLayerKey(null);
    setEditImageLayerDragPreview(null);
  }, [activeEditLayer?.id]);

  const canDragEditImageLayer = Boolean(
    isEditImageToolOpen &&
    isEditImageLayerMoveMode &&
    activeEditLayer &&
    !isEditImageEraserPainting &&
    !isEditingImage &&
    !(editImageMode === "region" && !editImageRegionConfirmed),
  );

  const getEditLayerDisplayBounds = useCallback(
    (layer: EditImageLayerRecord): ImageBoundsRect => {
      if (editImageLayerDragPreview?.layerId === layer.id) {
        return editImageLayerDragPreview.bounds;
      }
      return layer.bounds;
    },
    [editImageLayerDragPreview],
  );

  const editResultSourceRef = useRef(node);
  editResultSourceRef.current = node;
  const commitEditImageLayers = editLayerHistory.commit;

  const commitEditImageLayerBounds = useCallback(
    (layerId: string, bounds: ImageBoundsRect) => {
      setEditImageLayerDragPreview(null);
      const layers = (
        (latestNodeSettingsRef.current?.editImageLayers as
          EditImageLayerRecord[] | undefined) || []
      ).filter(Boolean);
      const next = layers.map((l) =>
        l.id === layerId ? { ...l, bounds: { ...bounds } } : l,
      );
      commitEditImageLayers(next);
    },
    [commitEditImageLayers],
  );

  const undoEditImageLayers = editLayerHistory.undo;
  const redoEditImageLayers = editLayerHistory.redo;

  const buildEditImageCommittedSettings = useCallback(
    (patch: Record<string, unknown>) => {
      const next = {
        ...(latestNodeSettingsRef.current || node.settings || {}),
        ...patch,
      };
      return {
        ...next,
        editImageToolActive: undefined,
        suppressHoverUi: undefined,
      };
    },
    [node.settings],
  );

  const { commitEditImageCompositePreview } = useEditImageCompositeCommands({
    node, setHistory, generateIdProp, mediaCommands,
  });

  const syncEditImageCommittedPreview = useCallback(
    async (layersOverride?: EditImageLayerRecord[]) => {
      await syncEditImageCompositePreview({
        layers: layersOverride ?? editImageExtraLayers,
        hasCommittedPreview: Boolean(editImageCommittedPreview),
        source: originalContent || displayContent,
        safeSource: safeImageSrc,
        width: actualImageSize.width, height: actualImageSize.height,
        opacity: editImageLayerOpacity,
        resolveSource: resolveEditImageMediaForApi,
        commit: commitEditImageCompositePreview,
        clearPreview: () => updateNode(node.id, {
          settings: buildEditImageCommittedSettings({
            editImageLayers: [], editImageCommittedPreview: undefined,
            editImageCommittedLocalAssetId: undefined, editImageCommittedOssRemote: undefined,
          }),
        }),
      });
    },
    [
      editImageExtraLayers,
      editImageCommittedPreview,
      node.id,
      node.settings,
      updateNode,
      originalContent,
      displayContent,
      actualImageSize.width,
      actualImageSize.height,
      safeImageSrc,
      editImageLayerOpacity,
      resolveEditImageMediaForApi,
      commitEditImageCompositePreview,
      buildEditImageCommittedSettings,
    ],
  );

  const closeEditImageTool = useCallback(async () => {
    if (isEditingImage) return;
    setIsEditImageToolOpen(false);
    setIsEditImageLayerMoveMode(false);
    setEditImageLayerDragPreview(null);
    setEditImageError(null);
    setEditImageRegionConfirmed(false);
    setIsEditImageEraserPainting(false);
    setEditImageEraserReadyLayerKey(null);
    setEditImageLayerEraserBlob(null);
    setActiveDropdown?.(null);
    updateNode(node.id, {
      settings: {
        editImageToolActive: undefined,
        suppressHoverUi: undefined,
      },
    });
    await syncEditImageCommittedPreview();
  }, [
    isEditingImage,
    node.id,
    updateNode,
    syncEditImageCommittedPreview,
    setActiveDropdown,
  ]);

  const { appendEditImageUploadedRefs, handleEditImageRefPaste,
    handleEditImageSelectAssetAtMention } = useEditImageReferenceCommands({
    node, nodes, connections, setConnections, getConnectedInputImages, getMaterialLibraryPreviewUrl,
    mediaCommands, resolveEditImageMediaForApi, setEditImageError,
  });

  useEditImageModelDefaults({
    isEditImageToolOpen, editImageModelId, editImageConfigList, node, updateNode, setEditImageModelId,
    setEditImageResolution, setEditImageRatio, editImageResolutionOptions, editImageResolution
  });

  useEffect(() => {
    setEditImageGenUseAliyunOss(
      Boolean(
        (node.settings as Record<string, unknown> | undefined)?.genUseAliyunOss,
      ),
    );
  }, [node.id, node.settings?.genUseAliyunOss]);

  useEffect(() => {
    const sync = () => {
      setEditImageGlobalOssEnabled(isGlobalOssUploadEnabled());
      setEditImageOssConfigured(isMediaHostingConfigured());
      setEditImageMediaHostingProvider(getMediaHostingProvider());
      setEditImageMediaHostingLabel(
        getMediaHostingNodeToggleLabel(getMediaHostingProvider()),
      );
    };
    sync();
    window.addEventListener(MEDIA_HOSTING_OSS_CONFIG_CHANGED_EVENT, sync);
    return () =>
      window.removeEventListener(MEDIA_HOSTING_OSS_CONFIG_CHANGED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (editImageOssConfigured || editImageGlobalOssEnabled) return;
    if (!editImageGenUseAliyunOss) return;
    setEditImageGenUseAliyunOss(false);
    const latest = {
      ...(latestNodeSettingsRef.current as Record<string, unknown>),
    };
    if (latest.genUseAliyunOss) {
      updateNode(node.id, {
        settings: { ...latest, genUseAliyunOss: false },
      });
    }
  }, [
    editImageOssConfigured,
    editImageGlobalOssEnabled,
    editImageGenUseAliyunOss,
    node.id,
    updateNode,
  ]);

  useEffect(() => {
    if (
      !setActiveDropdown ||
      !activeDropdown ||
      (activeDropdown.nodeId !== `${node.id}-edit` &&
        activeDropdown.nodeId !== `${node.id}-eraser`)
    ) {
      return;
    }

    const onDocPointerDown = (evt: PointerEvent) => {
      const target = evt.target as HTMLElement | null;
      if (!target) return;
      if (performance.now() < dropdownCloseSuppressUntilRef.current) return;
      if (
        target.closest(
          ".node-dropdown-menu, [data-edit-image-bottom-panel], [data-edit-image-tools-toolbar], [data-eraser-tool-panel], [data-platform-group-picker-menu]",
        )
      ) {
        return;
      }
      if (activeDropdown.nodeId === `${node.id}-eraser`) {
        if (
          eraserModelBtnRef.current?.contains(target) ||
          eraserResolutionBtnRef.current?.contains(target)
        ) {
          return;
        }
      }
      if (activeDropdown.nodeId === `${node.id}-edit`) {
        if (
          editImageModelBtnRef.current?.contains(target)
        ) {
          return;
        }
      }
      if (target.closest("[data-model-select-area]")) return;
      setActiveDropdown(null);
    };
    window.addEventListener("pointerdown", onDocPointerDown, true);
    return () =>
      window.removeEventListener("pointerdown", onDocPointerDown, true);
  }, [activeDropdown, node.id, setActiveDropdown]);

  useEffect(() => {
    setEraserGenUseAliyunOss(
      Boolean(
        (node.settings as Record<string, unknown> | undefined)?.genUseAliyunOss,
      ),
    );
  }, [node.id, node.settings?.genUseAliyunOss]);

  useEffect(() => {
    const sync = () => {
      setEraserGlobalOssEnabled(isGlobalOssUploadEnabled());
      setEraserOssConfigured(isMediaHostingConfigured());
      setEraserMediaHostingProvider(getMediaHostingProvider());
      setEraserMediaHostingLabel(
        getMediaHostingNodeToggleLabel(getMediaHostingProvider()),
      );
    };
    sync();
    window.addEventListener(MEDIA_HOSTING_OSS_CONFIG_CHANGED_EVENT, sync);
    return () =>
      window.removeEventListener(MEDIA_HOSTING_OSS_CONFIG_CHANGED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (eraserOssConfigured || eraserGlobalOssEnabled) return;
    if (!eraserGenUseAliyunOss) return;
    setEraserGenUseAliyunOss(false);
    const latest = {
      ...(latestNodeSettingsRef.current as Record<string, unknown>),
    };
    if (latest.genUseAliyunOss) {
      updateNode(node.id, {
        settings: { ...latest, genUseAliyunOss: false },
      });
    }
  }, [
    eraserOssConfigured,
    eraserGlobalOssEnabled,
    eraserGenUseAliyunOss,
    node.id,
    updateNode,
  ]);

  useEffect(() => {
    if (isEditImageToolOpen) return;
    setIsEditImageEraserPainting(false);
    setEditImageEraserReadyLayerKey(null);
    setEditImageLayerEraserBlob(null);
    setSelectedEditLayerId(null);
  }, [isEditImageToolOpen]);

  useEffect(() => {
    if (!isEditImageToolOpen) return;
    setIsAnglePanelOpen(false);
    setIsLightPanelOpen(false);
    setIsMoodAdjustPanelOpen(false);
    setIsMarkerMode(false);
    setIsTextEditPanelOpen(false);
    setIsMoveObjectPanelOpen(false);
    setIsColorAdjustPanelOpen(false);
    setIsCropSelectMode(false);
    setIsEraserToolOpen(false);
    setIsEraserPainting(false);
    setIsAnnotationOpen(false);
  }, [isEditImageToolOpen]);

  useInputImageToolShell(node, updateNode, { isEditImageToolOpen, isEraserToolOpen, isErasing, isTextEditPanelOpen, isLightPanelOpen });

  const getEraserModelDisplayName = useCallback((c: ApiConfig) => {
    return (
      c.provider ||
      c.modelName ||
      ERASER_MODEL_NAME_FALLBACK[c.id] ||
      c.id ||
      ""
    );
  }, []);

  const eraserModelDropdownKeys = useMemo(
    () => eraserImageConfigList.map((c) => c.id),
    [eraserImageConfigList],
  );
  const eraserModelDropdownMenuWidth = useMemo(
    () =>
      measureDropdownMenuMinWidth(
        eraserImageConfigList.map((c) =>
          getModelProviderDisplayLabel(
            c.provider || getEraserModelDisplayName(c),
          ),
        ),
      ),
    [eraserImageConfigList, getEraserModelDisplayName],
  );

  const runEraseWithMask = useCallback(
    async (
      compositeBlob: Blob,
      promptColorNames: string[],
      onProgress?: (progress: number) => void,
    ): Promise<{ url: string; width?: number; height?: number }> =>
      runSmartEraseWithMask({
        compositeBlob,
        promptColorNames,
        eraserModelId,
        // 智适应：固定 Auto，不走比例 / PRO 选择
        eraserRatio: "Auto",
        eraserResolution,
        eraserGptImageQuality: eraserGptImageQuality || "high",
        eraserGenSettings: {
          ...eraserGenSettings,
          ratio: "Auto",
          gptImage2AspectRatio: "Auto",
        },
        eraserPlatformGroup,
        apiConfigs,
        globalApiKey,
        onProgress,
      }),
    [
      eraserModelId,
      eraserResolution,
      eraserGptImageQuality,
      eraserGenSettings,
      eraserPlatformGroup,
      apiConfigs,
      globalApiKey,
    ],
  );

  const handleEraseUse = useCallback(async () => {
    if (!eraserMaskBlob || isErasing) return;
    if (!setNodes || !setConnections || !generateIdProp) {
      setEraseError("无法创建结果节点，请刷新画布后重试");
      return;
    }
    const maskSnapshot = eraserMaskBlob;
    const colorNamesSnapshot = [...eraserSaveMeta.markColorNamesZh];
    setIsErasing(true);
    setEraseError(null);
    setEraserRatio("Auto");
    const resultNodeId = generateIdProp();
    const eraserDisplayName = getEraserModelDisplayName(
      apiConfigs.find((c) => c.id === eraserModelId) ||
        ({ id: eraserModelId } as ApiConfig),
    );
    const startTime = Date.now();
    const resultNode = createEraseResultInputImageNode({
      id: resultNodeId,
      sourceNode: node,
      existingNodes: nodes || [],
      modelId: eraserModelId,
      modelName: eraserDisplayName,
      pending: true,
      nodeName: "智能擦除",
      startTime,
    });
    setNodes((prev) => [...prev, resultNode]);
    setConnections((prev) => [
      ...prev,
      { id: generateIdProp(), from: node.id, to: resultNodeId },
    ]);
    const historyId = generateIdProp();
    if (setHistory) {
      setHistory((prev) => [
        {
          id: historyId,
          type: "image",
          url: "",
          prompt: "智能擦除",
          time: new Date().toLocaleTimeString(),
          status: "generating",
          progress: 0,
          modelName: eraserDisplayName,
          sourceNodeId: node.id,
          targetPreviewId: resultNodeId,
          startTime,
        },
        ...prev,
      ]);
    }
    // 发送即关闭擦除 UI（对齐扩图：编辑器先收起，结果在下游窗生成）
    setActiveDropdown?.((current) =>
      current?.nodeId === `${node.id}-eraser` ? null : current,
    );
    setEraserMaskBlob(null);
    setEraserSaveMeta({ ...DEFAULT_ERASER_SAVE_META });
    setIsEraserPainting(false);
    setIsEraserToolOpen(false);
    try {
      const { url: out } = await runEraseWithMask(
        maskSnapshot,
        colorNamesSnapshot,
        (p) => {
          if (!setHistory) return;
          setHistory((prev) =>
            prev.map((h) =>
              h.id === historyId
                ? { ...h, progress: Math.max(0, Math.min(100, Math.round(p))) }
                : h,
            ),
          );
        },
      );
      const prepared = await prepareExpandPreviewDisplayUrls(resultNodeId, [
        out,
      ]);
      if (!prepared.primaryDisplayUrl) {
        throw new Error("擦除未返回可用结果");
      }
      const durationMs = Math.max(0, Date.now() - startTime);
      const generationTime = `${(durationMs / 1000).toFixed(1)}s`;
      const eraseSettings = {
        eraserModelId,
        eraserModelName: eraserDisplayName,
        eraserResolution,
        eraserRatio: "Auto",
        model: eraserDisplayName,
      };
      const historyItem = buildExpandCompletionHistoryItem(prepared, {
        id: historyId,
        type: "image",
        prompt: "智能擦除",
        time: new Date().toLocaleTimeString(),
        status: "completed",
        progress: 100,
        modelName: eraserDisplayName,
        sourceNodeId: node.id,
        targetPreviewId: resultNodeId,
        startTime,
        durationMs,
        generationTime,
      });
      if (setHistory) {
        setHistory((prev) =>
          prev.some((h) => h.id === historyId)
            ? prev.map((h) => (h.id === historyId ? historyItem : h))
            : [historyItem, ...prev],
        );
      }
      const finalName = getErasePreviewNodeName(
        (nodes || []).filter((n) => n.id !== resultNodeId),
        node,
      );
      setNodes((prev) =>
        prev.map((n) =>
          n.id === resultNodeId
            ? ({
                ...n,
                nodeName: finalName,
                ...buildEraseResultInputImagePatch(
                  prepared,
                  eraseSettings,
                  (n.settings || {}) as Record<string, unknown>,
                ),
              } as CanvasNode)
            : n,
        ),
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (setHistory) {
        setHistory((prev) =>
          prev.map((h) =>
            h.id === historyId
              ? { ...h, status: "failed", progress: 0, errorMsg: msg }
              : h,
          ),
        );
      }
      setNodes((prev) =>
        prev.map((n) =>
          n.id === resultNodeId
            ? ({
                ...n,
                _expandPending: undefined,
                _expandTaskStartTime: undefined,
                settings: {
                  ...(n.settings || {}),
                  _eraseResultNode: true,
                  _expandPending: undefined,
                  _expandTaskStartTime: undefined,
                  eraserModelId,
                  eraserModelName: eraserDisplayName,
                  eraserResolution,
                  eraserRatio: "Auto",
                },
              } as CanvasNode)
            : n,
        ),
      );
    } finally {
      setIsErasing(false);
    }
  }, [
    eraserMaskBlob,
    eraserSaveMeta.markColorNamesZh,
    isErasing,
    setNodes,
    setConnections,
    generateIdProp,
    node,
    nodes,
    runEraseWithMask,
    getEraserModelDisplayName,
    apiConfigs,
    eraserModelId,
    eraserResolution,
    setHistory,
    setActiveDropdown,
  ]);

  const handleEditImageUse = useCallback(() => runInputImageEdit({
    documentSession, isEditingImage, runEditImage, setNodes, setConnections, generateIdProp,
    originalContent, displayContent, apiConfigs, editImageModelId, editImageMode, editImageRegionConfirmed,
    editImageSelection, actualImageSize, claimEditTask, setEditImageError, getEraserModelDisplayName,
    editImagePromptRef, editImagePrompt, editImageAllRefs, node, editImageRatio, editImageResolution,
    isEditImageGpt2SizeToolbar, nodes, setHistory, editImagePlatformGroup, resolveEditImageMediaForApi,
    editResultSourceRef, editLayerHistory, setSelectedEditLayerId, setIsEditImageToolOpen
  }), [
    documentSession, isEditingImage, runEditImage, setNodes, setConnections, generateIdProp,
    originalContent, displayContent, apiConfigs, editImageModelId, editImageMode, editImageRegionConfirmed,
    editImageSelection, actualImageSize, claimEditTask, setEditImageError, getEraserModelDisplayName,
    editImagePromptRef, editImagePrompt, editImageAllRefs, node, editImageRatio, editImageResolution,
    isEditImageGpt2SizeToolbar, nodes, setHistory, editImagePlatformGroup, resolveEditImageMediaForApi,
    editResultSourceRef, editLayerHistory, setSelectedEditLayerId, setIsEditImageToolOpen
  ]);

  /** 改图模式滚轮缩放节点：非 passive 监听，避免 preventDefault 报错 */
  useEffect(() => {
    const el = editImageWheelContainerRef.current;
    if (!el || !isEditImageToolOpen || useEditImageCanvasWorkspace) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY < 0 ? 1.06 : 0.94;
      const currentW =
        Number(
          (node.settings as Record<string, unknown> | undefined)
            ?.savedNodeWidth,
        ) ||
        node.width ||
        320;
      const currentH =
        Number(
          (node.settings as Record<string, unknown> | undefined)
            ?.savedNodeHeight,
        ) ||
        node.height ||
        320;
      const nextW = Math.max(
        160,
        Math.min(1200, Math.round(currentW * factor)),
      );
      const nextH = Math.max(
        160,
        Math.min(1200, Math.round(currentH * factor)),
      );
      const dx = (nextW - currentW) / 2;
      const dy = (nextH - currentH) / 2;
      updateNode(node.id, {
        x: node.x - dx,
        y: node.y - dy,
        width: nextW,
        height: nextH,
        settings: {
          ...node.settings,
          hasCustomSize: true,
          savedNodeWidth: nextW,
          savedNodeHeight: nextH,
        },
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [
    isEditImageToolOpen,
    node.id,
    node.x,
    node.y,
    node.width,
    node.height,
    node.settings,
    updateNode,
    useEditImageCanvasWorkspace,
  ]);

  const handleEditImageLayerEraseUse = useCallback(async () => {
    if (
      !editImageLayerEraserBlob ||
      !activeEditLayer ||
      isEditImageLayerErasing
    )
      return;
    const task = mediaCommands.session.checkpoint();
    const sourceLayers = JSON.stringify(editImageExtraLayers);
    const current = () => task.valid() && JSON.stringify(latestNodeSettingsRef.current?.editImageLayers || []) === sourceLayers;
    setIsEditImageLayerErasing(true);
    setEditImageError(null);
    try {
      const next = await prepareErasedEditImageLayers({
        layers: editImageExtraLayers, layerId: activeEditLayer.id,
        mask: editImageLayerEraserBlob, labels: [...eraserSaveMeta.markColorNamesZh],
        erase: runEraseWithMask, persist: url => contentStore.storeImageUrlAsRef(url),
        current,
      });
      if (!next || !current()) return;
      commitEditImageLayers(next);
      setEditImageLayerEraserBlob(null);
      setIsEditImageEraserPainting(false);
      setEditImageEraserReadyLayerKey(null);
    } catch (e) {
      if (current()) setEditImageError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsEditImageLayerErasing(false);
    }
  }, [
    mediaCommands,
    editImageLayerEraserBlob,
    activeEditLayer,
    isEditImageLayerErasing,
    runEraseWithMask,
    eraserSaveMeta.markColorNamesZh,
    editImageExtraLayers,
    commitEditImageLayers,
  ]);

  const handleMergeEditImageLayers = useCallback(async () => {
    const mergeTask = mediaCommands.session.checkpoint();
    const sourceLayers = JSON.stringify(editImageExtraLayers);
    const current = () => mergeTask.valid() && JSON.stringify(latestNodeSettingsRef.current?.editImageLayers || []) === sourceLayers;
    if (!editImageExtraLayers.length || isMergingEditLayers) return;
    const src = originalContent || displayContent;
    if (!src || !actualImageSize.width || !actualImageSize.height) {
      setEditImageError("无法合并：缺少底图或尺寸信息");
      return;
    }
    if (!generateIdProp) return;
    setIsMergingEditLayers(true);
    setEditImageError(null);
    try {
      const prepared = await prepareMergedEditImageLayers({
        source: safeImageSrc || src, width: actualImageSize.width, height: actualImageSize.height,
        opacity: editImageLayerOpacity, layers: editImageExtraLayers,
        resolveSource: resolveEditImageMediaForApi, current, generateId: generateIdProp,
      });
      if (!prepared || !current()) return;
      const { contentRef, width, height, blob, layerId, nextLayers } = prepared;
      commitEditImageLayers(nextLayers);
      setSelectedEditLayerId(layerId);
      await commitEditImageCompositePreview({
        contentRef,
        blob,
        layers: nextLayers,
        width,
        height,
        historyPrompt: "合并图层",
      });
      invalidateLazyContentCacheForRef(contentRef);
    } catch (e) {
      if (mergeTask.valid()) setEditImageError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsMergingEditLayers(false);
    }
  }, [
    mediaCommands,
    editImageExtraLayers,
    isMergingEditLayers,
    originalContent,
    displayContent,
    actualImageSize.width,
    actualImageSize.height,
    safeImageSrc,
    editImageLayerOpacity,
    generateIdProp,
    commitEditImageLayers,
    resolveEditImageMediaForApi,
    node.id,
    node.settings,
    updateNode,
    setHistory,
    commitEditImageCompositePreview,
  ]);

  /** 裁剪框选：在下游创建「裁剪局部重绘」节点并连线（选区已写在当前节点 settings.cropSelection） */
  const handleConfirmDownstreamInpaintCrop = useCallback(() => {
    const sel = node.settings?.cropSelection as CropSelection | undefined;
    if (!sel || sel.width < 8 || sel.height < 8) return;
    if (!setNodes || !setConnections || !generateIdProp) return;
    const newId = generateIdProp();
    const connId = generateIdProp();
    const gap = 80;
    const nx = node.x + node.width + gap;
    const ny = node.y;
    const cropSettings: Record<string, unknown> = {
      cropX: Math.round(sel.x),
      cropY: Math.round(sel.y),
      cropWidth: Math.round(sel.width),
      cropHeight: Math.round(sel.height),
    };
    setNodes((prev) => {
      const newNode = createNode(
        newId,
        "inpaint-crop",
        nx,
        ny,
        undefined,
        cropSettings,
        prev,
      );
      return [...prev, newNode];
    });
    setConnections((prev) => [
      ...prev,
      { id: connId, from: node.id, to: newId },
    ]);
    setSelectedNodeId?.(newId);
    setIsCropSelectMode(false);
  }, [
    node.settings?.cropSelection,
    node.id,
    node.x,
    node.y,
    node.width,
    setNodes,
    setConnections,
    generateIdProp,
    setSelectedNodeId,
  ]);

  // 【新增】监听容器尺寸变化
  useEffect(() => {
    if (!imageContainerRef.current) return;

    const updateSize = () => {
      if (getCanvasPanning()) return;
      const el = imageContainerRef.current;
      if (!el) return;
      // 这里必须使用布局尺寸，而不是 getBoundingClientRect()。
      // rect 会随画布 zoom 变化；选区框/图层覆盖层渲染在节点本地坐标系中，
      // 若用屏幕像素会导致缩放后框线与鼠标落点逐渐偏移。
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width > 0 && height > 0) {
        setContainerSize((prev) =>
          prev.width === width && prev.height === height
            ? prev
            : { width, height },
        );
      }
    };

    // 初始化尺寸
    updateSize();

    // 容器自身变化由 ResizeObserver 覆盖，不必再挂 window.resize
    // （全屏还原时每个图片节点都会跟窗口风暴 setState）。
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(imageContainerRef.current);

    return () => {
      resizeObserver.disconnect();
    };
  }, [displayContent, useEditImageCanvasWorkspace]);


  // 获取或初始化 multiAngle 配置
  const multiAngleConfig: MultiAngleConfig = (node.settings
    ?.multiAngle as MultiAngleConfig) || {
    rotation: 60,
    tilt: 35,
    scale: 1,
    isActive: false,
    viewMode: "subject",
    angleProtocol: "wavespeed-v1",
  };

  // 【新增】获取或初始化 lighting 配置
  const lightingSettings: LightingSettings = (node.settings
    ?.lighting as LightingSettings) || {
    direction: "front",
    hardness: "soft",
    brightness: 50,
    color: "#fffdf8",
    colorTemperature: 5600,
      rimLight: true,
    isActive: false,
  };

  // 检查是否已有画板节点
  const hasCanvasNode = useMemo(() => {
    if (!nodes || !connections) return false;
    return nodes.some(
      (n) =>
        n.type === "canvas-node" &&
        connections.some((c) => c.from === node.id && c.to === n.id),
    );
  }, [node.id, nodes, connections]);

  // 创建画板节点
  const handleOpenCanvas = useCallback(() => {
    if (
      !nodes ||
      !connections ||
      !setNodes ||
      !setConnections ||
      !setSelectedNodeId
    ) {
      console.warn("[InputImageNode] 缺少必要的 props 来创建画板节点");
      return;
    }

    const idGenerator = generateIdProp || generateId;

    // 检查是否已有画板节点
    const existingCanvasNode = nodes.find(
      (n) =>
        n.type === "canvas-node" &&
        connections.some((c) => c.from === node.id && c.to === n.id),
    );

    if (existingCanvasNode) {
      // 如果已存在，选中并聚焦
      setSelectedNodeId(existingCanvasNode.id);
      return;
    }

    // 创建新的画板节点
    const canvasNodeId = idGenerator();
    const canvasNode = createNode(
      canvasNodeId,
      "canvas-node",
      node.x + node.width + 100, // 在图片输入节点右侧
      node.y, // 与图片输入节点对齐
      undefined, // 使用自动编号
      undefined, // 默认设置
      nodes, // 传递现有节点用于自动编号
    );

    // 初始化画板数据
    const initialCanvasData: CanvasData = {
      strokes: [],
      maskStrokes: [],
      textElements: [],
      images: [],
      backgroundColor: "transparent",
      aspectRatio: "1:1",
      width: canvasNode.width,
      height: canvasNode.height,
      sourceImageUrl: canvasSourceImageUrl,
    };

    canvasNode.settings = {
      ...canvasNode.settings,
      canvasData: initialCanvasData,
    };

    // 添加节点
    setNodes((prev) => [...prev, canvasNode]);

    // 创建连接
    const connectionId = idGenerator();
    const newConnection: Connection = {
      id: connectionId,
      from: node.id,
      to: canvasNodeId,
    };
    setConnections((prev) => [...prev, newConnection]);

    // 选中新创建的画板节点
    setSelectedNodeId(canvasNodeId);
  }, [
    node.id,
    node.x,
    node.y,
    node.width,
    nodes,
    connections,
    setNodes,
    setConnections,
    setSelectedNodeId,
    generateIdProp,
    canvasSourceImageUrl,
  ]);

  /** HD：按素材类型创建或复用 topaz-upscale（图片→图片增强，视频→视频增强） */
  const ensureHdUpscaleLinked = useCallback(
    (mode: "image" | "video") => {
      if (
        !nodes ||
        !setNodes ||
        !setConnections ||
        !generateIdProp ||
        !updateNode
      )
        return;
      const conns = connections || [];
      const allNodes = nodes || [];
      const isDefaultEdge = (c: Connection) =>
        !c.inputType || c.inputType === "default";
      const existing = conns.find(
        (c) =>
          c.from === node.id &&
          isDefaultEdge(c) &&
          allNodes.find((n) => n.id === c.to)?.type === "topaz-upscale",
      );

      const imageSettings: Record<string, unknown> = {
        superResMode: "image",
        topazProvider: "Topazlabs",
        topazModel: "Standard V2",
        topazFactor: 2,
        topazFormat: "jpeg",
      };
      const videoSettings: Record<string, unknown> = {
        superResMode: "video",
        topazVideoModel: "Proteus",
        videoResolution: "1080P",
        frameInterpolationMode: "none",
        targetFps: 30,
        slowMotionFactor: "1x",
      };
      const nodeName = mode === "video" ? "视频增强" : "图片增强";

      if (existing) {
        const targetId = existing.to;
        const target = allNodes.find((n) => n.id === targetId);
        const prevSt = (target?.settings || {}) as Record<string, unknown>;
        const nextSettings =
          mode === "video"
            ? {
                ...prevSt,
                ...videoSettings,
                videoResolution: prevSt.videoResolution ?? "1080P",
                frameInterpolationMode: prevSt.frameInterpolationMode ?? "none",
                targetFps: prevSt.targetFps ?? 30,
                slowMotionFactor: prevSt.slowMotionFactor ?? "1x",
                topazVideoModel: prevSt.topazVideoModel ?? "Proteus",
              }
            : { ...prevSt, ...imageSettings };
        const hasResult = Boolean(String(target?.content || "").trim());
        updateNode(targetId, {
          nodeName,
          settings: nextSettings,
          ...(hasResult
            ? {}
            : {
                width: 250,
                height: 250,
              }),
        });
        // 与 App 的单选模型保持一致，避免旧节点仍残留在多选 ref 中。
        setSelectedNodeIds?.(new Set([targetId]));
        setSelectedNodeId?.(targetId);
        return;
      }

      const id = generateIdProp();
      const right = node.x + (node.width || 300) + 88;
      const defaults = mode === "video" ? videoSettings : imageSettings;
      const child = createNode(
        id,
        "topaz-upscale",
        right,
        node.y,
        nodeName,
        defaults,
        allNodes,
      );
      child.width = 250;
      child.height = 250;
      setNodes((prev) => [...prev, child]);
      setConnections((prev) => [
        ...prev,
        { id: generateIdProp(), from: node.id, to: id },
      ]);
      setSelectedNodeIds?.(new Set([id]));
      setSelectedNodeId?.(id);
    },
    [
      connections,
      generateIdProp,
      node.id,
      node.width,
      node.x,
      node.y,
      nodes,
      setConnections,
      setNodes,
      setSelectedNodeId,
      setSelectedNodeIds,
      updateNode,
    ],
  );

  // 更新 multiAngle 配置（实时预览）
  const handleMultiAngleChange = useCallback(
    (config: MultiAngleConfig) => {
      updateNode(node.id, {
        settings: {
          ...node.settings,
          multiAngle: config,
        },
      });
    },
    [node.id, node.settings, updateNode],
  );

  // 【新增】更新 lighting 配置
  const handleLightingChange = useCallback(
    (settings: LightingSettings) => {
      updateNode(node.id, {
        settings: {
          ...node.settings,
          lighting: settings,
        },
      });
    },
    [node.id, node.settings, updateNode],
  );

  /** 关闭重打光面板：恢复连线「+」命中（清 suppressHoverUi） */
  const closeLightPanelUi = useCallback(() => {
    setIsLightPanelOpen(false);
    setIsMoodAdjustPanelOpen(false);
    isToolbarHoveredRef.current = false;
    // 始终清除：避免与 handleDismiss 的 lighting 写回抢序后 suppress 残留
    updateNode(node.id, {
      settings: { suppressHoverUi: undefined },
    });
  }, [node.id, updateNode]);

  /** 主动关闭重打光：清 isActive + 恢复「+」，下游缩略条隐藏灯光芯片 */
  const dismissLightPanel = useCallback(() => {
    const current =
      (node.settings?.lighting as LightingSettings | undefined) ||
      lightingSettings;
    isToolbarHoveredRef.current = false;
    updateNode(node.id, {
      settings: {
        ...node.settings,
        lighting: { ...current, isActive: false },
        suppressHoverUi: undefined,
      },
    });
    window.dispatchEvent(
      new CustomEvent("inputImageLightingUpdated", {
        detail: {
          nodeId: node.id,
          lightingSettings: { ...current, isActive: false },
          prompt: "",
          timestamp: Date.now(),
          dismissed: true,
        },
      }),
    );
    setIsLightPanelOpen(false);
    setIsMoodAdjustPanelOpen(false);
  }, [node.id, node.settings, lightingSettings, updateNode]);

  /** 尚无指向 gen-image 的默认连线时：连最近绘画节点或新建；已有则只选中已有目标 */
  const ensureLinkedToGenImage = useCallback(() => {
    const conns = connections || [];
    const allNodes = nodes || [];
    if (!setConnections || !setNodes || !generateIdProp) return;

    const isDefaultEdge = (c: Connection) =>
      !c.inputType || c.inputType === "default";
    const alreadyToGenImage = conns.some(
      (c) =>
        c.from === node.id &&
        isDefaultEdge(c) &&
        allNodes.find((n) => n.id === c.to)?.type === "gen-image",
    );
    if (!alreadyToGenImage) {
      const cx = node.x + node.width / 2;
      const cy = node.y + node.height / 2;
      let best: CanvasNode | null = null;
      let bestD = Infinity;
      for (const g of allNodes) {
        if (g.type !== "gen-image") continue;
        if (
          conns.some(
            (c) => c.from === node.id && c.to === g.id && isDefaultEdge(c),
          )
        ) {
          continue;
        }
        const gx = g.x + g.width / 2;
        const gy = g.y + g.height / 2;
        const d = (gx - cx) ** 2 + (gy - cy) ** 2;
        if (d < bestD) {
          bestD = d;
          best = g;
        }
      }
      if (best) {
        setConnections((prev) => [
          ...prev,
          { id: generateIdProp(), from: node.id, to: best!.id },
        ]);
        setSelectedNodeId?.(best.id);
      } else {
        const newId = generateIdProp();
        const genNode = createNode(
          newId,
          "gen-image",
          node.x + node.width + 80,
          node.y,
          undefined,
          undefined,
          allNodes,
        );
        setNodes((prev) => [...prev, genNode]);
        setConnections((prev) => [
          ...prev,
          { id: generateIdProp(), from: node.id, to: newId },
        ]);
        requestCompactGenPromptAutoOpen(newId);
        setSelectedNodeId?.(newId);
      }
    } else {
      const firstTarget = conns.find(
        (c) =>
          c.from === node.id &&
          isDefaultEdge(c) &&
          allNodes.find((n) => n.id === c.to)?.type === "gen-image",
      )?.to;
      if (firstTarget) setSelectedNodeId?.(firstTarget);
    }
  }, [
    node.id,
    node.x,
    node.y,
    node.width,
    node.height,
    connections,
    nodes,
    setConnections,
    setNodes,
    generateIdProp,
    setSelectedNodeId,
  ]);

  /** 工具发送保留独立快照；异步工具携带源媒体与文档有效性守卫。 */
  const createDownstreamGenImageAlways = useCallback((options?: InputImageToolDispatchOptions) => {
    dispatchInputImageTool({ node, nodes, connections, setNodes, setConnections,
      generateId: generateIdProp, setSelectedNodeId }, options);
  }, [node, nodes, connections, setNodes, setConnections, generateIdProp, setSelectedNodeId]);

  const handlePortraitTextureGenerate = useCallback(
    (settings: PortraitTextureSettings) => {
      updateNode(node.id, {
        settings: {
          ...node.settings,
          portraitTexture: { ...settings, isActive: false },
        },
      });
      setIsPortraitTexturePanelOpen(false);
      setIsMoodAdjustPanelOpen(false);
      queueMicrotask(() =>
        createDownstreamGenImageAlways({
          nodeName: PORTRAIT_TEXTURE_NODE_NAME,
          settingsPatch: { portraitTexture: { ...settings, isActive: true } },
        }),
      );
    },
    [node.id, node.settings, updateNode, createDownstreamGenImageAlways],
  );

  const handleMoodAdjustGenerate = useCallback(
    (settings: MoodAdjustSettings) => {
      updateNode(node.id, {
        settings: {
          ...node.settings,
          moodAdjust: { ...settings, isActive: false },
        },
      });
      setIsMoodAdjustPanelOpen(false);
      queueMicrotask(() =>
        createDownstreamGenImageAlways({
          nodeName: MOOD_ADJUST_NODE_NAME,
          settingsPatch: { moodAdjust: { ...settings, isActive: true } },
        }),
      );
    },
    [node.id, node.settings, updateNode, createDownstreamGenImageAlways],
  );

  // 确认角度配置：本节点只保留参数；激活快照写入新建的下游绘画节点
  const handleMultiAngleConfirm = useCallback(
    (config: MultiAngleConfig) => {
      const retained = { ...config, isActive: false };
      updateNode(node.id, {
        settings: {
          ...node.settings,
          multiAngle: retained,
        },
      });

      const event = new CustomEvent("multiAngleUpdated", {
        detail: {
          nodeId: node.id,
          config: retained,
        },
      });
      window.dispatchEvent(event);

      createDownstreamGenImageAlways({
        settingsPatch: { multiAngle: { ...config, isActive: true } },
      });
      toolEntry?.onSubmitted?.();

      console.log("[InputImageNode] 角度配置已确认:", config);
    },
    [node.id, node.settings, updateNode, createDownstreamGenImageAlways, toolEntry],
  );

  const dismissInputImageInteractionChrome = useCallback(() => {
    setIsCustomFrameCaptureOpen(false);
    setIsSelected(false);
    setIsAnglePanelOpen(false);
    setIsLightPanelOpen(false);
    setIsToolsMenuOpen(false);
    setIsVideoFrameExtractOpen(false);
    setActiveDropdown?.((prev) => (prev?.nodeId === node.id ? null : prev));
  }, [node.id, setActiveDropdown]);

  useLayoutEffect(() => {
    if (selectedNodeId !== node.id) {
      if (isVideoAspectCropOpen && !selectedNodeId) return;
      if (isVideoAspectCropOpen) setIsVideoAspectCropOpen(false);
      dismissInputImageInteractionChrome();
      return;
    }
    // 画布已选中本节点时立刻展示顶栏（含轻壳升完整壳后的首次挂载）
    setIsSelected(true);
  }, [selectedNodeId, node.id, isVideoAspectCropOpen, dismissInputImageInteractionChrome]);

  // 监听全局点击，取消选中状态
  useEffect(() => {
    // 非画布宿主统一管理关闭；标题和底栏不属于画布节点的外部点击。
    if (toolEntry) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (nodeRef.current?.contains(target)) return;
      if (isVideoAspectCropOpen) return;
      // 轻壳 / 标题 / 包边点在 node-wrapper 上，不在完整壳 nodeRef 里
      if (target.closest("[data-node-id]")?.getAttribute("data-node-id") === node.id) {
        return;
      }
      if (
        target.closest(
          ".node-dropdown-menu, [data-gen-node-portal-dropdown], [data-input-image-toolbar], [data-input-image-audio-toolbar-wrap], [data-edit-image-bottom-panel], [data-edit-image-tools-toolbar], [data-edit-image-layers-panel], [data-eraser-tool-panel], [data-expand-toolbar], [data-text-edit-panel-root], [data-move-object-panel], [data-layer-split-panel], [data-one-click-layer-panel], [data-layer-split-submenu], [data-portrait-texture-panel], [data-mood-adjust-panel]",
        )
      ) {
        return;
      }
      if (isSelected) {
        logger.debug(`Click outside node, deselecting`);
        dismissInputImageInteractionChrome();
      }
    };

    const handleOtherNodeSelected = (e: CustomEvent) => {
      const otherNodeId = e.detail.nodeId;
      if (otherNodeId !== node.id && isSelected) {
        logger.debug(
          `Another node selected (${otherNodeId}), deselecting this node`,
        );
        if (isVideoAspectCropOpen) setIsVideoAspectCropOpen(false);
        dismissInputImageInteractionChrome();
      }
    };

    window.addEventListener("pointerdown", handleOutsidePointerDown, true);
    window.addEventListener(
      "inputImageNodeSelected",
      handleOtherNodeSelected as EventListener,
    );

    return () => {
      window.removeEventListener("pointerdown", handleOutsidePointerDown, true);
      window.removeEventListener(
        "inputImageNodeSelected",
        handleOtherNodeSelected as EventListener,
      );
    };
  }, [isSelected, isVideoAspectCropOpen, node.id, dismissInputImageInteractionChrome, toolEntry]);

  // 【修改】监听灯光确定事件 - 只响应当前节点的灯光确定
  useEffect(() => {
    // 只有当前节点的灯光面板打开时，才监听灯光确定事件
    if (!isLightPanelOpen) return;

    const handleLightingConfirmed = (e: CustomEvent) => {
      const {
        nodeId: eventNodeId,
        settings: lightingSettings,
        prompt,
      } = e.detail;

      // 只处理当前节点的灯光确定事件
      if (eventNodeId !== node.id) return;

      console.log("[InputImageNode] 灯光已确定:", {
        nodeId: node.id,
        lightingSettings,
        prompt,
      });

      // 关闭灯光面板；本节点只保留参数，激活态交给新建下游
      setIsLightPanelOpen(false);
    setIsMoodAdjustPanelOpen(false);
      if (lightingSettings) {
        updateNode(node.id, {
          settings: {
            ...node.settings,
            lighting: { ...lightingSettings, isActive: false },
          },
        });
      }

      // 触发自定义事件，通知下游节点
      const notifyEvent = new CustomEvent("inputImageLightingUpdated", {
        detail: {
          nodeId: node.id,
          lightingSettings: lightingSettings
            ? { ...lightingSettings, isActive: false }
            : lightingSettings,
          prompt,
          timestamp: Date.now(),
        },
      });
      window.dispatchEvent(notifyEvent);

      // 与角度发送一致：每次确认都新建下游绘画节点（只带本次灯光快照）
      if (lightingSettings) {
        createDownstreamGenImageAlways({
          settingsPatch: { lighting: { ...lightingSettings, isActive: true } },
        });
      }
    };

    window.addEventListener(
      "lightingConfirmed",
      handleLightingConfirmed as EventListener,
    );

    return () => {
      window.removeEventListener(
        "lightingConfirmed",
        handleLightingConfirmed as EventListener,
      );
    };
  }, [node.id, node.settings, isLightPanelOpen, createDownstreamGenImageAlways, updateNode]);

  // 检测媒体类型（settings 标成 video 但 content 实为封面图 / asset:// 时，勿用 <video> 加载，否则黑屏与尺寸报错）
  const seedanceLibraryVideoAssetId = String(
    (node.settings as { seedanceLibraryVideoAssetId?: string } | undefined)
      ?.seedanceLibraryVideoAssetId || "",
  ).trim();
  const settingsMediaTypeRaw = String(
    (node.settings as { mediaType?: string } | undefined)?.mediaType || "",
  )
    .trim()
    .toLowerCase();
  const settingsBlobUrlForVideo = String(
    (node.settings as { _blobUrl?: string } | undefined)?._blobUrl || "",
  ).trim();
  /**
   * 音频特征：分镜拆解的音乐节点、抽取音频等把音频地址放在 settings.audioUrl，
   * content 仍是源视频 URL（/videos/）。mediaType 一旦丢失，下面的视频纠偏会把它们
   * 永久改写成 video，所以判类型和纠偏都必须先认这些特征。
   */
  const settingsAudioUrl = String(
    (node.settings as { audioUrl?: string } | undefined)?.audioUrl || "",
  ).trim();
  const audioEvidence = Boolean(
    settingsAudioUrl ||
      (node.settings as { shotBreakdownRole?: string } | undefined)?.shotBreakdownRole ===
        "music" ||
      node.previewType === "audio",
  );
  const mediaUrlForVideoCheck = displayContent || settingsBlobUrlForVideo;
  /** 角色库「本地视频」发到画布：content 为解析后的视频 URL，可能为 blob/http/Tauri 转换，未必匹配 isVideoUrl */
  const trustSeedanceLibraryVideoContent = Boolean(
    seedanceLibraryVideoAssetId &&
    settingsMediaTypeRaw === "video" &&
    mediaUrlForVideoCheck &&
    !mediaUrlForVideoCheck.startsWith("data:image") &&
    !/^asset:\/\//i.test(mediaUrlForVideoCheck),
  );
  // 桌面/外部拖入视频：content 多为 blob:（URL 无 .mp4 等后缀），isVideoUrl 会误判；须信任 settings.mediaType
  const trustSettingsVideoWithoutExtension =
    settingsMediaTypeRaw === "video" &&
    !!mediaUrlForVideoCheck &&
    !mediaUrlForVideoCheck.startsWith("data:image") &&
    !/^asset:\/\//i.test(mediaUrlForVideoCheck) &&
    (mediaUrlForVideoCheck.startsWith("blob:") ||
      mediaUrlForVideoCheck.startsWith("http://") ||
      mediaUrlForVideoCheck.startsWith("https://") ||
      mediaUrlForVideoCheck.startsWith("tauri:") ||
      mediaUrlForVideoCheck.startsWith("data:video"));
  const contentIsPlayableVideo = Boolean(
    mediaUrlForVideoCheck &&
    (mediaUrlForVideoCheck.startsWith("data:video") ||
      /\.(mp4|webm|ogg|mov)(\?|$)/i.test(mediaUrlForVideoCheck) ||
      isVideoUrl(mediaUrlForVideoCheck) ||
      trustSeedanceLibraryVideoContent ||
      trustSettingsVideoWithoutExtension),
  );
  let mediaType: "image" | "audio" | "video" =
    settingsMediaTypeRaw === "image" ||
    settingsMediaTypeRaw === "audio" ||
    settingsMediaTypeRaw === "video"
      ? settingsMediaTypeRaw
      : audioEvidence
        ? "audio"
        : displayContent?.startsWith("data:video")
          ? "video"
          : displayContent?.startsWith("data:audio")
            ? "audio"
            : displayContent?.match(/\.(mp4|webm|ogg|mov)$/i)
              ? "video"
              : displayContent?.match(/\.(mp3|wav|ogg|m4a|aac)$/i)
                ? "audio"
                : "image";
  // 旧项目 / OSS 封面优先：content 已是 thumbnails，但 _ossRemoteUrl 仍是 videos/
  // 或 settings 误标 image 但 content/可播源实为视频
  if (mediaType === "image") {
    const ossRemoteHint = String(
      ((node.settings || {}) as Record<string, unknown>)[
        OSS_REMOTE_URL_SETTING_KEY
      ] || "",
    ).trim();
    if (
      ossRemoteHint &&
      (/\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(ossRemoteHint) ||
        /\/videos\//i.test(ossRemoteHint) ||
        isVideoUrl(ossRemoteHint))
    ) {
      mediaType = "video";
    } else if (
      displayContent &&
      (displayContent.startsWith("data:video") ||
        /\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(displayContent) ||
        /\/videos\//i.test(displayContent) ||
        isVideoUrl(displayContent))
    ) {
      mediaType = "video";
    } else if (
      settingsBlobUrlForVideo &&
      (settingsBlobUrlForVideo.startsWith("data:video") ||
        /\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(settingsBlobUrlForVideo))
    ) {
      mediaType = "video";
    }
  }
  // content 可能是封面（thumbnails/ WebP），真正可播地址在 _ossRemoteUrl / assetId / _blobUrl。
  // 有可播源时勿把 mediaType=video 降成 image（旧项目打开 + OSS 封面优先会踩坑）。
  if (mediaType === "video" && !contentIsPlayableVideo) {
    const stVideo = (node.settings || {}) as Record<string, unknown>;
    const ossRemotePlay = String(
      stVideo[OSS_REMOTE_URL_SETTING_KEY] || "",
    ).trim();
    const hasOssVideoRemote =
      !!ossRemotePlay &&
      (/\.(mp4|webm|ogg|mov)(\?|#|$)/i.test(ossRemotePlay) ||
        /\/videos\//i.test(ossRemotePlay) ||
        isVideoUrl(ossRemotePlay));
    const localAssetId = String(
      stVideo._localCacheAssetId ||
        stVideo._assetId ||
        stVideo._contentAssetId ||
        (node as { _contentAssetId?: string })._contentAssetId ||
        seedanceLibraryVideoAssetId ||
        "",
    ).trim();
    const hasLocalVideoPlay =
      !!localAssetId ||
      settingsBlobUrlForVideo.startsWith("blob:") ||
      settingsBlobUrlForVideo.startsWith("data:video");
    const contentLooksLikePoster =
      !!mediaUrlForVideoCheck &&
      (isLikelyImageDisplayUrl(mediaUrlForVideoCheck) ||
        /\/thumbnails\//i.test(mediaUrlForVideoCheck) ||
        /\.(jpe?g|png|webp|gif|bmp)(\?|#|$)/i.test(mediaUrlForVideoCheck));
    const keepUploadingVideo =
      settingsMediaTypeRaw === "video" &&
      (Boolean(stVideo[OSS_UPLOADING_SETTING_KEY]) ||
        Boolean(stVideo._dropPreviewPending));
    if (
      !(
        hasOssVideoRemote ||
        hasLocalVideoPlay ||
        contentLooksLikePoster ||
        keepUploadingVideo
      )
    ) {
      mediaType = "image";
    }
  }

  if (settingsMediaTypeRaw === "audio") {
    mediaType = "audio";
  }
  // 已被旧纠偏写成 video 的音乐节点：音频特征优先，否则会一直是视频。
  // 只有 extMime 明确是音频、或有 shotBreakdownRole/previewType 这类显式标记时才翻转，
  // 避免用户真把音频节点替换成视频后被误判回去。
  if (audioEvidence && (settingsMediaTypeRaw === "" || settingsMediaTypeRaw === "video")) {
    mediaType = "audio";
  }

  const is3dNode =
    settingsMediaTypeRaw === "3d" ||
    Boolean((node.settings as Record<string, unknown> | undefined)?.threedMeta);
  if (is3dNode) {
    mediaType = "image";
  }

  const isAudio = mediaType === "audio";
  const isVideo = mediaType === "video";
  const isImage = mediaType === "image";
  useEffect(()=>{
    if(selectedNodeId!==node.id || !node.content || is3dNode || (!isImage&&!isVideo))return;
    function handleTool(e:Event){
      const {id,kind}=(e as CustomEvent).detail;
      if(id!==node.id || (kind==='annotate'&&!isImage))return;
      e.preventDefault();
      if(kind==='annotate')setIsAnnotationOpen(true);
      else if(isVideo)setIsVideoTrimOpen(true);
      else setIsEditImageToolOpen(true);
    }
    window.addEventListener('workbench-media-tool',handleTool);
    return ()=>window.removeEventListener('workbench-media-tool',handleTool);
  },[selectedNodeId,node.id,node.content,isImage,isVideo,is3dNode,setIsAnnotationOpen,setIsEditImageToolOpen,setIsVideoTrimOpen]);

  /**
   * 浏览态画面只由外层轻壳画。点选 / 框选不再另铺一张位图，避免 OSS 下换图闪一下。
   * 裁切、标记、改图等要原像素时仍走完整壳自己的图。
   */
  const browseStillCoveredByThumb =
    isImage &&
    !preserveAnimatedDisplay &&
    !needsOriginalPixels &&
    !forceOriginalDisplay &&
    // 全局「隐藏输入图预览」时轻壳仍在画缩略图；只看节点自身的隐藏开关
    !localInputImagePreviewHidden &&
    !(node.settings as Record<string, unknown> | undefined)?._expandSourceHidden;

  // 纠偏：上传时空 MIME 曾把视频标成 image；运行时已识别为 video 时写回 settings，恢复悬停播放与标题
  useEffect(() => {
    if (!isVideo) return;
    if (settingsMediaTypeRaw === "video") return;
    if (settingsMediaTypeRaw === "audio") return;
    // 音频特征节点（分镜音乐等 content 是源视频）不得被纠偏成视频，否则不可逆
    if (audioEvidence) return;
    updateNode(node.id, { settings: { mediaType: "video" } });
  }, [isVideo, settingsMediaTypeRaw, node.id, updateNode, audioEvidence]);

  /** 去除背景：创建或复用 fal-rembg（火山主体分割在节点内「模型选择」切换） */
  const ensureRembgLinked = useCallback(() => {
    if (
      !nodes ||
      !setNodes ||
      !setConnections ||
      !generateIdProp ||
      !updateNode
    )
      return;
    if (!isImage) return;
    const conns = connections || [];
    const allNodes = nodes || [];
    const isDefaultEdge = (c: Connection) =>
      !c.inputType || c.inputType === "default";
    const existing = conns.find(
      (c) =>
        c.from === node.id &&
        isDefaultEdge(c) &&
        allNodes.find((n) => n.id === c.to)?.type === "fal-rembg",
    );

    const defaults: Record<string, unknown> = {
      rembgProvider: "fal",
      rembgCropToBbox: false,
    };

    if (existing) {
      const targetId = existing.to;
      const target = allNodes.find((n) => n.id === targetId);
      const prevSt = (target?.settings || {}) as Record<string, unknown>;
      const hasResult = Boolean(String(target?.content || "").trim());
      updateNode(targetId, {
        nodeName: "去除背景",
        settings: {
          ...prevSt,
          rembgProvider: prevSt.rembgProvider ?? "fal",
          rembgCropToBbox: prevSt.rembgCropToBbox ?? false,
        },
        ...(hasResult
          ? {}
          : {
              width: 250,
              height: 250,
            }),
      });
      setSelectedNodeId?.(targetId);
      return;
    }

    const id = generateIdProp();
    const right = node.x + (node.width || 300) + 88;
    const child = createNode(
      id,
      "fal-rembg",
      right,
      node.y,
      "去除背景",
      defaults,
      allNodes,
    );
    child.width = 250;
    child.height = 250;
    setNodes((prev) => [...prev, child]);
    setConnections((prev) => [
      ...prev,
      { id: generateIdProp(), from: node.id, to: id },
    ]);
    setSelectedNodeId?.(id);
  }, [
    connections,
    generateIdProp,
    isImage,
    node.id,
    node.width,
    node.x,
    node.y,
    nodes,
    setConnections,
    setNodes,
    setSelectedNodeId,
    updateNode,
  ]);

  const ensureImageInfoJsonLinked = useCallback(() => {
    if (!nodes || !setNodes || !setConnections || !generateIdProp) return;
    if (!isImage) return;
    const result = createLinkedImageInfoJsonNode({
      source: node,
      nodes,
      generateId: generateIdProp,
      setNodes,
      setConnections,
      setSelectedNodeId,
      setSelectedNodeIds,
    });
    if (!result.ok) {
      showAppToast("error", result.error);
      return;
    }
    showAppToast("info", "开始转换为 JSON...");
  }, [
    generateIdProp,
    isImage,
    node,
    nodes,
    setConnections,
    setNodes,
    setSelectedNodeId,
    setSelectedNodeIds,
  ]);

  const handleOpenGridSplit = useCallback(async () => {
    setIsToolsMenuOpen(false);
    let imageUrl = await resolveInputImageNodeContentForCrop(node);
    if (imageUrl?.startsWith("blob:")) {
      const assetId = localCacheAssetId;
      if (assetId) {
        const { ensureResolvableBlobUrl } = await import("../../utils/helpers");
        const live = await ensureResolvableBlobUrl(imageUrl, [assetId]);
        if (live) imageUrl = live;
      }
    }
    if (!imageUrl) {
      showAppToast("error", "无法解析图片地址");
      return;
    }
    setIsColorAdjustPanelOpen(false);
    setColorAdjustPreviewParams(null);
    setIsLutColorPanelOpen(false);
    setIsPanoramaPanelOpen(false);
    setIsAnglePanelOpen(false);
    setIsLightPanelOpen(false);
    setIsMoodAdjustPanelOpen(false);
    setIsMarkerMode(false);
    setIsTextEditPanelOpen(false);
    setIsMoveObjectPanelOpen(false);
    setIsEraserToolOpen(false);
    setGridSplitSourceUrl(imageUrl);
    flushSync(() => {
      setIsGridSplitModalOpen(true);
      updateNode(node.id, {
        settings: { ...(node.settings || {}), suppressHoverUi: true },
      });
    });
  }, [node, updateNode, localCacheAssetId]);

  const handleGridSplitConfirm = useCallback(
    async (regions: CropRect[]) => {
      if (!gridSplitSourceUrl || regions.length === 0 || !setNodes) return;
      if (setCroppingNodeId) {
        flushSync(() => setCroppingNodeId(node.id));
      }
      try {
        await executeGridSplitToNodes({
          imageUrl: gridSplitSourceUrl,
          sourceNode: node,
          regions,
          nodes: nodes ?? [node],
          setNodes,
          generateId: generateIdProp ?? generateId,
        });
        setIsGridSplitModalOpen(false);
        setGridSplitSourceUrl("");
        showAppToast("success", `已切分 ${regions.length} 张图片`);
      } catch (e) {
        console.error("[InputImageNode] 宫格切分失败:", e);
        showAppToast("error", "宫格切分失败，请重试");
      } finally {
        setCroppingNodeId?.(null);
      }
    },
    [
      gridSplitSourceUrl,
      node,
      nodes,
      setNodes,
      generateIdProp,
      setCroppingNodeId,
    ],
  );

  const handleQuickGridSplit = useCallback(
    async (rows: number, columns: number) => {
      if (!setNodes) return;
      setIsToolsMenuOpen(false);
      if (setCroppingNodeId) flushSync(() => setCroppingNodeId(node.id));
      try {
        const count = await executeQuickGridSplitToNodes({
          imageUrl: displayContent || "",
          sourceNode: node,
          rows,
          columns,
          nodes: nodes ?? [node],
          setNodes,
          generateId: generateIdProp ?? generateId,
          naturalSize:
            actualImageSize.width > 0 && actualImageSize.height > 0
              ? actualImageSize
              : undefined,
        });
        showAppToast(
          "success",
          `已按 ${rows}×${columns} 快速切分 ${count} 张图片`,
        );
      } catch (error) {
        console.error("[InputImageNode] 快速切分失败:", error);
        showAppToast("error", "快速切分失败，请重试");
      } finally {
        setCroppingNodeId?.(null);
      }
    },
    [
      actualImageSize,
      displayContent,
      generateIdProp,
      node,
      nodes,
      setCroppingNodeId,
      setNodes,
    ],
  );

  const getNodeDomElement = useCallback(
    (nodeId: string): HTMLElement | null => {
      // 直接用属性选择器命中目标节点，避免全文档 querySelectorAll + 线性扫描（大画布 O(N)）
      const safeId =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(nodeId)
          : nodeId;
      return document.querySelector<HTMLElement>(
        `.node-wrapper[data-node-id="${safeId}"]`,
      );
    },
    [],
  );

  const hideExpandSourceDom = useCallback(
    (nodeId: string) => {
      const el = getNodeDomElement(nodeId);
      if (!el) return;
      el.style.opacity = "0";
      el.style.visibility = "hidden";
      el.style.pointerEvents = "none";
    },
    [getNodeDomElement],
  );

  const expandModalImageConfigs = useMemo(
    () =>
      buildExpandToolImageConfigList(visibleImageConfigs, {
        includeJimengNative: true,
      }),
    [visibleImageConfigs],
  );

  const restoreExpandSourceNode = useCallback(() => {
    const lease = documentSession?.lease();
    if (lease && !lease.isCurrent()) return;
    const el = getNodeDomElement(node.id);
    if (el) {
      el.style.removeProperty("opacity");
      el.style.removeProperty("visibility");
      el.style.removeProperty("pointer-events");
    }
    setNodes?.(previous => lease && !lease.isCurrent() ? previous : previous.map(current => current.id === node.id
      ? { ...current, settings: { ...current.settings, _expandSourceHidden: undefined } } : current));
  }, [documentSession, getNodeDomElement, node.id, setNodes]);

  const clearExpandModalImageUrl = useCallback(() => {
    const owned = expandModalOwnedBlobRef.current;
    if (owned?.startsWith("blob:")) {
      try {
        URL.revokeObjectURL(owned);
      } catch {
        /* ignore */
      }
    }
    expandModalOwnedBlobRef.current = null;
    setExpandModalImageUrl("");
  }, []);

  const finishExpandEditor = useCallback(
    (options?: { generating?: boolean }) => {
      const lease = documentSession?.lease();
      if (lease && !lease.isCurrent()) return;
      const el = getNodeDomElement(node.id);
      if (el) {
        el.style.removeProperty("opacity");
        el.style.removeProperty("visibility");
        el.style.removeProperty("pointer-events");
      }
      if (setNodes) {
        setNodes((prev) =>
          lease && !lease.isCurrent() ? prev : prev.map((n) =>
            n.id === node.id
              ? {
                  ...n,
                  settings: {
                    ...(n.settings || {}),
                    _expandSourceHidden: undefined,
                    _expandSuppressPlus: true,
                  },
                }
              : n,
          ),
        );
      }
      setExpandModalOpen(false);
      clearExpandModalImageUrl();
      setIsSelected(false);
      setIsToolsMenuOpen(false);
      setActiveDropdown?.((prev) => (prev?.nodeId === node.id ? null : prev));
      setSelectedNodeId?.(null);
      setSelectedNodeIds?.(new Set());
      if (options?.generating) {
        setExpandGenerating(true);
      } else {
        setExpandGenerating(false);
        pendingExpandRef.current = null;
      }
    },
    [
      documentSession,
      getNodeDomElement,
      node.id,
      setNodes,
      setActiveDropdown,
      setSelectedNodeId,
      setSelectedNodeIds,
      clearExpandModalImageUrl,
    ],
  );

  /** 轻壳切换等导致 InputImageNode 卸载时，清除扩图隐藏标记，避免节点永久 opacity:0 */
  useEffect(() => {
    const lease = documentSession?.lease();
    return () => {
      if (!setNodes || (lease && !lease.isCurrent())) return;
      setNodes((prev) => {
        if (lease && !lease.isCurrent()) return prev;
        const current = prev.find((n) => n.id === node.id);
        if (!current) return prev;
        if (
          !(current.settings as Record<string, unknown> | undefined)
            ?._expandSourceHidden
        ) {
          return prev;
        }
        return prev.map((n) =>
          n.id === node.id
            ? {
                ...n,
                settings: {
                  ...(n.settings || {}),
                  _expandSourceHidden: undefined,
                },
              }
            : n,
        );
      });
    };
  }, [documentSession, node.id, setNodes]);

  const isHighlighted = Boolean(
    (node.settings as Record<string, unknown> | undefined)?.highlighted,
  );

  const handleToggleHighlight = useCallback(() => {
    setIsToolsMenuOpen(false);
    const settings = (node.settings || {}) as Record<string, unknown>;
    updateNode(node.id, {
      settings: { ...settings, highlighted: !settings.highlighted },
    });
  }, [node.id, node.settings, updateNode]);

  const handleOpenFreeSplit = useCallback(async () => {
    setIsToolsMenuOpen(false);
    if (!isImageForTools) return;
    // OSS URL-only（生产历史脱出）：秒开必须用 images/ 原图，禁止先上缩略图
    const st = (node.settings || {}) as Record<string, unknown>;
    const ossOriginalQuick = (() => {
      if (!ossUrlOnlyNode && !isGlobalOssUploadEnabled()) return "";
      const picked = pickInputImageOssOriginalUrl(node);
      if (
        picked &&
        isOssPublicHttpUrl(picked) &&
        !/\/thumbnails\//i.test(picked)
      ) {
        return normalizeOssPublicHttpUrl(picked) || picked;
      }
      for (const key of [
        "_historySelectedOriginalUrl",
        "_ossRemoteUrl",
      ] as const) {
        const u = String(st[key] || "").trim();
        if (!u || !isOssPublicHttpUrl(u) || /\/thumbnails\//i.test(u)) continue;
        const bare =
          resolveGlobalOssThumbnailToOriginalUrl(u) ||
          normalizeOssPublicHttpUrl(u) ||
          u;
        if (bare && isOssPublicHttpUrl(bare) && !/\/thumbnails\//i.test(bare))
          return bare;
      }
      return "";
    })();
    // 秒开优先原图；无原图时再用展示 URL，弹窗内再换上
    const quickUrl =
      ossOriginalQuick ||
      localCacheOriginalUrl ||
      localCacheDisplayUrl ||
      canvasDisplayPreviewUrl ||
      settingsBlobFallback ||
      (typeof node.content === "string" ? node.content.trim() : "");
    if (quickUrl && !String(quickUrl).startsWith("content_ref:")) {
      setIsGridSplitModalOpen(false);
      setGridSplitSourceUrl("");
      setFreeSplitSourceUrl(quickUrl);
      flushSync(() => {
        setIsFreeSplitModalOpen(true);
        updateNode(node.id, {
          settings: { ...(node.settings || {}), suppressHoverUi: true },
        });
      });
    }
    let imageUrl = await resolveInputImageNodeContentForCrop(node);
    if (imageUrl?.startsWith("blob:")) {
      const assetId = localCacheAssetId;
      if (assetId) {
        const { ensureResolvableBlobUrl } = await import("../../utils/helpers");
        const live = await ensureResolvableBlobUrl(imageUrl, [assetId]);
        if (live) imageUrl = live;
      }
    }
    if (!imageUrl) {
      if (!quickUrl || String(quickUrl).startsWith("content_ref:")) {
        showAppToast("error", "无法解析图片地址");
      }
      return;
    }
    setIsGridSplitModalOpen(false);
    setGridSplitSourceUrl("");
    setFreeSplitSourceUrl(imageUrl);
    flushSync(() => {
      setIsFreeSplitModalOpen(true);
      updateNode(node.id, {
        settings: { ...(node.settings || {}), suppressHoverUi: true },
      });
    });
  }, [
    isImageForTools,
    node,
    updateNode,
    localCacheAssetId,
    localCacheOriginalUrl,
    localCacheDisplayUrl,
    canvasDisplayPreviewUrl,
    settingsBlobFallback,
    ossUrlOnlyNode,
  ]);

  const handleFreeSplitConfirm = useCallback(
    async (regions: CropRect[]) => {
      if (!freeSplitSourceUrl || regions.length === 0 || !setNodes) return;
      if (setCroppingNodeId) {
        flushSync(() => setCroppingNodeId(node.id));
      }
      try {
        await executeFreeSplitToNodes({
          imageUrl: freeSplitSourceUrl,
          sourceNode: node,
          regions,
          nodes: nodes ?? [node],
          setNodes,
          generateId: generateIdProp ?? generateId,
        });
        setIsFreeSplitModalOpen(false);
        setFreeSplitSourceUrl("");
        showAppToast("success", `已切分 ${regions.length} 张图片`);
      } catch (e) {
        console.error("[InputImageNode] 自由裁切失败:", e);
        showAppToast("error", "自由裁切失败，请重试");
      } finally {
        setCroppingNodeId?.(null);
      }
    },
    [
      freeSplitSourceUrl,
      node,
      nodes,
      setNodes,
      generateIdProp,
      setCroppingNodeId,
    ],
  );

  const closeToolsForLayerSplit = useCallback(() => {
    setIsToolsMenuOpen(false);
    setIsCropSelectMode(false);
    setIsVideoAspectCropOpen(false);
    setIsAnglePanelOpen(false);
    setIsLightPanelOpen(false);
    setIsMoodAdjustPanelOpen(false);
    setIsMarkerMode(false);
    setIsTextEditPanelOpen(false);
    setIsMoveObjectPanelOpen(false);
    setIsEraserToolOpen(false);
    setIsAnnotationOpen(false);
    setIsColorAdjustPanelOpen(false);
    setIsLutColorPanelOpen(false);
    setIsPanoramaPanelOpen(false);
    setIsGridSplitModalOpen(false);
    setIsFreeSplitModalOpen(false);
    setIsEditImageToolOpen(false);
  }, []);

  const handleLayerSplitCustom = useCallback(() => {
    if (!isImageForTools) return;
    closeToolsForLayerSplit();
    layerSplit.enterCustom();
  }, [closeToolsForLayerSplit, isImageForTools, layerSplit]);

  const handleOpenExpand = useCallback(async () => {
    setIsToolsMenuOpen(false);
    if (!runExpandImage || !expandModalImageConfigs.length || !isImageForTools)
      return;
    const lease = documentSession?.lease();
    const valid = () => !lease || lease.isCurrent();
    if (!valid()) return;
    const content = await resolveInputImageNodeContentForCrop(node);
    if (!valid()) return;
    if (!content) {
      showAppToast("error", "无法解析图片地址");
      return;
    }
    let snapshotUrl = content;
    if (content.startsWith("blob:") || content.startsWith("data:")) {
      try {
        snapshotUrl = await cloneImageUrlToOwnedBlobUrl(content);
      } catch {
        showAppToast("error", "无法读取本地缓存原图");
        return;
      }
    }
    if (!valid()) {
      if (snapshotUrl !== content && snapshotUrl.startsWith("blob:")) URL.revokeObjectURL(snapshotUrl);
      return;
    }
    hideExpandSourceDom(node.id);
    setNodes?.(previous => valid() ? previous.map(current => current.id === node.id
      ? { ...current, settings: { ...current.settings, _expandSourceHidden: true } } : current) : previous);
    // 仅当 clone 产生新的自持有 blob 时才记录，否则保持原 URL（http 等无需回收）
    expandModalOwnedBlobRef.current =
      snapshotUrl !== content && snapshotUrl.startsWith("blob:")
        ? snapshotUrl
        : null;
    setExpandModalImageUrl(snapshotUrl);
    setExpandModalOpen(true);
  }, [
    documentSession,
    setNodes,
    runExpandImage,
    expandModalImageConfigs.length,
    isImageForTools,
    node,
    hideExpandSourceDom,
    updateNode,
  ]);

  const handleExpandStartGenerate = useCallback(
    (modelId?: string, modelName?: string, context?: ExpandSubmissionContext) => {
      if (!expandModalOpen || !setNodes) return null;
      const task = startExpandImageTask({ documentSession, ...context, sourceNode: node,
        existingNodes: nodes ?? [], modelId, modelName, generateId: generateIdProp ?? generateId,
        setNodes, setConnections, setHistory,
        onSettled: (finished, error) => {
          if (pendingExpandRef.current !== finished) return;
          pendingExpandRef.current = null;
          setExpandGenerating(false);
          if (error) showAppToast("error", sanitizeGenerationApiErrorMessage(error.message || "扩图失败"));
        },
      });
      if (!task) {
        showAppToast("error", "本节点已有扩图任务，或当前项目尚未就绪");
        return null;
      }
      pendingExpandRef.current = task;
      finishExpandEditor({ generating: true });
      return task;
    },
    [documentSession, expandModalOpen, setNodes, finishExpandEditor, node, nodes, generateIdProp, setConnections, setHistory],
  );

  const handleRemoveBackgroundXianyi = useCallback(async () => {
    setIsToolsMenuOpen(false);
    if (!isImageForTools || !setNodes) return;
    const writes = captureRefreshCanvasWrites(setNodes, documentSession);
    if (!writes.isCurrent()) return;
    const rawContent = node.content;
    if (typeof rawContent !== "string") return;
    const isVideoContent =
      rawContent.includes("video") || rawContent.includes(".mp4");
    if (isVideoContent) {
      showAppToast("error", "智能抠图（鲜艺）仅支持图片，不支持视频");
      return;
    }
    if (setCroppingNodeId) {
      flushSync(() => setCroppingNodeId(node.id));
    }
    setIsXianyiRembgProcessing(true);
    try {
      let imageUrl = displayContent || rawContent;
      if (contentStore.isContentRef(rawContent)) {
        await contentStore.init();
        const contentId = contentStore.extractId(rawContent);
        const resolved = await contentStore.get(contentId);
        if (!resolved) throw new Error("无法解析图片内容");
        imageUrl = resolved;
      }
      const inputBlob = await fetch(imageUrl).then((r) => r.blob());
      const outBlob = await xianyiRemoveBackgroundHttp(inputBlob, {
        crop: false,
      });
      const assetId = `cutout_xianyi_${node.id}_${Date.now()}`;
      const { assetStore } = await import("../../utils/assetStore");
      await assetStore.init();
      await assetStore.saveBlobAsset(
        assetId,
        outBlob,
        "file://xianyi-rmbg-local",
      );
      const cutoutUrl = await assetStore.getAssetUrl(assetId);
      if (!cutoutUrl) throw new Error("保存抠图到资源缓存失败");
      let baseName = node.nodeName?.trim();
      if (!baseName || baseName === "未命名节点") {
        const prompt =
          node.prompt && typeof node.prompt === "string" ? node.prompt : "";
        baseName = prompt.replace(/\.[^/.]+$/, "").trim();
      }
      baseName = baseName || "图片";
      const newNode: CanvasNode = {
        id: (generateIdProp ?? generateId)(),
        type: "input-image",
        nodeName: `${baseName}_抠图(鲜艺)`,
        x: node.x + node.width + 24,
        y: node.y,
        width: node.width,
        height: node.height,
        content: cutoutUrl,
        prompt: "",
        settings: patchInputImageAssetSettings({}, assetId, cutoutUrl),
      };
      if (!writes.isCurrent()) return;
      writes.setNodes((prev) => [...prev, newNode]);
      showAppToast("success", "鲜艺抠图完成");
    } catch (e) {
      console.error("[InputImageNode] 智能抠图（鲜艺）失败:", e);
      const msg = e instanceof Error ? e.message : String(e);
      const isConnRefused =
        /localhost:30092|ECONNREFUSED|Failed to fetch|网络|连接/i.test(msg);
      showAppToast(
        "error",
        isConnRefused
          ? "无法连接鲜艺本地接口（http://localhost:30092/rmbg）。请先打开鲜艺 AI 抠图桌面端后重试。"
          : msg || "智能抠图（鲜艺）失败",
      );
    } finally {
      setIsXianyiRembgProcessing(false);
      setCroppingNodeId?.(null);
    }
  }, [
    isImageForTools,
    setNodes,
    documentSession,
    node,
    displayContent,
    setCroppingNodeId,
    generateIdProp,
  ]);

  const handleImageDepth = useCallback(() => {
    setIsToolsMenuOpen(false);
    if (!isImageForTools || !setNodes || isImageDepthProcessing) return;
    setIsImageDepthProcessing(true);
  }, [isImageForTools, setNodes, isImageDepthProcessing]);

  const handleLocalMatting = useCallback(() => {
    setIsToolsMenuOpen(false);
    if (!isImageForTools || !setNodes || isLocalMattingProcessing) return;
    setIsLocalMattingProcessing(true);
  }, [isImageForTools, setNodes, isLocalMattingProcessing]);

  const { url: panoramaSourceUrl, loading: panoramaSourceLoading } =
    useInputImageToolOriginalUrl(node, isPanoramaPanelOpen, isImage, {
      originalContent: originalContent || undefined,
      displayContent: displayContent || undefined,
      canvasSourceImageUrl: canvasSourceImageUrl || undefined,
      safeImageSrc: safeImageSrc || undefined,
      localCacheOriginalUrl: localCacheOriginalUrl || undefined,
      lutColorOriginalSetting,
      colorAdjustOriginalSetting,
      hasLutColorBaked,
      mediaBlobEpoch, documentSession,
    });

  /** 内存回收后：工具弹窗仍打开时从磁盘重拉原图 */
  useEffect(() => {
    if (!mediaBlobEpoch || !isImage) return;
    if (!isFreeSplitModalOpen && !isGridSplitModalOpen) return;
    let cancelled = false;
    void (async () => {
      const url = await resolveInputImageNodeContentForCrop(node);
      if (!url || cancelled) return;
      const { ensureResolvableBlobUrl } = await import("../../utils/helpers");
      const live = localCacheAssetId
        ? await ensureResolvableBlobUrl(url, [localCacheAssetId])
        : url;
      if (!live || cancelled) return;
      if (isFreeSplitModalOpen) setFreeSplitSourceUrl(live);
      if (isGridSplitModalOpen) setGridSplitSourceUrl(live);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    mediaBlobEpoch,
    isImage,
    isFreeSplitModalOpen,
    isGridSplitModalOpen,
    node,
    localCacheAssetId,
  ]);

  const { url: colorAdjustSourceUrl, loading: colorAdjustSourceLoading } = useInputImageColorAdjustSource(
    node, isColorAdjustPanelOpen, isImage, { colorAdjustOriginalSetting, localCacheOriginalUrl,
      canvasSourceImageUrl, originalContent, displayContent, safeImageSrc, localCacheAssetId,
      mediaBlobEpoch, documentSession });
  const { url: faceRetouchSourceUrl } = useInputImageColorAdjustSource(
    node, isFaceRetouchOpen, isImage, { colorAdjustOriginalSetting, localCacheOriginalUrl,
      canvasSourceImageUrl, originalContent, displayContent, safeImageSrc, localCacheAssetId,
      mediaBlobEpoch, documentSession });
  const { url: lutColorSourceUrl, loading: lutColorSourceLoading } = useInputImageLutSource(
    node, isLutColorPanelOpen, isImage, { lutColorOriginalSetting, colorAdjustOriginalSetting,
      originalContent, localCacheOriginalUrl, hasLutColorBaked, localCacheAssetId, mediaBlobEpoch, documentSession });

  const colorCommands = useInputImageColorCommands({ node, mediaCommands,
    colorOpen: isColorAdjustPanelOpen, lutOpen: isLutColorPanelOpen,
    sources: { localCacheOriginalUrl, baseImageSafeSrc, canvasSourceImageUrl, displayContent, lutColorSourceUrl, originalContent },
    publishResult: ({ kind, storedContent, displayUrl, localDisplayUrl }) => {
      lastAppliedResultRef.current = storedContent;
      setAppliedContent(displayUrl);
      if (kind === "color") {
        canvasDisplaySrcRef.current = null;
        setCanvasDisplaySrc(null);
        setShowCompareView(false);
      } else if (localDisplayUrl) {
        canvasDisplaySrcRef.current = localDisplayUrl;
        setCanvasDisplaySrc(localDisplayUrl);
        localCacheDisplayUrlRef.current = localDisplayUrl;
        setLocalCacheDisplayUrl(localDisplayUrl);
      }
    },
    closeColor: () => { setIsColorAdjustPanelOpen(false); setColorAdjustPreviewParams(null); },
    closeLut: () => setIsLutColorPanelOpen(false),
  });

  const spatialCommands = useInputImageSpatialCommands({ node, nodes, documentSession,
    updateNode, setNodes, generateId: generateIdProp,
    createDownstream: createDownstreamGenImageAlways, closeMove: () => setIsMoveObjectPanelOpen(false) });

  const lutPreviewImageUrls = useMemo(() => {
    const extra =
      (node.settings?.lutPreviewUrls as string[] | undefined)?.filter(
        Boolean,
      ) ?? [];
    if (extra.length) return extra.slice(0, 1);
    const primary = lutColorSourceUrl || colorAdjustSourceUrl;
    return primary ? [primary] : [];
  }, [node.settings?.lutPreviewUrls, lutColorSourceUrl, colorAdjustSourceUrl]);

  const videoPlaybackSrc = useMemo(() => {
    if (!isVideo) return effectiveDisplayContent || "";
    const blobFromSettings = String(
      (node.settings as { _blobUrl?: string } | undefined)?._blobUrl || "",
    ).trim();
    const ossRemoteFromSettings = String(
      (node.settings as { _ossRemoteUrl?: string } | undefined)
        ?._ossRemoteUrl || "",
    ).trim();
    const pick = (u: string) =>
      u && !u.startsWith("data:image") && !/^asset:\/\//i.test(u) ? u : "";
    const fromSettings = pick(blobFromSettings);
    const fromOssRemote = pick(ossRemoteFromSettings);
    const fromDisplay = pick(effectiveDisplayContent || "");
    return (
      fromOssRemote ||
      fromSettings ||
      fromDisplay ||
      effectiveDisplayContent ||
      ""
    );
  }, [isVideo, effectiveDisplayContent, node.settings]);

  const videoLut = useVideoLutPreview({
    enabled: isVideo && isLutColorPanelOpen,
    videoUrl: videoPlaybackSrc || "",
    sourceNode: node,
    nodes,
    generateId: generateIdProp ?? generateId,
    setNodes,
    setSelectedNodeId,
    onApplied: () => setIsLutColorPanelOpen(false),
  });

  const shotBreakdownClip = useMemo(
    () => readShotBreakdownClipWindow(node.settings as Record<string, unknown> | undefined),
    [node.settings],
  );

  const videoPosterSrc = useMemo(() => {
    if (!isVideo) return "";
    const st = (node.settings || {}) as Record<string, unknown>;
    for (const raw of [
      node.videoPosterUrl,
      st.videoPosterUrl,
      st[OSS_THUMBNAIL_URL_SETTING_KEY],
      st._canvasDisplayPreviewUrl,
      localCacheDisplayUrl,
    ]) {
      const u = String(raw || "").trim();
      if (u && isLikelyImageDisplayUrl(u)) return u;
    }
    return "";
  }, [isVideo, node.videoPosterUrl, node.settings, localCacheDisplayUrl]);

  const audioPlaybackRate =
    typeof node.settings?.audioPlaybackRate === "number"
      ? (node.settings.audioPlaybackRate as number)
      : 1;
  const inputImageAudioCropMode = Boolean(
    node.settings?.inputImageAudioCropMode,
  );

  const audioPlaybackSrc = useMemo(() => {
    if (!isAudio) return "";
    const st = (node.settings || {}) as Record<string, unknown>;
    const pick = (u: unknown) => {
      if (typeof u !== "string") return "";
      const s = u.trim();
      if (!s || contentStore.isContentRef(s)) return "";
      return s;
    };
    return (
      pick(st.audioUrl) ||
      pick(st._audioUrl) ||
      pick(st._blobUrl) ||
      pick(localCacheDisplayUrl) ||
      pick(node.content) ||
      pick(st[OSS_REMOTE_URL_SETTING_KEY]) ||
      pick(st._ossRemoteUrl) ||
      pick(displayContent) ||
      ""
    );
  }, [isAudio, node.settings, node.content, localCacheDisplayUrl, displayContent]);

  useEffect(() => {
    if (!isAudio || !(audioPlaybackSrc || displayContent) || node.settings?.hasCustomSize) return;
    const tw =
      node.width >= 200 ? node.width : INPUT_IMAGE_AUDIO_STRIP_SIZE.width;
    const th = heightForAudioStripWidth(tw);
    if (node.width !== tw || node.height !== th) {
      updateNode(node.id, { width: tw, height: th });
    }
  }, [
    isAudio,
    audioPlaybackSrc,
    displayContent,
    node.id,
    node.width,
    node.height,
    node.settings?.hasCustomSize,
    updateNode,
  ]);

  const handleAudioDownload = useCallback(async () => {
    const name = (node.nodeName ||
      node.settings?.musicTitle ||
      "audio") as string;
    const ok = await downloadAudioAsMp3(displayContent || "", `${name}.mp3`);
    if (ok) {
      showAppToast("success", "音频已开始下载（MP3）", 5000);
    } else {
      showAppToast("error", "音频下载失败，请重试");
    }
  }, [displayContent, node.nodeName, node.settings?.musicTitle]);

  /** 与右上角「下载」同一套：用户指定目录、本地缓存磁盘直拷、进度 Toast */
  const handleInputImageDownload = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (!onDownloadSelected) {
        showAppToast("error", "下载功能暂不可用");
        return;
      }
      void onDownloadSelected([node.id]);
    },
    [onDownloadSelected, node.id],
  );

  const handleAudioFormatConverted = useCallback(
    (blob: Blob, format: "MP3" | "WAV") => {
      const url = URL.createObjectURL(blob);
      const base = (node.nodeName || node.prompt || "audio").replace(
        /\.[^/.]+$/,
        "",
      );
      const ext = format.toLowerCase();
      const fileLabel = `${base}.${ext}`;
      const localId = `audio_fmt_${node.id}_${Date.now()}`;
      // 【P14】换音频前回收旧 blob URL（旧 content / _blobUrl），避免每次转换/裁剪都泄漏一份
      const prevContent = typeof node.content === "string" ? node.content : "";
      const prevBlobUrl = String(
        (node.settings as Record<string, unknown> | undefined)?._blobUrl || "",
      ).trim();
      commitInputImageMediaChange({
        content: url,
        prompt: fileLabel,
        nodeName: fileLabel,
        settings: {
          ...node.settings,
          mediaType: "audio",
          musicTitle: base,
          inputImageAudioFormat: format,
          _blobUrl: url,
          _localCacheAssetId: localId,
          _assetId: localId,
          inputImageAudioCropMode: false,
        },
      });
      if (prevContent.startsWith("blob:") && prevContent !== url) {
        releaseTransientBlobUrlIfUnprotected(prevContent);
      }
      if (prevBlobUrl.startsWith("blob:") && prevBlobUrl !== url) {
        releaseTransientBlobUrlIfUnprotected(prevBlobUrl);
      }
    },
    [
      node.id,
      node.settings,
      node.prompt,
      node.nodeName,
      node.content,
      commitInputImageMediaChange,
    ],
  );

  const handleAudioCropConfirm = useCallback(
    (croppedBlob: Blob) => {
      const url = URL.createObjectURL(croppedBlob);
      const prevContent = typeof node.content === "string" ? node.content : "";
      const prevBlobUrl = String(
        (node.settings as Record<string, unknown> | undefined)?._blobUrl || "",
      ).trim();
      commitInputImageMediaChange({
        content: url,
        settings: {
          ...node.settings,
          mediaType: "audio",
          _blobUrl: url,
          inputImageAudioCropMode: false,
        },
      });
      // 【P14】裁剪确认后回收旧音频 blob URL
      if (prevContent.startsWith("blob:") && prevContent !== url) {
        releaseTransientBlobUrlIfUnprotected(prevContent);
      }
      if (prevBlobUrl.startsWith("blob:") && prevBlobUrl !== url) {
        releaseTransientBlobUrlIfUnprotected(prevBlobUrl);
      }
    },
    [node.settings, node.content, commitInputImageMediaChange],
  );

  const inputVideoKeepPlaying = isCanvasSelected || isSelected;
  const inputVideoToolOpen = isJimengInterpolationOpen || isJimengRecreateOpen || isVideoTrimOpen || isVideoReverseOpen || isVideoExtractAudioOpen || isVideoCompressOpen;
  useEffect(() => {
    if (inputVideoToolOpen || isVideoToGifOpen || isVideoAspectCropOpen) setIsCustomFrameCaptureOpen(false);
  }, [inputVideoToolOpen, isVideoToGifOpen, isVideoAspectCropOpen]);
  const hoverVideoIntent = useCanvasNodePointerHover(node.id, isVideo && Boolean(videoPlaybackSrc));
  const { mounted: hoverVideoMounted, playing: hoverVideoPlaying } = useCanvasHoverPlayback(
    node.id, hoverVideoIntent && !inputVideoToolOpen,
  );
  // 选中态同样占全局唯一解码槽，框选多视频时只有最后抢到的挂 <video>
  const selectedPlaybackOwned = useCanvasSelectedPlayback(
    node.id,
    Boolean(isVideo && inputVideoKeepPlaying && !inputVideoToolOpen),
  );
  useEffect(() => {
    if (isVideo) setInputVideoFrameReady(false);
  }, [isVideo, videoPlaybackSrc]);

  // 选中仅当抢到解码槽才挂播放器；否则海报/空态。暂停/悬停不拆已挂帧。
  const inputVideoMountPlayer =
    (hoverVideoMounted || selectedPlaybackOwned) && !inputVideoToolOpen;
  const inputVideoPosterOnly = Boolean(videoPosterSrc) && !inputVideoMountPlayer;

  const showInputVideoLazyShell =
    isVideo &&
    !!videoPlaybackSrc &&
    !hideCanvasMediaPreview &&
    !videoPosterSrc &&
    !inputVideoPosterOnly &&
    (isPreviewLoading || !inputVideoFrameReady);

  useMediaNodeLabelDeferEffect(
    node.id,
    isCanvasLocalCacheMode()
      ? false
      : viewportMediaShell || showInputVideoLazyShell,
  );

  // 视频预览统一使用 SimpleVideoPlayer，自带悬浮控制条，无需原生 controls 的聚焦/收起逻辑

  // 【新增】获取实际图片/视频尺寸（naturalWidth/Height 或 videoWidth/Height）
  // 【关键修复】只在 node.content 变化且没有自定义尺寸时触发
  const hasCustomSize = node.settings?.hasCustomSize as boolean | undefined;

  useEffect(() => {
    // 【关键】如果已有自定义尺寸，完全不执行此 effect
    if (hasCustomSize) {
      return;
    }

    if (!displayContent) return;
    if (!isImage && !isVideo) return;

    const parseSizeLabel = (raw: unknown): { w: number; h: number } | null => {
      if (typeof raw !== "string") return null;
      const m = raw.trim().match(/^(\d+)\s*[×xX]\s*(\d+)$/);
      if (!m) return null;
      const w = Number(m[1]);
      const h = Number(m[2]);
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0)
        return null;
      return { w, h };
    };
    const currentPreset = parseSizeLabel(
      (node.settings as Record<string, unknown> | undefined)?.imageSize,
    );
    const ossRemoteEarly = getInputImageOssRemoteUrl(node);
    const ossDisplayThumbEarly = getInputImageDisplayUrl(node);
    const displayLooksOssThumb =
      (typeof ossDisplayThumbEarly === "string" &&
        /\/thumbnails\//i.test(ossDisplayThumbEarly)) ||
      (typeof node.content === "string" &&
        /\/thumbnails\//i.test(node.content));
    const hasOssOriginalRemoteEarly =
      typeof ossRemoteEarly === "string" &&
      /^https?:\/\//i.test(ossRemoteEarly) &&
      /\/images\//i.test(ossRemoteEarly) &&
      !/\/thumbnails\//i.test(ossRemoteEarly);
    const presetLooksLikeThumb =
      Boolean(currentPreset) &&
      (isLikelyOssThumbnailPixelSize(currentPreset!.w, currentPreset!.h) ||
        // 展示链是 thumbnails/ 时，一边为 512 的 imageSize 多半是缩略图误写入
        (displayLooksOssThumb &&
          hasOssOriginalRemoteEarly &&
          (currentPreset!.w === 512 || currentPreset!.h === 512)));
    const stProbeEarly = (node.settings || {}) as Record<string, unknown>;
    const localAssetIdEarly = String(
      stProbeEarly[LOCAL_CACHE_ASSET_SETTING_KEY] ||
        stProbeEarly._assetId ||
        stProbeEarly._contentAssetId ||
        "",
    ).trim();

    // 【修复】检查 node.content 是否真正改变（而不是 displayContent）
    const currentContent = node.content;
    const isNewContent = currentContent !== lastImageContentRef.current;
    const contentKey = String(currentContent ?? "");
    // 历史拖入曾把 preview 像素写入 imageSize：允许就地纠正为原图分辨率（每张图仅一次）
    const needsThumbSizeFix = Boolean(
      isImage &&
      presetLooksLikeThumb &&
      (localAssetIdEarly || hasOssOriginalRemoteEarly) &&
      thumbSizeFixAttemptedRef.current !== contentKey,
    );

    if (!isNewContent && !needsThumbSizeFix) {
      // 内容没变，不需要重新计算尺寸（静默跳过）
      return;
    }

    // 更新记录的内容
    lastImageContentRef.current = currentContent ?? null;
    if (needsThumbSizeFix) {
      thumbSizeFixAttemptedRef.current = contentKey;
    }

    const ossRemote = getInputImageOssRemoteUrl(node);
    const ossDisplayThumb = getInputImageDisplayUrl(node);
    const shouldProbeOssLayout = Boolean(
      isImage &&
      isGlobalOssUploadEnabled() &&
      ((typeof ossDisplayThumb === "string" &&
        /^https?:\/\//i.test(ossDisplayThumb)) ||
        (typeof ossRemote === "string" && /^https?:\/\//i.test(ossRemote))),
    );
    const stProbe = stProbeEarly;
    const localAssetId = localAssetIdEarly;
    const canvasPreviewUrl = String(
      stProbe._canvasDisplayPreviewUrl || "",
    ).trim();
    const probeSrc = String(stProbe._blobUrl || "").trim();
    const displayProbeCandidate = String(
      safeImageSrc || displayContent || "",
    ).trim();
    const displayIsPreview =
      Boolean(canvasPreviewUrl) ||
      isTauriLocalPreviewDisplayUrl(displayProbeCandidate) ||
      isTauriLocalPreviewDisplayUrl(canvasPreviewUrl) ||
      /\/thumbnails\//i.test(displayProbeCandidate) ||
      /(?:[/\\]|%5[cC])(?:thumbnails|preview_)(?:[/\\]|%5[cC])/i.test(
        displayProbeCandidate,
      );

    if (isImage) {
      // 已有原图尺寸标签：直接用（拒 preview 像素如 384×512）
      if (currentPreset && !presetLooksLikeThumb) {
        setActualImageSize({ width: currentPreset.w, height: currentPreset.h });
        updateNodeSize(currentPreset.w, currentPreset.h);
        return;
      }
      if (shouldProbeOssLayout) {
        let cancelled = false;
        void (async () => {
          const dims = await probeHttpImageDimensionsForLayout(
            ossDisplayThumb,
            ossRemote,
          );
          if (cancelled || !dims || dims.width <= 0 || dims.height <= 0) return;
          if (isLikelyOssThumbnailPixelSize(dims.width, dims.height)) return;
          setActualImageSize({ width: dims.width, height: dims.height });
          updateNodeSize(dims.width, dims.height);
        })();
        return () => {
          cancelled = true;
        };
      }
      // 本地缓存：用原图 convertFileSrc 测尺寸，禁止把 preview naturalWidth 写入 imageSize
      if (
        localAssetId &&
        (presetLooksLikeThumb ||
          !currentPreset ||
          displayIsPreview ||
          !probeSrc)
      ) {
        let cancelled = false;
        void (async () => {
          const dims = await probeLocalOriginalImageDimensions(localAssetId);
          if (cancelled || !dims || dims.width <= 0 || dims.height <= 0) return;
          if (isLikelyOssThumbnailPixelSize(dims.width, dims.height)) return;
          setActualImageSize({ width: dims.width, height: dims.height });
          updateNodeSize(dims.width, dims.height);
        })();
        return () => {
          cancelled = true;
        };
      }
      // 有本地原图 _blobUrl 时用原图测尺寸；无原图且展示为 preview 时不再测量（避免 384×512）
      if (!probeSrc && displayIsPreview) {
        return;
      }
      let cancelled = false;
      const img = new Image();
      img.onload = () => {
        // 换图后旧图的解码回调若晚到，写回会把节点框与分辨率标签留在上一张
        if (cancelled || latestNodeContentRef.current !== currentContent)
          return;
        const naturalWidth = img.naturalWidth;
        const naturalHeight = img.naturalHeight;
        if (naturalWidth <= 0 || naturalHeight <= 0) return;
        // 兜底若仍是缩略图像素，不污染 imageSize
        if (
          isLikelyOssThumbnailPixelSize(naturalWidth, naturalHeight) &&
          displayIsPreview
        ) {
          return;
        }
        setActualImageSize({ width: naturalWidth, height: naturalHeight });
        updateNodeSize(naturalWidth, naturalHeight);
      };
      img.onerror = () => {
        if (cancelled) return;
        console.error("[InputImageNode] 无法加载图片以获取尺寸");
      };
      img.src =
        probeSrc.startsWith("blob:") || probeSrc.startsWith("data:")
          ? probeSrc
          : displayIsPreview
            ? probeSrc
            : safeImageSrc || displayContent;
      return () => {
        cancelled = true;
      };
    } else if (isVideo) {
      if (currentPreset) {
        setActualImageSize({ width: currentPreset.w, height: currentPreset.h });
        updateNodeSize(currentPreset.w, currentPreset.h);
        return;
      }
      const stProbe = (node.settings || {}) as Record<string, unknown>;
      const probeSrc = String(
        stProbe._ossRemoteUrl ||
          stProbe._blobUrl ||
          videoPlaybackSrc ||
          displayContent ||
          "",
      ).trim();
      if (
        !probeSrc ||
        probeSrc.startsWith("http://") ||
        probeSrc.startsWith("https://")
      ) {
        return;
      }
      const video = document.createElement("video");
      video.onloadedmetadata = () => {
        const videoWidth = video.videoWidth;
        const videoHeight = video.videoHeight;
        setActualImageSize({ width: videoWidth, height: videoHeight });
        updateNodeSize(videoWidth, videoHeight);
      };
      video.onerror = () => {
        /* 静默：OSS https 由 SimpleVideoPlayer onLoadedMetadata 兜底 */
      };
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;
      video.src = probeSrc;
    }

    // 尺寸计算和更新的通用函数（与画布拖入 / 素材库 / 历史共用长边基准）
    function updateNodeSize(naturalWidth: number, naturalHeight: number) {
      if (toolEntry) return;
      const { width: finalWidth, height: finalHeight } =
        calcInputImageNodeDisplaySize(naturalWidth, naturalHeight);
      updateNode(node.id, {
        width: finalWidth,
        height: finalHeight,
        // 只 patch 尺寸标签：展开闭包里的 settings 快照会把换图已清掉的旧 asset / 旧预览写回
        settings: {
          imageSize: `${naturalWidth}×${naturalHeight}`,
        },
      });
    }
  }, [
    hasCustomSize,
    node.content,
    node.id,
    updateNode,
    displayContent,
    safeImageSrc,
    isImage,
    isVideo,
    videoPlaybackSrc,
    (node.settings as Record<string, unknown> | undefined)?.imageSize,
    (node.settings as Record<string, unknown> | undefined)?.[
      OSS_REMOTE_URL_SETTING_KEY
    ],
  ]); // 【关键】hasCustomSize 作为依赖项，当它为 true 时 effect 会提前返回

  // 【移植旧版本】移除视频缩略图提取逻辑，视频直接显示

  // 【性能优化】blob/http(s) 直链无法走 content_ref preview 时，在后台生成 256px 画布预览
  // 表格编辑器导出图显式走这条路径；编辑态 needsOriginalPixels 时不降级。
  useEffect(() => {
    if (
      !displayContent ||
      !isImage ||
      needsOriginalPixels ||
      preserveAnimatedDisplay ||
      ossUrlOnlyNode
    ) {
      setCanvasDisplaySrc(null);
      setCanvasDisplayPending(false);
      return;
    }
    const needsCanvasDownscale =
      !isOssPublicHttpUrl(displayContent) &&
      (useCanvasPreviewDisplay ||
        displayContent.startsWith("blob:") ||
        displayContent.startsWith("http://") ||
        displayContent.startsWith("https://"));
    if (!needsCanvasDownscale) {
      setCanvasDisplaySrc(null);
      setCanvasDisplayPending(false);
      return;
    }
    let cancelled = false;
    if (useCanvasPreviewDisplay) setCanvasDisplayPending(true);
    const generate = async () => {
      try {
        const dataUrl = await runLocalPreviewWork(async () => {
          if (cancelled) return null;
          // 本地模式下，尺寸探测本身也会触发图片解码，必须和缩略图生成共用同一限流队列。
          const dims = await thumbnailStore.getImageDimensions(displayContent);
          if (cancelled) return null;
          const CANVAS_DISPLAY_MAX = 256;
          if (
            dims.width <= CANVAS_DISPLAY_MAX &&
            dims.height <= CANVAS_DISPLAY_MAX
          ) {
            return displayContent;
          }
          return thumbnailStore.generateThumbnail(
            displayContent,
            CANVAS_DISPLAY_MAX,
            0.72,
          );
        });
        if (cancelled || !dataUrl) return;
        if (dataUrl === displayContent) {
          // 图片本身不大，直接用原 blob URL
          setCanvasDisplaySrc(null);
          setCanvasDisplayPending(false);
          return;
        }
        // 转为 blob URL 避免 data URL 过大
        let blobUrl: string;
        try {
          const res = await fetch(dataUrl);
          const blob = await res.blob();
          blobUrl = URL.createObjectURL(blob);
        } catch {
          blobUrl = dataUrl;
        }
        if (cancelled) {
          if (blobUrl.startsWith("blob:")) URL.revokeObjectURL(blobUrl);
          return;
        }
        // revoke 旧的
        if (canvasDisplaySrcRef.current?.startsWith("blob:")) {
          URL.revokeObjectURL(canvasDisplaySrcRef.current);
        }
        canvasDisplaySrcRef.current = blobUrl;
        setCanvasDisplaySrc(blobUrl);
        setCanvasDisplayPending(false);
      } catch {
        // 静默失败，fallback 到原 blob URL
        if (!cancelled) setCanvasDisplayPending(false);
      }
    };
    generate();
    return () => {
      cancelled = true;
    };
  }, [
    displayContent,
    isImage,
    useCanvasPreviewDisplay,
    needsOriginalPixels,
    preserveAnimatedDisplay,
  ]);

  // 【视频帧提取】逻辑移至 utils/videoFrameExtract，保持 UI 侧调用一致

  const showCanvasPreviewPlaceholder =
    useCanvasPreviewDisplay &&
    canvasDisplayPending &&
    !forceOriginalDisplay &&
    (isImage || isVideo) &&
    !displayContent &&
    !safeImageSrc;

  const handleExtractFirstLastFrames = useCallback(async () => {
    if (
      !videoPlaybackSrc ||
      !isVideo ||
      !setNodes ||
      !setConnections ||
      !generateIdProp
    )
      return;
    setIsExtractingFrames(true);
    let revokeStable: (() => void) | null = null;
    try {
      const { url: extractionUrl, revoke } =
        await stabilizeBlobUrlForVideoExtraction(videoPlaybackSrc);
      revokeStable = revoke;

      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.crossOrigin = extractionUrl.startsWith("http") ? "anonymous" : null;
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(video.error);
        video.src = extractionUrl;
      });
      const duration = video.duration || 0;
      video.remove();
      const lastTime = Math.max(0, duration - 0.05);
      const [firstFrameDataUrl, lastFrameDataUrl] = await Promise.all([
        extractFrameFromVideo(extractionUrl, 0, {
          preserveOriginal: true,
          quality: 0.95,
        }),
        extractFrameFromVideo(extractionUrl, lastTime, {
          preserveOriginal: true,
          quality: 0.95,
        }),
      ]);
      const [firstPersisted, lastPersisted] = await Promise.all([
        persistExtractedFrameForInputImage(firstFrameDataUrl, "first", {
          sourceNodeId: node.id,
        }),
        persistExtractedFrameForInputImage(lastFrameDataUrl, "last", {
          sourceNodeId: node.id,
        }),
      ]);
      const nodeW = node.width ?? 300;
      const nodeH = node.height ?? 200;
      const gap = 24;
      const firstId = generateIdProp();
      const lastId = generateIdProp();
      const firstNode = createNode(
        firstId,
        "input-image",
        node.x + nodeW + gap,
        node.y,
        "首帧",
        firstPersisted.settings,
        nodes || [],
      );
      const lastNode = createNode(
        lastId,
        "input-image",
        node.x + nodeW + gap * 2 + nodeW,
        node.y,
        "尾帧",
        lastPersisted.settings,
        nodes || [],
      );
      setNodes((prev) => [
        ...prev,
        {
          ...firstNode,
          content: firstPersisted.content,
          width: nodeW,
          height: nodeH,
        },
        {
          ...lastNode,
          content: lastPersisted.content,
          width: nodeW,
          height: nodeH,
        },
      ]);
      setSelectedNodeId?.(firstId);
    } catch (e) {
      logger.error("提取视频首尾帧失败", e);
      console.error("[InputImageNode] 提取视频首尾帧失败:", e);
    } finally {
      revokeStable?.();
      setIsExtractingFrames(false);
    }
  }, [
    videoPlaybackSrc,
    isVideo,
    node,
    setNodes,
    setConnections,
    generateIdProp,
    nodes,
    setSelectedNodeId,
  ]);

  const handleExtractCurrentFrame = useCallback(async () => {
    if (
      !videoPlaybackSrc ||
      !isVideo ||
      !setNodes ||
      !setConnections ||
      !generateIdProp
    )
      return;
    const v = videoRef.current;
    const playheadTime =
      v != null && Number.isFinite(v.currentTime) ? v.currentTime : 0;
    setIsExtractingFrames(true);
    let revokeStable: (() => void) | null = null;
    try {
      const { url: extractionUrl, revoke } =
        await stabilizeBlobUrlForVideoExtraction(videoPlaybackSrc);
      revokeStable = revoke;
      const frameDataUrl = await extractFrameFromVideo(
        extractionUrl,
        playheadTime,
        { preserveOriginal: true, quality: 0.95 },
      );
      const persisted = await persistExtractedFrameForInputImage(
        frameDataUrl,
        "current",
        {
          sourceNodeId: node.id,
        },
      );
      const nodeW = node.width ?? 300;
      const nodeH = node.height ?? 200;
      const gap = 24;
      const frameId = generateIdProp();
      const frameNode = createNode(
        frameId,
        "input-image",
        node.x + nodeW + gap,
        node.y,
        "当前帧",
        persisted.settings,
        nodes || [],
      );
      setNodes((prev) => [
        ...prev,
        {
          ...frameNode,
          content: persisted.content,
          width: nodeW,
          height: nodeH,
        },
      ]);
      setSelectedNodeId?.(frameId);
    } catch (e) {
      logger.error("提取视频当前帧失败", e);
      console.error("[InputImageNode] 提取视频当前帧失败:", e);
    } finally {
      revokeStable?.();
      setIsExtractingFrames(false);
    }
  }, [
    videoPlaybackSrc,
    isVideo,
    node,
    setNodes,
    setConnections,
    generateIdProp,
    nodes,
    setSelectedNodeId,
  ]);

  useEffect(() => {
    if (!isVideoFrameExtractOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        target instanceof Element &&
        target.closest(
          "[data-input-image-video-frame-menu], .node-dropdown-menu",
        )
      ) {
        return;
      }
      const el = videoFrameExtractMenuRef.current;
      if (el && !el.contains(target)) {
        setIsVideoFrameExtractOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [isVideoFrameExtractOpen]);

  useEffect(() => {
    if (!isToolsMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        target instanceof Element &&
        target.closest("[data-input-image-tools-menu], [data-layer-split-submenu], [data-one-click-layer-panel], .node-dropdown-menu")
      ) {
        return;
      }
      const el = toolsMenuRef.current;
      if (el && !el.contains(target)) {
        setIsToolsMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [isToolsMenuOpen]);

  useInputMediaPaste(isSelected, importClipboardMedia);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const json = e.dataTransfer.getData("application/json");
    const file = e.dataTransfer.files[0];
    void importInputTransfer(json, file);
  }, [importInputTransfer]);

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    importSelectedFile(e, importInputFile);
  }, [importInputFile]);

  const handleChangeImage = useCallback(() => {
    if (isOssUploading) return;
    if (typeof window !== "undefined" && "__TAURI__" in window) {
      void pickNativeInputFile();
    } else {
      fileInputRef.current?.click();
    }
  }, [isOssUploading, pickNativeInputFile]);

  // 双击全屏浏览：节点内为缩略图显示，灯箱与下载一致使用原图（content_ref 时从 contentStore 解析）
  const handleDoubleClick = useCallback(
    async (e?: React.MouseEvent | MouseEvent) => {
      if (e) {
        const target = e.target as HTMLElement | undefined;
        const fromExplicitLightboxButton =
          target instanceof Element &&
          Boolean(target.closest("[data-input-image-open-lightbox]"));
        if (
          !fromExplicitLightboxButton &&
          (target?.closest(
            "[data-input-image-toolbar], [data-input-image-audio-toolbar-wrap]",
          ) ||
            (target ? isNodeShellSideToolHit(target) : false))
        ) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (
          target?.closest("[data-grid-split-modal], [data-free-split-modal]")
        ) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
      }
      if (
        isGridSplitModalOpen ||
        isFreeSplitModalOpen ||
        expandModalOpen ||
        isToolsMenuOpen ||
        isColorAdjustPanelOpen ||
        isLutColorPanelOpen ||
        isPanoramaPanelOpen
      ) {
        return;
      }

      if (!node.content && !safeImageSrc && !displayContent) {
        logger.warn("No content to display");
        return;
      }

      if (isImage) stashUploadLightboxMotion(node.id);

      if (is3dNode) {
        const { openThreeDInputNodePreview } = await import(
          "../../features/threeD/threeDInputDrop"
        );
        if (openThreeDInputNodePreview(node)) return;
      }

      if (!setLightboxItem || !setLightboxOpen) {
        logger.error("setLightboxItem or setLightboxOpen is not available");
        return;
      }

      markCompactLightboxHandled("input-image");
      const displayHintForLightbox = safeImageSrc || displayContent || "";

      const matPath = String(
        (node.settings as Record<string, unknown> | undefined)
          ?._materialLibraryPath || "",
      ).trim();
      if (matPath && isImage) {
        try {
          const { materialAssetExistsOnDisk } =
            await import("../../utils/materialLibraryDisplayPreview");
          const { readMaterialAssetAsBlobUrl } =
            await import("../../config/materialLibrary");
          if (await materialAssetExistsOnDisk(matPath)) {
            const base = matPath.replace(/^.*[/\\]/, "") || "image.png";
            const matUrl = await readMaterialAssetAsBlobUrl({
              id: matPath,
              path: matPath,
              name: base,
              kind: "image",
            });
            setLightboxItem({
              id: node.id,
              url: matUrl,
              type: "image",
              originalUrl: matUrl,
            });
            setLightboxOpen(true);
            return;
          }
        } catch (e) {
          logger.warn(
            "[InputImageNode] 素材库原图读取失败，回退 OSS/节点内容:",
            e,
          );
        }
      }

      if (isImage) {
        const lightboxAssetId = pickInputImageLightboxAssetId(node);
        const displayBroken = !displayHintForLightbox || /^(?:local-)?asset:/i.test(displayHintForLightbox) || (/\/images\//i.test(displayHintForLightbox) && !/\/thumbnails\//i.test(displayHintForLightbox));
        const projectThumb = displayBroken ? resolveProjectCardThumbUrl(node) : '';
        if (projectThumb) {
          setLightboxItem({
            id: node.id,
            url: projectThumb,
            type: "image",
            originalUrl: projectThumb,
            preferDisplayUrls: false,
          });
          setLightboxOpen(true);
          return;
        }
        // 本地缓存：有 assetId 时直接走 local-asset://（本地 /assets），勿用 Vite blob 作主 URL
        if (lightboxAssetId && isCanvasLocalCacheMode()) {
          try {
            const payload = await buildInputImageLightboxPayload(node, {
              displayHintUrl: displayHintForLightbox,
            });
            if (payload?.url) {
              setLightboxItem({
                ...payload,
                id: payload.id || node.id,
                url: payload.url,
                type: "image",
              });
              setLightboxOpen(true);
              return;
            }
          } catch {
            /* 走下方通用解析 */
          }
          try {
            setLightboxItem({
              id: node.id,
              url: makeLocalAssetLightboxUrl(lightboxAssetId),
              type: "image",
              _assetId: lightboxAssetId,
              preferDisplayUrls: false,
              originalUrl: displayHintForLightbox || undefined,
            });
            setLightboxOpen(true);
            return;
          } catch (error) {
            logger.error(
              "Error calling setLightboxItem/setLightboxOpen:",
              error,
            );
          }
        }
        if (lightboxAssetId) {
          try {
            const { localCacheManager } =
              await import("../../hooks/useCacheDirectory");
            const { isTauriAssetProtocolUrl } =
              await import("../../utils/canvasStorageMode");
            const { isEphemeralSessionBlobUrl } =
              await import("../../utils/inputImageLightbox");
            const cachedOriginal =
              localCacheManager.getCachedAssetUrlSync(lightboxAssetId);
            if (
              cachedOriginal &&
              (isTauriAssetProtocolUrl(cachedOriginal) ||
                !isEphemeralSessionBlobUrl(cachedOriginal))
            ) {
              const { registerDisplayUrlAssetId } =
                await import("../../utils/helpers");
              registerDisplayUrlAssetId(cachedOriginal, lightboxAssetId);
              setLightboxItem({
                id: node.id,
                url: cachedOriginal,
                type: "image",
                originalUrl: cachedOriginal,
                prompt:
                  (typeof (node.settings as Record<string, unknown> | undefined)
                    ?._localDiskFileName === "string"
                    ? String(
                        (node.settings as Record<string, unknown>)
                          ._localDiskFileName,
                      )
                    : "") || ((node.prompt || "") as string),
                title:
                  (typeof (node.settings as Record<string, unknown> | undefined)
                    ?._localDiskFileName === "string"
                    ? String(
                        (node.settings as Record<string, unknown>)
                          ._localDiskFileName,
                      )
                    : "") || undefined,
                preferDisplayUrls: true,
                _assetId: lightboxAssetId,
              });
              setLightboxOpen(true);
              return;
            }
          } catch {
            /* 走完整解析 */
          }
        }

        const payload = await buildInputImageLightboxPayload(node, {
          displayHintUrl: displayHintForLightbox,
        });
        if (payload?.url) {
          try {
            setLightboxItem({
              ...payload,
              id: payload.id || node.id,
              url: payload.url,
              type: "image",
            });
            setLightboxOpen(true);
          } catch (error) {
            logger.error(
              "Error calling setLightboxItem/setLightboxOpen:",
              error,
            );
          }
          return;
        }
        const fallbackAssetId = pickInputImageLightboxAssetId(node);
        if (fallbackAssetId) {
          try {
            setLightboxItem({
              id: node.id,
              url: makeLocalAssetLightboxUrl(fallbackAssetId),
              type: "image",
              _assetId: fallbackAssetId,
              preferDisplayUrls: false,
            });
            setLightboxOpen(true);
          } catch (error) {
            logger.error(
              "Error calling setLightboxItem/setLightboxOpen:",
              error,
            );
          }
          return;
        }
        logger.warn("No URL for lightbox");
        return;
      }

      const ossOriginal =
        deriveInputImageOssOriginalUrl(node) || getInputImageOssRemoteUrl(node);
      const globalOssCanvas = isInputImageGlobalOssCanvasNode(node);
      let urlForLightbox = displayHintForLightbox || String(node.content || "");
      if (isVideo && ossOriginal) {
        urlForLightbox = normalizeOssPublicHttpUrl(ossOriginal) || ossOriginal;
      }
      if (!urlForLightbox) {
        logger.warn("No URL for lightbox");
        return;
      }

      const lightboxData = {
        id: node.id,
        url: urlForLightbox,
        type: (isAudio ? "audio" : "video") as "audio" | "video",
        title: (node.settings?.musicTitle as string) || undefined,
        prompt: node.prompt || "",
        originalUrl: urlForLightbox,
        _ossRemoteUrl: ossOriginal,
        _globalOssUrlOnly: globalOssCanvas || ossUrlOnlyNode || undefined,
      };

      try {
        setLightboxItem(lightboxData);
        setLightboxOpen(true);
      } catch (error) {
        logger.error("Error calling setLightboxItem/setLightboxOpen:", error);
      }
    },
    [
      node.id,
      node.content,
      node.settings,
      node.prompt,
      displayContent,
      safeImageSrc,
      blobRecoveryAssetIds,
      isAudio,
      isVideo,
      isImage,
      is3dNode,
      setLightboxItem,
      setLightboxOpen,
      ossUrlOnlyNode,
      isGridSplitModalOpen,
      isFreeSplitModalOpen,
      expandModalOpen,
      isToolsMenuOpen,
      isColorAdjustPanelOpen,
      isLutColorPanelOpen,
      isPanoramaPanelOpen,
    ],
  );

  const acceptTypes = isAudio
    ? canvasUploadAccept(["audio"])
    : isVideo
      ? canvasUploadAccept(["video"])
      : canvasUploadAccept(["image", "video", "audio"]);

  const canvasZoomMediaOpacity = useMemo(
    () =>
      getCanvasZoomBandOpacity(
        typeof view?.zoom === "number" ? view.zoom : viewZoom,
      ),
    [view?.zoom, viewZoom],
  );

  const editImageToolbarApi = useMemo(
    () =>
      buildInputImageEditToolbarApi({
        editImageBottomAnchorRef,
        editImageToolsAnchorRef,
        isDark,
        node,
        updateNode,
        connections,
        nodes,
        setConnections,
        getConnectedInputImages,
        getConnectedInputItems,
        activeDropdown,
        setActiveDropdown,
        suppressDropdownCloseBriefly,
        closeEditImageTool,
        editLayersCanUndo,
        editLayersCanRedo,
        undoEditImageLayers,
        redoEditImageLayers,
        editImageCanvasWorkspace: useEditImageCanvasWorkspace,
        editImageMode,
        setEditImageMode,
        editImageRegionConfirmed,
        setEditImageRegionConfirmed,
        isEditImageEraserPainting,
        setIsEditImageEraserPainting,
        setIsEraserPainting,
        isEditImageLayerMoveMode,
        setIsEditImageLayerMoveMode,
        editImageExtraLayers,
        editImageError,
        setEditImageError,
        eraserBrushWidth,
        editImageEraserOpacity,
        editImageEraserFeather,
        setEraserBrushWidth,
        setEditImageEraserOpacity,
        setEditImageEraserFeather,
        setEditImageLayerEraserBlob,
        setEditImageEraserResetKey,
        setEraserModelId,
        setEditImageEraserReadyLayerKey,
        editImageModelId,
        setEditImageModelId,
        editImageConfigList,
        isEditImageToolbarCompact,
        editImageGpt2CustomToolbarReservedPx,
        editImageModelBtnRef,
        editImageModelConfig,
        isEditingImage,
        isEditImageModelDropdownOpen,
        editImageActiveNodeId,
        editImageModelDropdownMenuWidth,
        editImageModelMenuRef,
        getEraserModelDisplayName,
        setEditImageResolution,
        setEditImageRatio,
        editImageGlobalOssEnabled,
        editImageOssConfigured,
        editImageMediaHostingProvider,
        editImageGenUseAliyunOss,
        setEditImageGenUseAliyunOss,
        nodeSettingsRef,
        showEditImageThirdPartyPlatformUi,
        editImagePlatformGroup,
        isEditImageGpt2SizeToolbar,
        editImageRatio,
        editImageRatioOptions,
        editImageResolution,
        editImageResolutionOptions,
        isEditImageGpt2FmtDropdownOpen,
        insertEditImageAtReference,
        editImageSourceLeadingSlot,
        editImagePromptExpandControl,
        setEditImagePromptExpandControl,
        editImagePromptRef,
        editImagePrompt,
        setEditImagePrompt,
        handleEditImageUse,
        editImageSourcePreviewSrc,
        editImageAllRefs,
        editImagePromptReferenceItems,
        editImageMergedAtMentionItems,
        editImageAssetAtMentionCategories,
        handleEditImageSelectAssetAtMention,
        handleEditImageRefPaste,
        appendEditImageUploadedRefs,
        onStartCanvasReferencePick: handleStartCanvasReferencePick,
        canvasPickActive: isCanvasReferencePickActive,
      }),
    [
      isDark,
      node,
      updateNode,
      connections,
      nodes,
      setConnections,
      getConnectedInputImages,
      getConnectedInputItems,
      activeDropdown,
      setActiveDropdown,
      closeEditImageTool,
      editLayersCanUndo,
      editLayersCanRedo,
      undoEditImageLayers,
      redoEditImageLayers,
      useEditImageCanvasWorkspace,
      editImageMode,
      editImageRegionConfirmed,
      isEditImageEraserPainting,
      isEditImageLayerMoveMode,
      editImageExtraLayers,
      editImageError,
      eraserBrushWidth,
      editImageEraserOpacity,
      editImageEraserFeather,
      editImageModelId,
      editImageConfigList,
      isEditImageToolbarCompact,
      editImageGpt2CustomToolbarReservedPx,
      editImageModelConfig,
      isEditingImage,
      isEditImageModelDropdownOpen,
      editImageActiveNodeId,
      editImageModelDropdownMenuWidth,
      getEraserModelDisplayName,
      editImageGlobalOssEnabled,
      editImageOssConfigured,
      editImageMediaHostingProvider,
      editImageGenUseAliyunOss,
      showEditImageThirdPartyPlatformUi,
      editImagePlatformGroup,
      isEditImageGpt2SizeToolbar,
      editImageRatio,
      editImageRatioOptions,
      editImageResolution,
      editImageResolutionOptions,
      isEditImageGpt2FmtDropdownOpen,
      insertEditImageAtReference,
      editImageSourceLeadingSlot,
      editImagePromptExpandControl,
      editImagePrompt,
      handleEditImageUse,
      editImageSourcePreviewSrc,
      editImageAllRefs,
      editImagePromptReferenceItems,
      editImageMergedAtMentionItems,
      editImageAssetAtMentionCategories,
      handleEditImageSelectAssetAtMention,
      handleEditImageRefPaste,
      appendEditImageUploadedRefs,
      handleStartCanvasReferencePick,
      isCanvasReferencePickActive,
    ],
  );

  const topToolbarApi = useMemo(
    () =>
      buildInputImageTopToolbarApi({
        isToolbarHoveredRef,
        syncSuppressHoverUi,
        isSelected: showSelectionChrome,
        isDark,
        canvasZoomMediaOpacity,
        isAnglePanelOpen,
        setIsAnglePanelOpen,
        isCropSelectMode,
        setIsCropSelectMode,
        isImage,
        isVideo,
        runEditImage,
        setNodes,
        setConnections,
        generateIdProp,
        isEditImageToolOpen,
        setIsEditImageToolOpen,
        setEditImageError,
        closeEditImageTool,
        isExtractingFrames,
        videoFrameExtractMenuRef,
        isVideoFrameExtractOpen,
        setIsVideoFrameExtractOpen,
        setIsToolsMenuOpen,
        handleExtractFirstLastFrames,
        handleExtractCustomFrames,
        toolsMenuRef,
        isToolsMenuOpen,
        hasCanvasNode,
        isMarkerMode,
        setIsMarkerMode,
        isAnnotationOpen,
        setIsAnnotationOpen,
        isEraserToolOpen,
        setIsEraserToolOpen,
        setEraseError,
        setEraserMaskBlob,
        setEraserSaveMeta,
        setIsEraserPainting,
        isLightPanelOpen,
        setIsLightPanelOpen,
        dismissLightPanel,
        isPortraitTexturePanelOpen,
        isMoodAdjustPanelOpen,
        setIsPortraitTexturePanelOpen,
        setIsMoodAdjustPanelOpen,
        isFaceRetouchOpen,
        setIsFaceRetouchOpen,
        isColorAdjustPanelOpen,
        setIsColorAdjustPanelOpen,
        setColorAdjustPreviewParams,
        isLutColorPanelOpen,
        setIsLutColorPanelOpen,
        isVideoDepthDialogOpen,
        setIsVideoDepthDialogOpen,
        isImageDepthProcessing,
        handleImageDepth,
        isLocalMattingProcessing,
        handleLocalMatting,
        isImageCutoutOpen,
        setIsImageCutoutOpen,
        isJimengCutoutOpen,
        setIsJimengCutoutOpen,
        isJimengInterpolationOpen,
        setIsJimengInterpolationOpen,
        isJimengRecreateOpen,
        setIsJimengRecreateOpen,
        isVideoAspectCropOpen,
        setIsVideoAspectCropOpen,
        isVideoTrimOpen,
        setIsVideoTrimOpen,
        isVideoReverseOpen,
        setIsVideoReverseOpen,
        isVideoExtractAudioOpen,
        setIsVideoExtractAudioOpen,
        isVideoCompressOpen,
        setIsVideoCompressOpen,
        isVideoToGifOpen,
        setIsVideoToGifOpen,
        isPanoramaPanelOpen,
        setIsPanoramaPanelOpen,
        isGridSplitModalOpen,
        setIsGridSplitModalOpen,
        setGridSplitSourceUrl,
        handleOpenGridSplit,
        handleQuickGridSplit,
        isFreeSplitModalOpen,
        setIsFreeSplitModalOpen,
        setFreeSplitSourceUrl,
        handleOpenFreeSplit,
        isLayerSplitOpen: layerSplit.isActive,
        isLayerSplitProcessing: layerSplit.isSubmitting,
        onLayerSplitCustom: handleLayerSplitCustom,
        onLayerSplitExit: layerSplit.exit,
        expandModalOpen,
        showExpandTool: Boolean(
          runExpandImage &&
          expandModalImageConfigs.length > 0 &&
          isImageForTools,
        ),
        expandModalImageConfigs,
        handleOpenExpand,
        isXianyiRembgProcessing,
        handleRemoveBackgroundXianyi,
        isTextEditPanelOpen,
        setIsTextEditPanelOpen,
        clearTextEditSaved,
        node,
        isMoveObjectPanelOpen,
        setIsMoveObjectPanelOpen,
        ensureRembgLinked,
        ensureImageInfoJsonLinked,
        isHighlighted,
        handleToggleHighlight,
        handleOpenCanvas,
        ensureHdUpscaleLinked,
        handleChangeImage,
        displayContent: displayContent || "",
        editImageSourceUrl: originalContent || displayContent || "",
        videoPlaybackSrc: videoPlaybackSrc || "",
        handleInputImageDownload,
        handleDoubleClick,
      }),
    [
      syncSuppressHoverUi,
      showSelectionChrome,
      isDark,
      canvasZoomMediaOpacity,
      isAnglePanelOpen,
      isCropSelectMode,
      isImage,
      isVideo,
      runEditImage,
      setNodes,
      setConnections,
      generateIdProp,
      isEditImageToolOpen,
      closeEditImageTool,
      isExtractingFrames,
      isVideoFrameExtractOpen,
      isToolsMenuOpen,
      hasCanvasNode,
      isMarkerMode,
      isAnnotationOpen,
      isEraserToolOpen,
      isLightPanelOpen,
      isPortraitTexturePanelOpen,
      isFaceRetouchOpen,
      isMoodAdjustPanelOpen,
      isColorAdjustPanelOpen,
      isLutColorPanelOpen,
      isVideoDepthDialogOpen,
      isImageDepthProcessing,
      handleImageDepth,
      isLocalMattingProcessing,
      handleLocalMatting,
      isImageCutoutOpen,
      isJimengCutoutOpen,
      isJimengInterpolationOpen,
      isJimengRecreateOpen,
      isVideoAspectCropOpen,
      isVideoTrimOpen,
      isVideoReverseOpen,
      isVideoExtractAudioOpen,
      isVideoCompressOpen,
      isVideoToGifOpen,
      isPanoramaPanelOpen,
      isGridSplitModalOpen,
      isFreeSplitModalOpen,
      expandModalOpen,
      isImageForTools,
      expandModalImageConfigs,
      handleOpenExpand,
      isXianyiRembgProcessing,
      handleRemoveBackgroundXianyi,
      isTextEditPanelOpen,
      clearTextEditSaved,
      node,
      isMoveObjectPanelOpen,
      ensureRembgLinked,
      ensureImageInfoJsonLinked,
      isHighlighted,
      handleToggleHighlight,
      handleOpenCanvas,
      ensureHdUpscaleLinked,
      handleChangeImage,
      displayContent,
      originalContent,
      videoPlaybackSrc,
      handleInputImageDownload,
      handleDoubleClick,
      handleExtractFirstLastFrames,
      handleExtractCustomFrames,
      handleOpenGridSplit,
      handleQuickGridSplit,
      handleOpenFreeSplit,
      handleLayerSplitCustom,
      layerSplit.isActive,
      layerSplit.isSubmitting,
      layerSplit.exit,
    ],
  );

  const eraserToolbarApi = useMemo(
    () =>
      buildInputImageEraserToolbarApi({
        imageUrl: originalContent || displayContent || "",
        isDark,
        node,
        updateNode,
        setActiveDropdown,
        suppressDropdownCloseBriefly,
        setIsEraserToolOpen,
        setIsEraserPainting,
        setEraserMaskBlob,
        eraserActiveNodeId,
        eraserImageConfigList,
        eraserModelBtnRef,
        eraserModelConfig,
        isEraserModelDropdownOpen,
        eraserModelId,
        applyEraserModelSelection,
        getEraserModelDisplayName,
        eraserModelMenuRef,
        eraserModelDropdownMenuWidth,
        eraserGlobalOssEnabled,
        eraserOssConfigured,
        eraserMediaHostingProvider,
        eraserGenUseAliyunOss,
        setEraserGenUseAliyunOss,
        nodeSettingsRef,
        showEraserThirdPartyPlatformUi,
        eraserPlatformGroup,
        eraserResolution,
        setEraserResolution,
        eraserResolutionBtnRef,
        isEraserResolutionDropdownOpen,
        eraserResolutionOptions,
        eraserResolutionMenuRef,
        eraserBrushWidth,
        setEraserBrushWidth,
        eraseError,
        eraserMaskBlob,
        isErasing,
        handleEraseUse,
      }),
    [
      originalContent,
      displayContent,
      isDark,
      node,
      updateNode,
      setActiveDropdown,
      suppressDropdownCloseBriefly,
      eraserActiveNodeId,
      eraserImageConfigList,
      eraserModelConfig,
      isEraserModelDropdownOpen,
      eraserModelId,
      applyEraserModelSelection,
      getEraserModelDisplayName,
      eraserModelDropdownMenuWidth,
      eraserGlobalOssEnabled,
      eraserOssConfigured,
      eraserMediaHostingProvider,
      eraserGenUseAliyunOss,
      showEraserThirdPartyPlatformUi,
      eraserPlatformGroup,
      eraserResolution,
      isEraserResolutionDropdownOpen,
      eraserResolutionOptions,
      eraserBrushWidth,
      eraseError,
      eraserMaskBlob,
      isErasing,
      handleEraseUse,
    ],
  );

  const editImageEraserSurface = activeEditLayer ? (
    <EditImageLayerEraserMask
    key={`${activeEditLayer.id}-${editImageEraserResetKey}`}
    layer={activeEditLayer}
    nodeWidth={containerSize.width}
    nodeHeight={containerSize.height}
    naturalWidth={actualImageSize.width}
    naturalHeight={actualImageSize.height}
    isDark={isDark}
    eraserBrushWidth={eraserBrushWidth}
    eraserBrushOpacity={editImageEraserOpacity}
    eraserBrushFeather={editImageEraserFeather}
    onClose={() => {
      setIsEditImageEraserPainting(false);
      setEditImageEraserReadyLayerKey(null);
      setEditImageLayerEraserBlob(null);
    }}
    onReady={() =>
      setEditImageEraserReadyLayerKey(
        `${activeEditLayer.id}:${activeEditLayer.content}`,
      )
    }
    prepareSave={(valid) => prepareEditLayerSave(activeEditLayer, valid)}
  />
  ) : null;

  const editImageWorkspaceStage = useEditImageCanvasWorkspace ? (
    <EditImageCanvasWorkspace
      open
      canvasPortalEl={canvasPortalRef?.current ?? null}
      sourceNode={node}
      view={view}
      isDark={isDark}
      naturalWidth={actualImageSize.width || node.width || 1}
      naturalHeight={actualImageSize.height || node.height || 1}
      generationStatus={isEditingImage ? <EditImageTaskProgress
        channel={editImageTaskChannel} isDark={isDark}
        modeLabel={isEditImageEraserPainting ? "图层橡皮" : isEditImageLayerMoveMode ? "移动图层" : editImageMode === "region" ? "局部改图" : "整图改图"}
      /> : null}
      onClose={() => void closeEditImageTool()}
      imageContainerRef={imageContainerRef}
      bottomAnchorRef={editImageBottomAnchorRef}
      toolsAnchorRef={editImageToolsAnchorRef}
      layersAnchorRef={editImageLayersAnchorRef}
      allowImageDrag={
        !isEditImageEraserPainting &&
        !isEditImageLayerMoveMode &&
        editImageMode !== "region"
      }
      canvasPickActive={isCanvasReferencePickActive}
    >
      <div
        className={`relative h-full w-full overflow-hidden ${getNodeMediaFillClass(isDark)}`}
        data-edit-image-workspace-stage="true"
      >
        <img
          ref={imageElementRef}
          src={editImageSourcePreviewSrc || safeImageSrc || displayContent || ""}
          alt={tUi("改图原图")}
          {...canvasImageLoadingProps}
          className="absolute inset-0 block h-full w-full select-none object-contain"
          style={{ opacity: editImageLayerOpacity / 100 }}
          draggable={false}
          onError={async (event) => {
            const img = event.currentTarget;
            const oss = getInputImageOssRemoteUrl(node);
            if (oss && img.getAttribute("src") !== oss) {
              img.src = oss;
              return;
            }
            const failedSrc = String(img.getAttribute("src") || "").trim();
            const aid =
              localCacheAssetId ||
              (node.settings as { _assetId?: string } | undefined)?._assetId;
            if (
              aid &&
              failedSrc &&
              (failedSrc.includes("asset.localhost") ||
                failedSrc.startsWith("asset:"))
            ) {
              const { recoverLocalPreviewDisplayUrlAfterError } = await import(
                "../../utils/historyLocalAssetResolve"
              );
              const next = await recoverLocalPreviewDisplayUrlAfterError(
                aid,
                failedSrc,
                { maxDim: 256, allowVideoOriginal: false },
              );
              if (next && next !== failedSrc) {
                localCacheDisplayUrlRef.current = next;
                setLocalCacheDisplayUrl(next);
                rememberCanvasNodeMediaSrc(node.id, next);
                img.src = next;
                return;
              }
            }
            const src = editImageSourcePreviewSrc || safeImageSrc;
            if (!src?.startsWith("blob:")) return;
            if (!aid) return;
            const { recoverDeadBlobUrl } = await import("../../utils/helpers");
            const next = await recoverDeadBlobUrl(src, [aid]);
            if (next) updateNode(node.id, { content: next });
          }}
        />

        <EditImageLayerStack layers={editImageExtraLayers} canvasNodeId={node.id}
          nodeWidth={containerSize.width} nodeHeight={containerSize.height}
          naturalWidth={actualImageSize.width} naturalHeight={actualImageSize.height}
          erasing={isEditImageEraserPainting} activeLayerId={activeEditLayer?.id}
          readyLayerKey={editImageEraserReadyLayerKey} preview={editImageLayerDragPreview} />

        {isEditingImage &&
          editImageMode === "region" &&
          editImageRegionConfirmed &&
          editImageSelection &&
          containerSize.width > 0 &&
          actualImageSize.width > 0 && (
            <EditImageRegionGeneratingOverlay
              imageSrc={
                editImageSourcePreviewSrc || safeImageSrc || displayContent || ""
              }
              containerWidth={containerSize.width}
              containerHeight={containerSize.height}
              naturalWidth={actualImageSize.width}
              naturalHeight={actualImageSize.height}
              selection={editImageGeneratingSelection ?? editImageSelection}
              active
              isDark={isDark}
            />
          )}

        {isEditingImage && editImageMode === "whole" ? (
          <div className="pointer-events-none absolute inset-0 z-[55] overflow-hidden">
            <GenerationNodeOverlay
              seed={`${node.id}-edit-image`}
              src={
                typeof displayContent === "string" &&
                displayContent.trim() &&
                !contentStore.isContentRef(displayContent)
                  ? displayContent.trim()
                  : undefined
              }
              className="qiaodoumayi-generation-overlay--poster"
            />
          </div>
        ) : null}

        {editImageMode === "region" &&
          editImageRegionConfirmed &&
          editImageAllRefs.length > 0 &&
          editImageSelection &&
          editImageSelection.width >= 8 &&
          containerSize.width > 0 &&
          actualImageSize.width > 0 &&
          !isEditingImage && (
            <div
              className="pointer-events-none absolute z-[18] rounded-sm bg-zinc-500/50 ring-1 ring-white/20"
              style={imageBoundsToCoverOverlayStyle(
                editImageSelection,
                containerSize.width,
                containerSize.height,
                actualImageSize.width,
                actualImageSize.height,
              )}
              title={tUi("参考图将替换此区域")}
            />
          )}

        {editImageMode === "region" &&
          !isEditingImage &&
          containerSize.width > 0 &&
          actualImageSize.width > 0 && (
            <CropSelectOverlay
              containerRef={imageContainerRef}
              imageAreaRef={imageElementRef}
              imgNaturalWidth={actualImageSize.width}
              imgNaturalHeight={actualImageSize.height}
              containerWidth={containerSize.width}
              containerHeight={containerSize.height}
              objectFit="contain"
              selection={editImageSelection}
              disabled={isEditImageLayerMoveMode}
              onSelectionChange={(sel) => {
                updateNode(node.id, {
                  settings: {
                    ...node.settings,
                    editImageSelection: sel,
                  },
                });
                if (sel.width >= 8 && sel.height >= 8) {
                  setEditImageRegionConfirmed(true);
                }
              }}
              showRatioRecommend={editImageRegionConfirmed}
              isDark={isDark}
              lockSelectionWhenComplete
              showShapeToolbar={false}
              ratioRecommendBar={
                editImageRatioRecommend
                  ? {
                      nearestRatio: editImageRatioRecommend.nearestRatio,
                      currentRatio:
                        editImageRatio === "Auto" ? "自由" : editImageRatio,
                      ratioOptions: [...EDIT_IMAGE_RATIO_OPTIONS],
                      onApplyRecommendedRatio: (ratio) =>
                        setEditImageRatio(ratio),
                      onRatioChange: (ratio) =>
                        setEditImageRatio(ratio === "自由" ? "Auto" : ratio),
                    }
                  : null
              }
            />
          )}

        {isEditImageEraserPainting &&
          activeEditLayer &&
          containerSize.width > 0 &&
          actualImageSize.width > 0 && (
            editImageEraserSurface
          )}

        {canDragEditImageLayer &&
          activeEditLayer &&
          containerSize.width > 0 &&
          actualImageSize.width > 0 && (
            <EditImageLayerMoveSurface
              containerRef={imageContainerRef}
              bounds={getEditLayerDisplayBounds(activeEditLayer)}
              nodeWidth={containerSize.width}
              nodeHeight={containerSize.height}
              naturalWidth={actualImageSize.width}
              naturalHeight={actualImageSize.height}
              onPreviewBounds={(bounds) => {
                if (!bounds) {
                  setEditImageLayerDragPreview(null);
                  return;
                }
                setEditImageLayerDragPreview({
                  layerId: activeEditLayer.id,
                  bounds,
                });
              }}
              onCommitBounds={(bounds) =>
                commitEditImageLayerBounds(activeEditLayer.id, bounds)
              }
            />
          )}
      </div>
    </EditImageCanvasWorkspace>
  ) : null;

  // 移除原生事件监听器，简化事件处理

  const uploadNodeHasPicture = Boolean(
    displayContent ||
      videoPlaybackSrc ||
      rememberedDisplayUrl ||
      uploadVisualUrl ||
      (typeof node.content === "string" && node.content.trim()) ||
      String(
        (node.settings as { imageSize?: unknown } | undefined)?.imageSize || "",
      ).trim(),
  );
  // 旧项目常残留「上传中 / 预览未就绪」，但画面和分辨率已经在。选中后顶栏跟画面走，不再被这些标记挡住。
  // 类型写歪（Image / 空字符串以外的脏值）时标题仍是「图片」，顶栏按静图显示。
  const inputToolbarReady =
    uploadNodeHasPicture &&
    !isAudio &&
    !isCompactUiMode &&
    !isDragging &&
    !isEraserToolOpen &&
    !isAnnotationOpen &&
    !isCropSelectMode &&
    !isMoveObjectPanelOpen;
  const mountInputToolbar = useFloatingToolbarPresence(showSelectionChrome && inputToolbarReady);
  const relightPreviewImageSrc =
    !isEditImageToolOpen && !isEditingImage && committedEditCanvasUrl
      ? committedEditCanvasUrl
      : safeImageSrc;

  return (
    <div
      ref={nodeRef}
      data-node-id={node.id}
      data-node-type={node.type}
      data-video-frame-capture-active={isCustomFrameCaptureOpen ? "true" : undefined}
      className={`relative w-full h-full pointer-events-auto drop-zone ${
        isAuxImageResultNode
          ? `rounded-2xl border ${getViewportMediaShellClass(isDark)}`
          : `rounded-2xl ${
              !displayContent && !showMediaPendingState
                ? `flex flex-col items-center justify-center ${isDark ? "bg-[#1f1f1f]" : "bg-white"}`
                : hideCanvasMediaPreview
                  ? ""
                  : "bg-transparent"
            }`
      } ${isDragging && !isAuxImageResultNode ? (isDark ? "ring-2 ring-white/40" : "ring-2 ring-zinc-400") : ""}`}
      style={{
        pointerEvents: useEditImageCanvasWorkspace ? "none" : "auto",
        opacity: useEditImageCanvasWorkspace ? 0 : 1,
      }}
      data-crop-select-mode={isCropSelectMode || isVideoAspectCropOpen || layerSplit.isActive ? "true" : undefined}
      data-marker-mode={isMarkerMode ? "true" : undefined}
      onMouseDown={(e) => {
        // 标记模式下由 MarkerLayer 接管点击，避免触发节点选中/拖拽干扰打点
        if (
          isMarkerMode &&
          (e.target as HTMLElement).closest("[data-marker-layer]")
        ) {
          return;
        }
        logger.debug(`Node mousedown, setting selected to true`);
        setIsSelected(true);

        // 发送自定义事件通知其他节点取消选中
        const event = new CustomEvent("inputImageNodeSelected", {
          detail: { nodeId: node.id },
        });
        window.dispatchEvent(event);
      }}
      onContextMenu={(e) => {
        if (isGridSplitModalOpen || isFreeSplitModalOpen) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (displayContent) {
          e.preventDefault();
          e.stopPropagation();
          setInputImageContextMenu({
            visible: true,
            x: e.clientX,
            y: e.clientY,
            nodeId: node.id,
          });
        }
      }}
      onDrop={handleDrop}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(true);
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        e.stopPropagation();
        // 只有当离开节点时才取消拖拽状态
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragging(false);
        }
      }}
      onClick={(e) => {
        logger.debug(`Node clicked, isSelected:`, isSelected);
        if (
          isCompactMode &&
          displayContent &&
          !e.ctrlKey &&
          !e.metaKey &&
          !isMarkerMode &&
          !isDragging
        ) {
          onCompactModeImageClick?.(node.id);
          e.stopPropagation();
        }
      }}
      onDoubleClick={(e) => {
        logger.debug("Root level double click event triggered");
        const target = e.target as HTMLElement;
        if (
          target.closest(
            "[data-input-image-toolbar], [data-input-image-audio-toolbar-wrap]",
          ) ||
          isNodeShellSideToolHit(target)
        ) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (
          target.closest("[data-grid-split-modal], [data-free-split-modal]")
        ) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (
          isGridSplitModalOpen ||
          isFreeSplitModalOpen ||
          expandModalOpen ||
          isToolsMenuOpen ||
          isColorAdjustPanelOpen ||
          isLutColorPanelOpen ||
          isPanoramaPanelOpen ||
          isVideoAspectCropOpen ||
          isVideoTrimOpen ||
          isJimengInterpolationOpen ||
          isJimengRecreateOpen ||
          isVideoReverseOpen ||
          isVideoExtractAudioOpen ||
          isVideoCompressOpen ||
          isVideoToGifOpen ||
          isImageCutoutOpen || isJimengCutoutOpen
        ) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        // 画布内改图底部面板/图层区打开时：不进入灯箱
        if (isEditImageToolOpen) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        // 文字编辑打开时：不进入大图预览（与 CanvasNodeWrapper 内 data-text-edit-panel-root 双保险）
        if (isTextEditPanelOpen || isMoveObjectPanelOpen) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        // 【修改】标记模式下禁用双击全屏
        if ((displayContent || safeImageSrc || node.content) && !isMarkerMode) {
          logger.debug("Node has content, calling handleDoubleClick");
          e.preventDefault();
          e.stopPropagation();
          handleDoubleClick(e);
        } else {
          logger.debug(
            "Node has no content or in marker mode, ignoring double click",
          );
        }
      }}
    >
      {editImageWorkspaceStage}
      {inputToolbarReady && mountInputToolbar && (
        <InputImageTopToolbarLazy api={topToolbarApi} />
      )}
      <>
          {/* 已有预览时叠加加载（如原图解码）；空态等待由 showMediaPendingState 统一展示 */}
          {isContentLoading && displayContent && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/50 z-10 pointer-events-none">
              <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
            </div>
          )}

          {/* 音频：图三式胶囊工具栏 */}
          {isAudio &&
            displayContent &&
            !isCompactUiMode &&
            !viewportMediaShell && (
              <div
                className="absolute left-1/2 z-[120] -translate-x-1/2 transition-opacity duration-200 ease-out"
                data-input-image-audio-toolbar-wrap
                style={{
                  top: `-${INPUT_IMAGE_AUDIO_TOOLBAR_TOP_OFFSET_PX}px`,
                  opacity: canvasZoomMediaOpacity,
                  pointerEvents: showSelectionChrome ? "auto" : "none",
                }}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <div
                  className={`transition-all duration-150 ${
                    showSelectionChrome
                      ? "opacity-100 translate-y-0 scale-100"
                      : "opacity-0 -translate-y-1 scale-[0.98] pointer-events-none"
                  }`}
                >
                  <InputImageAudioToolbar
                    isDark={isDark}
                    node={node}
                    audioUrl={displayContent || ""}
                    playbackRate={audioPlaybackRate}
                    onPlaybackRateChange={(rate) =>
                      updateNode(node.id, {
                        settings: { ...node.settings, audioPlaybackRate: rate },
                      })
                    }
                    onCropClick={() => {
                      updateNode(node.id, {
                        settings: {
                          ...node.settings,
                          inputImageAudioCropMode: true,
                        },
                      });
                    }}
                    onFormatConverted={handleAudioFormatConverted}
                    onDownload={handleAudioDownload}
                  />
                </div>
              </div>
            )}

          {/* 离开时保留 160ms 播放顶栏退场；上传和工具态立即隐藏。 */}
          {isCustomFrameCaptureOpen && isVideo && videoPlaybackSrc && setNodes && generateIdProp && (
            <VideoFrameCapturePanel key={`${node.id}:${videoPlaybackSrc}`} node={node} videoUrl={videoPlaybackSrc}
              isDark={isDark} setNodes={setNodes} setSelectedNodeId={setSelectedNodeId} generateId={generateIdProp}
              onClose={() => setIsCustomFrameCaptureOpen(false)} />
          )}

          {layerSplit.isActive && isImage ? (
            <>
              <LayerSplitMarqueeOverlay
                regions={layerSplit.regions}
                isPicking={layerSplit.isPicking}
                onRegionAdd={(bbox) => {
                  const region = layerSplit.addRegion(bbox);
                  if (region) layerSplit.insertRegionToken(region.refId);
                }}
              />
              <div className="absolute left-full top-0 z-[130] ml-3">
                <LayerSplitPanel
                  session={layerSplit}
                  imageUrl={displayContent || originalContent || ""}
                  isDark={isDark}
                />
              </div>
            </>
          ) : null}

          {isCropSelectMode && isImage && (originalContent || displayContent) ? (
            <CropSelectFullscreenEditorLazy
              imageUrl={originalContent || displayContent || ""}
              imageName={node.nodeName || "图片"}
              selection={
                (node.settings?.cropSelection as CropSelection) ?? null
              }
              onSelectionChange={(sel) =>
                updateNode(node.id, {
                  settings: {
                    ...node.settings,
                    cropSelection: sel,
                  },
                })
              }
              onClose={() => {
                const nextSettings = { ...(node.settings || {}) };
                delete nextSettings.cropSelection;
                updateNode(node.id, { settings: nextSettings });
                setIsCropSelectMode(false);
              }}
              onConfirmDownstreamInpaintCrop={
                setNodes && setConnections && generateIdProp
                  ? handleConfirmDownstreamInpaintCrop
                  : undefined
              }
              isDark={isDark}
            />
          ) : null}

          {isAnnotationOpen && isImage && (originalContent || displayContent) ? (
            <GenMediaAnnotationEditorLazy
              imageUrl={originalContent || displayContent || ""}
              imageName={node.nodeName || "图片"}
              initialDocument={
                (
                  node.settings as
                    | { imageAnnotationDocument?: ImageAnnotationDocument }
                    | undefined
                )?.imageAnnotationDocument
              }
              isDark={isDark}
              onCancel={() => setIsAnnotationOpen(false)}
              onSave={async (blob, annotationDocument) => {
                if (!setNodes || !setConnections) {
                  throw new Error("无法创建标注结果节点，请刷新画布后重试");
                }
                const idGenerator = generateIdProp || generateId;
                try {
                  await saveAnnotationAsDownstreamGenImage({
                    blob,
                    annotationDocument,
                    sourceNode: node,
                    nodes: nodes || [],
                    connections: connections || [],
                    generateId: idGenerator,
                    setNodes,
                    setConnections,
                    setSelectedNodeId,
                  });
                  showAppToast("success", "已连接下游绘画节点，可确认后发送");
                  setIsAnnotationOpen(false);
                } catch (error) {
                  console.error("[ImageAnnotation] 保存失败:", error);
                  showAppToast("error", "标注保存失败，请重试");
                  throw error;
                }
              }}
            />
          ) : null}

          {(displayContent ||
            videoPlaybackSrc ||
            showOssThumbPlaceholder ||
            uploadVisualUrl) &&
          !showMediaPendingState ? (
            showCanvasPreviewPlaceholder ||
            showOssThumbPlaceholder ||
            hideCanvasMediaPreview ||
            browseStillCoveredByThumb ? (
              <div
                data-canvas-hidden-media-shell={
                  hideCanvasMediaPreview ||
                  showCanvasPreviewPlaceholder ||
                  showOssThumbPlaceholder ||
                  browseStillCoveredByThumb
                    ? ''
                    : undefined
                }
                className={`relative w-full h-full overflow-hidden rounded-2xl border pointer-events-auto transition-opacity duration-200 ease-out ${
                  hideCanvasMediaPreview || browseStillCoveredByThumb
                    ? getViewportMediaShellClass(isDark)
                    : isDark
                      ? `border-zinc-700/40 ${getNodeMediaFillClass(true)}`
                      : `border-zinc-200/50 ${getNodeMediaFillClass(false)}`
                }`}
                style={{
                  backgroundColor:
                    browseStillCoveredByThumb &&
                    !hideCanvasMediaPreview &&
                    !showCanvasPreviewPlaceholder &&
                    !showOssThumbPlaceholder
                      ? "transparent"
                      : undefined,
                }}
                onClick={(e) => e.stopPropagation()}
                aria-hidden={hideCanvasMediaPreview ? true : undefined}
              />
            ) : (
              <div
                ref={editImageWheelContainerRef}
                data-input-image-preview
                data-input-image-png-fill=""
                className={`relative w-full h-full overflow-hidden rounded-2xl ${getNodeMediaFillClass(isDark)}`}
                onClick={(e) => {
                  // 阻止单击事件冒泡，避免干扰
                  e.stopPropagation();
                }}
                style={{ pointerEvents: "auto" }}
              >
                {isImage ? (
                  <>
                    {/*
                      仅外层做圆角裁切；内层不再 overflow+rounded，
                      避免双层裁切在选中/升完整壳时叠出内凹黑边（与轻壳单层一致）
                    */}
                    <div
                      ref={
                        useEditImageCanvasWorkspace
                          ? undefined
                          : imageContainerRef
                      }
                      data-input-image-media
                      className={`absolute inset-0 w-full h-full flex items-center justify-center ${getNodeMediaFillClass(isDark)}`}
                    >
                      {/* 常态 preview / blob·http 降级 canvasDisplaySrc；编辑态 needsOriginalPixels 用原图 */}
                      {/* 【调色对比】有调色原图时可切换 原图 vs 调色后 对比 */}
                      {displayContent ? (
                        <>
                          {showCompareView &&
                          (node.settings?.colorAdjustOriginal as string) ? (
                            <div className="w-full h-full flex">
                              <div className="flex-1 flex items-center justify-center overflow-hidden border-r border-zinc-600/50">
                                <span className="absolute top-1 left-2 text-[10px] text-zinc-500 z-10 bg-black/50 px-1 rounded">
                                  {tUi("原图")}</span>
                                <img
                                  src={
                                    node.settings?.colorAdjustOriginal as string
                                  }
                                  alt={tUi("原图")}
                                  className="w-full h-full object-contain"
                                  draggable={false}
                                  {...canvasImageLoadingProps}
                                />
                              </div>
                              <div className="flex-1 flex items-center justify-center overflow-hidden">
                                <span className="absolute top-1 right-2 text-[10px] text-zinc-500 z-10 bg-black/50 px-1 rounded">
                                  {tUi("调色后")}</span>
                                <img
                                  src={safeImageSrc}
                                  alt={tUi("调色后")}
                                  className="w-full h-full object-contain"
                                  draggable={false}
                                  {...canvasImageLoadingProps}
                                />
                              </div>
                            </div>
                          ) : (
                            <div className={`relative w-full h-full flex items-center justify-center ${getNodeMediaFillClass(isDark)}`}>
                              <img
                                ref={
                                  useEditImageCanvasWorkspace
                                    ? undefined
                                    : imageElementRef
                                }
                                src={
                                  isColorAdjustPanelOpen &&
                                  colorAdjustPreviewParams
                                    ? baseImageSafeSrc
                                    : isEditImageToolOpen || isEditingImage
                                      ? editImageSourcePreviewSrc ||
                                        safeImageSrc
                                      : !isEditImageToolOpen &&
                                          !isEditingImage &&
                                          committedEditCanvasUrl
                                        ? committedEditCanvasUrl
                                        : isLutColorPanelOpen ||
                                            hasLutColorBaked
                                          ? resolvedNodeImageSrc
                                          : needsOriginalPixels ||
                                            preserveAnimatedDisplay
                                            ? safeImageSrc
                                            : (canvasDisplaySrc ||
                                              safeImageSrc)
                                }
                                alt={tUi("输入图片")}
                                {...canvasImageLoadingProps}
                                onLoad={() => {
                                  const painted =
                                    (preserveAnimatedDisplay || needsOriginalPixels
                                      ? safeImageSrc
                                      : canvasDisplaySrc ?? safeImageSrc) ?? displayContent;
                                  if (painted) rememberCanvasNodeMediaSrc(node.id, painted);
                                  markCanvasNodeFullShellPainted(node.id);
                                }}
                                className="absolute inset-0 h-full w-full"
                                style={{
                                  // PNG 透明像素跟图片同一层铺节点色。父级底色在选中提层后会被 WebView 清成纯黑。
                                  backgroundColor: isDark ? '#1f1f1f' : '#ffffff',
                                  // 【B1 修复】所有坐标换算工具（裁剪框选、局部改图选区、图层移动、橡皮、标记百分比）
                                  // 均基于 object-fit: cover 的可见区域计算；此前工具态主图用 contain，
                                  // 节点比例 ≠ 图片比例时会与所有叠层系统性错位、改错区域。
                                  // 因此：仅纯显示态（调色/ LUT/ 对比）保留 contain；凡涉及坐标叠层的工具态一律 cover，与换算数学对齐。
                                  objectFit:
                                    isColorAdjustPanelOpen ||
                                    isLutColorPanelOpen ||
                                    showCompareView
                                      ? "contain"
                                      : "cover",
                                  objectPosition: "center",
                                  display: "block",
                                  opacity: isEditImageToolOpen
                                    ? editImageLayerOpacity / 100
                                    : 1,
                                  filter:
                                    isColorAdjustPanelOpen &&
                                    colorAdjustPreviewParams
                                      ? colorAdjustToCssFilter(
                                          colorAdjustPreviewParams,
                                        )
                                      : undefined,
                                }}
                                draggable={
                                  isAltKeyHeld &&
                                  !isEditImageToolOpen &&
                                  !isEditingImage &&
                                  !isMarkerMode &&
                                  !isCropSelectMode
                                }
                                onMouseDown={(e) => {
                                  if (!e.altKey) {
                                    dragExportBlobRef.current = null;
                                    return;
                                  }
                                  dragExportBlobRef.current = null;
                                  const displaySrc =
                                    isColorAdjustPanelOpen &&
                                    colorAdjustPreviewParams
                                      ? baseImageSafeSrc
                                      : !isEditImageToolOpen &&
                                          !isEditingImage &&
                                          committedEditCanvasUrl
                                        ? committedEditCanvasUrl
                                        : needsOriginalPixels ||
                                            preserveAnimatedDisplay
                                          ? safeImageSrc
                                          : (canvasDisplaySrc ?? safeImageSrc);
                                  void preloadCanvasNodeDragExportBlob(
                                    node,
                                    displaySrc,
                                  ).then((blob) => {
                                    dragExportBlobRef.current = blob;
                                  });
                                }}
                                onDragStart={(e) => {
                                  if (!e.altKey) {
                                    e.preventDefault();
                                    return;
                                  }
                                  e.stopPropagation();
                                  const displaySrc =
                                    isColorAdjustPanelOpen &&
                                    colorAdjustPreviewParams
                                      ? baseImageSafeSrc
                                      : !isEditImageToolOpen &&
                                          !isEditingImage &&
                                          committedEditCanvasUrl
                                        ? committedEditCanvasUrl
                                        : needsOriginalPixels ||
                                            preserveAnimatedDisplay
                                          ? safeImageSrc
                                          : (canvasDisplaySrc ?? safeImageSrc);
                                  applyOriginalImageDragExport(e.dataTransfer, {
                                    exportUrl: dragExportBlobRef.current?.size
                                      ? undefined
                                      : pickCanvasNodeOriginalExportUrl(
                                          node,
                                          displaySrc,
                                        ),
                                    blob: dragExportBlobRef.current,
                                    fileName: buildImageDragExportFileName(
                                      node.nodeName || node.id,
                                    ),
                                  });
                                }}
                          onError={async (event) => {
                            const img = event.currentTarget;
                            const oss = getInputImageOssRemoteUrl(node);
                            if (oss && img.getAttribute("src") !== oss) {
                              img.src = oss;
                              return;
                            }
                            const failedSrc = String(
                              img.getAttribute("src") || "",
                            ).trim();
                            const aid =
                              localCacheAssetId ||
                              (
                                node.settings as
                                  | { _assetId?: string }
                                  | undefined
                              )?._assetId;
                            if (
                              aid &&
                              failedSrc &&
                              (failedSrc.includes("asset.localhost") ||
                                failedSrc.startsWith("asset:"))
                            ) {
                              const {
                                recoverLocalPreviewDisplayUrlAfterError,
                              } = await import(
                                "../../utils/historyLocalAssetResolve"
                              );
                              const next =
                                await recoverLocalPreviewDisplayUrlAfterError(
                                  aid,
                                  failedSrc,
                                  {
                                    maxDim: 256,
                                    allowVideoOriginal: false,
                                  },
                                );
                              if (next && next !== failedSrc) {
                                localCacheDisplayUrlRef.current = next;
                                setLocalCacheDisplayUrl(next);
                                rememberCanvasNodeMediaSrc(node.id, next);
                                img.src = next;
                                return;
                              }
                            }
                            const src =
                              isColorAdjustPanelOpen &&
                              colorAdjustPreviewParams
                                ? baseImageSafeSrc
                                : safeImageSrc;
                            if (!src?.startsWith("blob:")) return;
                            if (!aid) return;
                            const { recoverDeadBlobUrl } =
                              await import("../../utils/helpers");
                            const next = await recoverDeadBlobUrl(src, [aid]);
                            if (next)
                              updateNode(node.id, { content: next });
                          }}
                              />
                              {isLightPanelOpen && isImage && !relightPreviewMatchesOriginal(lightingSettings) && relightPreviewImageSrc ? (
                                <RelightLivePreview
                                  imageUrl={relightPreviewImageSrc}
                                  settings={lightingSettings}
                                  objectFit="cover"
                                />
                              ) : null}
                              {isEditImageToolOpen && !useEditImageCanvasWorkspace && (
                                <EditImageLayerStack layers={editImageExtraLayers} canvasNodeId={node.id}
                                  nodeWidth={containerSize.width} nodeHeight={containerSize.height}
                                  naturalWidth={actualImageSize.width} naturalHeight={actualImageSize.height}
                                  erasing={isEditImageEraserPainting} activeLayerId={activeEditLayer?.id}
                                  readyLayerKey={editImageEraserReadyLayerKey} preview={editImageLayerDragPreview} />
                              )}
                            </div>
                          )}
                          {/* 调色后显示对比按钮（应用后隐藏） */}
                          {(node.settings?.colorAdjustOriginal as string) &&
                            !(node.settings
                              ?.colorAdjustHideCompare as boolean) && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowCompareView((v) => !v);
                                }}
                                className={`absolute bottom-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] backdrop-blur-sm ${
                                  showCompareView
                                    ? "bg-blue-600 text-white"
                                    : isDark
                                      ? "bg-zinc-800/90 text-zinc-300 hover:bg-zinc-700"
                                      : "bg-white/90 text-zinc-600 hover:bg-zinc-100"
                                }`}
                                title={
                                  showCompareView
                                    ? tUi("关闭对比")
                                    : tUi("原图 vs 调色后")
                                }
                              >
                                <SlidersHorizontal size={12} />
                                {showCompareView
                                  ? tUi("关闭对比")
                                  : tUi("原图 vs 调色后")}
                              </button>
                            )}
                        </>
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-white dark:bg-zinc-800">
                          <ImageIcon size={24} className="text-zinc-400" />
                        </div>
                      )}

                      {/* 裁剪框选改为全屏编辑器，节点内不再挂载 CropSelectOverlay */}
                      {/* 【画布内改图】局部选区层：进入改图-局部后直接在图片上框选区域 */}
                      {displayContent &&
                        isImage &&
                        isEditingImage &&
                        !useEditImageCanvasWorkspace &&
                        editImageMode === "region" &&
                        editImageRegionConfirmed &&
                        editImageSelection &&
                        containerSize.width > 0 &&
                        actualImageSize.width > 0 &&
                        !showCompareView && (
                          <EditImageRegionGeneratingOverlay
                            imageSrc={
                              (needsOriginalPixels || preserveAnimatedDisplay
                                ? safeImageSrc
                                : (canvasDisplaySrc ?? safeImageSrc)) ||
                              displayContent
                            }
                            containerWidth={containerSize.width}
                            containerHeight={containerSize.height}
                            naturalWidth={actualImageSize.width}
                            naturalHeight={actualImageSize.height}
                            selection={
                              editImageGeneratingSelection ?? editImageSelection
                            }
                            active={isEditingImage}
                            isDark={isDark}
                          />
                        )}
                      {isEditImageToolOpen &&
                        !useEditImageCanvasWorkspace &&
                        editImageMode === "region" &&
                        editImageRegionConfirmed &&
                        editImageAllRefs.length > 0 &&
                        editImageSelection &&
                        editImageSelection.width >= 8 &&
                        containerSize.width > 0 &&
                        actualImageSize.width > 0 &&
                        !isEditingImage &&
                        !showCompareView && (
                          <div
                            className="pointer-events-none absolute z-[18] rounded-sm bg-zinc-500/50 ring-1 ring-white/20"
                            style={imageBoundsToCoverOverlayStyle(
                              editImageSelection,
                              containerSize.width,
                              containerSize.height,
                              actualImageSize.width,
                              actualImageSize.height,
                            )}
                            title={tUi("参考图将替换此区域")}
                          />
                        )}
                      {displayContent &&
                        isImage &&
                        isEditImageToolOpen &&
                        !useEditImageCanvasWorkspace &&
                        editImageMode === "region" &&
                        !isEditingImage &&
                        containerSize.width > 0 &&
                        actualImageSize.width > 0 &&
                        !showCompareView && (
                          <CropSelectOverlay
                            containerRef={imageContainerRef}
                            imageAreaRef={imageElementRef}
                            imgNaturalWidth={actualImageSize.width}
                            imgNaturalHeight={actualImageSize.height}
                            containerWidth={containerSize.width}
                            containerHeight={containerSize.height}
                            objectFit="cover"
                            selection={editImageSelection}
                            disabled={isEditImageLayerMoveMode}
                            onSelectionChange={(sel) => {
                              updateNode(node.id, {
                                settings: {
                                  ...node.settings,
                                  editImageSelection: sel,
                                },
                              });
                              if (sel.width >= 8 && sel.height >= 8) {
                                setEditImageRegionConfirmed(true);
                              }
                            }}
                            showRatioRecommend={editImageRegionConfirmed}
                            isDark={isDark}
                            view={view}
                            canvasRef={canvasRef}
                            nodeRect={{
                              x: node.x,
                              y: node.y,
                              width:
                                node.settings?.hasCustomSize &&
                                (node.settings as Record<string, unknown>)
                                  .savedNodeWidth != null
                                  ? ((node.settings as Record<string, unknown>)
                                      .savedNodeWidth as number)
                                  : node.width,
                              height:
                                node.settings?.hasCustomSize &&
                                (node.settings as Record<string, unknown>)
                                  .savedNodeHeight != null
                                  ? ((node.settings as Record<string, unknown>)
                                      .savedNodeHeight as number)
                                  : node.height,
                            }}
                            lockSelectionWhenComplete
                            showShapeToolbar={false}
                            ratioRecommendBar={
                              editImageRatioRecommend
                                ? {
                                    nearestRatio:
                                      editImageRatioRecommend.nearestRatio,
                                    currentRatio:
                                      editImageRatio === "Auto"
                                        ? "自由"
                                        : editImageRatio,
                                    ratioOptions: [...EDIT_IMAGE_RATIO_OPTIONS],
                                    onApplyRecommendedRatio: (ratio) =>
                                      setEditImageRatio(ratio),
                                    onRatioChange: (ratio) =>
                                      setEditImageRatio(
                                        ratio === "自由" ? "Auto" : ratio,
                                      ),
                                  }
                                : null
                            }
                          />
                        )}
                      {/* 【新增】标记层 - 对比模式和框选模式下不显示 */}
                      {displayContent &&
                        containerSize.width > 0 &&
                        !showCompareView &&
                        !isCropSelectMode &&
                        !isEditImageToolOpen && (
                          <MarkerLayer
                            nodeId={node.id}
                            markers={markers}
                            onMarkersChange={handleMarkersChange}
                            isDark={isDark}
                            isMarkerMode={isMarkerMode}
                            imageWidth={containerSize.width}
                            imageHeight={containerSize.height}
                            imageUrl={displayContent}
                            mainLabel={node.nodeName}
                            onMarkerEdit={handleMarkerEdit}
                          />
                        )}
                      {isMoodAdjustPanelOpen &&
                        isImage &&
                        displayContent &&
                        containerSize.width > 0 &&
                        !showCompareView &&
                        !isCropSelectMode &&
                        !isEditImageToolOpen && (
                          <MoodFaceBoxOverlay
                            faces={moodAdjustDraft.faces}
                            selectedFaceId={moodAdjustDraft.selectedFaceId}
                            imageWidth={moodAdjustDraft.imageWidth || actualImageSize.width}
                            imageHeight={moodAdjustDraft.imageHeight || actualImageSize.height}
                            analyzing={moodDetectUi.analyzing}
                            picking={moodDetectUi.picking}
                            onSelectFace={(faceId) =>
                              updateNode(node.id, {
                                settings: {
                                  ...node.settings,
                                  moodAdjust: selectMoodFaceId(node.settings?.moodAdjust, faceId),
                                },
                              })
                            }
                            onPickBox={(bbox, imageSize) => {
                              updateNode(node.id, {
                                settings: {
                                  ...node.settings,
                                  moodAdjust: addMoodFaceFromBox(
                                    node.settings?.moodAdjust,
                                    bbox,
                                    imageSize.width || actualImageSize.width,
                                    imageSize.height || actualImageSize.height,
                                  ),
                                },
                              });
                              setMoodDetectUi({ analyzing: false, picking: false });
                            }}
                          />
                        )}
                      {/* 【新增】橡皮擦涂抹画布 - 覆盖在图片上 */}
                      {isEditImageEraserPainting &&
                        !useEditImageCanvasWorkspace &&
                        activeEditLayer &&
                        isImage &&
                        !showCompareView &&
                        containerSize.width > 0 &&
                        actualImageSize.width > 0 && (
                          editImageEraserSurface
                        )}
                    </div>

                    {canDragEditImageLayer &&
                      !useEditImageCanvasWorkspace &&
                      activeEditLayer &&
                      containerSize.width > 0 &&
                      actualImageSize.width > 0 &&
                      !showCompareView && (
                        <EditImageLayerMoveSurface
                          containerRef={imageContainerRef}
                          bounds={getEditLayerDisplayBounds(activeEditLayer)}
                          nodeWidth={containerSize.width}
                          nodeHeight={containerSize.height}
                          naturalWidth={actualImageSize.width}
                          naturalHeight={actualImageSize.height}
                          onPreviewBounds={(b) => {
                            if (!b) {
                              setEditImageLayerDragPreview(null);
                              return;
                            }
                            setEditImageLayerDragPreview({
                              layerId: activeEditLayer.id,
                              bounds: b,
                            });
                          }}
                          onCommitBounds={(b) =>
                            commitEditImageLayerBounds(activeEditLayer.id, b)
                          }
                        />
                      )}
                  </>
                ) : isVideo ? (
                  <div
                    className={`absolute inset-0 w-full h-full flex items-center justify-center border-0 ${getNodeMediaFillClass(isDark)}`}
                  >
                    {/* 无封面且首帧未就绪：对齐轻壳/视频节点空态（居中摄像机图标） */}
                    {!videoPosterSrc && !inputVideoFrameReady ? (
                      <div
                        className={`absolute inset-0 z-20 rounded-2xl border pointer-events-none flex items-center justify-center ${getViewportMediaShellClass(isDark)}`}
                        aria-hidden
                      >
                        <Video
                          size={44}
                          className={isDark ? "text-zinc-600" : "text-zinc-400"}
                        />
                      </div>
                    ) : null}
                    {!inputVideoMountPlayer ? (
                      videoPosterSrc ? (
                      <img
                        src={videoPosterSrc}
                        alt=""
                        draggable={false}
                        className="h-full w-full object-contain pointer-events-none select-none rounded-2xl"
                        {...getCanvasImageLoadingProps(false)}
                      />
                      ) : null
                    ) : (
                      <SimpleVideoPlayer
                        canvasHoverPlayback
                        ref={videoRef}
                        src={videoPlaybackSrc}
                        className={
                          inputVideoFrameReady || videoPosterSrc
                            ? "bg-transparent"
                            : `${getViewportMediaShellClass(isDark)} !bg-[#1f1f1f]/75`
                        }
                        videoClassName="!object-contain"
                        poster={videoPosterSrc || undefined}
                        clipStartSec={shotBreakdownClip.active ? shotBreakdownClip.start : undefined}
                        clipEndSec={shotBreakdownClip.end ?? undefined}
                        preload={hoverVideoMounted || selectedPlaybackOwned ? "metadata" : "none"}
                        defaultMuted={true}
                        defaultControlsVisible={
                          hoverVideoMounted ? false : inputVideoFrameReady
                        }
                        autoPlay={hoverVideoPlaying}
                        loop={hoverVideoPlaying}
                        keyboardActive={isSelected && !isJimengInterpolationOpen && !isJimengRecreateOpen && !isVideoTrimOpen && !isVideoReverseOpen && !isVideoExtractAudioOpen && !isVideoCompressOpen}
                        selected={inputVideoKeepPlaying}
                        hovered={hoverVideoIntent}
                        releaseOnUnmount
                        onLoadedMetadata={(e) => {
                          const v = e.currentTarget;
                          if (
                            hasCustomSize ||
                            v.videoWidth <= 0 ||
                            v.videoHeight <= 0
                          )
                            return;
                          const { width: fw, height: fh } =
                            calcInputImageNodeDisplaySize(
                              v.videoWidth,
                              v.videoHeight,
                            );
                          setActualImageSize({
                            width: v.videoWidth,
                            height: v.videoHeight,
                          });
                          updateNode(node.id, {
                            width: fw,
                            height: fh,
                            settings: {
                              ...node.settings,
                              imageSize: `${v.videoWidth}×${v.videoHeight}`,
                              hasCustomSize: undefined,
                            },
                          });
                        }}
                        onLoadedData={() => setInputVideoFrameReady(true)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isCompactMode && !e.ctrlKey && !e.metaKey) {
                            onCompactModeImageClick?.(node.id);
                          }
                        }}
                        onExtractCurrentFrame={() => {
                          if (isExtractingFrames) return;
                          void handleExtractCurrentFrame();
                        }}
                        isExtractingCurrentFrame={isExtractingFrames}
                      />
                    )}
                  </div>
                ) : isAudio ? (
                  <div className="flex h-full w-full min-h-0 items-stretch">
                    {inputImageAudioCropMode ? (
                      <InputImageAudioCropPanel
                        audioUrl={audioPlaybackSrc || displayContent || ""}
                        isDark={isDark}
                        onCancel={() =>
                          updateNode(node.id, {
                            settings: {
                              ...node.settings,
                              inputImageAudioCropMode: false,
                            },
                          })
                        }
                        onConfirm={(blob) => handleAudioCropConfirm(blob)}
                      />
                    ) : (
                      <AudioStripPlayer
                        playbackId={node.id}
                        audioUrl={audioPlaybackSrc || displayContent || ""}
                        isDark={isDark}
                        fileName={node.prompt}
                        formatLabel={
                          typeof node.settings?.inputImageAudioFormat ===
                          "string"
                            ? node.settings.inputImageAudioFormat
                            : undefined
                        }
                        className="w-full"
                        playbackRate={audioPlaybackRate}
                      />
                    )}
                  </div>
                ) : null}
                {showOssUploadSweepOverlay ? <InputImageUploadBusyOverlay /> : null}
              </div>
            )
          ) : isAuxImageResultNode ||
            isExpandPending ||
            expandProgressFadeOut ? (
            <div
              className="relative flex h-full w-full items-center justify-center overflow-hidden"
              style={{ opacity: canvasZoomMediaOpacity }}
            >
              {/* 与图片增强空态同款：图标 + 说明文案 */}
              <div
                className={`absolute inset-0 flex flex-col items-center justify-center gap-2 px-3 text-center text-xs ${
                  isDark ? "text-white/55" : "text-zinc-500"
                }`}
              >
                <ImageIcon size={22} className="opacity-70" strokeWidth={1.5} />
                <span>
                  {isEraseResultNode
                    ? tUi("配置参数生成擦除图像")
                    : tUi("配置参数生成扩图图像")}
                </span>
              </div>
              {/* 生成遮罩改由节点根层统一挂载，避免空态/有占位图各画一份 */}
            </div>
          ) : showMediaPendingState ? (
            <div
              className="h-full w-full transition-opacity duration-200 ease-out"
              style={{ opacity: canvasZoomMediaOpacity }}
            >
              <InputImageUploadingState
                isDark={isDark}
                isCropSplitPending={isCropSplitPending}
                isOssUploading={isOssUploading}
                previewUrl={uploadVisualUrl}
                mediaType={
                  typeof node.settings?.mediaType === "string"
                    ? node.settings.mediaType
                    : undefined
                }
              />
            </div>
          ) : (
            <div
              className="flex flex-col items-center justify-center h-full w-full transition-opacity duration-200 ease-out"
              style={{ opacity: canvasZoomMediaOpacity }}
            >
              <InputImageEmptyUploadButton
                isDark={isDark}
                disabled={isOssUploading}
                onPick={handleChangeImage}
              />
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept={acceptTypes}
                multiple={false}
                onChange={handleFileSelect}
              />
              <InputImageEmptyUploadHints isDark={isDark} />
            </div>
          )}

          {(isExpandPending || expandProgressFadeOut) && (
            <div
              data-aux-gen-progress-layer
              className={`absolute inset-0 z-[60] overflow-hidden pointer-events-none rounded-2xl transition-opacity duration-400 ease-out ${
                expandProgressFadeOut ? "opacity-0" : "opacity-100"
              }`}
              onTransitionEnd={
                expandProgressFadeOut
                  ? handleExpandProgressFadeEnd
                  : undefined
              }
              aria-hidden
            >
              {!expandProgressFadeOut ? (
                <GenerationNodeOverlay
                  seed={`${node.id}-expand`}
                  src={
                    hideExpandSourceUnderlay
                      ? undefined
                      : pickAuxGenerationOverlaySrc(
                          node,
                          typeof displayContent === "string" &&
                            displayContent.trim() &&
                            !contentStore.isContentRef(displayContent)
                            ? displayContent.trim()
                            : undefined,
                        )
                  }
                  className={
                    hideExpandSourceUnderlay || !displayContent
                      ? ""
                      : "qiaodoumayi-generation-overlay--poster"
                  }
                />
              ) : null}
            </div>
          )}

          {isEditImageToolOpen &&
            displayContent &&
            isImage &&
            !toolEntry &&
            !isCompactUiMode && (
              <>
                {!useEditImageCanvasWorkspace ? (
                  <div
                    ref={editImageLayersAnchorRef}
                    className="pointer-events-none absolute left-0 top-0 h-0 w-0"
                    aria-hidden
                  />
                ) : null}
                <EditImagePortalMenu
                  open
                  anchorRef={editImageLayersAnchorRef}
                  isDark={isDark}
                  placement="left"
                  gap={useEditImageCanvasWorkspace ? 10 : 16}
                  menuMinWidth={
                    useEditImageCanvasWorkspace && !editImageLayersPanelOpen
                      ? 44
                      : undefined
                  }
                  unstyled
                  dataPortalAttr="data-edit-image-layers-panel"
                  className={
                    useEditImageCanvasWorkspace
                      ? editImageLayersPanelOpen
                        ? "w-64 max-h-[calc(100vh-88px)] overflow-y-auto rh-scroll-minimal"
                        : "w-11"
                      : "w-72"
                  }
                >
                  <EditImageLayersPanel
                    isDark={isDark} useEditImageCanvasWorkspace={useEditImageCanvasWorkspace}
                    editImageLayersPanelOpen={editImageLayersPanelOpen}
                    setEditImageLayersPanelOpen={setEditImageLayersPanelOpen}
                    layers={editImageExtraLayers} selectedId={activeEditLayer?.id}
                    base={{ src: safeImageSrc || displayContent, name: node.nodeName,
                      width: actualImageSize.width || 0, height: actualImageSize.height || 0, opacity: editImageLayerOpacity }}
                    editLayersCanUndo={editLayersCanUndo} editLayersCanRedo={editLayersCanRedo}
                    isMergingEditLayers={isMergingEditLayers}
                    onSelect={setSelectedEditLayerId} onOpacity={editLayerHistory.setOpacity}
                    beginOpacityGesture={editLayerHistory.beginOpacityGesture} endOpacityGesture={editLayerHistory.endOpacityGesture}
                    historyError={editLayerHistory.error}
                    onBaseOpacity={setEditImageLayerOpacity} onReorder={editLayerHistory.reorder}
                    onUpload={() => fileInputRef.current?.click()} onMerge={() => void handleMergeEditImageLayers()}
                    onUndo={undoEditImageLayers} onRedo={redoEditImageLayers}
                  />
                </EditImagePortalMenu>
              </>
            )}

          {isEditImageToolOpen &&
            displayContent &&
            isImage &&
            !isCompactUiMode &&
            !useEditImageCanvasWorkspace && (
              <div
                ref={editImageBottomAnchorRef}
                className="pointer-events-none absolute inset-x-0 bottom-0 h-0"
                aria-hidden
              />
            )}

          {isEditImageToolOpen &&
            displayContent &&
            isImage &&
            !isCompactUiMode &&
            showEditImageBottomPanel && (
              <InputImageEditBottomPanelLazy api={editImageToolbarApi} embedded={Boolean(toolEntry)} />
            )}

          {/* 隐藏的文件输入：有媒体时供顶栏替换使用（浏览器模式） */}
          {(displayContent || videoPlaybackSrc || hasStoredMedia) && (
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              accept={acceptTypes}
              multiple={false}
              onChange={handleFileSelect}
            />
          )}

          <InputImageAnglePanel isOpen={isAnglePanelOpen && isImage && Boolean(displayContent)} embedded={Boolean(toolEntry)}
            config={multiAngleConfig} onConfigChange={handleMultiAngleChange} onConfirm={handleMultiAngleConfirm}
            isDark={isDark} isVisible onClose={() => setIsAnglePanelOpen(false)}
            previewImageUrl={toolImageSource || safeImageSrc || canvasDisplayPreviewUrl || historySelectedThumbUrl || displayContent} />
          <InputImageMovePanel open={isMoveObjectPanelOpen && isImage}
            imageContent={displayContent || ""} naturalWidth={actualImageSize.width || storedUploadImageSize.width} naturalHeight={actualImageSize.height || storedUploadImageSize.height}
            isDark={isDark} apiConfigs={apiConfigs} globalApiKey={globalApiKey} view={view}
            canvasPortalEl={canvasPortalRef?.current ?? null} sourceNode={node}
            onPlatformGroupChange={spatialCommands.onMovePlatformChange}
            onClose={() => setIsMoveObjectPanelOpen(false)} onConfirmed={spatialCommands.onMoveConfirmed} />

          {/* 文字编辑侧栏：不占节点内全屏，原图始终可见 */}
          {isTextEditPanelOpen && displayContent && isImage && (
            <TextEditPanel
              imageContent={displayContent}
              imageMimeType="image/png"
              isDark={isDark}
              apiConfigs={apiConfigs}
              globalApiKey={globalApiKey}
              initialPlatformGroup={
                typeof node.settings?.textEditPlatformGroup === "string"
                  ? node.settings.textEditPlatformGroup
                  : undefined
              }
              savedState={
                node.settings?.textEditState as
                  | {
                      detectedRegions: import("../../types/textEdit").DetectedRegion[];
                      selectedRegions: import("../../types/textEdit").SelectedRegion[];
                      selectedLLMModel: string;
                      platformGroup?: string;
                    }
                  | undefined
              }
              onStateChange={handleTextEditStateChange}
              onClose={() => setIsTextEditPanelOpen(false)}
              onCancel={clearTextEditSaved}
              onGenerated={(textEditData) => {
                updateNode(node.id, {
                  settings: {
                    textEditData: textEditData,
                  },
                });
                setIsTextEditPanelOpen(false);
                queueMicrotask(() =>
                  createDownstreamGenImageAlways({
                    settingsPatch: { textEditData },
                  }),
                );
              }}
            />
          )}

          {/* 橡皮擦工具面板（lazy chunk） */}
          {isEraserToolOpen && displayContent && isImage && (
            <InputImageEraserToolPanelLazy api={eraserToolbarApi} />
          )}

          <InputImageLightPanel open={isLightPanelOpen && isImage && Boolean(displayContent)}
            settings={lightingSettings} onChange={handleLightingChange} isDark={isDark}
            onClose={closeLightPanelUi} nodeId={node.id}
            previewImageUrl={baseImageSafeSrc || displayContent || undefined} />

          {isImage && isJimengCutoutOpen ? (
            <div className="absolute inset-0 z-[60]" style={{ pointerEvents: 'auto' }}>
              <JimengCutoutLazy sourceNode={node} displayUrl={displayContent} isDark={isDark}
                generateId={generateIdProp ?? generateId} setNodes={setNodes} setConnections={setConnections}
                documentSession={documentSession} onClose={() => setIsJimengCutoutOpen(false)} />
            </div>
          ) : null}
          {isImage && isImageCutoutOpen ? (
            <div
              className="absolute left-1/2 top-full z-50 mt-3 -translate-x-1/2"
              style={{ pointerEvents: "auto" }}
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <ImageCutoutLazy
                open
                isDark={isDark}
                sourceNode={node}
                nodes={nodes}
                generateId={generateIdProp ?? generateId}
                setNodes={setNodes}
                setSelectedNodeId={setSelectedNodeId}
                onClose={() => setIsImageCutoutOpen(false)}
              />
            </div>
          ) : null}

          {isImage && isImageDepthProcessing ? (
            <div
              className="absolute left-1/2 top-full z-50 mt-3 -translate-x-1/2"
              style={{ pointerEvents: "auto" }}
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <ImageDepthProgressLazy
                open
                sourceNode={node}
                nodes={nodes}
                generateId={generateIdProp ?? generateId}
                setNodes={setNodes}
                setSelectedNodeId={setSelectedNodeId}
                onClose={() => setIsImageDepthProcessing(false)}
              />
            </div>
          ) : null}

          {isImage && isLocalMattingProcessing ? (
            <div
              className="absolute left-1/2 top-full z-50 mt-3 -translate-x-1/2"
              style={{ pointerEvents: "auto" }}
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <LocalMattingProgressLazy
                open
                sourceNode={node}
                nodes={nodes}
                generateId={generateIdProp ?? generateId}
                setNodes={setNodes}
                setSelectedNodeId={setSelectedNodeId}
                onClose={() => setIsLocalMattingProcessing(false)}
              />
            </div>
          ) : null}

          {isVideo && isVideoDepthDialogOpen ? (
            <div
              className="absolute left-1/2 top-full z-50 mt-3 -translate-x-1/2"
              style={{ pointerEvents: "auto" }}
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <VideoDepthDialogLazy
                open
                videoUrl={videoPlaybackSrc || ""}
                sourceNode={node}
                nodes={nodes}
                generateId={generateIdProp ?? generateId}
                setNodes={setNodes}
                setSelectedNodeId={setSelectedNodeId}
                onClose={() => setIsVideoDepthDialogOpen(false)}
              />
            </div>
          ) : null}

          {(isVideo || isImage) && isVideoAspectCropOpen ? (
            <VideoAspectCropLazy
              open
              videoUrl={isVideo ? videoPlaybackSrc || "" : undefined}
              imageUrl={isImage ? originalContent || displayContent || "" : undefined}
              sourceNode={node}
              nodes={nodes}
              generateId={generateIdProp ?? generateId}
              setNodes={setNodes}
              setSelectedNodeId={setSelectedNodeId}
              onClose={() => setIsVideoAspectCropOpen(false)}
              isDark={isDark}
            />
          ) : null}

          {isVideo && isJimengInterpolationOpen ? (
            <JimengInterpolationLazy sourceNode={node} videoUrl={videoPlaybackSrc || displayContent || ''} isDark={isDark}
              generateId={generateIdProp ?? generateId} setNodes={setNodes} setConnections={setConnections}
              documentSession={documentSession} onClose={() => setIsJimengInterpolationOpen(false)} />
          ) : null}
          {isVideo && isJimengRecreateOpen ? (
            <JimengRecreateLazy sourceNode={node} videoUrl={videoPlaybackSrc || displayContent || ''} nodes={nodes} isDark={isDark}
              generateId={generateIdProp ?? generateId} setNodes={setNodes} setConnections={setConnections}
              documentSession={documentSession} onClose={() => setIsJimengRecreateOpen(false)} />
          ) : null}
          {isVideo && isVideoTrimOpen ? (
            <VideoTrimLazy
              open
              videoUrl={videoPlaybackSrc || ""}
              sourceNode={node}
              nodes={nodes}
              generateId={generateIdProp ?? generateId}
              setNodes={setNodes}
              setSelectedNodeId={setSelectedNodeId}
              onClose={() => setIsVideoTrimOpen(false)}
            />
          ) : null}

          {isVideo && isVideoReverseOpen ? (
            <VideoReverseLazy
              open
              videoUrl={videoPlaybackSrc || ""}
              sourceNode={node}
              nodes={nodes}
              generateId={generateIdProp ?? generateId}
              setNodes={setNodes}
              setSelectedNodeId={setSelectedNodeId}
              onClose={() => setIsVideoReverseOpen(false)}
            />
          ) : null}

          {isVideo && isVideoExtractAudioOpen ? (
            <VideoExtractAudioLazy
              open
              videoUrl={videoPlaybackSrc || ""}
              sourceNode={node}
              nodes={nodes}
              generateId={generateIdProp ?? generateId}
              setNodes={setNodes}
              setSelectedNodeId={setSelectedNodeId}
              onClose={() => setIsVideoExtractAudioOpen(false)}
            />
          ) : null}

          {isVideo && isVideoCompressOpen ? (
            <VideoCompressLazy
              open
              videoUrl={videoPlaybackSrc || ""}
              sourceNode={node}
              nodes={nodes}
              generateId={generateIdProp ?? generateId}
              setNodes={setNodes}
              setSelectedNodeId={setSelectedNodeId}
              onClose={() => setIsVideoCompressOpen(false)}
            />
          ) : null}

          {isVideo && isVideoToGifOpen ? (
            <VideoToGifLazy
              open
              videoUrl={videoPlaybackSrc || ""}
              sourceNode={node}
              nodes={nodes}
              generateId={generateIdProp ?? generateId}
              setNodes={setNodes}
              setSelectedNodeId={setSelectedNodeId}
              onClose={() => setIsVideoToGifOpen(false)}
            />
          ) : null}

          <InputImagePortraitTexturePanel
            open={isPortraitTexturePanelOpen && isImage && Boolean(displayContent)}
            isDark={isDark}
            settings={node.settings?.portraitTexture}
            previewImageUrl={baseImageSafeSrc || displayContent || undefined}
            onChange={(settings) =>
              updateNode(node.id, {
                settings: { ...node.settings, portraitTexture: settings },
              })
            }
            onClose={() => setIsPortraitTexturePanelOpen(false)}
            onGenerate={handlePortraitTextureGenerate}
          />

          <InputImageMoodAdjustPanel
            open={isMoodAdjustPanelOpen && isImage && Boolean(displayContent)}
            isDark={isDark}
            settings={node.settings?.moodAdjust}
            previewImageUrl={baseImageSafeSrc || displayContent || undefined}
            apiConfigs={apiConfigs}
            globalApiKey={globalApiKey}
            nodeId={node.id}
            picking={moodDetectUi.picking}
            onPickingChange={(picking) => setMoodDetectUi((prev) => ({ ...prev, picking }))}
            onAnalyzingChange={(analyzing) => setMoodDetectUi((prev) => ({ ...prev, analyzing }))}
            onChange={(settings) =>
              updateNode(node.id, {
                settings: { ...node.settings, moodAdjust: settings },
              })
            }
            onClose={() => {
              setMoodDetectUi({ analyzing: false, picking: false });
              setIsMoodAdjustPanelOpen(false);
            }}
            onGenerate={handleMoodAdjustGenerate}
          />

          {isFaceRetouchOpen && isImage && (faceRetouchSourceUrl || displayContent) && (
            <FaceRetouchDialog
              imageUrl={faceRetouchSourceUrl || displayContent || ""}
              isDark={isDark}
              onClose={() => setIsFaceRetouchOpen(false)}
              onExport={async (dataUrl) => {
                await placeRetouchedImage({
                  source: node,
                  dataUrl,
                  setNodes,
                  setSelectedNodeId,
                  generateId: generateIdProp ?? generateId,
                });
                setIsFaceRetouchOpen(false);
              }}
            />
          )}

          <InputImageColorPanels isDark={isDark} settings={node.settings}
            color={{ open: isColorAdjustPanelOpen && isImage,
              url: colorAdjustSourceUrl || baseImageSafeSrc || displayContent || "",
              loading: colorAdjustSourceLoading && !colorAdjustSourceUrl,
              onParamsChange: setColorAdjustPreviewParams,
              onClose: colorCommands.onColorClose, onApply: colorCommands.onColorApply }}
            lut={{ open: isLutColorPanelOpen && (isImage || isVideo),
              urls: isVideo ? videoLut.urls : lutPreviewImageUrls,
              loading: isVideo
                ? videoLut.loading || !videoLut.urls.length
                : lutColorSourceLoading || (isOriginalLoading && !lutColorSourceUrl) || !lutPreviewImageUrls.length,
              onClose: colorCommands.onLutClose, onApply: colorCommands.onLutApply,
              onApplyVideo: isVideo ? videoLut.apply : undefined }} />
          <InputImagePanoramaPanel open={isPanoramaPanelOpen && isImage && Boolean(displayContent)}
            imageUrl={panoramaSourceUrl} imageLoading={panoramaSourceLoading || (isOriginalLoading && !panoramaSourceUrl) || !panoramaSourceUrl}
            isDark={isDark} imageName={node.nodeName} naturalW={actualImageSize.width || undefined}
            naturalH={actualImageSize.height || undefined} onClose={() => setIsPanoramaPanelOpen(false)}
            onExportFrame={spatialCommands.onPanoramaExport} />
          <InputImageSplitPanels node={node} isDark={isDark}
            grid={{ open: isGridSplitModalOpen && isImage, imageUrl: gridSplitSourceUrl,
              onClose: closeGridSplit, onConfirm: handleGridSplitConfirm }}
            free={{ open: isFreeSplitModalOpen && isImage, imageUrl: freeSplitSourceUrl,
              onClose: closeFreeSplit, onConfirm: handleFreeSplitConfirm }}
            expand={runExpandImage ? { documentSession, open: expandModalOpen, imageUrl: expandModalImageUrl,
              onClose: () => { if (!pendingExpandRef.current?.isCurrent()) finishExpandEditor(); },
              view, canvasPortalEl: canvasPortalRef?.current ?? null, runExpandImage,
              imageConfigs: expandImageConfigs?.length ? expandImageConfigs : visibleImageConfigs,
              onStartGenerate: handleExpandStartGenerate,
              onError: error => showAppToast("error", sanitizeGenerationApiErrorMessage(error.message || "扩图失败")) } : undefined}
          />
          {isMarkerEditOpen &&
            editingMarkerId &&
            displayContent &&
            isImage &&
            (() => {
              const markerFromNode = markers.find(
                (m) => m.id === editingMarkerId,
              );
              const marker = markerFromNode ?? editingMarkerSnapshot;
              if (!marker) return null;
              const markersForPanel =
                markerFromNode || !editingMarkerSnapshot
                  ? markers
                  : [...markers, editingMarkerSnapshot];

              return (
                <div
                  className="absolute left-1/2 top-full z-50 mt-3 -translate-x-1/2"
                  data-marker-edit-panel
                  style={{
                    pointerEvents: "auto",
                  }}
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <MarkerEditPanel
                    marker={marker}
                    markers={markersForPanel}
                    isDark={isDark}
                    imageWidth={actualImageSize.width}
                    imageHeight={actualImageSize.height}
                    imageUrl={displayContent}
                    apiConfigs={apiConfigs}
                    globalApiKey={globalApiKey}
                    nodeId={node.id}
                    platformGroup={
                      typeof node.settings?.markerEditPlatformGroup === "string"
                        ? node.settings.markerEditPlatformGroup
                        : ""
                    }
                    onPlatformGroupChange={(group) =>
                      updateNode(node.id, {
                        settings: {
                          ...node.settings,
                          markerEditPlatformGroup: group,
                        },
                      })
                    }
                    onClose={closeMarkerEditor}
                    onExitMode={() => {
                      setIsMarkerMode(false);
                      closeMarkerEditor();
                    }}
                    onSave={handleMarkerSave}
                    onSaveCommit={(savedMarkers) => {
                      queueMicrotask(() =>
                        createDownstreamGenImageAlways({
                          markers: savedMarkers.length > 0 ? savedMarkers : [...(markers || [])],
                        }),
                      );
                    }}
                    onLevelChange={handleMarkerLevelChange}
                    onRadiusChange={(newRadius) => {
                      // 实时更新范围，不关闭面板
                      const updatedMarkers = markers.map((m) =>
                        m.id === marker.id ? { ...m, radius: newRadius } : m,
                      );
                      handleMarkersChange(updatedMarkers);
                    }}
                  />
                </div>
              );
            })()}
      </>
    </div>
  );
};

const InputImageNode = memo(
  (props: InputImageNodeProps) => props.node.settings?.imageFusionBoard
    ? <ImageFusionBoardNode {...props} />
    : props.node.settings?.layerSplitBoard
    ? <LayerSplitBoardNode {...props} /> : <InputImageNodeComponent {...props} />,
  areInputImageNodePropsEqual,
);

export default InputImageNode;
