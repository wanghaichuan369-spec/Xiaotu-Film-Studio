import type { ApiConfig } from '../config/api.types';
import { readCustomMediaPath } from '../config/customMediaProtocol';
import { workbenchFetch } from './workbenchFetch';
import { workbenchMediaKind } from './workbenchFs';

export type ExtraKind = 'Speech' | 'Music' | '3D';
export type ExtraScene = 'speech' | 'sfx' | 'music' | '3d';
export interface ExtraProtocol {
    scene: ExtraScene;
    auth: 'bearer' | 'x-api-key' | 'api-key' | 'none';
    body: string;
    result: string;
    format: 'mp3' | 'wav' | 'ogg' | 'flac' | 'm4a' | 'glb';
    voice?: string;
    pollUrl?: string;
    taskId?: string;
    state?: string;
}

export interface ExtraInputs {
    prompt: string;
    images?: string[];
    audio?: string;
    speed?: number;
    duration?: number;
    voice?: string;
    lyrics?: string;
    instrumental?: boolean;
    material?: string;
    faces?: number;
}

export const extraTitles = { speech: '配音', sfx: '音效', music: '音乐', '3d': '3D' };
export const sceneKind: Record<ExtraScene, ExtraKind> = { speech:'Speech', sfx:'Speech', music:'Music', '3d':'3D' };

export function defaultExtraProtocol(scene: ExtraScene): ExtraProtocol {
    const body = scene === 'speech' ? { model:'$model',input:'$prompt',voice:'$voice',speed:'$speed',response_format:'$format' }
        : scene === '3d' ? { model:'$model',prompt:'$prompt',image:'$image' }
        : { model:'$model',prompt:'$prompt',duration:'$duration' };
    return {
        scene, body:JSON.stringify(body,null,2), auth:'bearer', format:scene==='3d'?'glb':'mp3',
        voice:scene==='speech'?'alloy':'',
        result:scene==='3d'?'model_url, data.model_url, data.0.url, glb_url, url, output.url, result.glb_url'
            :'audio_url, data.audio_url, data.0.url, url, output.url, data.0.b64_json, audio, data.audio, b64_json',
        taskId:'id, task_id, data.id, data.task_id',state:'status, data.status',
    };
}

function address(value: string, base?: string): URL {
    const u = new URL(value, base);
    const loopback = ['localhost','127.0.0.1','[::1]'].includes(u.hostname);
    if (u.username || u.password || u.hash || (u.protocol !== 'https:' && !(loopback && u.protocol === 'http:'))) {
        throw new Error('请使用 HTTPS 接口，或本机 localhost / 127.0.0.1 服务。');
    }
    return u;
}

function pollEndpoint(base: string, path: string, id: string) {
    if (!path.includes('{id}')) throw new Error('任务查询地址须包含 {id}。');
    const url = address(path.replaceAll('{id}',encodeURIComponent(id)),base);
    if (url.origin !== new URL(base).origin) throw new Error('任务查询须与提交接口同源。');
    return url.href;
}

const formats = {mp3:'audio/mpeg',wav:'audio/wav',flac:'audio/flac',ogg:'audio/ogg',m4a:'audio/mp4',glb:'model/gltf-binary'};
const bindings = new Set(['$model','$prompt','$voice','$speed','$format','$lyrics','$instrumental','$duration','$image','$images','$audio','$material','$faces']);
function expand(input: unknown, values: Record<string,unknown>, depth = 0): unknown {
    if (depth > 16) throw new Error('请求体嵌套过深。');
    if (typeof input === 'string' && input.startsWith('$')) {
        if (!bindings.has(input)) throw new Error('未知参数 '+input);
        return values[input];
    }
    if (Array.isArray(input)) return input.map(v=>expand(v,values,depth+1)).filter(v=>v!==undefined);
    if (input && typeof input === 'object') {
        const out: Record<string,unknown> = Object.create(null);
        for (const [name,value] of Object.entries(input)) {
            if (['__proto__','prototype','constructor'].includes(name)) throw new Error('请求体含无效字段。');
            const resolved=expand(value,values,depth+1);
            if (resolved!==undefined) out[name]=resolved;
        }
        return out;
    }
    return input;
}

