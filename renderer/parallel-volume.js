/* ============================================================================
   parallel · VOLUME CONTROL
   16:9 纯黑舞台 · 极简黑白反相音量条
   白色填充推进到 parallel 文字下方时，文字由 mix-blend-mode: difference 逐像素反相
   ============================================================================ */
(function () {
  'use strict';
  if (window.ParallelVolume) return;

  const pad3 = (v) => String(Math.max(0, Math.min(100, Math.round(v)))).padStart(3, '0');

  function mount(opts) {
    opts = opts || {};
    if (document.getElementById('parallel-volume')) return window.__parallelVolume;
    const audioEl = document.getElementById('audio');
    const host = opts.host || document.querySelector('#player .p-right');
    const before = opts.before || null;

    /* 底栏音量条：原地直接点击 / 拖动调节，双击进入全屏舞台 */
    const trigger = document.createElement('div');
    trigger.id = 'pv-trigger';
    trigger.tabIndex = 0;
    trigger.setAttribute('role', 'slider');
    trigger.setAttribute('aria-label', '音量，拖动或点击调节，点击 parallel 打开播放列表，点击数字打开菜单，双击展开');
    trigger.setAttribute('aria-valuemin', '0');
    trigger.setAttribute('aria-valuemax', '100');
    trigger.setAttribute('aria-valuenow', '80');
    trigger.innerHTML = '<span class="pv-t-fill"></span>' +
      '<span class="pv-t-word">parallel</span><span class="pv-t-num">80</span>' +
      '<span class="pv-t-lit" aria-hidden="true"><span class="pv-t-word">parallel</span><span class="pv-t-num">80</span></span>';
    if (host) host.insertBefore(trigger, before || null);
    const trigFill = trigger.querySelector('.pv-t-fill');
    const trigNum = trigger.querySelector('.pv-t-num');
    const trigNumLit = trigger.querySelector('.pv-t-lit .pv-t-num');

    /* 16:9 舞台组件 */
    const overlay = document.createElement('div');
    overlay.id = 'parallel-volume';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML =
      '<div class="pv-stage">' +
        '<div class="pv-bar" tabindex="0" role="slider" aria-label="音量" aria-valuemin="0" aria-valuemax="100" aria-valuenow="80">' +
          '<div class="pv-fill"></div>' +
          '<span class="pv-word">parallel</span>' +
          '<span class="pv-readout">080</span>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    const stage = overlay.querySelector('.pv-stage');
    const bar = overlay.querySelector('.pv-bar');
    const fill = overlay.querySelector('.pv-fill');
    const readout = overlay.querySelector('.pv-readout');

    let targetVol = 0.8;
    let displayVol = 0.8;
    let tweenRaf = 0;
    let dragging = false;
    let dragLeft = 0;
    let dragWidth = 1;

    function paint(p) {
      p = Math.max(0, Math.min(1, Number(p) || 0));
      displayVol = p;
      const pct = p * 100;
      fill.style.width = pct.toFixed(3) + '%';
      trigFill.style.width = pct.toFixed(3) + '%';
      trigger.style.setProperty('--pv-p', pct.toFixed(3) + '%');
      const txt = pad3(pct);
      const trigTxt = String(Math.max(0, Math.min(100, Math.round(pct))));
      if (readout.textContent !== txt) readout.textContent = txt;
      if (trigNum.textContent !== trigTxt) trigNum.textContent = trigTxt;
      if (trigNumLit && trigNumLit.textContent !== trigTxt) trigNumLit.textContent = trigTxt;
      bar.setAttribute('aria-valuenow', String(Math.round(pct)));
      trigger.setAttribute('aria-valuenow', String(Math.round(pct)));
    }

    function cancelTween() {
      if (tweenRaf) { cancelAnimationFrame(tweenRaf); tweenRaf = 0; }
    }

    /* 数字与填充的极短平滑过渡（约 70ms，不做翻牌） */
    function animateTo(p) {
      p = Math.max(0, Math.min(1, Number(p) || 0));
      cancelTween();
      const from = displayVol;
      if (Math.abs(from - p) < 0.001) { paint(p); return; }
      const t0 = performance.now();
      const dur = 70;
      const step = (now) => {
        const k = Math.min(1, (now - t0) / dur);
        const e = 1 - Math.pow(1 - k, 2);
        paint(from + (p - from) * e);
        if (k < 1) tweenRaf = requestAnimationFrame(step);
        else tweenRaf = 0;
      };
      tweenRaf = requestAnimationFrame(step);
    }

    function applyAudio(p) {
      p = Math.max(0, Math.min(1, p));
      targetVol = p;
      try {
        if (typeof window.applyVolume === 'function') window.applyVolume(p);
        else if (audioEl) audioEl.volume = p;
      } catch (e) {}
    }

    function setVolume(p, animate) {
      p = Math.max(0, Math.min(1, Number(p) || 0));
      applyAudio(p);
      if (animate) animateTo(p);
      else { cancelTween(); paint(p); }
    }

    function syncFromAudio(animate) {
      const p = audioEl ? Math.max(0, Math.min(1, audioEl.volume)) : targetVol;
      targetVol = p;
      if (animate) animateTo(p);
      else { cancelTween(); paint(p); }
    }

    if (audioEl) {
      audioEl.addEventListener('volumechange', () => {
        const p = Math.max(0, Math.min(1, audioEl.volume));
        if (Math.abs(p - targetVol) < 0.001) return;
        targetVol = p;
        animateTo(p);
      });
    }

    function open() {
      syncFromAudio(false);
      overlay.classList.add('open');
      overlay.setAttribute('aria-hidden', 'false');
    }
    function close() {
      if (dragging) endDrag();
      overlay.classList.remove('open');
      overlay.setAttribute('aria-hidden', 'true');
    }

    /* ---- 底栏音量条：点击/拖动调音量；点 parallel 进播放列表；点数字开菜单；双击条身进全屏舞台 ---- */
    let inlineDrag = false;
    let inlineMoved = false;
    let inlineFromNum = false;
    let inlineFromWord = false;
    let inlineStartX = 0;
    let inlineLeft = 0;
    let inlineWidth = 1;
    function measureInline() {
      const r = trigger.getBoundingClientRect();
      const cs = getComputedStyle(trigger);
      const bl = parseFloat(cs.borderLeftWidth) || 0;
      const br = parseFloat(cs.borderRightWidth) || 0;
      inlineLeft = r.left + bl;
      inlineWidth = Math.max(1, r.width - bl - br);
    }
    function inlineSetFromX(clientX) {
      const p = Math.max(0, Math.min(1, (clientX - inlineLeft) / inlineWidth));
      setVolume(p, false);
    }
    function isOnNum(clientX) {
      const num = trigger.querySelector('.pv-t-num');
      if (!num) return false;
      const nr = num.getBoundingClientRect();
      return clientX >= nr.left - 2 && clientX <= nr.right + 3;
    }
    function isOnWord(clientX) {
      const word = trigger.querySelector('.pv-t-word');
      if (!word) return false;
      const wr = word.getBoundingClientRect();
      return clientX >= wr.left - 2 && clientX <= wr.right + 2;
    }
    function endInlineDrag() {
      if (!inlineDrag) return;
      inlineDrag = false;
      inlineMoved = false;
      trigger.classList.remove('is-dragging');
    }
    trigger.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      measureInline();
      inlineDrag = true;
      inlineMoved = false;
      inlineStartX = e.clientX;
      inlineFromNum = isOnNum(e.clientX);
      inlineFromWord = !inlineFromNum && isOnWord(e.clientX);
      try { trigger.setPointerCapture(e.pointerId); } catch (err) {}
      /* 点 parallel / 数字是入口，不立即改音量；点条身仍然直接跳到位置 */
      if (!inlineFromNum && !inlineFromWord) inlineSetFromX(e.clientX);
    });
    trigger.addEventListener('pointermove', (e) => {
      if (!inlineDrag) return;
      e.preventDefault();
      if (!inlineMoved && Math.abs(e.clientX - inlineStartX) > 3) {
        inlineMoved = true;
        trigger.classList.add('is-dragging');
      }
      if (inlineMoved) inlineSetFromX(e.clientX);
    });
    trigger.addEventListener('pointerup', (e) => {
      if (!inlineDrag) return;
      const wasNumClick = !inlineMoved && inlineFromNum;
      const wasWordClick = !inlineMoved && inlineFromWord;
      endInlineDrag();
      if (wasNumClick && typeof opts.onClick === 'function') opts.onClick(e);
      else if (wasWordClick && typeof opts.onQueue === 'function') opts.onQueue(e);
    });
    trigger.addEventListener('pointercancel', endInlineDrag);
    trigger.addEventListener('lostpointercapture', endInlineDrag);
    trigger.addEventListener('click', (e) => { e.stopPropagation(); });
    trigger.addEventListener('dblclick', (e) => {
      e.preventDefault(); e.stopPropagation();
      /* parallel 与数字区只负责各自入口，双击不再抢全屏舞台 */
      if (isOnNum(e.clientX) || isOnWord(e.clientX)) return;
      open();
    });
    trigger.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault(); e.stopPropagation();
        const step = (e.shiftKey ? 5 : 1) / 100;
        const dir = e.key === 'ArrowLeft' ? -1 : 1;
        const next = Math.max(0, Math.min(1, Math.round(targetVol * 100 + dir * step * 100) / 100));
        setVolume(next, true);
      } else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); setVolume(0, true); }
      else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); setVolume(1, true); }
      else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault(); e.stopPropagation();
        if (typeof opts.onClick === 'function') opts.onClick(e);
      }
    });

    /* 鼠标/触摸：按下即跳到位置，拖动时精确跟手，不设圆形滑块 */
    function measureBar() {
      const r = bar.getBoundingClientRect();
      const cs = getComputedStyle(bar);
      const bl = parseFloat(cs.borderLeftWidth) || 0;
      const br = parseFloat(cs.borderRightWidth) || 0;
      dragLeft = r.left + bl;
      dragWidth = Math.max(1, r.width - bl - br);
    }
    function volFromX(clientX) {
      return Math.max(0, Math.min(1, (clientX - dragLeft) / dragWidth));
    }
    function pointerSet(clientX) {
      const p = volFromX(clientX);
      setVolume(p, false);
    }
    function endDrag() {
      if (!dragging) return;
      dragging = false;
      overlay.classList.remove('dragging');
      bar.classList.remove('is-dragging');
    }

    bar.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      measureBar();
      dragging = true;
      overlay.classList.add('dragging');
      bar.classList.add('is-dragging');
      try { bar.setPointerCapture(e.pointerId); } catch (err) {}
      pointerSet(e.clientX);
    });
    bar.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      e.preventDefault();
      pointerSet(e.clientX);
    });
    bar.addEventListener('pointerup', endDrag);
    bar.addEventListener('pointercancel', endDrag);
    bar.addEventListener('lostpointercapture', endDrag);

    /* 点击舞台空白 / 黑底收起；不弹任何提示 */
    overlay.addEventListener('pointerdown', (e) => {
      if (e.target === overlay || e.target === stage) close();
    });

    /* 键盘：← → 微调，Shift 快速，Home/End 归零/满，Esc 收起 */
    window.addEventListener('keydown', (e) => {
      if (!overlay.classList.contains('open')) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const step = (e.shiftKey ? 5 : 1) / 100;
        const dir = e.key === 'ArrowLeft' ? -1 : 1;
        const next = Math.max(0, Math.min(1, Math.round(targetVol * 100 + dir * step * 100) / 100));
        setVolume(next, true);
      } else if (e.key === 'Home') { e.preventDefault(); setVolume(0, true); }
      else if (e.key === 'End') { e.preventDefault(); setVolume(1, true); }
    });

    /* 窗口尺寸改变时，如果正拖动则重新量取条的位置 */
    window.addEventListener('resize', () => { if (dragging) measureBar(); });

    const api = { open, close, setVolume, syncFromAudio, el: overlay, bar, trigger };
    window.__parallelVolume = api;
    syncFromAudio(false);
    return api;
  }

  window.ParallelVolume = { mount };
})();