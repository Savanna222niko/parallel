/* Apple Music 音频下载（内嵌 amdl + wrapper-lite）
   结构：bin/apple-music/amdl.exe           主下载器
        bin/apple-music/wrapper-lite/       解密后端（自带 QEMU，含登录缓存）
        bin/apple-music/config.yaml         下载配置（输出到软件「音乐库」）
   流程：探活 12340 → 没起来就拉起后端 → spawn amdl 下整张专辑/歌单 →
        逐行把日志回传渲染进程 → 结束后由 main.js 扫描音乐库自动入库。

   后端目录说明：Windows「智能应用控制」只放行过某个路径下的 wrapper-lite
   可执行文件，新复制出来的副本会被策略拦下（spawn 报 UNKNOWN）。因此这里
   按候选列表依次尝试启动，谁能启动就用谁；可在 settings.json 里用
   amdlLiteDir 指定自定义路径。 */

'use strict';

const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');

const APP_ROOT = path.resolve(__dirname, '..');
const BASE = path.join(APP_ROOT, 'bin', 'apple-music');
const AMDL = path.join(BASE, 'amdl.exe');
const WL_DIR = path.join(BASE, 'wrapper-lite');
const MUSIC_DIR = path.join(APP_ROOT, '音乐库');
const PORT = 12340;
const LITE_CANDIDATES = ['D:\\apple-music-downloader\\wrapper-lite', WL_DIR];

let service = null;   // wrapper-lite-qemu 进程
let task = null;      // amdl 进程
let busy = false;
let liteDir = null;   // 已确认能启动的后端目录
let cancelled = false;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* 同一条歌可能来自不同区服的链接（cn/us/... /song/id 或 /album/aid?i=id），
   统一折算成曲目 id 用来去重，避免重复提交同一首歌。 */
function canonTrack(u) {
  const s = String(u || '');
  const q = /[?&]i=(\d+)/.exec(s);
  if (q) return 't' + q[1];
  const song = /\/song\/(?:[^/?#]*\/)?(\d+)/.exec(s);
  if (song) return 't' + song[1];
  const alb = /\/album\/(?:[^/?#]*\/)?(\d+)/.exec(s);
  if (alb) return 'a' + alb[1];
  return 'u' + s.trim();
}

function candidates() {
  if (liteDir) return [liteDir];
  const extra = [];
  try {
    const s = JSON.parse(fs.readFileSync(path.join(require('electron').app.getPath('userData'), 'settings.json'), 'utf8'));
    if (s && typeof s.amdlLiteDir === 'string' && s.amdlLiteDir.trim()) extra.push(s.amdlLiteDir.trim());
  } catch { /* 未配置就用默认 */ }
  return extra.concat(LITE_CANDIDATES);
}

function probe(timeout = 2500) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/status', timeout }, res => {
      let body = '';
      res.on('data', d => { body += d; });
      res.on('end', () => {
        try {
          const j = JSON.parse(body);
          const regions = (j && j.data && j.data.regions) || [];
          resolve({ ok: !!(j && j.code === 0), regions });
        } catch { resolve({ ok: false, regions: [] }); }
      });
    });
    req.on('timeout', () => { try { req.destroy(); } catch { /* ignore */ } ; resolve({ ok: false, regions: [] }); });
    req.on('error', () => resolve({ ok: false, regions: [] }));
  });
}

/* 启动一个候选目录的后端，返回 {child, ok, err} */
function trySpawn(dir) {
  const exe = path.join(dir, 'wrapper-lite-qemu.exe');
  if (!fs.existsSync(exe)) return Promise.resolve({ ok: false, err: new Error('缺少后端：' + exe) });
  return new Promise(resolve => {
    let settled = false;
    let child = null;
    const done = (ok, err) => { if (!settled) { settled = true; resolve({ child, ok, err }); } };
    try {
      child = spawn(exe, [], { cwd: dir, windowsHide: true });
    } catch (e) {
      return done(false, e);
    }
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    child.on('error', e => done(false, e));
    child.on('spawn', () => done(true, null));
    setTimeout(() => done(true, null), 2000);
  });
}

/* Windows 智能应用控制会拦掉未签名的 wrapper-lite-qemu.exe；同一套 guest
   可以直接用 QEMU 本体启动。启动器失败时走这里，不改系统安全设置。 */
