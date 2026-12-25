// Plain-language knowledge about well-known folders. status: safe | review | keep.
const redownload = (who) => `Nothing is lost. ${who} downloads what it needs again, so the next run is slower.`;

/** Developer and command line caches at fixed places. `each` lists the children separately. */
export const DEV_ITEMS = [
  { at: 'Library/Developer/Xcode/DerivedData', each: true, status: 'safe', what: 'Xcode build output for one project.', breaks: 'Nothing is lost. The next build of that project takes longer.' },
  { at: 'Library/Developer/Xcode/Archives', each: true, status: 'review', what: 'App builds you archived in Xcode, usually for App Store releases.', breaks: 'You can no longer re-export these builds or decode crash reports from them.' },
  { at: 'Library/Developer/Xcode/iOS DeviceSupport', each: true, status: 'safe', what: 'Debug files for one iOS version.', breaks: 'Xcode copies them again when you connect a device with that version.' },
  { at: 'Library/Developer/Xcode/DocumentationCache', title: 'Xcode documentation', status: 'safe', what: 'Downloaded Xcode documentation.', breaks: redownload('Xcode') },
  { at: 'Library/Developer/CoreSimulator/Caches', title: 'iOS simulator cache', status: 'safe', what: 'Start-up caches for iOS simulators.', breaks: 'The first simulator start is slower. Your simulators stay.' },
  { at: '.npm/_cacache', title: 'npm downloads', status: 'safe', what: 'Packages npm has already downloaded.', breaks: redownload('npm') },
  { at: '.npm/_npx', title: 'npx tools', status: 'safe', what: 'Tools you ran once with npx.', breaks: redownload('npx') },
  { at: '.npm/_logs', title: 'npm logs', status: 'safe', what: 'npm log files.', breaks: 'Nothing changes.' },
  { at: 'Library/pnpm/store', title: 'pnpm packages', status: 'review', shared: 'every pnpm project', what: 'The package store that pnpm projects link to.', breaks: 'Existing projects may need "pnpm install" again.' },
  { at: '.gradle/caches', title: 'Gradle downloads', status: 'review', shared: 'every Android, Flutter and Gradle project', what: 'Libraries and build output Gradle has downloaded.', breaks: 'The next Android or Flutter build downloads a lot again and needs the internet.' },
  { at: '.gradle/wrapper', title: 'Gradle versions', status: 'review', shared: 'every Android, Flutter and Gradle project', what: 'Copies of Gradle itself, one per version.', breaks: redownload('Each project') },
  { at: '.gradle/daemon', title: 'Gradle logs', status: 'safe', what: 'Logs from Gradle\'s background process.', breaks: 'Nothing changes.' },
  { at: '.android/cache', title: 'Android SDK cache', status: 'safe', what: 'Android SDK download cache.', breaks: redownload('The SDK manager') },
  { at: '.pub-cache', title: 'Dart and Flutter packages', status: 'review', shared: 'every Dart and Flutter project', what: 'Dart and Flutter packages.', breaks: 'Every Flutter project needs "flutter pub get" again. Globally activated tools disappear.' },
  { at: '.dartServer', title: 'Dart editor cache', status: 'safe', what: 'Analysis cache for Dart in your editor.', breaks: 'The editor re-analyses your Dart code once.' },
  { at: '.cocoapods/repos', title: 'CocoaPods library list', status: 'review', shared: 'every iOS project using CocoaPods', what: 'The CocoaPods list of available libraries.', breaks: redownload('"pod install"') },
  { at: '.cargo/registry', title: 'Rust packages', status: 'safe', what: 'Downloaded Rust packages.', breaks: redownload('Cargo') },
  { at: '.m2/repository', title: 'Maven libraries', status: 'review', shared: 'every Maven project', what: 'Downloaded Java libraries.', breaks: 'Libraries you installed only on this Mac are not on the internet to download again.' },
  { at: '.cache', each: true, status: 'review', what: 'Working files kept by a command line tool.', breaks: 'Usually rebuilt, but some tools keep large downloads or sign-ins here.' },
];

