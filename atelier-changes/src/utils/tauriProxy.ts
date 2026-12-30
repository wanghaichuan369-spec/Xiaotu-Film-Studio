import { workbenchFetch } from './workbenchFetch';
/**
 * Tauri 代理工具 - 用于在 Tauri 环境中绕过 CORS 限制调用阿里云 API
 */

import { invoke } from '@tauri-apps/api/core';
import { withGeminiOmniFlashSoonChannel } from './geminiOmniFlashSoonQueue';
import { withSoonDirectChatHeaders } from './soonDirectChat';
import { isRunwareApiUrl } from './runwareSoon';
import { fetchRunwareChat, fetchRunwareTask } from './runwareTransport';
import { trackOpenAiBillingResponse } from './openAiBilling';
import { isOfficialOpenAiImageRequest } from './openAiImageHosting';
import { isOpenAiOfficialUrl } from '../config/openAiOfficialModels';

/** 打包后内置 HTTP 代理地址（第一次实际请求时按需启动） */
const BUILTIN_PROXY_URL = 'http://127.0.0.1:41600/proxy';

export async function ensureBuiltinHttpProxy(): Promise<void> {
  await invoke('ensure_builtin_proxy');
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const response = await fetch('http://127.0.0.1:41600/health');
      if (response.ok) return;
    } catch {
      // 后台监听器可能仍在绑定端口。
    }
    await new Promise((resolve) => setTimeout(resolve, 80 + attempt * 40));
  }
  throw new Error('内置 HTTP 代理（127.0.0.1:41600）启动失败');
}

/** 判断是否为连接类错误（代理未就绪、端口占用等，可重试或降级） */
function isConnectionError(msg: string): boolean {
  const s = msg.toLowerCase();
  return (
    s.includes('failed to fetch') ||
    s.includes('network') ||
    s.includes('connection') ||
    s.includes('refused') ||
    s.includes('econnrefused') ||
    s.includes('econnreset') ||
    s.includes('net::err_') ||
    s.includes('load failed')
  );
}

function isReadOnlyProxyMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD';
}

/**
 * 检测是否在 Tauri 或 Electron 桌面壳中运行（具备 invoke / 原生 OSS 等能力）
 */
export function isTauriEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  if ('__TAURI__' in window) return true;
  const w = window as unknown as {
    __TAURI_INTERNALS__?: { invoke?: unknown };
    __LINGO_ELECTRON_NATIVE_SHELL__?: unknown;
    __LINGO_SIDECAR__?: unknown;
  };
  if (!w.__TAURI_INTERNALS__?.invoke) return false;
  return Boolean(w.__LINGO_ELECTRON_NATIVE_SHELL__ || w.__LINGO_SIDECAR__);
}

/** Mac/Win Electron 原生壳（无 Tauri 旁路 Rust） */
export function isElectronNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    __LINGO_ELECTRON_NATIVE_SHELL__?: unknown;
    __LINGO_SIDECAR__?: unknown;
  };
  return Boolean(w.__LINGO_ELECTRON_NATIVE_SHELL__ && !w.__LINGO_SIDECAR__);
}

/** 具备 Rust proxy_fetch 的后端（真 Tauri 或 Electron + Tauri 旁路） */
export function hasRustProxyFetchBackend(): boolean {
  return isTauriEnvironment() && !isElectronNativeShell();
}

/** Home coding opt-in: keep SSE bytes live instead of buffering them in proxy_fetch_raw. */
export async function fetchStreamingWithTauriProxy(url: string, options: RequestInit): Promise<Response> {
  options = withSoonDirectChatHeaders(url, options);
  return trackOpenAiBillingResponse(url, options, await fetchStreamingWithTauriProxyImpl(url, options));
}

async function fetchStreamingWithTauriProxyImpl(url: string, options: RequestInit): Promise<Response> {
  if (isRunwareApiUrl(url)) return fetchWithTauriProxyImpl(url, options);
  if (!hasRustProxyFetchBackend()) return fetchWithTauriProxyImpl(url, options);
  return fetchViaBuiltinStreamingProxy(url, options);
}

async function fetchViaBuiltinStreamingProxy(url: string, options: RequestInit): Promise<Response> {
  options.signal?.throwIfAborted();
  await ensureBuiltinHttpProxy();
  options.signal?.throwIfAborted();
  if (options.body != null && typeof options.body !== 'string') throw new Error('流式对话请求体必须是 JSON 文本');
  return fetch(BUILTIN_PROXY_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: options.signal,
    body: JSON.stringify({ url, method: options.method || 'POST', headers: getHeadersFromOptions(options),
      body: options.body, streamResponse: true }),
  });
}