export function checkExtraModel(config: ApiConfig): ExtraProtocol {
    if (!config.provider.trim() || !config.modelName.trim()) throw new Error('请填写显示名称和模型 ID。');
    const protocol=config.workbenchExtra;
    if (!protocol || sceneKind[protocol.scene]!==config.type) throw new Error('模型类型与节点不符。');
    const url=address(config.url);
    if (url.search) throw new Error('提交地址请填写完整路径，密钥请单独填写。');
    if (!['bearer','x-api-key','api-key','none'].includes(protocol.auth)) throw new Error('请选择认证方式。');
    if (protocol.auth!=='none' && !config.key.trim()) throw new Error('请填写该模型的密钥，或选择无需认证。');
    if (/[\r\n\0]/.test(config.key)) throw new Error('密钥不能包含换行。');
    if (!Object.hasOwn(formats,protocol.format) || (config.type==='3D')!==(protocol.format==='glb')) throw new Error('请检查输出格式。');
    let body: unknown;
    try { body=JSON.parse(protocol.body); } catch { throw new Error('请求体必须是合法 JSON。'); }
    if (!body || typeof body!=='object' || Array.isArray(body)) throw new Error('请求体必须是 JSON 对象。');
    expand(body,{});
    if (protocol.pollUrl) {
        pollEndpoint(url.href,protocol.pollUrl,'example');
        if (!protocol.taskId?.trim()) throw new Error('请填写任务 ID 字段。');
    }
    return protocol;
}

function readField(value: unknown, paths='') {
    for (const path of paths.split(/[,，]/)) {
        for (const candidate of readCustomMediaPath(value,path.trim())) {
            if (typeof candidate==='string' && candidate.trim()) return candidate.trim();
            if (typeof candidate==='number') return String(candidate);
        }
    }
    return '';
}

async function inputRef(value: string | undefined, kind: 'image' | 'audio', signal: AbortSignal) {
    if (!value) return undefined;
    if (value.startsWith('data:'+kind+'/')) return value;
    if (value.startsWith('https://')) return address(value).href;
    if (!value.startsWith('blob:') && workbenchMediaKind(value)!==kind) throw new Error('请重新连接可读取的参考素材。');
    const response=await fetch(value,{ signal });
    const content=await response.blob();
    if (!response.ok || !content.type.startsWith(kind+'/')) throw new Error('参考素材无法读取或类型不符。');
    return new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result));
        reader.onerror=()=>reject(new Error('读取参考素材失败。'));
        reader.readAsDataURL(content);
    });
}

