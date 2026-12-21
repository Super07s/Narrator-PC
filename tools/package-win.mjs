// Builds the Windows app folder and zip: Electron for Windows + Narrator.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import * as ResEdit from 'resedit';
import * as PELibrary from 'pe-library';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'app', 'package.json'), 'utf8')).version;
const require = createRequire(import.meta.url);
const ELECTRON = require('electron/package.json').version;
// Electron for Windows: downloaded (and cached) unless a zip is given
const ZIP = process.argv[2] || (await require('@electron/get').downloadArtifact({ version: ELECTRON, artifactName: 'electron', platform: 'win32', arch: 'x64' }));
const OUT = path.join(ROOT, 'dist', 'Narrator');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
execSync(`unzip -q "${ZIP}" -d "${OUT}"`);

// English only (saves ~40 MB); Electron falls back to en-US.
for (const f of fs.readdirSync(path.join(OUT, 'locales'))) if (!['en-US.pak', 'en-GB.pak'].includes(f)) fs.rmSync(path.join(OUT, 'locales', f));
fs.rmSync(path.join(OUT, 'resources', 'default_app.asar'), { force: true });

// the app itself
const APP = path.join(OUT, 'resources', 'app');
fs.mkdirSync(APP, { recursive: true });
for (const f of ['package.json', 'main.js', 'preload.js', 'store.js', 'helper.js', 'helper.ps1']) fs.copyFileSync(path.join(ROOT, 'app', f), path.join(APP, f));
for (const d of ['web', 'ext', 'build']) fs.cpSync(path.join(ROOT, 'app', d), path.join(APP, d), { recursive: true });
for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) if (fs.existsSync(path.join(ROOT, f))) fs.copyFileSync(path.join(ROOT, f), path.join(APP, f));
// helper.ps1 needs Windows line endings and a BOM so Windows PowerShell 5.1 reads it as UTF-8
const ps = fs.readFileSync(path.join(APP, 'helper.ps1'), 'utf8').replace(/\r?\n/g, '\r\n');
fs.writeFileSync(path.join(APP, 'helper.ps1'), `\uFEFF${ps}`);

// Narrator.exe with its own icon and name
const exeIn = path.join(OUT, 'electron.exe');
const exe = PELibrary.NtExecutable.from(fs.readFileSync(exeIn), { ignoreCert: true });
const res = PELibrary.NtExecutableResource.from(exe);
const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
const ico = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(ROOT, 'app', 'build', 'icon.ico')));
if (groups.length) {
  const g = groups[0];
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, g.id, g.lang, ico.icons.map((i) => i.data));
} else {
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, ico.icons.map((i) => i.data));
}
const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
const [a, b, c] = VERSION.split('.').map(Number);
vi.setFileVersion(a, b, c, 0);
vi.setProductVersion(a, b, c, 0);
for (const lang of vi.getAllLanguagesForStringValues()) {
  vi.setStringValues(lang, {
    ProductName: 'Narrator',
    FileDescription: 'Narrator - read any text on your screen aloud',
    CompanyName: 'Narrator',
    LegalCopyright: 'Narrator for Sonic. Built on Electron (MIT).',
    OriginalFilename: 'Narrator.exe',
    InternalName: 'Narrator',
    FileVersion: VERSION,
    ProductVersion: VERSION,
  });
}
vi.outputToResourceEntries(res.entries);
res.outputResource(exe);
fs.writeFileSync(path.join(OUT, 'Narrator.exe'), Buffer.from(exe.generate()));
fs.rmSync(exeIn);

fs.copyFileSync(path.join(ROOT, 'tools', 'README-zip.txt'), path.join(OUT, 'README.txt'));

const zipOut = path.join(ROOT, 'dist', `Narrator-PC-${VERSION}.zip`);
fs.rmSync(zipOut, { force: true });
execSync(`cd "${path.dirname(OUT)}" && zip -q -r -9 "${zipOut}" Narrator`);
console.log('built', zipOut, (fs.statSync(zipOut).size / 1e6).toFixed(1), 'MB', '| icon groups:', groups.map((g) => `${g.id}/${g.lang}`).join(','));
