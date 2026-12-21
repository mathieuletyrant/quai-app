import Foundation
import HTTPTypes
import OpenAPIRuntime

/// Says when a call didn't reach the server, a read as much as a write: the address kept may be the one that
/// went away. Listed first: it sees the error the other middlewares turn an answer into.
struct ReachabilityMiddleware: ClientMiddleware {
    let lost: @MainActor @Sendable () -> Void

    // swiftlint:disable:next function_parameter_count - ClientMiddleware's own signature
    func intercept(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
    ) async throws -> (HTTPResponse, HTTPBody?) {
        do {
            return try await next(request, body, baseURL)
        } catch {
            if error.isConnectionFailure { await lost() }
            throw error
        }
    }
}
