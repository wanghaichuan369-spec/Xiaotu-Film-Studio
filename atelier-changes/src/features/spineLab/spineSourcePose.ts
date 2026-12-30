import type { SpineKey } from './spineLab';
export function spineSourceDragKey(key: SpineKey, matrix: { a: number; b: number; c: number; d: number }, dx: number, dy: number): SpineKey {
    const det = matrix.a * matrix.d - matrix.b * matrix.c;
    if (Math.abs(det) < 1e-8) return key;
    return { ...key, x: key.x + (dx * matrix.d - dy * matrix.b) / det, y: key.y + (dy * matrix.a - dx * matrix.c) / det };
}
