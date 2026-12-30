// Local workspaces only. Safe to inject as one WKUserScript or executeJavaScript call.
(() => {
  'use strict';
  if (window !== window.top || location.protocol !== 'http:' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) return;

  function install() {
    const body = document.body;
    if (!body || document.querySelector('[data-workbench-ambient], #nodeTools, #stage #world, #root')) return;
    // Identify the app shell, never project data, user-facing text or URL parameters.
    const pages = [
      ['Sound',   ['.workspace .top', '#connection', '#waveCanvas']],
      ['Study',   ['.appframe #rail', '#navigation', 'main#main']],
      ['Board',   ['header.appbar', '#shell', '#webFile']],
      ['Film',    ['#shelf #grid', '#bench', '#screen']],
      ['Library', ['.desk #tabs', '#files', '#allow']],
    ];
    const name = pages.find(([, selectors]) => selectors.every(s => body.querySelector(s)))?.[0];
    if (!name) return;

    const layer = document.createElement('div');
    layer.setAttribute('aria-hidden', 'true');
    layer.setAttribute('inert', '');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', {alpha: true});
    if (!ctx) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const contrast = matchMedia('(forced-colors: active)');
    const isolation = body.style.isolation;
    const radius = 166;
    const diameter = 2 * radius;
    canvas.dataset.workbenchAmbient = name;
    canvas.dataset.state = 'off';
    canvas.width = canvas.height = Math.round(diameter * Math.min(1.5, window.devicePixelRatio || 1));
    const ratio = canvas.width / diameter;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    Object.assign(canvas.style, {
      display: 'none', position: 'absolute', left: '0', top: '0', pointerEvents: 'none',
      width: diameter + 'px', height: diameter + 'px', background: 'transparent'
    });
    // Negative layer below all application content and controls. No filters on media.
    Object.assign(layer.style, {
      display: 'none', position: 'fixed', inset: '0', zIndex: '-1', overflow: 'hidden',
      pointerEvents: 'none', userSelect: 'none', contain: 'strict',
      background: 'radial-gradient(ellipse 50% 72% at 105% 8%,#21578f55,transparent 95%),' +
        'radial-gradient(ellipse 44% 56% at -6% 92%,#176ba64b,transparent 96%),' +
        'linear-gradient(125deg,#070f1fdb,#0b1429ad 52%,#090e1fd9)'
    });

    // Two static sprays, in vector form so there is no full-screen canvas to refresh.
    const ns = 'http://www.w3.org/2000/svg';
    const threads = document.createElementNS(ns, 'svg');
    threads.setAttribute('viewBox', '0 0 1400 840');
    threads.setAttribute('preserveAspectRatio', 'none');
    threads.setAttribute('focusable', 'false');
    Object.assign(threads.style, {
      position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none'
    });
    for (let i = 0; i < 14; i++) {
      const p = document.createElementNS(ns, 'path');
      const bend = 38 * Math.sin(i * .23);
      p.setAttribute('d',
        'M -40 ' + (490 + i*9) + ' C 195 ' + (722 - bend) + ' 310 ' + (620 + i*12) + ' 810 870' +
        ' M 1440 ' + (346 - i*10) + ' C 1225 63 1130 ' + (226 - i*11) + ' ' + (745 + i*12) + ' -16');
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', i % 3 ? '#598de0' : '#77d6ff');
      p.setAttribute('stroke-width', '.75');
      p.setAttribute('stroke-opacity', i % 4 === 1 ? '.16' : '.075');
      threads.append(p);
    }
    layer.append(threads, canvas);
    body.append(layer);

    // Fixed, locally generated constellation. Reuse objects and gradients across frames.
    const points = Array.from({length: 38}, (_, i) => {
      const r = 13 + 122 * Math.pow(i/38, .72), angle = i * 2.39996;
      return {x:0, y:0, u:Math.cos(angle)*r, v:Math.sin(angle)*r*.89, angle,
              size:i%8 === 0 ? 1.6 : .65 + (i%5)*.12, power:1 - r/208};
    });
    const glow = ctx.createRadialGradient(radius, radius, 0, radius, radius, radius);
    glow.addColorStop(0, 'rgba(77,153,255,.22)');
    glow.addColorStop(.47, 'rgba(50,126,240,.11)');
    glow.addColorStop(1, 'rgba(31,98,224,0)');

    let enabled = false, away = true, frame = 0, last = 0, moved = 0, alpha = 0;
    let targetX = 0, targetY = 0, cx = 0, cy = 0;
    function sleep(state) {
      if (frame) cancelAnimationFrame(frame);
      frame = last = alpha = 0;
      away = true;
      ctx.clearRect(0, 0, diameter, diameter);
      canvas.style.display = 'none';
      canvas.dataset.state = state;
    }
    const initial=layer.style.background;
    function sync() {
      const prefs=window.__studioAppearance||{};
      const color=/^#[0-9a-f]{6}$/i.test(prefs.accent)?prefs.accent:null;
      const bg=/^#[0-9a-f]{6}$/i.test(prefs.background)?prefs.background:'#060910';
      layer.style.background=color?'radial-gradient(ellipse 50% 72% at 105% 8%,'+color+'42, transparent),radial-gradient(ellipse 46% 62% at 0% 100%,'+color+'22, transparent),linear-gradient(#060a12bc,#060a12c9),'+bg+'a8':initial;
      if(color)for (const path of threads.children)path.setAttribute('stroke',color);
      enabled = document.body === body && body.isConnected && !document.hidden &&
        !document.fullscreenElement && !contrast.matches &&
        body.dataset.view !== 'stage';
      if (!enabled) {
        sleep('off');
        layer.style.display = 'none';
        body.style.isolation = isolation;
      } else {
        body.style.isolation = 'isolate';
        layer.style.display = 'block';
        if (prefs.motion==='off'||(reduced.matches&&prefs.motion!=='on')){
          enabled=false;sleep('off');
        } else if (!frame) sleep('idle');
      }
    }
    function paint(now) {
      frame = 0;
      if (!enabled || !document.body || body.dataset.view === 'stage' || document.hidden) {
        sync();
        return;
      }
      if (last && now - last < 24) {
        frame = requestAnimationFrame(paint);
        return;
      }
      const dt = last ? Math.min(90, now - last) : 32;
      last = now;
      const age = now - moved;
      if (away || age > 430) alpha = Math.max(0, alpha - dt/(away ? 300 : 710));
      else alpha = Math.min(1, alpha + dt/145);
      if (alpha === 0 || age > 1400) { sleep('idle'); return; }

      const ease = 1 - Math.exp(-dt/70);
      cx += (targetX-cx)*ease;
      cy += (targetY-cy)*ease;
      canvas.style.transform = 'translate3d(' + Math.round(cx-radius) + 'px,' + Math.round(cy-radius) + 'px,0)';
      ctx.clearRect(0, 0, diameter, diameter);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, diameter, diameter);
      const time = now * .00125;
      ctx.strokeStyle = window.__studioAppearance?.accent || '#84caff';
      ctx.lineWidth = .8;
      for (let i = 0; i < points.length; i++) {
        const a = points[i];
        a.x = radius + a.u + Math.sin(time+a.angle)*8;
        a.y = radius + a.v + Math.cos(time*.78+a.angle*.7)*10;
        for (let j = 0; j < i; j++) {
          const b = points[j], dx = a.x-b.x, dy = a.y-b.y;
          const d = (dx*dx + dy*dy) / 4225;
          if (d >= 1) continue;
          ctx.globalAlpha = alpha * (1-d) * a.power * .62;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
        ctx.globalAlpha = alpha * a.power * (.92 + .08*Math.sin(time*2+a.angle));
        ctx.fillStyle = i % 3 ? '#96d6ff' : '#f1faff';
        ctx.beginPath();
        ctx.arc(a.x, a.y, a.size, 0, 2*Math.PI);
        ctx.fill();
        if (i%4 === 0) {
          ctx.globalAlpha *= .16;
          ctx.beginPath();
          ctx.arc(a.x, a.y, a.size*3, 0, 2*Math.PI);
          ctx.fill();
        }
      }
      frame = requestAnimationFrame(paint);
    }

    function leave() { away = true; }
    function move(e) {
      if (!enabled || !document.body || body.dataset.view === 'stage') return;
      if (e.pointerType === 'touch' || e.buttons ||
          e.target?.closest?.('input,textarea,select,[contenteditable],dialog,video,canvas,iframe')) {
        leave();
        return;
      }
      if (!away && e.clientX === targetX && e.clientY === targetY) return;
      targetX = e.clientX;
      targetY = e.clientY;
      moved = performance.now();
      away = false;
      if (!frame) {
        cx = targetX;
        cy = targetY;
        canvas.style.display = 'block';
        canvas.dataset.state = 'moving';
        frame = requestAnimationFrame(paint);
      }
    }
    const passive = {capture:true, passive:true};
    document.addEventListener('pointermove', move, passive);
    document.addEventListener('pointerout', e => { if (!e.relatedTarget) leave(); }, passive);
    document.addEventListener('pointerleave', e => {
      if (e.target === document || e.target === document.documentElement) leave();
    }, passive);
    for (const event of ['pointerdown', 'pointercancel', 'dragstart']) document.addEventListener(event, leave, passive);
    window.addEventListener('blur', leave);
    document.addEventListener('visibilitychange', sync);
    document.addEventListener('fullscreenchange', sync);
    window.addEventListener('pagehide', () => {
      enabled = false;
      sleep('off');
      layer.style.display = 'none';
      body.style.isolation = isolation;
    });
    window.addEventListener('studio-appearance',sync);
    window.addEventListener('pageshow', sync);
    reduced.addEventListener('change', sync);
    contrast.addEventListener('change', sync);
    new MutationObserver(sync).observe(body, {attributes:true, attributeFilter:['data-view']});
    sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, {once:true});
  else install();
})();