/**
 * 通过 Tauri 后端代理阿里云 DashScope API 请求
 * 
 * @param path API 路径（如 "/api/v1/services/aigc/video-generation/video-synthesis"）
 * @param options 请求选项
 * @returns 响应数据
 */
export async function proxyDashScopeRequest(
  path: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | object;
  } = {}
): Promise<any> {
  const {
    method = 'GET',
    headers = {},
    body
  } = options;

  // 确保路径以 / 开头
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  // 如果 body 是对象，转换为 JSON 字符串
  const bodyStr = body 
    ? (typeof body === 'string' ? body : JSON.stringify(body))
    : undefined;

  try {
    const responseText = await invoke<string>('proxy_dashscope_request', {
      path: normalizedPath,
      method: method.toUpperCase(),
      headers,
      body: bodyStr,
    });

    // 尝试解析 JSON 响应
    try {
      return JSON.parse(responseText);
    } catch {
      // 如果不是 JSON，返回原始文本
      return responseText;
    }
  } catch (error) {
    // 【修复】屏蔽 Tauri Proxy 错误日志
    // console.error('[Tauri Proxy] Request failed:', error);
    throw error;
  }
}

/**
 * 是否走 Tauri 代理（仅 /vidu/ 视频接口）
 *
 * 仅对路径包含 /vidu/ 的请求走代理（解决 VPN 下视频轮询问题）。
 * ai.comfly.chat / ai.t8star.cn 的图片类接口（/v1/images/edits 等）默认仍走直接 fetch
 *（服务端通常带 CORS，且可避免大图 FormData 经 IPC base64）。
 * shop.comfly.chat 例外：网关图生图强制 multipart，且 preflight 不回 ACAO，见 isShopComflyChatUrl。
 */
function isViduProxyUrl(url: string): boolean {
  try {
    const u = url.toLowerCase();
    return u.includes('/vidu/');
  } catch {
    return false;
  }
}

/**
 * shop.comfly.chat / new.comfly.chat：网关不读公网参考图 URL，本地缓存图生图必走 multipart；
 * 且对 localhost:5173（tauri/vite dev）OPTIONS 不返回 Access-Control-Allow-Origin，渲染进程直连必挂。
 */
function isShopComflyChatUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === 'shop.comfly.chat' ||
      host === 'www.shop.comfly.chat' ||
      host === 'new.comfly.chat' ||
      host === 'www.new.comfly.chat'
    );
  } catch {
    const u = url.toLowerCase();
    return u.includes('shop.comfly.chat') || u.includes('new.comfly.chat');
  }
}

/**
 * 远程原图占位文件的内容前缀。不能用对象身份做标记：FormData.append(name, blob, filename)
 * 与重试时 clone FormData 都会生成新 File，但内容不变。真实图片以二进制魔数开头，不会撞上。
 */
const REMOTE_SOURCE_MULTIPART_MAGIC = '\u0000QDM-REMOTE-SOURCE-v1\n';
const REMOTE_SOURCE_MULTIPART_MAX_BYTES = 8192;

/**
 * 全局 OSS 参考图：返回一个只携带 URL 的占位 File。序列化时发 source_url，Rust proxy 并行下载原图组 multipart，
 * 原图字节不进 WebView（无 fetch / FileReader / Base64 IPC）。只能用于经 Rust proxy 发送的请求。
 */
export function createRemoteSourceMultipartFile(sourceUrl: string, fileName: string, mimeType: string): File {
  return new File([REMOTE_SOURCE_MULTIPART_MAGIC + sourceUrl], fileName, {
    type: mimeType || 'application/octet-stream',
  });
}

/** 若是占位文件，返回其公网 URL */
export async function readRemoteSourceMultipartUrl(blob: Blob): Promise<string | undefined> {
  if (!blob.size || blob.size > REMOTE_SOURCE_MULTIPART_MAX_BYTES) return undefined;
  const text = await blob.text();
  if (!text.startsWith(REMOTE_SOURCE_MULTIPART_MAGIC)) return undefined;
  const url = text.slice(REMOTE_SOURCE_MULTIPART_MAGIC.length).trim();
  return /^https?:\/\//i.test(url) ? url : undefined;
}

