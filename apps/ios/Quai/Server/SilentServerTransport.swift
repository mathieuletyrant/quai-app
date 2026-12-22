import Foundation
import HTTPTypes
import OpenAPIRuntime

/// Asks whether the server is still there once a call goes unanswered for a while. Its address is kept, not
/// searched before each call: a server that went silent would only be noticed at the call's own timeout, a
/// minute later. One that is there gets that minute: an interactive search can take it.
struct SilentServerTransport: ClientTransport {
    let base: any ClientTransport
    var patience: Duration = .seconds(8)
    let isThere: @Sendable () async -> Bool

    func send(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String
    ) async throws -> (HTTPResponse, HTTPBody?) {
        try await withThrowingTaskGroup(of: (HTTPResponse, HTTPBody?)?.self) { group in
            group.addTask {
                try await base.send(request, body: body, baseURL: baseURL, operationID: operationID)
            }
            group.addTask {
                try await Task.sleep(for: patience)
                guard await isThere() else { throw URLError(.timedOut) }
                return nil
            }
            defer { group.cancelAll() }
            while let answer = try await group.next() {
                if let answer { return answer }
            }
            throw URLError(.timedOut)
        }
    }
}