/** Better words for particular cache folders, by name. */
export const CACHE_NOTES = {
  huggingface: { status: 'review', what: 'AI models downloaded from Hugging Face.', breaks: 'Models download again when used. They can be many gigabytes, and gated ones need access.' },
  'ms-playwright': { status: 'review', what: 'Browsers that Playwright uses for automated tests.', breaks: 'Tests fail until you run "npx playwright install".' },
  'ms-playwright-go': { status: 'review', what: 'Browser driver for Playwright in Go.', breaks: 'Go tools using Playwright need to install it again.' },
  'mongodb-binaries': { status: 'safe', what: 'MongoDB copies used by automated tests.', breaks: redownload('The test tool') },
  homebrew: { status: 'safe', what: 'Installers Homebrew has already used.', breaks: 'Nothing. Installed programs stay.' },
  pip: { status: 'safe', what: 'Downloaded Python packages.', breaks: redownload('pip') },
  uv: { status: 'safe', what: 'Downloaded Python packages and tools.', breaks: redownload('uv') },
  prisma: { status: 'safe', what: 'Prisma database engine files.', breaks: redownload('Prisma') },
  'node-gyp': { status: 'safe', what: 'Node.js headers used when building native packages.', breaks: redownload('node-gyp') },
  pkg: { status: 'safe', what: 'Node.js copies used to package command line apps.', breaks: redownload('The tool') },
};

