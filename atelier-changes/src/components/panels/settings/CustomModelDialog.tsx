import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import type { ApiConfig } from '../../../config/api.types';
import { canCopyModelTemplate, copyModelTemplate, matchBuiltinMediaTemplate, validateCustomModel } from '../../../config/customModelTemplates';
import { DEFAULT_API_CONFIGS } from '../../../config/api.constants';
import { createCustomMediaProtocol, createGeminiImageProtocol } from '../../../config/customMediaProtocol';
import { CustomMediaFields } from './CustomMediaFields';
import { CustomModelSelect } from './CustomModelSelect';
import type { NodeDropdownActive } from '../../UI/NodeParamDropdown';
import { loadChatApiProtocol } from '../../../utils/webSearchChat';
import { CanvasModelMappingFields } from './CanvasModelMappingFields';
import { ModelProtocolQuickSetup } from './ModelProtocolQuickSetup';
import { tUi, useUiLanguage } from '../../../i18n/uiLanguage';
import './customModelDialog.css';


type Props = {
    initial: ApiConfig;
    templates: ApiConfig[];
    editing: boolean;
    isDark: boolean;
    onSave: (config: ApiConfig) => void;
    onClose: () => void;
    connection?: { name: string; url: string; key: string; savedApiKeyId?: string };
};

