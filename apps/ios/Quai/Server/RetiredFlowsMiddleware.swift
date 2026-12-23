import Foundation
import HTTPTypes
import OpenAPIRuntime

/// A Quai Home from before 3.50 still has flows of a day (today's releases, a notification since), and
/// the generated client refuses a whole list for one subject it doesn't know: they are taken out of its
/// answers. Goes once no Quai Home that old is supported.
struct RetiredFlowsMiddleware: ClientMiddleware {
    // swiftlint:disable:next function_parameter_count - ClientMiddleware's own signature
    func intercept(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
    ) async throws -> (HTTPResponse, HTTPBody?) {
        let (response, responseBody) = try await next(request, body, baseURL)
        guard let responseBody, response.status.kind == .successful,
              [Operations.ListFlows.id, Operations.GetCatalog.id, Operations.ListActivities.id].contains(operationID)
        else { return (response, responseBody) }
        let data = try await Data(collecting: responseBody, upTo: 16 * 1024 * 1024)
        return (response, HTTPBody(Self.withoutDays(data)))
    }

    /// The list without its flows and events of a day, nor the activities of such a flow; as it came
    /// when it has none.
    static func withoutDays(_ data: Data) -> Data {
        guard let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return data }
        let kept = list.filter { !isOfADay($0) }
        guard kept.count < list.count, let written = try? JSONSerialization.data(withJSONObject: kept) else { return data }
        return written
    }

    /// An activity's key is its flow and its subject: "today|day:2026-11-20".
    private static func isOfADay(_ entry: [String: Any]) -> Bool {
        let key = (entry["attributes"] as? [String: Any])?["key"] as? String
        return entry["subject"] as? String == "day" || key?.contains("|day:") == true
    }
}
