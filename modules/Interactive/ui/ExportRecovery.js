// Retain only the most recent local export for a bounded, native-initiated
// recovery. No file paths or native callable methods are exposed to scripts.
(() => {
  'use strict';
  // Local file contexts on older WebKit can expose random bytes without
  // the UUID convenience API. Keep the same v4 layout in that case.
  if (globalThis.crypto?.getRandomValues && !globalThis.crypto.randomUUID) {
    Object.defineProperty(globalThis.crypto, 'randomUUID', {value:()=>{
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6]&15)|64;
      bytes[8] = (bytes[8]&63)|128;
      const hex = Array.from(bytes, b=>b.toString(16).padStart(2,'0')).join('');
      return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
    }});
  }
  let pending;
  const create = URL.createObjectURL.bind(URL);
  URL.createObjectURL = file => {
    const url = create(file);
    if (file instanceof Blob && /^(text\/html|application\/json)(;|$)/i.test(file.type)) {
      pending = {url, file, name: ''};
    }
    return url;
  };
  document.addEventListener('click', event => {
    const a = event.target?.closest?.('a[download]');
    if (pending && a?.href === pending.url) pending.name = a.download;
  }, true);
  Object.defineProperty(globalThis, 'yingzhiPendingExport', {value:async (task, id, offset) => {
    const item = pending;
    if (!item || !item.name || (id && item.url !== id)) return null;
    if (task !== 'info' && id !== item.url) return null;
    if (task === 'clear') {pending = null; return true}
    if (task === 'info') return {
      url:item.url, name:item.name, size:item.file.size, type:item.file.type.split(';')[0]
    };
    const size = 512 * 1024;
    if (task !== 'chunk' || !Number.isSafeInteger(offset) || offset < 0 ||
        offset % size !== 0 || offset >= item.file.size) return null;
    const bytes = item.file.slice(offset, offset + size);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        // A second export might supersede this one while the slice is read.
        if (pending !== item) return resolve(null);
        resolve(reader.result.slice(reader.result.indexOf(',') + 1));
      };
      reader.onerror = () => reject(reader.error);
      reader.onabort = () => resolve(null);
      reader.readAsDataURL(bytes);
    });
  }});
})();
