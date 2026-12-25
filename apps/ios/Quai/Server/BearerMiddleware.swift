import Foundation
import HTTPTypes
import OpenAPIRuntime

/// Adds the device token to every request, as the server's `DeviceAuth` expects, and what this app reads.
struct BearerMiddleware: ClientMiddleware {
    let token: String

    /// The server's `appReadsHeader`, and what this app reads: the download clients after qBittorrent,
    /// the media servers after Jellyfin, the VPN (Gluetun, the VPN down alert and its button), the subtitles (Bazarr),
    /// Silo, the No webhook alert, Maintainerr, Downloaded (a flow's event), Spotarr.
    static let readsHeader = "x-quai-reads"
    static let reads = "downloadClients,mediaServers,vpn,subtitles,silo,noWebhook,maintainerr,downloaded,flowFollows,spotarr"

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
        return try await next(request, body, baseURL)
    }
}
