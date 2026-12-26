/* 动态专辑封面播放器（Apple Music Motion Artwork / HLS）
   用法：
     MotionCover.attach(el, motion)      // 在封面容器里准备 <video>（不播放）
     MotionCover.play(el, motion)        // 开始播放（懒加载 hls.js）
     MotionCover.stop(el)                // 暂停并隐藏视频，露出静态封面
     MotionCover.detach(el)              // 彻底移除视频实例
     MotionCover.bindHover(el, motion)   // 鼠标悬停播放，离开暂停
     MotionCover.focus(group, el, motion)// 一组里只播当前焦点（封面流居中项）
   motion = { square: m3u8, tall?: m3u8, preview?: 首帧图 } */
(function () {
  if (window.MotionCover) return;
  const LIMIT = 3;           // 同时播放的视频上限，避免整墙/封面流同时解码
  const active = [];         // 正在播放的 rec 列表（LRU）
  const focusMap = new Map(); // group -> rec

  function hasSrc(motion) {
    return !!(motion && (motion.square || motion.tall));
  }

  function attach(el, motion) {
    if (!el) return null;
    if (!hasSrc(motion)) return null;
    const src = motion.square || motion.tall;
    let rec = el.__motion;
    if (rec && rec.src === src && rec.video && rec.video.isConnected) {
      rec.motion = motion;
      if (motion.preview && rec.video.poster !== motion.preview) rec.video.poster = motion.preview;
      return rec;
    }
    if (rec) detach(el);
    el.classList.add('motion-host');
    const v = document.createElement('video');
    v.className = 'motion-cover';
    v.muted = true;
    v.defaultMuted = true;
    v.loop = true;
    v.playsInline = true;
    v.autoplay = false;
    v.preload = 'none';
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.setAttribute('tabindex', '-1');
    v.setAttribute('aria-hidden', 'true');
    v.disablePictureInPicture = true;
    if (motion.preview) v.poster = motion.preview;
    v.addEventListener('playing', () => {
      if (el.__motion === rec) el.classList.add('motion-on');
    });
    v.addEventListener('pause', () => el.classList.remove('motion-on'));
    el.appendChild(v);
    rec = { el, video: v, motion, src, hls: null, active: false, wantPlay: false };
    el.__motion = rec;
    return rec;
  }

  function destroyHls(rec) {
    if (!rec) return;
    if (rec.hls) {
      try { rec.hls.destroy(); } catch {}
      rec.hls = null;
    }
  }

  function stop(el) {
    const rec = el && el.__motion;
    if (!rec) return;
    rec.active = false;
    rec.wantPlay = false;
    try { rec.video.pause(); } catch {}
    if (rec.hls) { try { rec.hls.stopLoad(); } catch {} }
    el.classList.remove('motion-on');
    const i = active.indexOf(rec);
    if (i >= 0) active.splice(i, 1);
  }

  function detach(el) {
    const rec = el && el.__motion;
    if (!rec) return;
    stop(el);
    destroyHls(rec);
    try { rec.video.removeAttribute('src'); rec.video.load(); } catch {}
    try { rec.video.remove(); } catch {}
    el.__motion = null;
    el.classList.remove('motion-host', 'motion-on');
  }

  /* hls.js 只在第一次真的播放动态封面时加载，平时不占启动内存 */
  let hlsLoading = null;
  function loadHls(done) {
    if (window.Hls) { done(); return; }
    if (hlsLoading) { hlsLoading.push(done); return; }
    hlsLoading = [done];
    const s = document.createElement('script');
    s.src = 'vendor/hls.min.js';
    s.onload = () => {
      const q = hlsLoading;
      hlsLoading = null;
      (q || []).forEach(fn => { try { fn(); } catch {} });
    };
    s.onerror = () => { hlsLoading = null; };
    document.head.appendChild(s);
  }

  function startRec(rec) {
    if (!rec || rec.active) return;
    const el = rec.el;
    const v = rec.video;
    rec.wantPlay = true;
    if (!rec.hls && !window.Hls && !(v.canPlayType && v.canPlayType('application/vnd.apple.mpegurl'))) {
      loadHls(() => { if (el.__motion === rec && rec.wantPlay) startRec(rec); });
      return;
    }
    rec.active = true;
    for (const r of active.slice()) {
      if (!r.el.isConnected || !r.el.getClientRects().length) stop(r.el);
    }
    while (active.length >= LIMIT) stop(active[0].el);
    active.push(rec);
    if (rec.hls) {
      try { rec.hls.startLoad(); } catch {}
      v.play().catch(() => {});
      return;
    }
    const Hls = window.Hls;
    if (Hls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: false,
        lowLatencyMode: false,
        capLevelToPlayerSize: true,
        startLevel: -1,
        maxBufferLength: 3,
        maxMaxBufferLength: 5,
        backBufferLength: 0,
        maxLoadingRetry: 2
      });
      rec.hls = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (rec.active && el.__motion === rec) v.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data && data.fatal && el.__motion === rec) {
          destroyHls(rec);
          rec.active = false;
          el.classList.remove('motion-on');
        }
      });
      hls.loadSource(rec.src);
      hls.attachMedia(v);
    } else if (v.canPlayType && v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = rec.src;
      v.play().catch(() => {});
    }
  }

  function play(el, motion) {
    const rec = attach(el, motion);
    if (rec) startRec(rec);
    return rec;
  }

  function bindHover(el, motion, hoverEl) {
    const host = hoverEl || el;
    if (!el || !host || !hasSrc(motion)) return;
    el.classList.add('motion-host');
    let timer = 0;
    host.addEventListener('pointerenter', () => {
      clearTimeout(timer);
      play(el, motion);
    });
    host.addEventListener('pointerleave', () => {
      clearTimeout(timer);
      timer = setTimeout(() => stop(el), 120);
    });
  }

  function focus(group, el, motion) {
    const prev = focusMap.get(group);
    if (prev && prev.el === el && el && el.__motion && el.__motion.active) {
      el.__motion.motion = motion;
      return;
    }
    if (prev && prev.el && prev.el !== el) stop(prev.el);
    focusMap.delete(group);
    if (!el || !hasSrc(motion)) return;
    const rec = play(el, motion);
    if (rec) focusMap.set(group, rec);
  }

  window.MotionCover = { attach, play, stop, detach, bindHover, focus, _active: active };
})();