/** 将 FormData 序列化为 proxy_fetch 可接收的 form_data 结构（用于打包后参考图） */
async function serializeFormDataForProxy(
  fd: FormData
): Promise<Array<{ name: string; value?: string; blob_base64?: string; source_url?: string; filename?: string; mime_type?: string }>> {
  const result: Array<{ name: string; value?: string; blob_base64?: string; source_url?: string; filename?: string; mime_type?: string }> = [];
  for (const [name, value] of fd.entries()) {
    if (typeof value === 'string') {
      result.push({ name, value });
    } else if (value instanceof Blob && (await readRemoteSourceMultipartUrl(value))) {
      const filename = value instanceof File ? value.name : undefined;
      const mimeType = (value.type || '').trim() || guessMimeFromFilename(filename);
      const sourceUrl = await readRemoteSourceMultipartUrl(value);
      result.push({ name, source_url: sourceUrl, filename, mime_type: mimeType });
    } else if (value instanceof Blob) {
      if (!value.size) {
        throw new Error(
          `multipart 字段 "${name}" 文件为空（0 bytes），拒绝经代理发送以免网关报 NextPart: EOF`,
        );
      }
      const base64 = await blobToBase64(value);
      if (!base64) {
        throw new Error(
          `multipart 字段 "${name}" Base64 序列化结果为空，拒绝经代理发送以免网关报 NextPart: EOF`,
        );
      }
      const filename = value instanceof File ? value.name : undefined;
      const mimeType = (value.type || '').trim() || guessMimeFromFilename(filename);
      result.push({ name, blob_base64: base64, filename, mime_type: mimeType });
    }
  }
  return result;
}

/** 代理序列化 FormData 时按扩展名兜底 MIME */
function guessMimeFromFilename(filename?: string): string {
  const ext = String(filename || '').split('.').pop()?.toLowerCase() || '';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'mp4') return 'video/mp4';
  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'webm') return 'video/webm';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'm4a') return 'audio/mp4';
  return 'application/octet-stream';
}

/** MiniMax 音色复刻文件上传（官方或 comfly/t8star /minimax 前缀） */
function isMinimaxFileUploadUrl(url: string): boolean {
  try {
    const lower = url.toLowerCase();
    if (!lower.includes('/files/upload')) return false;
    if (lower.includes('/minimax/')) return true;
    return lower.includes('minimax.io') || lower.includes('minimaxi.chat');
  } catch {
    return false;
  }
}

