import SwiftUI
import WidgetKit

/// Seerr's requests that wait, the oldest first, each approved or declined from the Home Screen (GLOSSARY: Widget).
struct RequestsWidgetView: View {
    let content: WidgetContent<Components.Schemas.MediaRequests>
    let family: WidgetFamily
    var posters: [String: UIImage] = [:]

    private static let title = String(localized: "Requests")
    private static let symbol = "person.fill.questionmark"

    /// What it says in place of the requests; nil when some wait. Seerr silent keeps those it listed.
    nonisolated static func line(_ requests: Components.Schemas.MediaRequests) -> String? {
        guard requests.items.isEmpty else { return nil }
        return switch requests.status {
        case .ok: String(localized: "Nothing waits")
        case .unavailable: String(localized: "Seerr didn't answer")
        case .notConfigured: String(localized: "No Seerr")
        }
    }

    var body: some View {
        switch content {
        case .notPaired, .silent:
            WidgetNoAnswer(family: family, title: Self.title, systemImage: Self.symbol, color: Palette.requests, paired: content != .notPaired)
        case let .read(requests, offlineSince):
            read(requests, offlineSince: offlineSince)
        }
    }

    @ViewBuilder private func read(_ requests: Components.Schemas.MediaRequests, offlineSince: Date?) -> some View {
        let count = requests.items.count
        let line = Self.line(requests)
        switch family {
        case .accessoryCircular:
            LockCircle(systemImage: Self.symbol, value: requests.status == .ok || count > 0 ? "\(count)" : "–", offlineSince: offlineSince)
                .widgetLabel(line ?? HomeCount.requests(count).label, offlineSince: offlineSince)
        case .accessoryRectangular:
            LockRectangle(title: Self.title, systemImage: Self.symbol, offlineSince: offlineSince) {
                Text(line ?? String(localized: "\(count) to approve")).font(.headline)
            }
        case .systemSmall:
            if let line { empty(line, offlineSince: offlineSince, stacked: true) } else { small(count, offlineSince: offlineSince) }
        default:
            if let line { empty(line, offlineSince: offlineSince) } else { rows(requests.items, offlineSince: offlineSince) }
        }
    }

    private func empty(_ line: String, offlineSince: Date?, stacked: Bool = false) -> some View {
        WidgetLine(text: line) {
            WidgetHeader(title: Self.title, systemImage: Self.symbol, color: Palette.requests, offlineSince: offlineSince, stacked: stacked)
        }
    }

    private func small(_ count: Int, offlineSince: Date?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            WidgetHeader(title: Self.title, systemImage: Self.symbol, color: Palette.requests, offlineSince: offlineSince, stacked: true)
            Spacer(minLength: 8)
            WidgetFigure(count: count, caption: String(localized: "to approve"), color: Palette.requests)
        }
        .accessibilityElement(children: .combine)
    }

    private func rows(_ items: [MediaRequest], offlineSince: Date?) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            WidgetHeader(
                title: Self.title, systemImage: Self.symbol, color: Palette.requests, detail: "\(items.count)", offlineSince: offlineSince
            )
            WidgetRows(items: items.prefix(family == .systemLarge ? Components.Schemas.MediaRequests.rows : 2).map(WaitingRequest.init)) { waiting, height in
                row(waiting.request, height: height)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func row(_ request: MediaRequest, height: CGFloat) -> some View {
        HStack(spacing: 6) {
            HStack(spacing: 10) {
                WidgetPoster(image: request.posterUrl.flatMap { posters[$0] }, symbol: request.kind == .movie ? "film" : "tv", height: height)
                VStack(alignment: .leading, spacing: 1) {
                    Text(request.title).font(TileFont.nameEmphasized).foregroundStyle(TileInk.text)
                    Text(request.facts).font(TileFont.caption).foregroundStyle(TileInk.muted)
                }
                .lineLimit(1)
            }
            .accessibilityElement(children: .combine)
            // Seen from a locked iPhone too (Today View, StandBy).
            .privacySensitive()
            Spacer(minLength: 4)
            answer(request, approves: false)
            answer(request, approves: true)
        }
    }

    private func answer(_ request: MediaRequest, approves: Bool) -> some View {
        Button(intent: AnswerRequestIntent(request: request.id, approves: approves)) {
            Image(systemName: approves ? "checkmark" : "xmark")
                .font(.system(.subheadline, weight: .bold))
                .foregroundStyle(approves ? Palette.inkOnBright : TileInk.text)
                .frame(width: 42, height: 32)
                .widgetFill(approves ? Palette.ok : Palette.raised, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(approves ? "Approve \(request.title)" : "Decline \(request.title)")
    }

    private struct WaitingRequest: Identifiable {
        let request: MediaRequest
        var id: Int { request.id }
    }
}
