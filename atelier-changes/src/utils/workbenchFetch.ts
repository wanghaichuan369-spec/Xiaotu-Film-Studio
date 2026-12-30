/** Use the desktop's authenticated local relay for user-selected model endpoints. */
const grants = new Map<string, Promise<string>>();
function grant(origin: string): Promise<string> {
    const existing = grants.get(origin);
    if (existing) return existing;
    const approval = (async () => {
        if (!window.confirm('允许本次打开的 Atelier 连接以下模型服务？\n\n' + origin +
            '\n\n只有提交任务时才会发送输入内容和配置的凭据。服务商可能按调用收费。')) {
            throw new DOMException('已取消连接模型服务。', 'AbortError');
        }
        const response = await fetch('/workbench/model/allow', {
            method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({origin}),
        });
        const result = await response.json();
        if (!response.ok || !result.token) throw Error(result.error || '接口地址不可用。');
        return result.token as string;
    })();
    grants.set(origin,approval);
    approval.catch(() => { if (grants.get(origin) === approval) grants.delete(origin); });
    return approval;
}

export function checkWorkbenchEndpoint(value:string): URL {
    const u=new URL(value);
    const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
    if (u.username || u.password || u.hash || (u.protocol!=='https:' && !(u.protocol==='http:' && local))) {
        throw Error('请填写 HTTPS 地址，或使用本机 localhost / 127.0.0.1 服务。');
    }
    return u;
}

export async function workbenchFetch(url:string, options:RequestInit={}): Promise<Response> {
    const target=new URL(url,location.href);
    if (target.origin===location.origin || target.protocol==='data:' || target.protocol==='blob:') {
        return fetch(url,options);
    }
    checkWorkbenchEndpoint(target.href);
    options.signal?.throwIfAborted();
    const token=await grant(target.origin);
    options.signal?.throwIfAborted();
    const req=new Request(target.href, options);
    const payload=options.body==null ? null : await req.blob();
    const meta=JSON.stringify({url:target.href,method:req.method,headers:Object.fromEntries(req.headers.entries())});
    const headers={'X-Workbench-Grant':token,'Content-Type':'application/octet-stream',
        'X-Workbench-Request':encodeURIComponent(meta)};
    const response=await fetch('/workbench/model/send',{method:'POST',headers,body:payload,signal:options.signal});
    if(response.status===403 && response.headers.get('X-Workbench-Error'))grants.delete(target.origin);
    return response;
}
