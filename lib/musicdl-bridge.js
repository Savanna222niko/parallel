/* MusicDL Python sidecar bridge.
 *
 * Keeps the UI and data model in Electron; only talks JSON Lines to a local
 * Python process running tools/musicdl_sidecar.py. No musicdl console UI.
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const APP_ROOT = path.resolve(__dirname, '..');

function killTree(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }
  } catch {
    try { child.kill(); } catch { /* ignore */ }
  }
}

class MusicdlBridge {
  constructor(onEvent) {
    this.onEvent = typeof onEvent === 'function' ? onEvent : () => {};
    this.child = null;
    this.ready = false;
    this.readyWaiters = [];
    this.pending = new Map();
    this.cmdSeq = 0;
    this.reqSeq = 0;
    this.stderrTail = [];
    this.buffer = '';
    this.readyInfo = null;
  }

  _scriptPath() {
    return path.join(APP_ROOT, 'tools', 'musicdl_sidecar.py');
  }

  _pythonCandidates() {
    const list = [];
    const envPy = String(process.env.MUSICDL_PYTHON || '').trim();
    if (envPy) list.push(envPy);
    const exe = process.platform === 'win32' ? 'python.exe' : 'python3';
    // Bundled project venv first (created by tools/setup_musicdl.ps1).
    list.push(path.join(APP_ROOT, '.venv-musicdl', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python'));
    if (process.resourcesPath) {
      list.push(path.join(process.resourcesPath, 'musicdl-venv', 'Scripts', exe));
    }
    // Last resort: system python on PATH or default per-user installs.
    if (process.platform === 'win32') {
      list.push('python');
      const local = process.env.LOCALAPPDATA;
      if (local) list.push(path.join(local, 'Programs', 'Python', 'Python311', 'python.exe'));
    } else {
      list.push('python3');
    }
    return list;
  }

  _resolvePython() {
    for (const cand of this._pythonCandidates()) {
      if (!cand) continue;
      if (path.isAbsolute(cand)) {
        if (fs.existsSync(cand)) return cand;
      } else {
        return cand;
      }
    }
    return 'python';
  }

  _rejectReady(err) {
    const waiters = this.readyWaiters.splice(0);
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  _onLine(line) {
    const text = String(line || '').trim();
    if (!text) return;
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ready') {
      this.ready = true;
      this.readyInfo = msg;
      const waiters = this.readyWaiters.splice(0);
      for (const w of waiters) {
        clearTimeout(w.timer);
        w.resolve(msg);
      }
      return;
    }
    if (msg.type === 'response') {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.data || {});
      else p.reject(new Error(msg.error || 'MusicDL 请求失败'));
      return;
    }
    try { this.onEvent(msg); } catch { /* UI listener errors must not break the sidecar */ }
  }

  _ensureReady() {
    if (this.ready && this.child && !this.child.killed) return Promise.resolve(this.readyInfo || {});
    if (this._starting) return this._starting;
    this._starting = new Promise((resolve, reject) => {
      const script = this._scriptPath();
      if (!fs.existsSync(script)) {
        this._starting = null;
        reject(new Error('缺少 MusicDL 适配脚本：' + script));
        return;
      }
      const py = this._resolvePython();
      let child;
      try {
        child = spawn(py, [script], {
          cwd: APP_ROOT,
          windowsHide: true,
          env: Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }),
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (e) {
        this._starting = null;
        reject(new Error('无法启动 MusicDL 引擎：' + (e.message || e)));
        return;
      }
      this.child = child;
      this.ready = false;
      this.buffer = '';
      this.stderrTail = [];
      const waiter = { resolve: null, reject: null, timer: null };
      waiter.timer = setTimeout(() => {
        if (!this.ready) {
          const tail = this.stderrTail.slice(-4).join(' | ');
          this._rejectReady(new Error('MusicDL 引擎启动超时' + (tail ? '：' + tail : '')));
          try { killTree(child); } catch { /* ignore */ }
        }
      }, 30000);
      waiter.resolve = (info) => { this._starting = null; resolve(info); };
      waiter.reject = (err) => { this._starting = null; reject(err); };
      this.readyWaiters.push(waiter);

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        this.buffer += chunk;
        const parts = this.buffer.split(/\r?\n/);
        this.buffer = parts.pop();
        for (const line of parts) this._onLine(line);
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        const lines = String(chunk || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        for (const l of lines) this.stderrTail.push(l.slice(0, 240));
        if (this.stderrTail.length > 40) this.stderrTail = this.stderrTail.slice(-30);
      });
      child.stdin.on('error', () => { /* handled by exit */ });
      child.on('error', (err) => {
        if (!this.ready) this._rejectReady(new Error('无法启动 MusicDL 引擎：' + (err.message || err)));
      });
      child.on('exit', (code) => {
        const wasReady = this.ready;
        const wasChild = this.child === child;
        if (wasChild) {
          this.child = null;
          this.ready = false;
        }
        if (!wasReady) {
          const tail = this.stderrTail.slice(-3).join(' | ');
          this._rejectReady(new Error('MusicDL 引擎提前退出' + (tail ? '：' + tail : '（退出代码 ' + code + '）')));
        }
        const err = new Error('MusicDL 引擎已断开' + (code !== undefined ? '（退出代码 ' + code + '）' : ''));
        for (const [id, p] of this.pending) {
          this.pending.delete(id);
          clearTimeout(p.timer);
          p.reject(err);
        }
        if (wasReady && wasChild) {
          try { this.onEvent({ type: 'sidecar-exit', code }); } catch { /* ignore */ }
        }
      });
    });
    return this._starting;
  }

  async _call(payload, timeoutMs = 30000) {
    await this._ensureReady();
    if (!this.child || !this.child.stdin || this.child.destroyed) {
      throw new Error('MusicDL 引擎未运行');
    }
    const id = ++this.cmdSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('MusicDL 引擎响应超时'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.child.stdin.write(JSON.stringify(Object.assign({ id }, payload)) + '\n', 'utf8');
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  async search({ keyword, sources, limit, workDir }) {
    const requestId = ++this.reqSeq;
    const data = await this._call({
      action: 'search', requestId, keyword, sources, limit, workDir,
    }, 20000);
    return { requestId, sources: data.sources || sources };
  }

  async download({ keys, workDir }) {
    const requestId = ++this.reqSeq;
    const data = await this._call({
      action: 'download', requestId, keys, workDir,
    }, 20000);
    return { requestId, requestIds: data.requestId };
  }

  cancel() {
    if (!this.child) return false;
    const child = this.child;
    try { child.stdin.write(JSON.stringify({ id: ++this.cmdSeq, action: 'cancel' }) + '\n'); } catch { /* ignore */ }
    killTree(child);
    return true;
  }

  stop() {
    this.ready = false;
    if (this.child) {
      killTree(this.child);
      this.child = null;
    }
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error('MusicDL 引擎已关闭'));
    }
    this.pending.clear();
  }
}

module.exports = MusicdlBridge;