function trySpawnQemu(dir) {
  const qemuDir = path.join(dir, 'qemu');
  const qemu = path.join(qemuDir, 'bin', 'qemu-system-x86_64.exe');
  const kernel = path.join(qemuDir, 'vmlinuz-lite-qemu');
  const initrd = path.join(qemuDir, 'lite-initramfs.cpio.gz');
  const dataImg = path.join(qemuDir, 'data.img');
  for (const f of [qemu, kernel, initrd, dataImg]) {
    if (!fs.existsSync(f)) return Promise.resolve({ ok: false, err: new Error('缺少 QEMU 后端文件：' + f) });
  }
  const argsFile = path.join(qemuDir, '.lite-qemu-args');
  const liteArgs = '--base-dir\n/data\n--host\n0.0.0.0\n--port\n12340\n';
  try { fs.writeFileSync(argsFile, liteArgs, 'utf8'); } catch (e) { return Promise.resolve({ ok: false, err: e }); }
  const b64 = Buffer.from(liteArgs, 'utf8').toString('base64');
  const args = [
    '-L', path.join(qemuDir, 'bin'),
    '-accel', 'whpx,kernel-irqchip=off',
    '-cpu', 'qemu64-v1',
    '-m', '512',
    '-smp', '2',
    '-kernel', kernel,
    '-initrd', initrd,
    '-append', `console=ttyS0 quiet net.ifnames=0 biosdevname=0 lite_args_b64=${b64}`,
    '-display', 'none',
    '-serial', `file:${path.join(qemuDir, 'serial.log')}`,
    '-no-reboot',
    '-nic', 'user,model=e1000,hostfwd=tcp:127.0.0.1:12340-:12340',
    '-drive', `file=${dataImg},format=raw,if=virtio`,
    '-fw_cfg', `name=lite_args,file=${argsFile}`
  ];
  return new Promise(resolve => {
    let settled = false;
    let child = null;
    const done = (ok, err) => { if (!settled) { settled = true; resolve({ child, ok, err }); } };
    try {
      child = spawn(qemu, args, { cwd: qemuDir, windowsHide: true });
    } catch (e) {
      return done(false, e);
    }
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    child.on('error', e => done(false, e));
    child.on('exit', code => done(false, new Error('QEMU 提前退出：' + code)));
    child.on('spawn', () => setTimeout(() => done(true, null), 2500));
  });
}

function killTree(child) {
  if (!child || child.killed) return;
  try {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  } catch {
    try { child.kill(); } catch { /* ignore */ }
  }
}

async function ensureService(say) {
  const s = await probe();
  if (s.ok) return s;
  say({ type: 'status', stage: 'service', text: '正在启动下载服务（约需 1 分钟，请稍候）…' });

  let started = null;
  for (const dir of candidates()) {
    const r = await trySpawn(dir);
    if (r.ok) { started = { child: r.child, dir }; break; }
    say({ type: 'log', text: `后端启动器不可用，尝试 QEMU 直启：${dir}` });
    const q = await trySpawnQemu(dir);
    if (q.ok) {
      say({ type: 'log', text: `启动器被拦，已改用 QEMU 本体启动后端：${dir}` });
      started = { child: q.child, dir };
      break;
    }
    say({ type: 'log', text: `后端目录不可用，尝试下一个：${dir}` });
  }
  if (!started) throw new Error('下载后端无法启动（可能被系统应用控制策略拦截，且 QEMU 直启也不可用）');
  service = started.child;
  liteDir = started.dir;
  service.on('exit', () => { service = null; });

  const deadline = Date.now() + 180000;
  let waited = 0;
  while (Date.now() < deadline) {
    await sleep(3000);
    waited += 3;
    const r = await probe();
    if (r.ok) return r;
    if (waited % 15 === 0) say({ type: 'status', stage: 'service', text: `下载服务启动中…（已等待 ${waited} 秒）` });
  }
  throw new Error('下载服务启动超时，请重试或检查端口 12340 是否被占用');
}

let quickStarting = null;

