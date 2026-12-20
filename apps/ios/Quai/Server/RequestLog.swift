import Foundation
import HTTPTypes
import OpenAPIRuntime

/// Logs each call to Quai Cloud: its route, what came back and how long it took, or why it failed.
/// Never its headers (the token, the signature) nor its body. Listed first: it sees the error the
/// other middlewares turn an answer into.
struct RequestLogMiddleware: ClientMiddleware {
    // swiftlint:disable:next function_parameter_count - ClientMiddleware's own signature
    func intercept(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
    ) async throws -> (HTTPResponse, HTTPBody?) {
        let started = ContinuousClock.now
        let route = "\(request.method.rawValue) \(request.path ?? "/")"
        do {
            let (response, responseBody) = try await next(request, body, baseURL)
            AppLog.info(Self.answered(route, status: response.status.code, after: ContinuousClock.now - started), .connection)
            return (response, responseBody)
        } catch {
            if !error.isCancellation {
                AppLog.error(Self.failed(route, error: error, after: ContinuousClock.now - started), .connection)
            }
            throw error
        }
    }

    /// "GET /api/library 200 in 120 ms".
    static func answered(_ route: String, status: Int, after duration: Duration) -> String {
        "\(route) \(status) in \(milliseconds(duration)) ms"
    }

    /// "GET /api/library failed in 3020 ms: Quai Home isn't connected to Quai Cloud. (homeOffline)".
    static func failed(_ route: String, error: any Error, after duration: Duration) -> String {
        "\(route) failed in \(milliseconds(duration)) ms: \(error.quaiMessage) (\(String(describing: error.quaiError)))"
    }

    private static func milliseconds(_ duration: Duration) -> Int64 {
        duration.components.seconds * 1000 + duration.components.attoseconds / 1_000_000_000_000_000
    }
}
