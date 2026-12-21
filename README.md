# Narrator for PC

Narrator reads any text on your Windows screen aloud. You can select text in any app and press a shortcut. Or you can pick text straight off the screen, which also works for text you can't select, like games, pictures, video subtitles and sites that block highlighting. While it reads, the sentence and the word being spoken are highlighted.

It uses natural voices: a free voice that runs on your own PC, or expressive Gemini and Grok voices if you add your own key.

Only need it in Chrome or Edge? There's also the **[Narrator browser extension](https://github.com/Super07s/Narrator-Extension)**.

![The five player looks](docs/looks.png)

## Download and install

1. Go to **[Releases](https://github.com/Super07s/Narrator-PC/releases/latest)** and download `Narrator-PC-1.0.0.zip`.
2. Right-click the zip and choose **Extract All**. Put the folder anywhere you like, for example `C:\Narrator` or `D:\Apps\Narrator`.
3. Open the folder and double-click **Narrator.exe**.

The first time you run it, Windows may show **"Windows protected your PC"**. This is because the app isn't signed by a big publisher. Click **More info**, then **Run anyway**.

The player appears in the bottom-right corner, and Narrator's icon sits by the clock on the taskbar. If you can't see the icon, click the **^** arrow next to the clock.

Needs Windows 10 or 11 (64-bit).

## How to use it

| Shortcut | What it does |
|---|---|
| **Ctrl + Alt + R** | Reads the text you selected, in any app: browsers, Discord, Word, PDFs, Notepad and so on |
| **Ctrl + Alt + S** | Picks text off the screen (see below) |
| **Ctrl + Alt + P** | Plays or pauses |
| **Space** / **← →** | In the player: play or pause, and skip back or forward a sentence |

You can change any of these in **Settings → Shortcuts**.

### Reading what you selected

Select some text and press **Ctrl + Alt + R**. Narrator first asks the app for the text you selected. If the app won't share it, Narrator copies the text for you and then puts back whatever was on your clipboard before.

### Picking text off the screen

Press **Ctrl + Alt + S**. The screen freezes for a moment and Windows finds the words on it. Then you can either:

- **click the first word, then the last word**, or
- **drag a box** around the text.

Narrator reads it, and the sentence and the current word are highlighted right on top of your screen. Narrator stays in the same column, so a menu or sidebar next to the text isn't read out. Press **Esc** to cancel.

![Picking text off the screen](docs/pick.png)

### The tray icon

Right-click Narrator's icon by the clock to:

- read selected text or what you copied
- pick text off the screen
- change the voice or the look
- turn the on-screen highlight on or off
- open Settings
- turn on **Start with Windows**
- quit

Clicking the icon shows or hides the player.

### The player

- Drag the player by its top bar to move it.
- The **↘** button shrinks it to a small pill with just play/pause. The arrow on the pill opens the full player again.
- There are five looks: **Classic**, **Quest Log**, **Tape Deck**, **Expressive** and **Dot Matrix**. Pick one from the tray icon or in Settings.

## Voices

| Voice | Cost | Notes |
|---|---|---|
| **Free voice** (Kokoro) | Free | Runs on your PC. The first time, it downloads the voice model (a few hundred MB). A graphics card makes it much faster. |
| **Gemini** | Free tier, then paid | Expressive and acts out the text. Needs your own key from Google. |
| **Grok** | Paid | Expressive. Needs your own key and credits from xAI. |

To switch voices, use the voice button at the top of the player or the tray icon → **Voice**.

### Adding a Gemini key

1. Go to [Google AI Studio](https://aistudio.google.com/apikey) and sign in.
2. Click **Create API key** and copy it.
3. Open Narrator's **Settings** (tray icon → Settings), find **Gemini voices**, and paste the key.

Google's free tier allows a small number of requests a day. The **Spending** panel in Settings shows what you've used and lets you set a monthly budget.

### Adding a Grok key

1. Go to the [xAI console](https://console.x.ai), sign in and add credits.
2. Create an API key and copy it.
3. Paste it in Narrator's **Settings** under **Grok voices**.

### Privacy

Your keys are stored only on your PC, encrypted for your Windows account, and they're sent only to Google or xAI. The free voice runs entirely on your PC. Gemini and Grok receive only the text you ask Narrator to read. Pictures of your screen are read by Windows on your PC and are never uploaded.

## Settings

Open them from the tray icon → **Settings**.

- **Gemini voices**, **Grok voices**, **Free voice**: keys, voice choice and delivery style
- **Spending**: what you've used today and this month, plus an optional budget
- **Player look**: the five looks
- **Reading**: turn *\*sighs\**, *\*laughs\** and *\*gasps\** into real sounds (Gemini and Grok)
- **On your PC**: the on-screen highlight, and starting with Windows
- **Shortcuts**: click one and press new keys. Esc keeps the old keys and Backspace turns a shortcut off.

Settings are saved in `%APPDATA%\Narrator`.

## Troubleshooting

- **Nothing happens when I press a shortcut.** Another app may already use those keys. Open Settings → Shortcuts. A shortcut in use elsewhere is marked there, so click it and choose different keys.
- **"Nothing was selected".** Some apps don't let other programs see what's selected. Use **Ctrl + Alt + S** to pick the text off the screen instead.
- **Picking finds no words.** Windows needs a language with text recognition installed. English is installed on almost every PC. If not, add it in Windows **Settings → Time & language → Language & region**.
- **The highlight on screen is in the wrong place.** The page moved after you picked the text. The highlight is drawn where the words were when you picked them. Pick again, or turn the highlight off from the tray icon.
- **The free voice is slow.** The first reading downloads and prepares the model. After that it's quick, especially with a graphics card.
- **Windows protected your PC.** Click **More info → Run anyway**. You only see this the first time.

## Uninstall

1. In the tray menu, untick **Start with Windows**, then choose **Quit Narrator**.
2. Delete the Narrator folder.
3. To remove your settings too, delete `%APPDATA%\Narrator`.

## Building it yourself

You'll need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm start            # run Narrator from source
npm run build:win    # make dist/Narrator-PC-<version>.zip for Windows
```

`npm run build:win` downloads Electron for Windows, adds the app, sets the icon and name on `Narrator.exe`, and zips it. It uses the `zip` and `unzip` commands, so run it on Linux, macOS or WSL.

How it's put together:

- `app/main.js`: the app. It creates the tray icon, shortcuts and windows, reads selections, handles screen picking and the on-screen highlight.
- `app/helper.ps1`: a small hidden Windows PowerShell helper. It reads the selection through UI Automation, presses Ctrl+C when an app won't share its selection, and runs Windows' built-in text recognition.
- `app/web/`: the pick screen, the on-screen highlight and the app's settings section.
- `app/ext/`: the player, voice engine and settings page, shared with the [Narrator browser extension](https://github.com/Super07s/Narrator-Extension).
- `engine-src/engine.readable.js`: a readable copy of the voice engine.
- `test/`: end-to-end tests that run the app with a stand-in for the Windows helper (`npm test` on Linux needs Xvfb).

## Licence

GPL-3.0-or-later. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
