// A small window around the local helper. It starts the helper, shows its page, and stops it on quit.
import AppKit
import WebKit

let minimumNode = 22

/// Runs a program and returns what it printed, or nil if it fails or takes too long.
func output(_ path: String, _ args: [String], seconds: Double) -> String? {
    let p = Process(), pipe = Pipe()
    p.executableURL = URL(fileURLWithPath: path)
    p.arguments = args
    p.standardOutput = pipe
    p.standardError = FileHandle.nullDevice
    p.standardInput = FileHandle.nullDevice
    do { try p.run() } catch { return nil }
    let stop = DispatchWorkItem { p.terminate() }
    DispatchQueue.global().asyncAfter(deadline: .now() + seconds, execute: stop)
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    p.waitUntilExit()
    stop.cancel()
    return p.terminationStatus == 0 ? String(decoding: data, as: UTF8.self) : nil
}

/// Apps opened from Finder get a bare PATH. Ask the login shell for the real one, to find Node and command line tools.
func shellPath() -> String {
    let shell = ProcessInfo.processInfo.environment["SHELL"] ?? "/bin/zsh"
    let mark = "__MAC_CLEANER_PATH__"
    let text = output(shell, ["-lic", "printf '\(mark)%s\(mark)' \"$PATH\""], seconds: 5) ?? ""
    let parts = text.components(separatedBy: mark)
    return (parts.count >= 3 ? parts[1] + ":" : "") + "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
}

func findNode(path: String) -> String? {
    let bundled = Bundle.main.resourceURL!.appendingPathComponent("node").path
    let kegs = ["26", "24", "22"].map { "/opt/homebrew/opt/node@\($0)/bin/node" }
    let dirs = path.split(separator: ":").filter { $0.hasPrefix("/") }.map { "\($0)/node" }
    for node in [bundled] + dirs + kegs where FileManager.default.isExecutableFile(atPath: node) {
        let version = output(node, ["-p", "process.versions.node"], seconds: 5) ?? ""
        if let major = Int(version.split(separator: ".").first ?? ""), major >= minimumNode { return node }
    }
    return nil
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var helper: Process?
    var helperInput: Pipe?  // the helper stops when this closes, even if the app crashes
    var origin: URL?
    var quitting = false

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMenu()
        web = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        web.navigationDelegate = self
        web.uiDelegate = self
        web.underPageBackgroundColor = .windowBackgroundColor
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1120, height: 780), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Mac Cleaner"
        window.contentView = web
        window.contentMinSize = NSSize(width: 420, height: 480)
        window.center()
        window.setFrameAutosaveName("Main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
        Task.detached {
            let path = shellPath()
            let node = findNode(path: path)
            await self.start(node: node, path: path)
        }
    }

    func start(node: String?, path: String) {
        guard let node else {
            stop(title: "Mac Cleaner needs Node.js", text: "Install Node.js \(minimumNode) or newer from nodejs.org, then open Mac Cleaner again.", link: URL(string: "https://nodejs.org/en/download"))
            return
        }
        let p = Process(), out = Pipe(), input = Pipe()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = [Bundle.main.resourceURL!.appendingPathComponent("helper/src/main.js").path, "--app"] + CommandLine.arguments.dropFirst().filter { ["--demo", "--read-only"].contains($0) }
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = path
        p.environment = env
        p.standardOutput = out
        p.standardInput = input
        p.terminationHandler = { _ in
            Task { @MainActor in
                if !self.quitting { self.stop(title: "Mac Cleaner stopped", text: "Its helper closed unexpectedly. Open Mac Cleaner again.") }
            }
        }
        do { try p.run() } catch {
            stop(title: "Mac Cleaner could not start", text: error.localizedDescription)
            return
        }
        helper = p
        helperInput = input
        Task.detached {
            // The helper's first line is the address of its page, with the secret token for this launch.
            var line = Data()
            while !line.contains(10) {
                let more = out.fileHandleForReading.availableData
                if more.isEmpty { return }
                line.append(more)
            }
            let text = String(decoding: line.prefix { $0 != 10 }, as: UTF8.self)
            await self.show(URL(string: text))
            while !out.fileHandleForReading.availableData.isEmpty {}  // keep the pipe empty
        }
    }

    func show(_ url: URL?) {
        guard let url, url.host == "127.0.0.1" else { return }
        origin = url
        web.load(URLRequest(url: url))
    }

    func stop(title: String, text: String, link: URL? = nil) {
        quitting = true
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.addButton(withTitle: link == nil ? "Quit" : "Open nodejs.org")
        if link != nil { alert.addButton(withTitle: "Quit") }
        if alert.runModal() == .alertFirstButtonReturn, let link { NSWorkspace.shared.open(link) }
        NSApp.terminate(nil)
    }

    // Only the helper's own page may load in this window. Links open in the browser.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, let origin else { return .cancel }
        if url.scheme == "http", url.host == origin.host, url.port == origin.port { return .allow }
        return .cancel
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "https" { NSWorkspace.shared.open(url) }
        return nil
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { if let origin { web.load(URLRequest(url: origin)) } }

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ note: Notification) {
        quitting = true
        try? helperInput?.fileHandleForWriting.close()
        helper?.terminate()
    }

    func buildMenu() {
        let main = NSMenu()
        func menu(_ title: String, _ items: [(String, Selector, String)?]) {
            let holder = NSMenuItem(), sub = NSMenu(title: title)
            for item in items {
                if let item { sub.addItem(withTitle: item.0, action: item.1, keyEquivalent: item.2) } else { sub.addItem(.separator()) }
            }
            holder.submenu = sub
            main.addItem(holder)
        }
        menu("Mac Cleaner", [("About Mac Cleaner", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), nil, ("Hide Mac Cleaner", #selector(NSApplication.hide(_:)), "h"), nil, ("Quit Mac Cleaner", #selector(NSApplication.terminate(_:)), "q")])
        // Without an Edit menu, copy and paste do not work in the page.
        menu("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"), nil, ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
        menu("Window", [("Minimise", #selector(NSWindow.performMiniaturize(_:)), "m"), ("Close", #selector(NSWindow.performClose(_:)), "w")])
        NSApp.mainMenu = main
    }
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.setActivationPolicy(.regular)
    withExtendedLifetime(delegate) { app.run() }
}
