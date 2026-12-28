// Idea Tryouts on a Mac: a window of its own, with a Dock icon and a menu, around the page the app serves on this computer.
//
// It holds nothing of the app itself. scripts/mac/app.mjs puts the program in its place and starts it, and says at which
// address; this shows it. When the window closes this ends, and the program closes by itself two minutes later, after a
// round that is running (as on Windows). Built by scripts/release.mjs on a Mac: npm run release.
import Cocoa
import WebKit

final class IdeaTryouts: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate,
  WKDownloadDelegate
{
  private var window: NSWindow!
  private var web: WKWebView!
  /// Where the app answers, once it does.
  private var address: URL?
  private var starting = false
  /// The person has been asked, or nothing would be lost.
  private var mayGo = false
  private var saved: [ObjectIdentifier: URL] = [:]

  func applicationDidFinishLaunching(_ note: Notification) {
    NSApp.mainMenu = menu()

    let how = WKWebViewConfiguration()
    // The opening may sound before the first press, as in the window on Windows.
    how.mediaTypesRequiringUserActionForPlayback = []
    web = WKWebView(frame: .zero, configuration: how)
    web.navigationDelegate = self
    web.uiDelegate = self
    // The page's own colour (--page), so that nothing flashes before the first picture.
    let page = NSColor(name: nil) { look in
      look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        ? NSColor(srgbRed: 0x14 / 255, green: 0x14 / 255, blue: 0x16 / 255, alpha: 1) : .white
    }
    web.underPageBackgroundColor = page

    let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1400, height: 800)
    window = NSWindow(
      contentRect: screen, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered,
      defer: false)
    window.title = "Idea Tryouts"
    window.backgroundColor = page
    window.minSize = NSSize(width: 560, height: 480)
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.contentView = web
    // Filling the screen the first time; after that as it was left.
    window.setFrame(screen, display: false)
    window.setFrameAutosaveName("main")
    window.makeKeyAndOrderFront(nil)
    window.makeFirstResponder(web)
    NSApp.activate(ignoringOtherApps: true)
    start()
  }

  // MARK: Leaving. Closing the window ends the app, and both ask first when something typed isn't saved.

  /// Asks before it closes, never from inside the closing: there the question stood on the screen and heard no key.
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    ifNothingIsLost("Close") { yes in
      guard yes else { return }
      self.mayGo = true
      NSApp.terminate(nil)
    }
    return false
  }

  func applicationShouldTerminate(_ app: NSApplication) -> NSApplication.TerminateReply {
    if mayGo || address == nil { return .terminateNow }
    // The question is on the screen already.
    if window.attachedSheet != nil { return .terminateCancel }
    ifNothingIsLost("Close") { app.reply(toApplicationShouldTerminate: $0) }
    return .terminateLater
  }

  /// The page knows whether something would be lost (client/src/unsaved.ts), and a browser asks it with this same event. A page
  /// that doesn't answer within two seconds has nothing to say.
  private func ifNothingIsLost(_ what: String, _ then: @escaping (Bool) -> Void) {
    guard address != nil else { return then(true) }
    var answered = false
    web.evaluateJavaScript("window.dispatchEvent(new Event('beforeunload', { cancelable: true }))") { free, _ in
      guard !answered else { return }
      answered = true
      if free as? Bool ?? true { return then(true) }
      let box = NSAlert()
      box.messageText = "\(what) without saving?"
      box.informativeText = "What you typed on this page isn't saved yet."
      box.addButton(withTitle: "Keep editing")
      box.addButton(withTitle: what)
      self.window.makeKeyAndOrderFront(nil)
      box.beginSheetModal(for: self.window) { then($0 == .alertSecondButtonReturn) }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
      guard !answered else { return }
      answered = true
      then(true)
    }
  }

  func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool {
    window.makeKeyAndOrderFront(nil)
    return true
  }

  // MARK: Starting the program

  private func start() {
    guard !starting else { return }
    starting = true
    let inside = Bundle.main.resourceURL!.appendingPathComponent("app")
    let program = Process()
    program.executableURL = inside.appendingPathComponent("node/node")
    program.arguments = [inside.appendingPathComponent("scripts/mac/app.mjs").path]
    program.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
    let said = Pipe()
    program.standardOutput = said
    program.standardError = said
    DispatchQueue.global(qos: .userInitiated).async {
      var words = ""
      do {
        try program.run()
        words = String(decoding: said.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        program.waitUntilExit()
      } catch {
        words = error.localizedDescription
      }
      DispatchQueue.main.async {
        self.starting = false
        self.started(words)
      }
    }
  }

  private func started(_ words: String) {
    let place = words.range(of: #"http://127\.0\.0\.1:\d+"#, options: .regularExpression)
    if words.contains("running at"), let place, let found = URL(string: String(words[place]) + "/") {
      address = found
      web.load(URLRequest(url: found))
      return
    }
    let box = NSAlert()
    box.messageText = "Idea Tryouts didn't start"
    box.informativeText = String(words.trimmingCharacters(in: .whitespacesAndNewlines).suffix(900))
    box.addButton(withTitle: "Quit")
    box.runModal()
    NSApp.terminate(nil)
  }

  // MARK: The page

  private func isOurs(_ url: URL) -> Bool {
    url.host == address?.host && url.port == address?.port
  }

  func webView(
    _ view: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = action.request.url else { return decisionHandler(.cancel) }
    if action.shouldPerformDownload { return decisionHandler(.download) }
    if isOurs(url) || ["about", "blob", "data"].contains(url.scheme ?? "") { return decisionHandler(.allow) }
    outside(url)
    decisionHandler(.cancel)
  }

  /// A link that asks for a new window opens in the browser, where the person is signed in.
  func webView(
    _ view: WKWebView, createWebViewWith how: WKWebViewConfiguration, for action: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = action.request.url { outside(url) }
    return nil
  }

  private func outside(_ url: URL) {
    if ["http", "https", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
  }

  /// Nobody answers: the program was closed while the window stayed. Start it again.
  func webView(_ view: WKWebView, didFailProvisionalNavigation: WKNavigation!, withError error: Error) {
    if (error as NSError).code == NSURLErrorCannotConnectToHost { start() }
  }

  func webViewWebContentProcessDidTerminate(_ view: WKWebView) { view.reload() }

  // MARK: Saving a picture of the town

  func webView(_ view: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  func download(
    _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename name: String,
    completionHandler: @escaping (URL?) -> Void
  ) {
    let files = FileManager.default
    guard let folder = files.urls(for: .downloadsDirectory, in: .userDomainMask).first else {
      return completionHandler(nil)
    }
    let plain = (name as NSString).lastPathComponent as NSString
    var to = folder.appendingPathComponent(plain as String)
    var n = 2
    while files.fileExists(atPath: to.path) {
      to = folder.appendingPathComponent(
        "\(plain.deletingPathExtension) \(n)" + (plain.pathExtension.isEmpty ? "" : ".\(plain.pathExtension)"))
      n += 1
    }
    saved[ObjectIdentifier(download)] = to
    completionHandler(to)
  }

  func downloadDidFinish(_ download: WKDownload) {
    if let file = saved.removeValue(forKey: ObjectIdentifier(download)) {
      NSWorkspace.shared.activateFileViewerSelecting([file])
    }
  }

  // MARK: The menu. Without Edit, Command-C and Command-V would do nothing in the page.

  @objc private func again() {
    if address == nil { return start() }
    ifNothingIsLost("Reload") { if $0 { self.web.reload() } }
  }
  @objc private func larger() { web.pageZoom = min(web.pageZoom + 0.1, 2) }
  @objc private func smaller() { web.pageZoom = max(web.pageZoom - 0.1, 0.5) }
  @objc private func plainSize() { web.pageZoom = 1 }

  private func menu() -> NSMenu {
    let bar = NSMenu()
    func add(_ title: String, _ items: [NSMenuItem]) {
      let list = NSMenu(title: title)
      items.forEach(list.addItem)
      let top = NSMenuItem()
      top.submenu = list
      bar.addItem(top)
    }
    func item(_ title: String, _ what: Selector, _ key: String, mine: Bool = false, _ with: NSEvent.ModifierFlags = .command)
      -> NSMenuItem
    {
      let made = NSMenuItem(title: title, action: what, keyEquivalent: key)
      made.keyEquivalentModifierMask = with
      if mine { made.target = self }
      return made
    }
    add(
      "Idea Tryouts",
      [
        item("Hide Idea Tryouts", #selector(NSApplication.hide(_:)), "h"),
        item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
        .separator(),
        item("Quit Idea Tryouts", #selector(NSApplication.terminate(_:)), "q"),
      ])
    add(
      "Edit",
      [
        item("Undo", Selector(("undo:")), "z"),
        item("Redo", Selector(("redo:")), "z", [.command, .shift]),
        .separator(),
        item("Cut", #selector(NSText.cut(_:)), "x"),
        item("Copy", #selector(NSText.copy(_:)), "c"),
        item("Paste", #selector(NSText.paste(_:)), "v"),
        item("Select All", #selector(NSText.selectAll(_:)), "a"),
      ])
    add(
      "View",
      [
        item("Reload", #selector(again), "r", mine: true),
        .separator(),
        item("Actual Size", #selector(plainSize), "0", mine: true),
        item("Zoom In", #selector(larger), "+", mine: true),
        item("Zoom Out", #selector(smaller), "-", mine: true),
        .separator(),
        item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
      ])
    add(
      "Window",
      [
        item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
        item("Close", #selector(NSWindow.performClose(_:)), "w"),
      ])
    return bar
  }
}

let app = NSApplication.shared
let ideaTryouts = IdeaTryouts()
app.delegate = ideaTryouts
app.setActivationPolicy(.regular)
app.run()