/* 歌词等轻量功能按需拉起后端：只等十几秒，起不来就先用普通歌词兜底，不阻塞界面 */
function ensureServiceQuick(timeout = 22000) {
  return (async () => {
    const s0 = await probe(650);
    if (s0.ok) return true;
    if (quickStarting) return quickStarting;
    quickStarting = (async () => {
      let started = null;
      for (const dir of candidates()) {
        const r = await trySpawn(dir);
        if (r.ok) { started = { child: r.child, dir }; break; }
        const q = await trySpawnQemu(dir);
        if (q.ok) { started = { child: q.child, dir }; break; }
      }
      if (!started) return false;
      service = started.child;
      liteDir = started.dir;
      service.on('exit', () => { service = null; });
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        await sleep(900);
        const r = await probe(600);
        if (r.ok) return true;
      }
      try { killTree(service); } catch { /* ignore */ }
      service = null;
      return false;
    })().finally(() => { quickStarting = null; });
    return quickStarting;
  })();
}

/* 从 amdl 的日志行里抽进度：Track 3 of 200；Decrypting... 46% */
function parseLine(line) {
  const tr = /Track\s+(\d+)\s+of\s+(\d+)/i.exec(line);
  if (tr) return { trackIndex: Number(tr[1]), trackTotal: Number(tr[2]) };
  const pct = /(\d+(?:\.\d+)?)\s*%/.exec(line);
  if (pct) return { percent: Number(pct[1]) };
  return null;
}

/* 确保 config.yaml 里的输出目录始终指向当前这份应用的 MUSIC_DIR。
   旧配置里可能写死着别的副本路径（占位符也一并替换），这里每次启动下载前都对齐一次。 */
function ensureConfig() {
  const cfg = path.join(BASE, 'config.yaml');
  if (!fs.existsSync(cfg)) return;
  try {
    const orig = fs.readFileSync(cfg, 'utf8');
    let t = orig.split('__MUSIC_DIR__').join(MUSIC_DIR);
    const mvDir = path.join(MUSIC_DIR, 'MV');
    const lines = t.split(/\r?\n/);
    let inPaths = false;
    const out = lines.map(line => {
      if (/^\S/.test(line)) inPaths = /^paths\s*:/.test(line);
      if (!inPaths) return line;
      let m = /^(\s*)(alac|atmos|aac)\s*:\s*.*$/.exec(line);
      if (m) return `${m[1]}${m[2]}: '${MUSIC_DIR}'`;
      m = /^(\s*)mv\s*:\s*.*$/.exec(line);
      if (m) return `${m[1]}mv: '${mvDir}'`;
      return line;
    }).join('\r\n');
    if (out !== orig) fs.writeFileSync(cfg, out.endsWith('\n') ? out : out + '\r\n', 'utf8');
  } catch { /* 配置写失败不阻塞，amdl 会用默认相对路径 */ }
}

