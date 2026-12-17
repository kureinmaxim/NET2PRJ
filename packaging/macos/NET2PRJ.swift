// NET2PRJ — родная оболочка для macOS.
//
// Окно WebKit с собственным значком в Dock и русским меню. Сервер запускает
// Contents/Resources/app/desktop/launcher.mjs --embedded: он находит уже работающий
// сервер, адрес NAS из config.json или поднимает локальный, и выводит NET2PRJ_URL=<адрес>.
// Локальный сервер останавливается сам через несколько минут после закрытия окна.
//
// Сборка — packaging/build.mjs (swiftc, arm64 + x86_64).
import Cocoa
import WebKit

private final class Buffer: @unchecked Sendable {
    var data = Data()
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate,
    WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate
{
    private let frameName = "NET2PRJ.main"
    private let zoomKey = "NET2PRJ.pageZoom"
    private var window: NSWindow!
    private var webView: WKWebView!
    private var serverURL: URL?
    private var launcher: Process?
    private var launcherPipe: Pipe?
    private var generation = 0
    private var resolved = false
    private var retried = false

    private let resources = Bundle.main.resourceURL!
    private var dataDir: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/NET2PRJ", isDirectory: true)
    }

    // MARK: - запуск

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        buildWindow()
        showMessage("Запуск NET2PRJ…", detail: "")
        startServer()
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window.makeKeyAndOrderFront(nil) }
        return true
    }

    private func nodeExecutable() -> URL? {
        let fm = FileManager.default
        let bundled = resources.appendingPathComponent("node")
        if fm.isExecutableFile(atPath: bundled.path) { return bundled }
        for p in ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
        where fm.isExecutableFile(atPath: p) {
            return URL(fileURLWithPath: p)
        }
        return nil
    }

    /// Запускает launcher.mjs --embedded и ждёт строку NET2PRJ_URL=…
    private func startServer() {
        generation += 1
        let gen = generation
        resolved = false
        guard let node = nodeExecutable() else {
            fail("Не найден Node.js.", detail: "Установите пакет NET2PRJ со встроенным Node или Node.js 22.13+.")
            return
        }
        let p = Process()
        p.executableURL = node
        p.arguments = [resources.appendingPathComponent("app/desktop/launcher.mjs").path, "--embedded"]
        p.currentDirectoryURL = resources.appendingPathComponent("app")
        p.standardInput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        let pipe = Pipe()
        p.standardOutput = pipe
        let buffer = Buffer()

        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            if chunk.isEmpty { // launcher завершился
                handle.readabilityHandler = nil
                DispatchQueue.main.async { self?.launcherEnded(gen) }
                return
            }
            buffer.data.append(chunk)
            guard let text = String(data: buffer.data, encoding: .utf8),
                let line = text.split(separator: "\n").first(where: { $0.hasPrefix("NET2PRJ_URL=") }),
                let url = URL(string: String(line.dropFirst("NET2PRJ_URL=".count)))
            else { return }
            handle.readabilityHandler = nil
            DispatchQueue.main.async { self?.serverReady(url, gen) }
        }

        do {
            try p.run()
        } catch {
            fail("Не удалось запустить сервер.", detail: error.localizedDescription)
            return
        }
        launcher = p
        launcherPipe = pipe // держим открытым: сервер может работать в этом процессе
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in
            guard let self, gen == self.generation, !self.resolved else { return }
            self.fail("Сервер не ответил за 30 секунд.", detail: "")
        }
    }

    private func serverReady(_ url: URL, _ gen: Int) {
        guard gen == generation, !resolved else { return }
        resolved = true
        serverURL = url
        webView.load(URLRequest(url: url))
    }

    private func launcherEnded(_ gen: Int) {
        guard gen == generation, !resolved else { return }
        resolved = true
        fail("Сервер не запустился.", detail: "")
    }

    // MARK: - окно

    private func buildWindow() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.applicationNameForUserAgent = "NET2PRJ-macOS"
        webView = WKWebView(frame: .zero, configuration: config)
        restoreZoom()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsMagnification = true
        if #available(macOS 13.3, *) { webView.isInspectable = true }

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1400, height: 860),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false)
        window.title = "NET2PRJ"
        window.minSize = NSSize(width: 420, height: 480)
        window.tabbingMode = .disallowed
        window.contentView = webView
        window.delegate = self
        if !window.setFrameUsingName(frameName, force: true) { window.center() }
        keepOnScreen()
        window.makeKeyAndOrderFront(nil)
    }

    /// Монитор могли отключить или уменьшить: окно целиком остаётся на доступном экране.
    private func keepOnScreen() {
        let old = window.frame
        let overlap = { (s: NSScreen) -> CGFloat in
            let r = s.visibleFrame.intersection(old)
            return r.isNull ? 0 : r.width * r.height
        }
        guard let best = NSScreen.screens.max(by: { overlap($0) < overlap($1) }) else { return }
        let area = (overlap(best) > 0 ? best : NSScreen.main ?? best).visibleFrame
        var f = old
        f.size.width = min(max(f.width, window.minSize.width), area.width)
        f.size.height = min(max(f.height, window.minSize.height), area.height)
        f.origin.x = min(max(f.minX, area.minX), area.maxX - f.width)
        f.origin.y = min(max(f.minY, area.minY), area.maxY - f.height)
        if f != old { window.setFrame(f, display: false) }
    }

    /// Запоминается только обычное окно: не свёрнутое, не развёрнутое и не полноэкранное.
    private func saveWindow() {
        guard let window = window, window.isVisible, !window.isMiniaturized, !window.isZoomed,
              !window.styleMask.contains(.fullScreen) else { return }
        window.saveFrame(usingName: frameName)
    }

    func windowDidEndLiveResize(_ notification: Notification) { saveWindow() }
    func windowDidMove(_ notification: Notification) { saveWindow() }
    func windowWillMiniaturize(_ notification: Notification) { saveWindow() }
    func windowWillClose(_ notification: Notification) { saveWindow() }
    func applicationWillTerminate(_ notification: Notification) { saveWindow() }

    private func showMessage(_ title: String, detail: String, error: Bool = false) {
        let esc = { (s: String) in
            s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        }
        let log = dataDir.appendingPathComponent("net2prj.log").path
        let html = """
            <!doctype html><meta charset="utf-8"><style>
            body{font:14px -apple-system,sans-serif;color:#1d2433;background:#f5f7fb;display:flex;
            align-items:center;justify-content:center;height:100vh;margin:0}
            div{text-align:center;max-width:560px} h2{color:\(error ? "#a1191d" : "#1f2a44")}
            p{color:#667085} code{font-size:12px}</style>
            <div><h2>\(esc(title))</h2><p>\(esc(detail))</p>
            \(error ? "<p>Повторить — ⌘R. Журнал: <code>\(esc(log))</code></p>" : "")</div>
            """
        webView.loadHTMLString(html, baseURL: nil)
    }

    private func fail(_ title: String, detail: String) {
        showMessage(title, detail: detail, error: true)
    }

    // MARK: - меню

    private func buildMenu() {
        let main = NSMenu()

        let app = NSMenu()
        app.addItem(withTitle: "О программе NET2PRJ", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(item("Открыть папку данных", #selector(openDataFolder), ""))
        app.addItem(item("Открыть журнал", #selector(openLog), ""))
        app.addItem(.separator())
        app.addItem(withTitle: "Скрыть NET2PRJ", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let others = app.addItem(withTitle: "Скрыть остальные", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        others.keyEquivalentModifierMask = [.command, .option]
        app.addItem(withTitle: "Показать все", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Завершить NET2PRJ", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        add(main, "NET2PRJ", app)

        let edit = NSMenu(title: "Правка")
        edit.addItem(withTitle: "Отменить", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Повторить", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Вырезать", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Скопировать", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Вставить", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Выбрать всё", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        add(main, "Правка", edit)

        let view = NSMenu(title: "Вид")
        view.addItem(item("Обновить", #selector(reloadPage), "r"))
        view.addItem(.separator())
        view.addItem(item("Увеличить", #selector(zoomIn), "+"))
        view.addItem(item("Уменьшить", #selector(zoomOut), "-"))
        view.addItem(item("Обычный размер", #selector(zoomReset), "0"))
        view.addItem(.separator())
        let fs = view.addItem(withTitle: "Полноэкранный режим", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fs.keyEquivalentModifierMask = [.command, .control]
        add(main, "Вид", view)

        let win = NSMenu(title: "Окно")
        win.addItem(withTitle: "Свернуть", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        win.addItem(withTitle: "Изменить масштаб", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        win.addItem(withTitle: "Закрыть", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        add(main, "Окно", win)
        NSApp.windowsMenu = win

        NSApp.mainMenu = main
    }

    private func item(_ title: String, _ action: Selector, _ key: String) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
        i.target = self
        return i
    }

    private func add(_ main: NSMenu, _ title: String, _ submenu: NSMenu) {
        let top = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        top.submenu = submenu
        main.addItem(top)
    }

    @objc private func reloadPage() {
        if serverURL == nil || webView.url == nil || webView.url?.scheme == "about" {
            showMessage("Запуск NET2PRJ…", detail: "")
            startServer()
        } else {
            retried = false
            webView.reload()
        }
    }

    private func restoreZoom() {
        let scale = UserDefaults.standard.double(forKey: zoomKey)
        webView.pageZoom = (0.5...3.0).contains(scale) ? CGFloat(scale) : 1
    }

    private func changeZoom(_ scale: CGFloat) {
        let value = min(max((scale * 10).rounded() / 10, 0.5), 3)
        webView.pageZoom = value
        UserDefaults.standard.set(Double(value), forKey: zoomKey)
    }

    @objc private func zoomIn() { changeZoom(webView.pageZoom + 0.1) }
    @objc private func zoomOut() { changeZoom(webView.pageZoom - 0.1) }
    @objc private func zoomReset() { changeZoom(1) }

    @objc private func openDataFolder() {
        try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
        NSWorkspace.shared.open(dataDir)
    }

    @objc private func openLog() {
        let log = dataDir.appendingPathComponent("net2prj.log")
        if FileManager.default.fileExists(atPath: log.path) { NSWorkspace.shared.open(log) } else { openDataFolder() }
    }

    // MARK: - навигация

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView.url?.scheme?.hasPrefix("http") == true {
            restoreZoom()
            retried = false
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        // Сервер мог остановиться (например, после сна) — один раз запускаем его заново.
        if !retried {
            retried = true
            showMessage("Подключение к серверу…", detail: "")
            startServer()
        } else {
            fail("Нет связи с сервером.", detail: error.localizedDescription)
        }
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if navigationAction.shouldPerformDownload {
            decisionHandler(.download)
            return
        }
        // Ссылки на другие сайты — в браузер по умолчанию.
        if let url = navigationAction.request.url, let host = url.host, url.scheme?.hasPrefix("http") == true,
            navigationAction.navigationType == .linkActivated, host != serverURL?.host
        {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        let disposition = (navigationResponse.response as? HTTPURLResponse)?
            .value(forHTTPHeaderField: "Content-Disposition") ?? ""
        if disposition.lowercased().hasPrefix("attachment") || !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    // MARK: - загрузка файлов (выгрузка JSON)

    func download(
        _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { result in
            guard result == .OK, let url = panel.url else { return completionHandler(nil) }
            try? FileManager.default.removeItem(at: url)
            completionHandler(url)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let a = NSAlert()
        a.messageText = "Файл не сохранён"
        a.informativeText = error.localizedDescription
        a.beginSheetModal(for: window)
    }

    // MARK: - диалоги страницы (alert / confirm / prompt / выбор файла)

    func webView(
        _ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void
    ) {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "OK")
        a.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(
        _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void
    ) {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "OK")
        a.addButton(withTitle: "Отмена")
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn) }
    }

    func webView(
        _ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void
    ) {
        let a = NSAlert()
        a.messageText = prompt
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.stringValue = defaultText ?? ""
        a.accessoryView = field
        a.addButton(withTitle: "OK")
        a.addButton(withTitle: "Отмена")
        a.window.initialFirstResponder = field
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    func webView(
        _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.beginSheetModal(for: window) { r in completionHandler(r == .OK ? panel.urls : nil) }
    }

    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url { NSWorkspace.shared.open(url) }
        return nil
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
