import SwiftUI
import UIKit

/// Quai in iOS's share sheet (GLOSSARY: Share sheet): what iOS opens when another app shares to Quai. It reads what
/// that app handed over, shows the sheet, closes it and opens Quai. Which feature takes the share is
/// `ShareSheetFeature`'s.
final class ShareSheetController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        show(ShareSheetView(
            pairing: ShareSheetPairing(ServerSession.stored()),
            receive: { [weak self] in await self?.received() ?? .nothing },
            done: { [weak self] in self?.done() },
            open: { [weak self] link in self?.open(link) }
        ))
    }

    /// iOS 26 paints its sheet white under a clear share extension (FB20934974): every view above ours is cleared
    /// too, each time the sheet appears, so the app that shared shows above the panel.
    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        var above = view.superview
        while let current = above {
            current.backgroundColor = .clear
            above = current.superview
        }
    }

    private func show(_ sheet: ShareSheetView) {
        let host = UIHostingController(rootView: sheet)
        view.backgroundColor = .clear
        host.view.backgroundColor = .clear
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }

    /// The links and the texts the other app handed over, as `Received` reads them.
    private func received() async -> Received {
        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        var links: [URL] = []
        var texts: [String] = []
        for provider in items.flatMap({ $0.attachments ?? [] }) {
            if provider.canLoadObject(ofClass: URL.self) {
                if let link = await loadLink(from: provider) { links.append(link) }
            } else if provider.canLoadObject(ofClass: String.self) {
                if let text = await loadText(from: provider) { texts.append(text) }
            }
        }
        return Received(links: links, texts: texts)
    }

    private func loadLink(from provider: NSItemProvider) async -> URL? {
        await withCheckedContinuation { continuation in
            _ = provider.loadObject(ofClass: URL.self) { link, _ in continuation.resume(returning: link) }
        }
    }

    private func loadText(from provider: NSItemProvider) async -> String? {
        await withCheckedContinuation { continuation in
            _ = provider.loadObject(ofClass: String.self) { text, _ in continuation.resume(returning: text) }
        }
    }

    /// Done: back to the app that shared.
    private func done() {
        extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }

    /// Opens Quai on one of its links, then closes the sheet.
    private func open(_ link: URL) {
        guard link.scheme?.lowercased() == "quai" else { return done() }
        var responder: UIResponder? = self
        while let current = responder {
            if let application = current as? UIApplication {
                Self.open(link, with: application)
                break
            }
            responder = current.next
        }
        done()
    }

    /// iOS gives a share sheet no call to open its app, and keeps `UIApplication.open` from an extension's code: the
    /// application found up the responder chain is asked by the method's name.
    private static func open(_ link: URL, with application: UIApplication) {
        typealias Open = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, AnyObject?) -> Void
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        guard application.responds(to: selector), let method = application.method(for: selector) else { return }
        unsafeBitCast(method, to: Open.self)(application, selector, link as NSURL, NSDictionary(), nil)
    }
}