export function CustomModelDialog({ initial, templates, editing, isDark, onSave, onClose, connection }: Props) {
    useUiLanguage();
    const dialog = useRef<HTMLDialogElement>(null);
    const nameInput = useRef<HTMLInputElement>(null);
    const body = useRef<HTMLDivElement>(null);
    const [draft, setDraft] = useState(() => initial.type === 'Chat' ? { ...initial, chatProtocol: initial.chatProtocol || loadChatApiProtocol() } : initial);
    const [activeDropdown, setActiveDropdown] = useState<NodeDropdownActive>(null);
    const dropdown = { isDark, activeDropdown, setActiveDropdown };
    const [durations, setDurations] = useState(initial.durations?.join(', ') || '');
    const [error, setError] = useState('');
    const [saved, setSaved] = useState<{ name: string; count: number } | null>(null);
    const [assistantRevision, setAssistantRevision] = useState(0);
    const availableTemplates = draft.type === initial.type ? templates : DEFAULT_API_CONFIGS.filter(config => config.type === draft.type && canCopyModelTemplate(config));
    const canContinue = !editing && draft.type === 'Image';
    const title = editing ? tUi("编辑自定义模型") : draft.type === 'Image' ? tUi("添加绘图模型") : tUi("添加自定义模型");
    const geminiImage = draft.type === 'Image' && !!draft.customProtocol && JSON.stringify(draft.customProtocol.body).includes('"$imageParts"');
    useEffect(() => { dialog.current?.showModal(); }, []);
    useEffect(() => {
        if (saved) { nameInput.current?.focus(); body.current?.scrollTo(0, 0); }
    }, [draft.id, saved]);
    const input = `w-full rounded-lg border px-3 py-2 text-sm ${isDark ? 'border-zinc-700 bg-zinc-900 text-zinc-100' : 'border-zinc-300 bg-white text-zinc-900'}`;
    const update = (patch: Partial<ApiConfig>) => { setDraft((c) => ({ ...c, ...patch })); setError(''); };
    return createPortal(
        <dialog ref={dialog} aria-label={title}
            onCancel={(e) => { if (activeDropdown) { e.preventDefault(); setActiveDropdown(null); } else onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
            className={`settings-custom-model-dialog${draft.customProtocol ? ' has-custom-protocol' : ''}${isDark ? ' is-dark' : ''} backdrop:bg-black/50`}>
            <form onSubmit={(e) => {
                e.preventDefault();
                const config = { ...draft, provider: draft.provider.trim(), modelName: draft.modelName.trim(),
                    url: draft.url.trim().replace(/\/+$/, ''), key: draft.key.trim(), followGlobalBaseUrl: false,
                    durations: draft.customProtocol ? draft.durations : draft.type === 'Video' ? [...new Set(durations.split(/[,，\s]+/).filter(Boolean).map((v) => v.endsWith('s') ? v : `${v}s`))] : undefined };
                const message = validateCustomModel(config);
                if (message) { setError(message); return; }
                try { onSave(config); }
                catch (cause) { setError(cause instanceof Error ? cause.message : tUi("保存失败，请重试")); return; }
                const continueAdding = canContinue && (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') !== 'close';
                if (!continueAdding) { onClose(); return; }
                setDraft({ ...config, id: `custom-${crypto.randomUUID()}`, provider: '', modelName: '', discoveredMetadata: undefined });
                setDurations(config.durations?.join(', ') || '');
                setActiveDropdown(null);
                setError('');
                setSaved((previous) => ({ name: config.provider, count: (previous?.count || 0) + 1 }));
            }}>
                <header className="custom-model-header">
                    <div><h2>{title}</h2><p>{canContinue ? tUi("添加多个绘图模型，无需重复填写接口设置。") : tUi("保存后，即可在画布的模型列表中选择使用。")}</p></div>
                    <button type="button" aria-label={tUi("关闭")} onClick={onClose}><X size={18} /></button>
                </header>
                <div ref={body} key={draft.id} className="custom-model-body space-y-5">
                {saved && <div role="status" className="custom-model-saved"><Check size={17} /><div><strong>{tUi("已添加「{0}」", saved.name)}</strong><p>{tUi("本次已添加 {0} 个模型，可继续填写下一个。", saved.count)}</p></div></div>}
                <section className="custom-model-section space-y-4">
                <h3>{tUi("模型信息")}</h3>
                <label className="block space-y-1 text-sm"><span>{tUi("显示名称")}</span><input ref={nameInput} aria-label={tUi("显示名称")} className={input} value={draft.provider} onChange={(e) => update({ provider: e.target.value })} placeholder={tUi("例如：香蕉修图")} required /><small className="block opacity-65">{tUi("给模型起一个好记的名字，方便在画布中选择。")}</small></label>
                <label className="block space-y-1 text-sm"><span>{tUi("模型 ID")}</span><input aria-label={tUi("模型 ID")} className={input} value={draft.modelName} onChange={(e) => {
                    const modelName = e.target.value;
                    const matched = draft.autoMatchTemplate && !draft.customProtocol && matchBuiltinMediaTemplate(modelName, draft.type);
                    const source = matched ? availableTemplates.find((c) => c.id === matched) : undefined;
                    if (source) {
                        const next = copyModelTemplate(source, draft.id);
                        update({ modelName, templateId: next.templateId, durations: next.durations, resolutions: next.resolutions });
                        setDurations(next.durations?.join(', ') || '');
                    } else update({ modelName });
                }} placeholder={tUi("例如：gpt-image-1.5")} required /><small className="block opacity-65">{tUi("填写服务商提供的模型 ID，会原样用于请求；支持空格。")}</small></label>
                </section>
                <section className="custom-model-section space-y-4">
                <h3>{tUi("接口设置")}</h3>
                <div className="space-y-1 text-sm"><span>{tUi("接口模板")}</span>
                    <CustomModelSelect label={tUi("接口模板")} {...dropdown} value={draft.type === 'Chat' ? draft.nativeChat?.protocol || draft.chatProtocol || 'chat' : geminiImage ? 'gemini-image' : draft.customProtocol ? 'http' : draft.templateId || ''}
                        options={draft.type === 'Chat' ? [{ value: 'chat', label: 'Chat Completions 兼容接口' }, { value: 'responses', label: 'Responses 兼容接口' }, { value: 'gemini', label: 'Gemini 原生接口' }, { value: 'anthropic', label: 'Anthropic Messages 原生接口' }, { value: 'azure', label: 'Azure OpenAI 原生接口' }] : [
                            { value: 'http', label: '通用 HTTP（粘贴接口示例）' },
                            ...(draft.type === 'Image' ? [{ value: 'gemini-image', label: 'Gemini 原生生图（generateContent）' }] : []),
                            ...availableTemplates.map((c) => ({ value: c.id, label: `${c.provider} 兼容接口` })),
                        ]}
                        onSelect={(value) => {
                            if (draft.type === 'Chat') { update({ chatProtocol: value === 'responses' ? 'responses' : 'chat', nativeChat: ['gemini', 'anthropic', 'azure'].includes(value) ? { protocol: value as 'gemini' | 'anthropic' | 'azure', apiVersion: draft.nativeChat?.apiVersion || 'v1' } : undefined }); return; }
                            if (value === 'gemini-image') {
                                const protocol = createGeminiImageProtocol();
                                const base = connection && draft.inheritProviderConnection !== false ? connection.url : draft.url;
                                if (/\/v1(?:beta)?\/?$/.test(base)) protocol.path = '/models/{model}:generateContent';
                                if (/^https:\/\/generativelanguage\.googleapis\.com(?:\/|$)/.test(base)) { protocol.auth = 'header'; protocol.authHeader = 'x-goog-api-key'; }
                                update({ templateId: undefined, autoMatchTemplate: false, customProtocol: protocol, resolutions: [], ratios: ['1:1', '16:9', '9:16'] });
                                return;
                            }
                            if (value === 'http') {
                                update({ templateId: undefined, autoMatchTemplate: false, customProtocol: { ...createCustomMediaProtocol(), ...(draft.type === 'Video' ? { path: '/v1/videos', base64Paths: [] } : {}) }, resolutions: [], ratios: draft.type === 'Video' ? ['16:9', '9:16'] : ['1:1', '16:9', '9:16'] });
                                return;
                            }
                            const source = availableTemplates.find((c) => c.id === value);
                            if (!source) return;
                            const next = copyModelTemplate(source, draft.id);
                            next.autoMatchTemplate = false;
                            next.canvasUiTemplateId = draft.canvasUiTemplateId;
                            next.discoveredMetadata = draft.discoveredMetadata;
                            if (connection) Object.assign(next, { apiProviderId: draft.apiProviderId, inheritProviderConnection: draft.inheritProviderConnection, url: draft.url, key: draft.key, savedApiKeyId: draft.savedApiKeyId, enabled: draft.enabled, providerPausedEnabled: draft.providerPausedEnabled });
                            setDraft({ ...next, provider: draft.provider || next.provider, modelName: draft.modelName || next.modelName, key: draft.key, savedApiKeyId: draft.savedApiKeyId, url: draft.url }); setDurations(next.durations?.join(', ') || ''); setError('');
                        }} />
                </div>
                <p className="text-xs opacity-65 leading-relaxed">
                    {draft.nativeChat ? tUi("使用 {0} 原生格式，自动转换对话、图片和工具调用。", draft.nativeChat.protocol === 'gemini' ? 'Gemini generateContent' : draft.nativeChat.protocol === 'anthropic' ? 'Anthropic Messages' : 'Azure OpenAI（模型 ID 填部署名）') : geminiImage ? tUi("已映射画布提示词、全部参考图和返回图片。提交路径及认证方式以服务商文档为准，也可粘贴完整 cURL 自动填入。") : draft.customProtocol ? tUi("自定义提交路径、参数和返回格式。保存后继续在画布原有模型列表中使用。") : draft.type === 'Chat' ? tUi("使用 {0} 请求格式。每个模型可单独配置地址和 Key，选择模型时自动使用对应协议。", draft.chatProtocol === 'responses' ? 'Responses（/v1/responses）' : 'Chat Completions（/v1/chat/completions）')
                        : draft.type === 'Image' ? tUi("沿用 GPT Image 的文生图、参考图和蒙版编辑格式；尺寸按现有比例选项转换。")
                        : tUi("沿用 Sora 网关的提交、参考图和任务轮询格式。服务商需兼容 /v2/videos/generations。")}
                </p>
                {draft.discoveredMetadata && <details className="rounded-xl border border-zinc-500/30 p-3 text-xs"><summary className="cursor-pointer">{tUi("模型目录提供的接口信息 · ")}{draft.discoveredMetadata.parameters.length}{tUi(" 个参数")}</summary>
                    <p className="mt-2 break-words">{draft.discoveredMetadata.endpoints.join('、') || tUi("未提供接口路径")}</p>
                    <p className="mt-2 break-words">{draft.discoveredMetadata.parameters.join('、') || tUi("未提供字段说明")}</p>
                    {draft.discoveredMetadata.note && <p className="mt-2">{draft.discoveredMetadata.note}</p>}
                    {draft.discoveredMetadata.schema && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap">{JSON.stringify(draft.discoveredMetadata.schema, null, 2)}</pre>}
                </details>}
                {draft.type === 'Chat' && <details className="rounded-xl border border-zinc-500/30 p-3 text-sm"><summary className="cursor-pointer">{tUi("Harness 模型能力")}</summary><p className="my-2 text-xs opacity-65">{tUi("按当前渠道的文档填写。留空沿用默认值；不会自动发起付费探测。")}</p>
                    {(['contextWindow', 'maxOutputTokens'] as const).map(field => <label key={field} className="block my-2"><span>{field === 'contextWindow' ? tUi("上下文窗口（token）") : tUi("单次最大输出（token）")}</span><input className={input} type="number" min={1024} max={10000000} step={1} value={draft.chatCapabilities?.[field] ?? ''} placeholder={tUi("自动")} onChange={event => { const capabilities = { ...draft.chatCapabilities }; if (event.target.value) capabilities[field] = Number(event.target.value); else delete capabilities[field]; update({ chatCapabilities: capabilities }); }} /></label>)}
                    {(['tools', 'images', 'videos'] as const).map(field => <div key={field} className="my-2"><span>{tUi(field === 'tools' ? '工具调用' : field === 'images' ? '图片输入' : '视频输入')}</span>
                        <CustomModelSelect label={tUi(field === 'tools' ? '工具调用' : field === 'images' ? '图片输入' : '视频输入')} {...dropdown} value={draft.chatCapabilities?.[field] === undefined ? 'auto' : String(draft.chatCapabilities[field])}
                            options={[{ value: 'auto', label: '自动（沿用当前支持）' }, { value: 'true', label: '支持' }, { value: 'false', label: '不支持' }]}
                            onSelect={value => { const capabilities = { ...draft.chatCapabilities }; if (value === 'auto') delete capabilities[field]; else capabilities[field] = value === 'true'; update({ chatCapabilities: capabilities }); }} />
                    </div>)}
                </details>}
                {draft.nativeChat?.protocol === 'azure' && <label className="block space-y-1 text-sm"><span>{tUi("Azure API 版本")}</span><input className={input} value={draft.nativeChat.apiVersion || 'v1'} onChange={(e) => update({ nativeChat: { protocol: 'azure', apiVersion: e.target.value } })} /><small>{tUi("v1 使用新版接口；日期版本使用部署接口。")}</small></label>}
                {connection && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.inheritProviderConnection !== false} onChange={(e) => update({ inheritProviderConnection: e.target.checked, ...(e.target.checked ? { url: connection.url, key: connection.key, savedApiKeyId: connection.savedApiKeyId, followGlobalBaseUrl: false } : {}) })} />{tUi("使用「")}{connection.name}{tUi("」的地址和密钥")}</label>}
                {(!connection || draft.inheritProviderConnection === false) && <>
                <label className="block space-y-1 text-sm"><span>{tUi("接口地址（Base URL）")}</span><input className={input} type="url" value={draft.url} onChange={(e) => update({ url: e.target.value })} placeholder="https://api.example.com" required /></label>
                <label className="block space-y-1 text-sm"><span>{tUi("API Key（本机免认证服务可留空）")}</span><input className={input} type="password" autoComplete="off" value={draft.key} onChange={(e) => update({ key: e.target.value, savedApiKeyId: undefined })} placeholder={tUi("粘贴服务商提供的密钥")} /></label>
                {draft.savedApiKeyId && <p className="text-xs opacity-65">{tUi("当前使用已保存的 Key；可在模型卡片的 Key 下拉中切换。")}</p>}
                </>}
                <ModelProtocolQuickSetup config={{ ...draft, url: connection && draft.inheritProviderConnection !== false ? connection.url : draft.url }}
                    providerUrl={connection?.url} inputClass={input}
                    onApply={config => { setDraft(config); setDurations(config.durations?.join(', ') || ''); setAssistantRevision(value => value + 1); setActiveDropdown(null); setError(''); }} />
                {draft.type === 'Image' && !draft.customProtocol && <div className="space-y-1 text-sm"><span>{tUi("返回方式")}</span>
                    <CustomModelSelect label={tUi("返回方式")} {...dropdown} value={draft.requestMode || 'sync'} onSelect={(value) => update({ requestMode: value as 'sync' | 'async' })}
                        options={[{ value: 'sync', label: '同步返回图片' }, { value: 'async', label: '异步任务（需服务商支持画布现有轮询协议）' }]} />
                </div>}
                {draft.type === 'Video' && !draft.customProtocol && <>
                    <label className="block space-y-1 text-sm"><span>{tUi("可选时长（秒，用逗号分隔）")}</span><input className={input} value={durations} onChange={(e) => setDurations(e.target.value)} placeholder="5s, 10s" required /></label>
                    <fieldset className="space-y-2 text-sm"><legend>{tUi("可选分辨率")}</legend>
                        {(draft.templateId === 'sora-2-pro' ? ['720P', '1080P'] : ['720P']).map((value) => <label key={value} className="mr-4 inline-flex items-center gap-2">
                            <input type="checkbox" checked={draft.resolutions?.includes(value) || false} onChange={(e) => update({ resolutions: e.target.checked ? [...(draft.resolutions || []), value] : draft.resolutions?.filter((r) => r !== value) })} />{value}
                        </label>)}
                        <p className="text-xs opacity-65">{tUi("分辨率沿用模板能力；Pro 的 1080P 使用高清参数。")}</p>
                    </fieldset>
                </>}
                </section>
                {draft.customProtocol && <section className="custom-model-section space-y-4"><h3>{tUi("接口参数")}</h3><CustomMediaFields key={assistantRevision} config={draft} inputClass={input} dropdown={dropdown} update={update} /></section>}
                {draft.type !== 'Chat' && <details open={draft.type === 'Image' && !draft.customProtocol} className="custom-model-section"><summary className="cursor-pointer text-sm">{tUi("画布显示选项（可选）")}</summary><div className="mt-3"><CanvasModelMappingFields config={draft} dropdown={dropdown} update={update} /></div></details>}
                </div>
                <footer className="custom-model-footer">
                {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
                {canContinue && <p className="custom-model-hint">{tUi("继续添加会保留接口设置，只清空名称和模型 ID。")}</p>}
                <div className="custom-model-actions">
                    <button type="button" className="custom-model-secondary" onClick={onClose}>{saved ? tUi("完成添加") : tUi("取消")}</button>
                    <div>
                        {canContinue && <button type="submit" value="continue" className="custom-model-primary">{tUi("保存并继续添加")}</button>}
                        <button type="submit" value="close" className={canContinue ? 'custom-model-secondary' : 'custom-model-primary'}>{canContinue ? tUi("保存并关闭") : tUi("保存模型")}</button>
                    </div>
                </div>
                </footer>
            </form>
        </dialog>, document.body,
    );
}
