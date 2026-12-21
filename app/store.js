// Settings store: the app's stand-in for chrome.storage.local.
// Everything lives in one JSON file in the app's data folder. API keys are
// encrypted with Windows' own per-user protection (DPAPI) when it's available.

const fs = require('fs');
const path = require('path');
const { safeStorage } = require('electron');

const SECRET = new Set(['geminiKey', 'grokKey']);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

class Store {
  constructor(file) {
    this.file = file;
    this.data = {};
    this.timer = null;
    this.listeners = new Set();
    this.load();
  }

  canEncrypt() {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  load() {
    let raw = {};
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      try {
        raw = JSON.parse(fs.readFileSync(`${this.file}.bak`, 'utf8'));
      } catch {}
    }
    for (const [k, v] of Object.entries(raw || {})) {
      if (SECRET.has(k) && v && typeof v === 'object' && v.__enc) {
        try {
          this.data[k] = safeStorage.decryptString(Buffer.from(v.__enc, 'base64'));
        } catch {
          this.data[k] = '';
        }
      } else this.data[k] = v;
    }
  }

  get(keys) {
    if (keys == null) return clone(this.data);
    if (typeof keys === 'string') keys = [keys];
    const out = {};
    if (Array.isArray(keys)) {
      for (const k of keys) if (k in this.data) out[k] = clone(this.data[k]);
      return out;
    }
    if (typeof keys === 'object') {
      for (const [k, d] of Object.entries(keys)) out[k] = k in this.data ? clone(this.data[k]) : clone(d);
      return out;
    }
    return out;
  }

  set(obj) {
    const changes = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v === undefined) continue;
      const old = this.data[k];
      if (same(old, v)) continue;
      changes[k] = { oldValue: clone(old), newValue: clone(v) };
      this.data[k] = clone(v);
    }
    this.commit(changes);
  }

  remove(keys) {
    if (typeof keys === 'string') keys = [keys];
    const changes = {};
    for (const k of keys || []) {
      if (!(k in this.data)) continue;
      changes[k] = { oldValue: clone(this.data[k]) };
      delete this.data[k];
    }
    this.commit(changes);
  }

  clear() {
    const changes = {};
    for (const k of Object.keys(this.data)) changes[k] = { oldValue: clone(this.data[k]) };
    this.data = {};
    this.commit(changes);
  }

  commit(changes) {
    if (!Object.keys(changes).length) return;
    this.scheduleSave();
    for (const fn of this.listeners) {
      try {
        fn(changes);
      } catch (e) {
        console.error('[Narrator] store listener', e);
      }
    }
  }

  onChange(fn) {
    this.listeners.add(fn);
  }

  scheduleSave() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.saveNow(), 250);
  }

  saveNow() {
    clearTimeout(this.timer);
    this.timer = null;
    const enc = this.canEncrypt();
    const out = {};
    for (const [k, v] of Object.entries(this.data)) {
      if (SECRET.has(k) && enc && typeof v === 'string' && v) out[k] = { __enc: safeStorage.encryptString(v).toString('base64') };
      else out[k] = v;
    }
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(out));
      if (fs.existsSync(this.file)) fs.copyFileSync(this.file, `${this.file}.bak`);
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('[Narrator] could not save settings', e);
    }
  }
}

module.exports = { Store };