async function proxyFormDataViaMainProcess(
  url: string,
  options: RequestInit,
  timeoutSecs = 300,
): Promise<Response> {
  const headers = getHeadersFromOptions(options);
  const method = (options.method || 'POST').toUpperCase();
  const formDataParts = await serializeFormDataForProxy(options.body as FormData);
  const hdr = { ...headers };
  delete hdr['content-type'];
  delete hdr['Content-Type'];
  const raw = await invoke<{ status: number; headers: Record<string, string>; body: string }>('proxy_fetch_raw', {
    args: {
      url,
      method,
      headers: hdr,
      body: undefined,
      formData: formDataParts.length ? formDataParts : undefined,
      timeoutSecs,
    },
  });
  const respHeaders = new Headers();
  if (raw?.headers && typeof raw.headers === 'object') {
    for (const [k, v] of Object.entries(raw.headers)) {
      if (typeof v === 'string') respHeaders.set(k, v);
    }
  }
  if (!respHeaders.has('content-type')) respHeaders.set('content-type', 'application/json; charset=utf-8');
  return new Response(raw?.body ?? '', {
    status: raw?.status ?? 502,
    statusText: 'OK',
    headers: respHeaders,
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(',')[1];
      resolve(base64 || '');
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function isUnimplementedProxyFetchRawError(message: string): boolean {
  return /^(?:未实现的原生命令:\s*proxy_fetch_raw|proxy_fetch_raw\s+not\s+allowed|command\s+proxy_fetch_raw\s+not found|unknown command[:\s]+proxy_fetch_raw|.*no handler registered for ['"]lingo-electron-proxy-fetch-raw['"])/i.test(message);
}

function getHeadersFromOptions(options: RequestInit): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!options.headers) return headers;
  if (options.headers instanceof Headers) {
    options.headers.forEach((value, key) => {
      headers[key] = value;
    });
  } else if (Array.isArray(options.headers)) {
    options.headers.forEach(([key, value]) => {
      headers[key] = value;
    });
  } else {
    Object.assign(headers, options.headers);
  }
  return headers;
}

/** 封装版 WebView 源（直连官方 API 会发跨域预检，常被 401 挡死） */
export function isPackagedTauriWebViewOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = String(window.location?.hostname || '').toLowerCase();
  const protocol = String(window.location?.protocol || '').toLowerCase();
  return host === 'tauri.localhost' || host === 'asset.localhost' || protocol === 'tauri:';
}

function isLoopbackHostname(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
}

/** 远程 http(s) API：排除相对路径、本机代理、blob/data */
export function isRemoteCrossOriginApiUrl(url: string): boolean {
  const raw = String(url || '').trim();
  if (!raw || raw.startsWith('/') || raw.startsWith('blob:') || raw.startsWith('data:')) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (isLoopbackHostname(parsed.hostname)) return false;
    if (
      typeof window !== 'undefined' &&
      parsed.hostname.toLowerCase() === String(window.location?.hostname || '').toLowerCase()
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const OFFICIAL_API_HOST_MARKERS = [
  'generativelanguage.googleapis.com',
  'dashscope.aliyuncs.com',
  'dashscope-intl.aliyuncs.com',
  'dashscope-us.aliyuncs.com',
  'maas.aliyuncs.com',
  'api.openai.com',
  'api.deepseek.com',
  'xiaomimimo.com',
  'api.x.ai',
  'api.minimax.io',
  'api.minimaxi.chat',
  'ark.cn-beijing.volces.com',
  'api.anthropic.com',
  'api.midjourney.com',
  'fal.run',
];

export function isOfficialApiUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return OFFICIAL_API_HOST_MARKERS.some((marker) => host === marker || host.endsWith(`.${marker}`));
  } catch {
    const lower = url.toLowerCase();
    return OFFICIAL_API_HOST_MARKERS.some((marker) => lower.includes(marker));
  }
}

/**
 * 桌面 WebView 必须走本地/主进程代理的远程 URL。
 *
 * 只在 Tauri 壳里生效，且 dev 与打包后一致：只要在 Tauri 里就走 Rust 代理。
 * 以前 dev 对 Comfly/T8Star 直接放行，dev 测不到 exe 的代理路径，也让两边的大图上传
 * 走不同的网络实现；现在统一由 Rust 侧转发。
 */
export function shouldProxyRemoteFromDesktopWebView(url: string): boolean {
  if (!isRemoteCrossOriginApiUrl(url)) return false;
  return isTauriEnvironment();
}

function responseFromProxyRaw(
  raw: { status?: number; headers?: Record<string, string>; body?: string; finalURL?: string } | null | undefined,
): Response {
  const respHeaders = new Headers();
  if (raw?.headers && typeof raw.headers === 'object') {
    for (const [k, v] of Object.entries(raw.headers)) {
      if (typeof v === 'string') respHeaders.set(k, v);
    }
  }
  if (!respHeaders.has('content-type')) respHeaders.set('content-type', 'application/json; charset=utf-8');
  // 代理返回的 body 已是文本。保留 gzip 头会让 WebView 再解一次，视频索引这类 OSS gzip 对象会解析失败。
  respHeaders.delete('content-encoding');
  respHeaders.delete('content-length');
  const response = new Response(raw?.body ?? '', {
    status: raw?.status ?? 502,
    statusText: 'OK',
    headers: respHeaders,
  });
  if (typeof raw?.finalURL === 'string' && /^https?:\/\//i.test(raw.finalURL)) {
    Object.defineProperty(response, 'url', { value: raw.finalURL });
  }
  return response;
}

async function prepareProxyRequestBody(options: RequestInit): Promise<{
  body?: string;
  formData?: Array<{ name: string; value?: string; blob_base64?: string; source_url?: string; filename?: string; mime_type?: string }>;
}> {
  if (options.body == null) return {};
  if (typeof options.body === 'string') return { body: options.body };
  if (options.body instanceof FormData) {
    return { formData: await serializeFormDataForProxy(options.body) };
  }
  if (typeof (options.body as Blob).text === 'function') {
    return { body: await (options.body as Blob).text() };
  }
  return {};
}

/** 内置代理保留上游 HTTP 状态，仅重试只读请求。 */
async function proxyViaBuiltinFetchResponse(
  url: string,
  method: string,
  headers: Record<string, string>,
  body?: string,
  formData?: Array<{ name: string; value?: string; blob_base64?: string; source_url?: string; filename?: string; mime_type?: string }>,
  retries = 4,
): Promise<Response> {
  await ensureBuiltinHttpProxy();
  const payload = JSON.stringify({
    url,
    method: method.toUpperCase(),
    headers,
    body: body ?? undefined,
    formData: formData?.length ? formData : undefined,
  });
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(BUILTIN_PROXY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      const text = await res.text();
      return new Response(text, {
        status: res.status,
        statusText: res.statusText,
        headers: {
          'Content-Type': res.headers.get('content-type') || 'application/json; charset=utf-8',
        },
      });
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
      if (attempt < retries && isReadOnlyProxyMethod(method) && isConnectionError(lastErr.message)) {
        await new Promise((r) => setTimeout(r, 500 + 600 * (attempt + 1)));
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr || new Error('Proxy request failed');
}

async function fetchViaDesktopProxy(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = getHeadersFromOptions(options);
  const method = (options.method || 'GET').toUpperCase();
  const { body, formData } = await prepareProxyRequestBody(options);
  const hdr = { ...headers };
  if (formData?.length) {
    delete hdr['content-type'];
    delete hdr['Content-Type'];
  }
  const timeoutSecs = method === 'POST' || method === 'PUT' || method === 'PATCH' ? 300 : 60;
  const args = {
    url,
    method,
    headers: hdr,
    body: body ?? undefined,
    formData: formData?.length ? formData : undefined,
    timeoutSecs,
  };

  if (hasRustProxyFetchBackend() && isOfficialOpenAiImageRequest(url, method)) {
    const { fetchOpenAiImageToHosting } = await import('./openAiImageHosting');
    const hosted = await fetchOpenAiImageToHosting(args);
    if (hosted) return responseFromProxyRaw(hosted);
  }

  try {
    const raw = await invoke<{ status: number; headers: Record<string, string>; body: string; finalURL?: string }>('proxy_fetch_raw', {
      args,
    });
    return responseFromProxyRaw(raw);
  } catch (invokeErr) {
    if (!isTauriEnvironment()) throw invokeErr;
    const message = invokeErr instanceof Error ? invokeErr.message : String(invokeErr);
    const commandUnavailable = isUnimplementedProxyFetchRawError(message);
    // 写请求只有确认命令未执行才可以换通道。
    if (!commandUnavailable && !isReadOnlyProxyMethod(method)) throw invokeErr;
    try {
      return await proxyViaBuiltinFetchResponse(url, method, hdr, body, formData);
    } catch (fallbackErr) {
      throw commandUnavailable ? fallbackErr : invokeErr;
    }
  }
}

export interface NativeProxyJsonResponse {
  status: number;
  headers: Record<string, string>;
  data: unknown;
  parsed: boolean;
  bodyBytes: number;
}

/** 选择既有原生代理请求。 */
export function canFetchJsonWithNativeProxy(url: string, options: RequestInit = {}): boolean {
  if (options.body instanceof FormData) return false;
  if (!isTauriEnvironment() && !isPackagedTauriWebViewOrigin()) return false;
  return (
    isViduProxyUrl(url) ||
    url.includes('generativelanguage.googleapis.com') ||
    isShopComflyChatUrl(url) ||
    shouldProxyRemoteFromDesktopWebView(url)
  );
}

/** 判断桌面壳尚未注册新命令；只有这种情况才安全回退旧通道，避免网络失败时重复请求。 */
export function isNativeJsonProxyUnavailableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  // Tauri 2 ACL：命令已写在 lib.rs 但未进 capabilities 时常见
  // 「proxy_fetch_json not allowed. Command not found」——须识别，否则轮询会一直重试同一错误。
  return /未实现的原生命令:\s*proxy_fetch_json|proxy_fetch_json\s+not\s+allowed|command\s+proxy_fetch_json\s+not found|proxy_fetch_json[^\n]*command not found|unknown command[^\n]*proxy_fetch_json|lingo-electron-proxy-fetch-json/i.test(
    message,
  );
}

/** 在 Tauri Rust / Electron 主进程中读取并解析 JSON，WebView 只接收结构化结果。 */
export async function fetchJsonWithNativeProxy(
  url: string,
  options: RequestInit = {},
): Promise<NativeProxyJsonResponse> {
  if (isRunwareApiUrl(url)) {
    const response = await fetchWithTauriProxy(url, options);
    return { status: response.status, headers: Object.fromEntries(response.headers.entries()), data: await response.json(), parsed: true, bodyBytes: 0 };
  }
  if (!canFetchJsonWithNativeProxy(url, options)) {
    throw new Error(`proxy_fetch_json is not available for ${url}`);
  }

  const headers = getHeadersFromOptions(options);
  const method = (options.method || 'GET').toUpperCase();
  let body: string | undefined;
  if (options.body != null) {
    if (typeof options.body === 'string') body = options.body;
    else if (typeof (options.body as Blob).text === 'function') body = await (options.body as Blob).text();
    else throw new Error('proxy_fetch_json only supports string-like request bodies');
  }

  let timeoutSecs = method === 'POST' ? 180 : 60;
  if (isViduProxyUrl(url) || isShopComflyChatUrl(url)) timeoutSecs = method === 'POST' ? 300 : 60;

  const args = {
    url,
    method,
    headers,
    body: body ?? undefined,
    timeoutSecs,
  };
  const raw = await invoke<NativeProxyJsonResponse & { body_bytes?: number }>('proxy_fetch_json', { args });
  return {
    status: Number(raw?.status ?? 0),
    headers: raw?.headers && typeof raw.headers === 'object' ? raw.headers : {},
    data: raw?.data,
    parsed: raw?.parsed === true,
    bodyBytes: Number(raw?.bodyBytes ?? raw?.body_bytes ?? 0),
  };
}

/**
 * 创建一个兼容 fetch API 的代理函数
 * 在 Tauri 环境中：阿里云 DashScope、Vidu API 等走后端代理，开 VPN 时也能收发并缓存素材
 * 
 * 【修复】Vidu 不依赖 __TAURI__ 检测：直接尝试 proxy_fetch，成功则用，失败则说明是浏览器环境
 * 原因：withGlobalTauri 可能为 false，导致 taquri dev 下 __TAURI__ 未注入，但 invoke 仍可用
 * 
 * @param url 完整 URL 或路径
 * @param options fetch 选项
 * @returns Response 对象
 */
/** Soon 站 Chat 走同样的实时 SSE，回答边收边显示。 */
function isSoonStudioChatUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'soonstudio.ai' || host.endsWith('.soonstudio.ai');
  } catch {
    return false;
  }
}

export async function fetchWithTauriProxy(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  // Official LLM requests must bypass proxy_fetch_raw, which buffers the entire SSE body.
  if ((isOpenAiOfficialUrl(url) || isSoonStudioChatUrl(url)) && /^\/v1\/(responses|chat\/completions)\/?$/.test(new URL(url).pathname)
      && (options.method || 'GET').toUpperCase() === 'POST' && typeof options.body === 'string') {
    let streaming = false;
    try { streaming = JSON.parse(options.body).stream === true; } catch { /* Let the upstream validate malformed JSON. */ }
    if (streaming) return fetchStreamingWithTauriProxy(url, options);
  }
  return trackOpenAiBillingResponse(url, options, await fetchWithTauriProxyImpl(url, withSoonDirectChatHeaders(url, options)));
}

async function fetchWithTauriProxyImpl(url: string, options: RequestInit = {}): Promise<Response> {
  if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1' && /^https?:\/\//i.test(url)) {
    const target = new URL(url);
    if (target.origin!==window.location.origin) return workbenchFetch(url,options);
  }
  if (isRunwareApiUrl(url)) {
    const send = async (target: string, request: RequestInit): Promise<Response> => {
      request.signal?.throwIfAborted();
      if (!isTauriEnvironment()) return fetch(target, request);
      const body = JSON.parse(String(request.body || '{}'));
      if (hasRustProxyFetchBackend() && (body.stream === true || (Array.isArray(body) && body.some(task => task.deliveryMethod === 'stream')))) {
        return fetchViaBuiltinStreamingProxy(target, request);
      }
      const raw = await invoke<{ status: number; headers: Record<string, string>; body: string }>('proxy_fetch_raw', {
        args: { url: target, method: 'POST', headers: Object.fromEntries(new Headers(request.headers).entries()), body: String(request.body), timeoutSecs: 120 },
      });
      request.signal?.throwIfAborted();
      return responseFromProxyRaw(raw);
    };
    if (/\/(chat\/completions|responses)\/?$/.test(new URL(url).pathname)) return fetchRunwareChat(url, options, fetchWithTauriProxy, send);
    return fetchRunwareTask(url, options, send);
  }
  options = withGeminiOmniFlashSoonChannel(url, options);
  const isViduUrl = isViduProxyUrl(url);
  const isTauri = isTauriEnvironment();

  // Vidu API：桌面端复用通用代理的重试策略。
  if (isViduUrl) {
    const method = (options.method || 'GET').toUpperCase();
    try {
      if (isTauri) return await fetchViaDesktopProxy(url, options);
      const headers = getHeadersFromOptions(options);
      const { body, formData } = await prepareProxyRequestBody(options);
      // 开发版：用 proxy_fetch_raw 保留状态码
      const raw = await invoke<{ status: number; headers: Record<string, string>; body: string }>('proxy_fetch_raw', {
        args: {
          url,
          method,
          headers,
          body: body ?? undefined,
          formData: formData?.length ? formData : undefined,
          timeoutSecs: method === 'POST' ? 300 : 60,
        },
      });
      const respHeaders = new Headers();
      if (raw?.headers && typeof raw.headers === 'object') {
        for (const [k, v] of Object.entries(raw.headers)) {
          if (typeof v === 'string') respHeaders.set(k, v);
        }
      }
      if (!respHeaders.has('content-type')) respHeaders.set('content-type', 'application/json; charset=utf-8');
      return new Response(raw?.body ?? '', {
        status: raw?.status ?? 200,
        statusText: 'OK',
        headers: respHeaders,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const isPackaged = isTauriEnvironment();
      const isCapabilityError = /capability|permission|denied|allow|not allowed|unauthorized|IPC/i.test(msg);
      const isUpstreamError = /HTTP |502|Bad Gateway|timeout|Request failed|Read body failed/i.test(msg) || isConnectionError(msg);
      if (isCapabilityError) {
        return new Response(JSON.stringify({
          error: '打包版需要后端代理权限。请重新安装应用或确认应用未损坏。',
        }), {
          status: 403,
          statusText: 'Capability',
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (isUpstreamError) {
        let displayMsg = msg;
        if (!isReadOnlyProxyMethod(method)) {
          displayMsg = `提交状态未知，请先查询服务商任务记录。 ${msg}`;
        } else if (msg.includes('502') || msg.includes('Bad Gateway')) {
          displayMsg = 'API 服务暂时不可用 (502)，请稍后重试或检查 API 服务状态。';
        } else if (msg.includes('timeout') || msg.includes('Timeout')) {
          displayMsg = '请求超时，请检查网络后重试。';
        }
        return new Response(JSON.stringify({ error: displayMsg }), {
          status: 500,
          statusText: 'Proxy Error',
        });
      }
      // 打包环境下两种代理方式都失败时，给出可操作提示
      if (isPackaged) {
        return new Response(JSON.stringify({
          error: '打包版 Vidu 需通过 Tauri 后端代理。请确认应用已正确安装；若仍失败可尝试重新安装。可检查本机 41600 端口是否被占用、或安全软件是否拦截。',
        }), {
          status: 403,
          statusText: 'Proxy',
          headers: { 'Content-Type': 'application/json' },
        });
      }
      // 开发环境：降级为 Vite 代理（npm run dev 时可用）
      try {
        const urlObj = new URL(url);
        const proxyUrl = `/api/vidu-proxy${urlObj.pathname}${urlObj.search}`;
        const res = await fetch(proxyUrl, {
          method: options.method || 'GET',
          headers: options.headers,
          body: options.body,
        });
        const text = await res.text();
        // 打包环境下 fetch 相对路径会 404，返回 HTML 错误页；检测并给出明确提示
        const looksLikeHtml = /^\s*<(!DOCTYPE|html|head|<)/i.test(text) || (res.status === 404 && text.length > 0);
        if (looksLikeHtml && isTauri) {
          return new Response(JSON.stringify({
            error: '打包版 Vidu 需通过 Tauri 后端代理。请确认应用已正确安装；若仍失败，可尝试重新安装。',
          }), {
            status: 403,
            statusText: 'Proxy',
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(text, {
          status: res.status,
          statusText: res.statusText,
          headers: res.headers,
        });
      } catch (fetchErr) {
        return new Response(JSON.stringify({
          error: 'Vidu 图生视频需在 Tauri 桌面版中运行（tauri dev 或打包后启动），或确保使用 npm run dev 启动开发服务器以通过代理访问。',
        }), {
          status: 403,
          statusText: 'CORS',
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
  }

  // Tauri + 谷歌 Gemini 图片官方 API：走后端代理，避免 WebView 下 CORS / Failed to fetch（仅此模型易出现网络错误）
  const isGeminiOfficialUrl = url.includes('generativelanguage.googleapis.com');
  if (isTauri && isGeminiOfficialUrl) {
    try {
      const headers = getHeadersFromOptions(options);
      let body: string | undefined;
      if (options.body != null) {
        if (typeof options.body === 'string') body = options.body;
        else if (typeof (options.body as Blob).text === 'function') body = await (options.body as Blob).text();
      }
      const method = (options.method || 'GET').toUpperCase();
      // Gemini 官方接口（尤其 Files resumable upload）需要读取响应头（x-goog-upload-url 等）
      // 因此使用 proxy_fetch_raw 返回 status + headers + body
      const raw = await invoke<{ status: number; headers: Record<string, string>; body: string }>('proxy_fetch_raw', {
        args: {
          url,
          method,
          headers,
          body: body ?? undefined,
          timeoutSecs: method === 'POST' ? 180 : 60,
        },
      });
      const respHeaders = new Headers();
      if (raw?.headers && typeof raw.headers === 'object') {
        for (const [k, v] of Object.entries(raw.headers)) {
          if (typeof v === 'string') respHeaders.set(k, v);
        }
      }
      // 若后端未返回 content-type，按 JSON 兜底
      if (!respHeaders.has('content-type')) respHeaders.set('content-type', 'application/json; charset=utf-8');
      return new Response(raw?.body ?? '', {
        status: raw?.status || 200,
        statusText: 'OK',
        headers: respHeaders,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const isUpstream = /HTTP |502|timeout|Timeout|Request failed/i.test(msg);
      return new Response(
        JSON.stringify({
          error: isUpstream ? msg : `Gemini 官方 API 代理请求失败: ${msg}`,
        }),
        { status: 500, statusText: 'Proxy Error', headers: { 'Content-Type': 'application/json' } }
      );
    }
  }

  // Electron / Tauri：MiniMax 复刻音频 multipart 走主进程，避免渲染进程 FormData 被网关判为 file:null
  if (isTauri && isMinimaxFileUploadUrl(url) && options.body instanceof FormData) {
    try {
      return await proxyFormDataViaMainProcess(url, options, 300);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return new Response(JSON.stringify({ error: `MiniMax 文件上传代理失败: ${msg}` }), {
        status: 500,
        statusText: 'Proxy Error',
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  // shop.comfly.chat：优先主进程代发（不依赖 isTauri 判定；withGlobalTauri 未注入时仍可 invoke）
  // 本地缓存图生图强制 multipart，且 localhost preflight 无 ACAO
  if (isShopComflyChatUrl(url)) {
    try {
      if (options.body instanceof FormData) {
        return await proxyFormDataViaMainProcess(url, options, 300);
      }
      const headers = getHeadersFromOptions(options);
      const method = (options.method || 'GET').toUpperCase();
      let body: string | undefined;
      if (options.body != null) {
        if (typeof options.body === 'string') body = options.body;
        else if (typeof (options.body as Blob).text === 'function') {
          body = await (options.body as Blob).text();
        }
      }
      const raw = await invoke<{ status: number; headers: Record<string, string>; body: string }>('proxy_fetch_raw', {
        args: {
          url,
          method,
          headers,
          body: body ?? undefined,
          timeoutSecs: method === 'POST' ? 300 : 60,
        },
      });
      const respHeaders = new Headers();
      if (raw?.headers && typeof raw.headers === 'object') {
        for (const [k, v] of Object.entries(raw.headers)) {
          if (typeof v === 'string') respHeaders.set(k, v);
        }
      }
      if (!respHeaders.has('content-type')) respHeaders.set('content-type', 'application/json; charset=utf-8');
      return new Response(raw?.body ?? '', {
        status: raw?.status ?? 502,
        statusText: 'OK',
        headers: respHeaders,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      // 纯浏览器无 invoke：回退直连（仍可能 CORS）
      if (!isTauri) {
        return fetch(url, options);
      }
      return new Response(JSON.stringify({ error: `shop.comfly 代理请求失败: ${msg}` }), {
        status: 500,
        statusText: 'Proxy Error',
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  // 封装版 WebView 源是 http://tauri.localhost：官方 API 预检常被 401 挡死，真正生成请求从未发出。
  // 未进上面白名单的远程 URL 也必须走 Rust / 41600，禁止 WebView 直连。
  if (shouldProxyRemoteFromDesktopWebView(url)) {
    try {
      return await fetchViaDesktopProxy(url, options);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return new Response(JSON.stringify({ error: `桌面端代理请求失败: ${msg}` }), {
        status: 502,
        statusText: 'Proxy Error',
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  return fetch(url, options);
}
