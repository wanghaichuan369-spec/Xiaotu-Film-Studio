import type { ApiConfig } from '../config/api.types';
import type { ExtraKind, ExtraScene } from './workbenchExtraProtocol';

export const isWorkbenchExtra = (id?: string) => Boolean(id?.startsWith('custom-workbench-'));

type Picker = { kind: ExtraKind; scene: ExtraScene; select: (config: ApiConfig) => void };
let pending: Picker | undefined;

export function openWorkbenchExtra(kind: ExtraKind, scene: ExtraScene, select: Picker['select']) {
    pending = {kind,scene,select};
    window.dispatchEvent(new CustomEvent('workbench-models',{detail:kind}));
}

export function takeWorkbenchPicker(kind: ExtraKind): Picker | undefined {
    const value=pending;
    pending=undefined;
    return value?.kind === kind ? value : undefined;
}
