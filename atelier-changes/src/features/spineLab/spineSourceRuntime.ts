// Preserve the independent layer editor. The licensed Spine runtime is not shipped.
export function readSpineSourceData(..._args: unknown[]): never { throw Error('此版可编辑分层图片，Spine 原生骨骼预览需要另行许可。'); }
export async function importSpineSource(...args:unknown[]):Promise<never>{return readSpineSourceData(...args);}
export async function createSpineSourceRenderer(...args:unknown[]):Promise<never>{return readSpineSourceData(...args);}
export async function renderSpineSourcePose(...args:unknown[]):Promise<never>{return readSpineSourceData(...args);}