async function verifiedMedia(blob: Blob, protocol: ExtraProtocol) {
    const head=new Uint8Array(await blob.slice(0,48).arrayBuffer());
    const marker=String.fromCharCode(...head);
    if (!blob.size) throw new Error('服务返回了空文件。');
    if (protocol.scene==='3d') {
        if (!marker.startsWith('glTF') || head.length<12 || new DataView(head.buffer).getUint32(8,true)!==blob.size) {
            throw new Error('未收到有效的二进制 GLB 模型。');
        }
        return blob.slice(0,blob.size,formats.glb);
    }
    let mime=blob.type.split(';')[0].toLowerCase();
    if (/^(?:RIFF|RF64)/.test(marker) && marker.slice(8,12)==='WAVE') mime=formats.wav;
    else if (marker.startsWith('OggS')) mime=formats.ogg;
    else if (marker.startsWith('fLaC')) mime=formats.flac;
    else if (marker.slice(4,8)==='ftyp') mime=formats.m4a;
    else if (marker.startsWith('ID3') || head[0]===255 && (head[1]&224)===224) mime=formats.mp3;
    else if (!mime.startsWith('audio/') || /^\s*[<\[{]/.test(marker)) throw new Error('未收到可播放的音频，请检查接口及结果字段。');
    return blob.slice(0,blob.size,mime);
}

function sleep(ms: number, signal: AbortSignal) {
    return new Promise<void>((resolve,reject)=>{
        const onAbort=()=>{clearTimeout(timer);reject(signal.reason);};
        const timer=setTimeout(()=>{signal.removeEventListener('abort',onAbort);resolve();},ms);
        signal.addEventListener('abort',onAbort,{once:true});
    });
}

export async function requestExtraMedia(config: ApiConfig, input: ExtraInputs, progress?: (id: string)=>void, guard?: ()=>boolean): Promise<Blob> {
    const spec=checkExtraModel(config);
    if (config.enabled===false) throw new Error('该模型已停用，请在模型设置中启用。');
    const controller=new AbortController();
    const signal=controller.signal;
    const timeout=setTimeout(()=>controller.abort(),15*60*1000);
    const active=()=>{signal.throwIfAborted();if (guard && !guard()) throw new Error('画布或节点已切换。');};
    const headers: Record<string,string>={};
    if (spec.auth==='bearer') headers.Authorization='Bearer '+config.key.trim();
    else if (spec.auth!=='none') headers[spec.auth]=config.key.trim();
    try {
        const template=JSON.parse(spec.body);
        const needsImages=/"\$images?"/.test(spec.body);
        const images=needsImages?await Promise.all((input.images||[]).map(v=>inputRef(v,'image',signal))):[];
        const audio=spec.body.includes('"$audio"')?await inputRef(input.audio,'audio',signal):undefined;
        const body=expand(template,{
            $model:config.modelName.trim(), $prompt:input.prompt||undefined, $format:spec.format,
            $voice:input.voice||spec.voice||undefined, $speed:input.speed??1, $lyrics:input.lyrics||undefined,
            $instrumental:input.instrumental, $duration:input.duration, $material:input.material, $faces:input.faces,
            $image:images[0], $images:images.length?images:undefined, $audio:audio,
        });
        active();
        const endpoint=address(config.url);
        let response=await workbenchFetch(endpoint.href,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body),signal});
        let task='';
        for (;;) {
            active();
            if (!response.ok) throw new Error('模型服务返回 HTTP '+response.status+'，请核对地址、认证和请求格式。');
            const type=response.headers.get('content-type')||'';
            if (/^(?:audio\/|model\/|application\/(?:octet-stream|binary))/i.test(type)) return await verifiedMedia(await response.blob(),spec);
            const data=await response.json().catch(()=>{throw new Error('模型响应没有可用的 JSON、音频或 GLB 数据。');});
            const state=readField(data,spec.state).toLowerCase();
            if (data?.error || /^(error|failed|failure|cancelled|canceled|rejected|expired)$/.test(state)) {
                throw new Error('服务商返回任务失败，请在服务商端核对请求参数。');
            }
            const result=readField(data,spec.result);
            if (result) {
                if (/^(?:https?:\/\/|\/|\.\/)/i.test(result)) {
                    const file=address(result,endpoint.href);
                    const download=await workbenchFetch(file.href,{method:'GET',headers:file.origin===endpoint.origin?headers:{},signal});
                    if (!download.ok) throw new Error('取回生成结果失败，HTTP '+download.status);
                    return await verifiedMedia(await download.blob(),spec);
                }
                const encoded=result.replace(/^data:[^,]*;base64,/i,'').replace(/\s/g,'');
                let raw;
                try { raw=atob(encoded); } catch { throw new Error('结果字段不是文件 URL 或有效 Base64。'); }
                const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
                return await verifiedMedia(new Blob([bytes],{type:formats[spec.format]}),spec);
            }
            if (!spec.pollUrl || /^(succeeded|success|completed|done)$/.test(state)) throw new Error('没有找到生成文件，请核对结果字段路径。');
            if (!task) {
                task=readField(data,spec.taskId);
                if (!task) throw new Error('没有找到异步任务 ID。');
                progress?.(task);
            }
            await sleep(2200,signal);
            active();
            response=await workbenchFetch(pollEndpoint(endpoint.href,spec.pollUrl,task),{method:'GET',headers,signal});
        }
    } catch (error) {
        if (signal.aborted) throw new Error('模型请求超时，请先检查服务商任务记录。');
        throw error;
    } finally {
        clearTimeout(timeout);
    }
}

export async function persistExtraMedia(id:string, blob:Blob): Promise<string> {
    const {localCacheManager}=await import('../hooks/useCacheDirectory');
    if (!await localCacheManager.saveAsset(id,blob,blob.type,undefined,'local')) throw new Error('结果写入本地项目失败，请检查剩余空间。');
    await localCacheManager.flushManifest({force:true});
    const result=await localCacheManager.getConvertFileSrcForAsset(id);
    if (!result) throw new Error('无法重新读取已写入的模型结果。');
    return result;
}