/** Electron and Chromium cache folders inside an app's own data folder. */
export const CHROMIUM_CACHES = ['Cache', 'Code Cache', 'GPUCache', 'CachedData', 'CachedExtensionVSIXs', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ShaderCache', 'GrShaderCache', 'Crashpad'];

/** Home folders that belong to a known app or tool. */
export const DOTFOLDERS = [
  { dot: '.android', label: 'Android Studio and SDK tools', ids: ['com.google.android.studio'], commands: ['adb', 'flutter'], sharedWith: 'Flutter and other Android projects', what: 'Android emulators, device keys and the debug signing key.' },
  { dot: '.gradle', label: 'Gradle', ids: ['com.google.android.studio', 'com.jetbrains.intellij'], commands: ['gradle', 'flutter'], sharedWith: 'Flutter and other Gradle projects', what: 'Gradle downloads, build caches and settings.' },
  { dot: 'Library/Android/sdk', label: 'Android SDK', ids: ['com.google.android.studio'], commands: ['flutter', 'adb'], sharedWith: 'Flutter, which builds Android apps with it', what: 'The Android SDK: build tools, platforms and emulator images.' },
  { dot: '.vscode', label: 'Visual Studio Code', ids: ['com.microsoft.vscode'], commands: ['code'], what: 'VS Code extensions.' },
  { dot: '.vscode-shared', label: 'Visual Studio Code', ids: ['com.microsoft.vscode'], commands: ['code'], what: 'Data shared between VS Code installations.' },
  { dot: '.docker', label: 'Docker', ids: ['com.docker.docker'], commands: ['docker'], what: 'Docker settings and registry sign-ins.' },
  { dot: '.lmstudio', label: 'LM Studio', ids: ['ai.elementlabs.lmstudio'], commands: ['lms'], what: 'LM Studio chats and downloaded AI models.' },
  { dot: '.cursor', label: 'Cursor', ids: ['com.todesktop.230313mzl4w4u92'], commands: ['cursor'], what: 'Cursor extensions and settings.' },
  { dot: '.BurpSuite', label: 'Burp Suite', ids: ['com.portswigger.burpsuite', 'com.install4j.burp'], commands: [], what: 'Burp Suite settings and extensions.' },
  { dot: '.packettracer', label: 'Cisco Packet Tracer', ids: [], names: ['ciscopackettracer', 'packettracer'], commands: [], what: 'Cisco Packet Tracer settings.' },
  { dot: '.anydesk', label: 'AnyDesk', ids: ['com.philandro.anydesk'], commands: [], what: 'AnyDesk settings and this Mac\'s AnyDesk identity.' },
  { dot: '.junie', label: 'JetBrains Junie', ids: [], idPrefix: 'com.jetbrains.', commands: ['junie'], what: 'Settings for the JetBrains AI assistant.' },
  { dot: '.pgadmin', label: 'pgAdmin', ids: ['org.pgadmin.pgadmin4'], commands: [], what: 'pgAdmin saved servers and history.' },
  { dot: '.mongodb', label: 'MongoDB tools', ids: ['com.mongodb.compass'], commands: ['mongosh', 'mongod'], what: 'MongoDB shell history and settings.' },
  { dot: '.ionic', label: 'Ionic', ids: [], commands: ['ionic'], what: 'Ionic command line settings.' },
  { dot: '.node-red', label: 'Node-RED', ids: [], commands: ['node-red'], what: 'Node-RED flows you created, and its settings.' },
  { dot: '.cocoapods', label: 'CocoaPods', ids: [], commands: ['pod'], sharedWith: 'iOS and Flutter projects', what: 'CocoaPods library lists.' },
  { dot: '.pub-cache', label: 'Dart and Flutter', ids: [], commands: ['dart', 'flutter'], sharedWith: 'every Flutter project', what: 'Dart and Flutter packages.' },
];

/** What each place in ~/Library holds. `auto` means preselected when uninstalling the owner. */
export const LIBRARY_PLACES = [
  { dir: 'Library/Caches', category: 'Caches', status: 'safe', what: (n) => `Temporary files ${n} can recreate.`, breaks: 'Nothing changes.' },
  { dir: 'Library/Logs', category: 'Logs', status: 'safe', what: (n) => `Log files from ${n}.`, breaks: 'Nothing changes.' },
  { dir: 'Library/HTTPStorages', category: 'Web data', status: 'safe', what: (n) => `Network storage and cookies for ${n}.`, breaks: `You may be signed out of it.` },
  { dir: 'Library/WebKit', category: 'Web data', status: 'safe', what: (n) => `Web page data stored by ${n}.`, breaks: 'You may be signed out of it.' },
  { dir: 'Library/Saved Application State', category: 'Settings', status: 'safe', what: (n) => `Which windows ${n} had open.`, breaks: 'Its windows do not reopen.' },
  { dir: 'Library/Preferences', category: 'Settings', status: 'safe', what: (n) => `Settings for ${n}.`, breaks: 'It starts with default settings if you install it again.' },
  { dir: 'Library/Application Scripts', category: 'Settings', status: 'safe', what: (n) => `Script folder macOS made for ${n}.`, breaks: 'Nothing changes.' },
  { dir: 'Library/Application Support', category: 'App data', status: 'review', what: (n) => `Data and settings of ${n}. It can include things you made or saved in it.`, breaks: 'Anything stored only in this app is gone once the Bin is emptied.' },
  { dir: 'Library/Containers', category: 'App data', status: 'review', what: (n) => `Private storage of ${n}. It can include your documents and chats.`, breaks: 'Anything stored only in this app is gone once the Bin is emptied.' },
  { dir: 'Library/Group Containers', category: 'App data', status: 'review', what: (n) => `Storage ${n} shares with its extensions or sister apps.`, breaks: 'Sister apps from the same maker may lose data or sign-ins.' },
];

export const DATA_WARNINGS = {
  'com.docker.docker': 'This holds every Docker image, container and volume, including databases inside them.',
  'google': 'This holds Chrome profiles: bookmarks, history and saved passwords that are not synced.',
  'bravesoftware': 'This holds Brave profiles: bookmarks, history and saved passwords that are not synced.',
  'mozilla': 'This holds Firefox profiles: bookmarks, history and saved passwords that are not synced.',
  'com.utmapp.utm': 'This holds your virtual machines.',
};

/** Extra names apps use for their files that do not appear in the app itself. */
export const ALIASES = {
  'com.docker.docker': { ids: ['com.electron.dockerdesktop', 'com.docker.install'], names: ['dockerdesktop', 'dockersecretsengine'] },
  'com.google.chrome': { ids: ['com.google.keystone', 'com.google.googleupdater'], names: [] },
};

/** Identifiers of building blocks that many apps include, so they do not point to one removed app. */
export const LIBRARY_IDS = /^(com\.(amplitude|firebase|segment|install4j|qtproject|crashlytics|bugsnag|mixpanel|electron)|io\.sentry|org\.(python|sparkle-project|swift)|net\.java)(\.|$)/i;

/** Apps whose data folder has a plain name, so a leftover folder can be tied to one app. Keys are simplified names. */
export const KNOWN_FOLDERS = {
  realtimeboard: { label: 'Miro', ids: ['com.electron.realtimeboard'], names: ['miro'] },
  pgadmin: { label: 'pgAdmin', ids: ['org.pgadmin.pgadmin4'], names: ['pgadmin', 'pgadmin4'] },
  bravesoftware: { label: 'Brave', ids: ['com.brave.browser'], names: ['bravebrowser'] },
  vivaldi: { label: 'Vivaldi', ids: ['com.vivaldi.vivaldi'], names: ['vivaldi'] },
  slack: { label: 'Slack', ids: ['com.tinyspeck.slackmacgap'], names: ['slack'] },
  discord: { label: 'Discord', ids: ['com.hnc.discord'], names: ['discord'] },
  spotify: { label: 'Spotify', ids: ['com.spotify.client'], names: ['spotify'] },
  figma: { label: 'Figma', ids: ['com.figma.desktop'], names: ['figma'] },
  'zoom.us': { label: 'Zoom', ids: ['us.zoom.xos'], names: ['zoom.us'] },
  gitkraken: { label: 'GitKraken', ids: ['com.axosoft.gitkraken'], names: ['gitkraken'] },
};
