import Foundation
import OpenAPIRuntime

/// The demo home (GLOSSARY: Demo home), in the app: the answers the preview server gave, recorded
/// into the bundle by `pnpm gen:demo`. No server and no network: it opens at once, in airplane
/// mode too, and each iPhone has its own.
///
/// Everything of it is in this folder. The rest of the app meets it in two places: pairing stores
/// `session` without asking anyone, and `ServerSession.connect` takes `client(for:)`.
enum DemoHome {
    /// The code typed to pair with it, the site's and App Review's.
    static let code = "QUAIDEMO"

    /// The name a stored session knows the demo home by. Nothing is asked there any more: an iPhone
    /// paired with it when it was a server kept this address, so it is on the app's own from then on.
    static let addresses = [URL(string: "https://demo.quai.stream")].compactMap(\.self)

    /// What pairing with the demo home stores: nobody was asked, so nobody gave a token or wants a signature.
    static let session = ServerSession(token: "demo", urls: addresses)

    /// Whether this server is the demo home's.
    static func isAt(_ server: URL?) -> Bool {
        guard let host = server?.host() else { return false }
        return addresses.first?.host() == host
    }

    /// The demo home's client when this session is its own, else none: the session has a real server to reach.
    static func client(for session: ServerSession) -> (url: URL, client: Client)? {
        guard let url = session.urls.first, isAt(url) else { return nil }
        // Refusals become `ConnectionError`s as a server's do, and the calls are logged the same.
        let middlewares: [any ClientMiddleware] = [RequestLogMiddleware(), QuaiErrorsMiddleware()]
        return (url, Client(serverURL: url, transport: transport, middlewares: middlewares))
    }

    /// One for the app's whole run: the settings saved in the demo home last until the app restarts.
    private static let transport = DemoTransport(
        recording: .bundled,
        settings: DemoSettings(),
        posters: appBundle.url(forResource: "posters", withExtension: nil)
    )

    /// The app's bundle, from the app or from one of its extensions (two folders up, in `Quai.app`):
    /// the recording and the posters are in the app once, not in each extension.
    static var appBundle: Bundle {
        let here = Bundle.main.bundleURL
        guard here.pathExtension == "appex" else { return .main }
        return Bundle(url: here.deletingLastPathComponent().deletingLastPathComponent()) ?? .main
    }
}
