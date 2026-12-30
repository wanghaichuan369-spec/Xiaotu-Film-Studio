// API 配置类型定义
import type { CustomMediaProtocol } from './customMediaProtocol';

export type ApiType = 'Chat' | 'Image' | 'Video' | '3D' | 'Music' | 'Speech';

export type ChatModelCapabilities = { contextWindow?: number; maxOutputTokens?: number; tools?: boolean; images?: boolean; videos?: boolean };

export interface ApiConfig {
    id: string;
    provider: string;
    modelName: string;
    type: ApiType;
    key: string;
    /** 设置面板中为该模型单独选用的常用 KEY（留空则沿用全局 KEY） */
    savedApiKeyId?: string;
    /** false = 单独指定 BASE URL；true/未设 = 随全局 BASE URL（独立网关模型除外） */
    followGlobalBaseUrl?: boolean;
    url: string;
    durations?: string[];  // 视频模型的时长选项
    resolutions?: string[]; // 视频/图片模型的分辨率选项
    isCustom?: boolean;    // 是否为用户自定义
    apiProviderId?: string;
    inheritProviderConnection?: boolean;
    /** 仅在显式选择的 loopback 服务上允许省略认证。 */
    localNoAuth?: boolean;
    /** 目录、进程和端口保存在本机后端，不随 API 配置同步。 */
    localComfy?: { providerId: string; model?: 'flux' | 'h3' | 'image-wash' | 'image-upscale' | 'see-through' | 'qwen-image-2.1' | 'qwen-image-2.1-turbo' | 'moss-image'; version?: number };
    localLlm?: { providerId: string };
    /** 服务商停用期间保存模型原本的启用状态；重新启用后移除。 */
    providerPausedEnabled?: boolean;
    /** 自定义模型复用的内置请求/轮询模板，独立于实际发送的 modelName。 */
    templateId?: string;
    /** false 表示用户明确选择接口模板，自动匹配不覆盖该选择。 */
    autoMatchTemplate?: boolean;
    /** 只映射画布控件，不改变请求模板或实际模型 ID；空字符串为通用控件。 */
    canvasUiTemplateId?: string;
    /** 模型目录公开返回的参数说明，用于编辑时核对。 */
    discoveredMetadata?: { parameters: string[]; endpoints: string[]; schema?: Record<string, unknown>; note?: string };
    /** SoonStudio / New API 渠道分组，写入 chat/completions 的 group 字段。 */
    channelGroups?: string[];
    qualities?: string[];
    /** 自定义对话模型的接口协议；未设置时沿用对话全局选择。 */
    chatProtocol?: 'chat' | 'responses';
    /** 渠道声明的 Harness 能力；未填写时沿用已知模型默认值。 */
    chatCapabilities?: ChatModelCapabilities;
    nativeChat?: { protocol: 'gemini' | 'anthropic' | 'azure'; apiVersion?: string };
    /** 通用图片/视频接口；与内置模板互斥。 */
    customProtocol?: CustomMediaProtocol;
    workbenchExtra?: import('../utils/workbenchExtraProtocol').ExtraProtocol;
    ratios?: string[];
    /** GPT Image 兼容接口：默认同步；异步需服务商支持现有任务协议。 */
    requestMode?: 'sync' | 'async';
    /** 继承服务商连接时附带的自定义请求头，不覆盖认证头。 */
    requestHeaders?: Record<string, string>;
    enabled?: boolean;     // 是否启用
}

export interface ApiEndpoint {
    id: string;
    name: string;
    baseUrl: string;
    description?: string;
    isDefault?: boolean;
}

export interface ApiProviderGroup {
    type: ApiType;
    label: string;
    configs: ApiConfig[];
}

// API 调用结果
export interface ApiCallResult<T = unknown> {
    success: boolean;
    data?: T;
    error?: string;
    taskId?: string;
}

// 异步任务状态
export interface AsyncTaskStatus {
    taskId: string;
    status: 'pending' | 'processing' | 'completed' | 'failed';
    progress?: number;
    result?: string;
    error?: string;
}
