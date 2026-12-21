// Runs helper.ps1 (Windows only) and talks to it one JSON line at a time.
// On other systems, or when NARRATOR_FAKE_HELPER is set, a stand-in answers
// so the rest of the app can be tested.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

class Helper {
  constructor() {
    this.proc = null;
    this.buf = '';
    this.calls = new Map();
    this.nextId = 1;
    this.ready = null;
    this.restarts = 0;
    this.fake = process.platform !== 'win32' || !!process.env.NARRATOR_FAKE_HELPER;
    this.lastError = '';
  }

  script() {
    // Unpacked next to main.js (never inside an archive), so PowerShell can read it.
    return path.join(__dirname, 'helper.ps1').replace('app.asar', 'app.asar.unpacked');
  }

  start() {
    if (this.fake) return (this.ready = Promise.resolve());
    if (this.proc) return this.ready;
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    this.proc = spawn(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script()], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let readyFn;
    let failFn;
    this.ready = new Promise((res, rej) => {
      readyFn = res;
      failFn = rej;
    });
    const timer = setTimeout(() => failFn(new Error('The Windows helper took too long to start.')), 25000);
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      this.buf += chunk;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line.replace(/^\uFEFF/, ''));
        } catch {
          continue;
        }
        if (msg.ready) {
          clearTimeout(timer);
          this.restarts = 0;
          readyFn();
          continue;
        }
        const c = this.calls.get(msg.id);
        if (!c) continue;
        this.calls.delete(msg.id);
        clearTimeout(c.timer);
        if (msg.ok) c.resolve(msg.result ?? {});
        else c.reject(new Error(msg.error || 'helper error'));
      }
    });
    let errText = '';
    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (d) => {
      errText = (errText + d).slice(-2000);
    });
    this.proc.on('exit', (code) => {
      clearTimeout(timer);
      this.lastError = errText.trim() || `exit ${code}`;
      failFn(new Error(`The Windows helper stopped: ${this.lastError}`));
      for (const c of this.calls.values()) {
        clearTimeout(c.timer);
        c.reject(new Error('The Windows helper stopped.'));
      }
      this.calls.clear();
      this.proc = null;
      this.ready = null;
    });
    this.proc.on('error', (e) => failFn(e));
    this.ready.catch(() => {});
    return this.ready;
  }

  async call(cmd, args = {}, timeoutMs = 8000) {
    if (this.fake) return this.fakeCall(cmd, args);
    if (!this.proc) {
      if (this.restarts++ > 4) throw new Error('The Windows helper keeps stopping.');
      this.start();
    }
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.calls.delete(id);
        reject(new Error(`${cmd} took too long`));
        // A stuck helper is restarted next time.
        try {
          this.proc?.kill();
        } catch {}
      }, timeoutMs);
      this.calls.set(id, { resolve, reject, timer });
      this.proc.stdin.write(`${JSON.stringify({ id, cmd, ...args })}\n`);
    });
  }

  async fakeCall(cmd, args) {
    switch (cmd) {
      case 'ping':
        return { pong: true, fake: true };
      case 'waitKeys':
        return { up: true };
      case 'selection':
        return { text: process.env.NARRATOR_FAKE_SEL || '', timedOut: false, app: 'Fake' };
      case 'copy':
        return { copied: false, reason: 'nothing', app: 'Fake' };
      case 'ocr': {
        const f = process.env.NARRATOR_FAKE_OCR;
        if (f && fs.existsSync(f)) {
          await new Promise((r) => setTimeout(r, Number(process.env.NARRATOR_FAKE_OCR_DELAY || 300)));
          return JSON.parse(fs.readFileSync(f, 'utf8'));
        }
        return { lines: [], angle: 0, lang: 'none' };
      }
      default:
        throw new Error(`unknown command ${cmd}`);
    }
  }

  stop() {
    try {
      this.proc?.stdin.end();
      this.proc?.kill();
    } catch {}
    this.proc = null;
  }
}

module.exports = { Helper };
