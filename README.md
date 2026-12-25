<img src="docs/icon.png" width="96" alt="">

# Mac Cleaner

Finds junk files, uninstalls apps with everything they left behind, and explains each item in plain language. Everything runs on your Mac. It moves things to the Bin only after you confirm. It never permanently deletes anything and never empties the Bin.

![Home](docs/screenshot-home.png)
![Junk files](docs/screenshot-light.png)
![Leftovers with filters, dark theme](docs/screenshot-dark.png)

## Download

**[Download Mac Cleaner](../../releases/latest/download/Mac-Cleaner.zip)** (about 2 MB, for Macs with Apple silicon)

You need macOS 15 or newer and [Node.js](https://nodejs.org) 22 or newer.

1. Open the zip and drag **Mac Cleaner** to Applications.
2. Open it. The first time, macOS says it could not check the app, because it is not notarised by Apple. Press **Done**.
3. Go to System Settings, **Privacy & Security**, scroll down and press **Open Anyway**. You only do this once for each version.

Only do this if you trust the app. You can read all the code here, or build it yourself. All versions are on the [Releases page](../../releases).

## Build it yourself

macOS opens an app you built yourself without the warning. This should work on Intel Macs too, but it has not been tested on one. You need macOS 15 or newer, Node.js 22 or newer, and Apple's command line tools (`xcode-select --install`). Download this project, then in its folder run:

```bash
npm run app
```

This makes `build/Mac Cleaner.app`. Drag it to Applications and open it. It still needs Node.js on the Mac.

## Or run it in your browser

```bash
npm install
npm start
```

Press Control-C in the terminal to stop.

| Command | What it does |
|---|---|
| `npm start` | The real thing, in your browser |
| `npm run scan-only` | Scans your Mac, but refuses to move anything |
| `npm run demo` | Uses a pretend home folder, so you can try every button |
| `npm run app` | Builds the Mac app and a zip to share |
| `npm test` | Runs the tests, on temporary folders only |
| `npm run test:bin` | Moves a tiny pretend app to your real Bin to check `/usr/bin/trash` |

## AI explanations (optional)

Without AI, everything works with built-in labels.

**Already set up?** Mac Cleaner looks for AI on this Mac each time it starts and uses the first it finds:

1. What you last chose in **AI settings**
2. `ANTHROPIC_API_KEY` in the terminal
3. Claude Code, if you are signed in. No API key needed. It counts towards your Claude plan's limits.
4. Ollama or LM Studio, if one is running with a chat model

It also finds `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY` and `OPENROUTER_API_KEY`. Press **Use this** in AI settings and pick a model once.

Mac Cleaner only asks Claude Code whether it is signed in. It never opens its credential files. Questions run with all of Claude Code's file and command tools, plugins and settings turned off.

**Not set up?** Press **AI settings**, choose a service, paste your API key, press "Check key and list models", choose a model and save. A ChatGPT subscription is not an API key.

**Where a key you paste is kept:** in the macOS Keychain if you tick "Remember", otherwise only until you stop Mac Cleaner. It is never written to a file or shown again, and it is sent only to the service you chose. Keys from the terminal are not copied.

**What is sent:** the location, size and last-changed date of each item, only after you press "Explain with AI" and approve the list you are shown. Your home folder, user name, computer name and email addresses are replaced first. File contents are never sent, but file and folder names are. How long they are kept depends on the service. Anthropic keeps requests to `claude-opus-5-6` for 30 days.

**What AI can do:** write the explanation, and make a label more careful. It cannot unlock, select or move anything.

## What the labels mean

- **Safe**: recreated automatically. Selected for you.
- **Check first**: may hold settings, sign-ins, big downloads or your work. You choose.
- **Keep**: cannot be moved, with the reason shown. If the label came from AI, the item is only deselected and you can still choose it.
- **In use**: an app or tool has it open. Quit that, then scan again.
- **Shared**: other apps or projects use it too. Never selected for you.

In **Leftovers**, a colour shows how sure the match is:

- **App not found** (purple): it carries an app's own identifier, or starts a program that is gone, and no such app is on this Mac.
- **Not sure** (yellow): matched by name only, or made by a building block many apps include. It may belong to a tool you still use.
- **Same maker** (blue): you still have another app from that company, which may use it.

Every scan can be searched and filtered. **Filters** adds label, kind of file, size, age and sorting. "Select all" picks only what is shown and skips shared items. Filters only change what you see: anything selected stays selected, and the confirmation always lists everything.

## Safety rules

- Only known places can be cleaned: app data in `~/Library`, home dotfolders, installer files in Downloads, and whole apps in Applications.
- Always refused: Documents, Desktop, Photos, iCloud Drive and other synced drives, Mail, Messages, keychains, `~/.ssh`, `~/.config`, password managers, macOS's own files, and anything containing a Git project, a signing key or a private key.
- Links are refused, so a folder cannot secretly point somewhere else.
- Every item is checked when scanned, when you review, and again just before it moves.
- The helper listens on `127.0.0.1` only. Each launch has a new secret token, and requests from other websites are rejected.

The rules are in `src/policy.js` and `src/assess.js`.

## Known limits

- **Some app folders say macOS did not allow reading them.** Those stay. To include them, give Mac Cleaner Full Disk Access in System Settings, under Privacy & Security. You may need to do it again after building a new version. If you use `npm start`, it is your terminal that needs the access, and everything you run there gets it too, so turn it off afterwards.
- **App Store apps and apps installed for all users** may need an administrator. If macOS refuses, press "Show in Finder" and drag the app to the Bin there. System-wide parts in `/Library` are listed but not moved.
- **Finding leftovers works by name**, so it can be wrong. Nothing there is selected for you.
- **It is cautious about caches.** One that contains a Git checkout or test key is kept, even if it could be downloaded again. For those, use the tool's own command, such as `uv cache clean`.
- **Space is freed when you empty the Bin**, not before.

## Building an app to share

`npm run app` also makes `build/Mac-Cleaner.zip`. To put it behind the download link above, create a new release on GitHub, attach that file without renaming it, and publish the release as the latest one.

To make it easier for people to open:

- `BUNDLE_NODE=/path/to/node npm run app` puts Node.js inside, so people need not install it. Use the one from nodejs.org, not Homebrew's.
- `SIGN_IDENTITY="Developer ID Application: ..." npm run app` signs it. You then need to notarise it with your Apple developer account, staple the result to the app and zip it again.

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

MIT licence. Provided without warranty: check the list before you confirm.
