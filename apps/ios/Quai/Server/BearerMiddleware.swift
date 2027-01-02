import Foundation
import HTTPTypes
import OpenAPIRuntime

/// Adds the device token to every request, as the server's `DeviceAuth` expects, what this app reads, and the
/// language it is shown in.
struct BearerMiddleware: ClientMiddleware {
    let token: String

    /// The server's `appReadsHeader`, and what this app reads: the download clients after qBittorrent,
    /// the media servers after Jellyfin, the VPN (Gluetun, the VPN down alert and its button), the subtitles (Bazarr),
    /// Silo, the No webhook alert, Maintainerr, Downloaded (a flow's event), Spotarr, a service's container (Restart),
    /// the machine's temperature, the files of a title's page (their names, and that they can be replaced),
    /// a movie's collection, a service's instances after its first, Usenet job stages and priorities, and that its Library's pull says so (`libraryPull`).
    static let readsHeader = "x-quai-reads"
    static let reads = "downloadClients,mediaServers,vpn,subtitles,silo,noWebhook,maintainerr,downloaded,flowFollows,spotarr,libraryPull,usenetClients,restart,machineTemperature,titleFiles,collections,instances,jobStages,jobPriority"

    /// The language the app is shown in ("fr"): the iPhone's, or the one chosen for Quai in its Settings. Quai Home
    /// writes its answers in it, and its notifications once told (`Connection.reportDevice`).
    static var language: String { Bundle.main.preferredLocalizations.first ?? "en" }

    // swiftlint:disable:next function_parameter_count - ClientMiddleware's own signature
    func intercept(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
    ) async throws -> (HTTPResponse, HTTPBody?) {
        var request = request
        request.headerFields[.authorization] = "Bearer \(token)"
        // What this app reads that an app from before can't: without it, the server leaves those values out.
        if let reads = HTTPField.Name(Self.readsHeader) { request.headerFields[reads] = Self.reads }
        // Not URLSession's own, the iPhone's languages in order: Quai Home answers in the one the app is shown in.
        request.headerFields[.acceptLanguage] = Self.language
        return try await next(request, body, baseURL)
    }
}
