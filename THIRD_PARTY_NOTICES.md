# Third-party software

Narrator for PC is released under the GNU General Public License v3.0 or later
(see `LICENSE`). It includes or downloads the following, each under its own
licence.

## Bundled in the app

| What | Where | Licence | Source |
|---|---|---|---|
| Electron | the Windows download (`Narrator.exe` and its files) | MIT; Chromium's licences are in `LICENSES.chromium.html` | https://github.com/electron/electron |
| Transformers.js (3.8.1) | inside `app/ext/offscreen.js` | Apache-2.0 | https://github.com/huggingface/transformers.js |
| ONNX Runtime Web (1.21.0) | `app/ext/ort/` and inside `app/ext/offscreen.js` | MIT | https://github.com/microsoft/onnxruntime |
| kokoro-js | inside `app/ext/offscreen.js` | Apache-2.0 | https://github.com/hexgrad/kokoro/tree/main/kokoro.js |
| phonemizer (eSpeak NG compiled to WebAssembly) | inside `app/ext/offscreen.js` | phonemizer: Apache-2.0; eSpeak NG: GPL-3.0-or-later | https://github.com/xenova/phonemizer, https://github.com/espeak-ng/espeak-ng |
| Alegreya, Alegreya Sans, DotGothic16, Pixelify Sans, VT323, Barlow Condensed, Rubik, Doto, Hanken Grotesk | `app/ext/fonts/` | SIL Open Font License 1.1 (`LICENSE-OFL.txt`, `LICENSE-OFL-themes.txt`) | Google Fonts, via Fontsource |

`app/ext/offscreen.js` is a single built file. Narrator's own part of it is in
`engine-src/engine.readable.js`; the libraries' sources are at the links above.

## Downloaded when you use it

| What | When | Licence |
|---|---|---|
| Kokoro-82M voice model and voices | the first time the free voice is used, from Hugging Face | Apache-2.0 (https://huggingface.co/hexgrad/Kokoro-82M) |

## Used through the internet, only if you add your own key

- Google Gemini speech (Google's terms apply: https://ai.google.dev/gemini-api/terms)
- xAI Grok voices (xAI's terms apply: https://x.ai/legal)

## Built into Windows

Reading selections uses Windows UI Automation, and picking text off the
screen uses the text recognition built into Windows (`Windows.Media.Ocr`).
Nothing extra is installed for either.