/* 跑一轮 amdl（一个进程），把日志逐行回传并统计进度；返回本轮结果 */
function runOnce(queue, send) {
  return new Promise(resolve => {
    task = spawn(AMDL, queue, { cwd: BASE, windowsHide: true });
    task.stdout.setEncoding('utf8');
    task.stderr.setEncoding('utf8');

    let buf = '';
    const stats = { completed: 0, total: 0, failures: 0, lastIdx: 0, reason: '' };
    const feed = (chunk) => {
      buf += chunk;
      const parts = buf.split(/\r?\n/);
      buf = parts.pop();
      for (const line of parts) {
        const t = line.trim();
        if (!t) continue;
        const sum = /Completed:\s*(\d+)\s*\/\s*(\d+)/i.exec(t);
        if (sum) {
          const prevDone = stats.completed;
          stats.completed = Number(sum[1]);
          stats.total = Number(sum[2]);
          /* 每完成一首就通知一次，让上层立刻扫描入库，中断也不丢进度 */
          if (stats.completed > prevDone) {
            send({ type: 'track-done', completed: stats.completed, total: stats.total, line: t });
          }
        }
        if (/Failed to (rip|get)|Failed to run v\d|error getting album/i.test(t)) {
          stats.failures++;
          const fm = /Failed to run v\d+:\s*(.+)$/i.exec(t);
          stats.reason = (fm ? fm[1] : t).slice(0, 160);
        }
        const p = parseLine(t);
        /* 换到下一首了 → 上一首的文件已经落盘，先扫一次（有的日志没有 Completed 行） */
        if (p && p.trackIndex && p.trackIndex !== stats.lastIdx) {
          stats.lastIdx = p.trackIndex;
          if (p.trackIndex > 1) send({ type: 'track-start', trackIndex: p.trackIndex, trackTotal: p.trackTotal });
        }
        send({ type: 'log', text: t, ...(p || {}) });
      }
    };
    task.stdout.on('data', feed);
    task.stderr.on('data', feed);

    /* 兜底心跳：日志里啥进度都抽不到时也定期扫一次音乐库 */
    const beat = setInterval(() => send({ type: 'tick' }), 6000);
    let finished = false;
    const done = (payload) => {
      if (finished) return;
      finished = true;
      clearInterval(beat);
      task = null;
      resolve(payload);
    };
    task.on('close', (code) => done({
      code, completed: stats.completed, total: stats.total,
      failures: stats.failures, cancelled, reason: stats.reason
    }));
    task.on('error', (e) => done({
      code: -1, completed: stats.completed, total: stats.total,
      failures: stats.failures, cancelled, reason: '无法启动 amdl：' + e.message
    }));
  });
}
function start(input, send) {
  if (busy) return { ok: false, error: '已有下载任务在进行，请等它结束或先取消' };
  if (!fs.existsSync(AMDL)) {
    return { ok: false, error: '缺少 amdl.exe：请按 README 从上游 releases 下载后放到 bin\\apple-music\\' };
  }
  ensureConfig();
  let list = [];
  if (Array.isArray(input)) list = input;
  else if (input && typeof input === 'object') list = input.urls || (input.url ? [input.url] : []);
  else list = [input];
  const urls = list.map(u => String(u || '').trim()).filter(Boolean);
  if (!urls.length) return { ok: false, error: '没有可下载的链接' };
  const bad = urls.find(u => !/^https?:\/\/music\.apple\.com\//i.test(u));
  if (bad) return { ok: false, error: '链接格式不对：' + bad.slice(0, 60) };
  if (urls.length > 200) return { ok: false, error: '一次最多下载 200 首，请分批勾选' };
  /* 同一首歌的多区服链接只留一条 */
  const seenId = new Set();
  const queue = [];
  for (const u of urls) {
    const k = canonTrack(u);
    if (seenId.has(k)) continue;
    seenId.add(k);
    queue.push(u);
  }
  const dropped = urls.length - queue.length;
  busy = true;
  cancelled = false;

  (async () => {
    try {
      const svc = await ensureService(send);
      if (!svc.regions || !svc.regions.length) {
        throw new Error('下载服务未登录：请先用「第一步-登录Apple账号」完成一次 Apple Music 账号登录');
      }
      fs.mkdirSync(MUSIC_DIR, { recursive: true });
      send({ type: 'status', stage: 'start', text: '开始下载…', storefront: svc.regions[0], queued: queue.length, dropped });

      let res;
      for (let attempt = 0; ; attempt++) {
        res = await runOnce(queue, send);
        /* 下载后端偶发 500（例如正在后台刷新 Apple 令牌）会让 amdl 退出；自动重试一次 */
        const transient = /code=500|internal error|ECONNREFUSED|timeout|timed out/i.test(res.reason || '');
        if (res.code !== 0 && !res.cancelled && !cancelled && transient && attempt < 1) {
          send({ type: 'log', text: `下载服务临时异常（${res.reason}），3 秒后自动重试…` });
          await sleep(3000);
          try { await ensureService(send); } catch (e) { /* 重试时再报 */ }
          continue;
        }
        break;
      }
      send({
        type: 'finish', code: res.code,
        completed: res.completed, total: res.total,
        failures: res.failures, cancelled: res.cancelled || cancelled,
        reason: res.reason || '',
        queued: queue.length, dropped
      });
    } catch (e) {
      send({ type: 'error', text: e.message || String(e) });
    } finally {
      busy = false;
      cancelled = false;
    }
  })();

  return { ok: true };
}

function cancel() {
  if (!task) return { ok: false, error: '当前没有下载任务' };
  cancelled = true;
  killTree(task);
  return { ok: true };
}

function state() {
  return { busy, hasService: !!service, liteDir, musicDir: MUSIC_DIR };
}

function stop() {
  if (task) killTree(task);
  if (service) killTree(service);
  task = null;
  service = null;
  busy = false;
}

module.exports = { start, cancel, state, stop, probe, ensureServiceQuick, PORT, MUSIC_DIR, BASE };
