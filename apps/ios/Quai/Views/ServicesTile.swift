import SwiftUI

typealias ServiceState = Components.Schemas.ServiceState

extension Components.Schemas.ServiceState: Identifiable {
    var id: String { service.rawValue }
    var name: String { ServiceLook.name(service.rawValue) }

    /// "no answer since 4:31 PM", "didn't answer".
    var notAnswering: String {
        guard let since = notAnsweringSince else { return "didn't answer" }
        return "no answer since \(Date(timeIntervalSince1970: since / 1000).formatted(date: .omitted, time: .shortened))"
    }
}

extension Components.Schemas.ServicesOverview {
    var notAnswering: [ServiceState] { items.filter { !$0.answers } }

    /// "All 7 answer", "6 of 7 answer".
    var headline: String {
        if notAnswering.isEmpty { return items.count == 1 ? "It answers" : "All \(items.count) answer" }
        return "\(items.count - notAnswering.count) of \(items.count) answer"
    }

    /// The tile's last line: the first service that doesn't answer, else the figures.
    var footnote: (text: String, color: Color)? {
        if let first = notAnswering.first { return ("\(first.name): \(first.notAnswering)", Palette.alert) }
        return glance.map { ($0, Palette.tertiaryText) }
    }
}

/// The Home's Services tile (ADR 4): a dot per service Quai Home reaches, how many answer, and a
/// line of figures. Always on the Home, unless this iPhone hid it. It only shows.
struct ServicesTile: View {
    let overview: Components.Schemas.ServicesOverview

    private var color: Color { overview.notAnswering.isEmpty ? Palette.ok : Palette.alert }
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 10, alignment: .leading), count: 4)

    var body: some View {
        Tile {
            TileLabel(title: "Services", systemImage: "server.rack", color: color)
            Text(overview.headline)
                .font(QuaiFont.headline)
                .foregroundStyle(Palette.primaryText)
            LazyVGrid(columns: columns, alignment: .leading, spacing: 8) {
                ForEach(overview.items) { item in
                    HStack(spacing: 6) {
                        Circle().fill(item.answers ? Palette.ok : Palette.alert).frame(width: 8, height: 8)
                        Text(item.name)
                            .font(QuaiFont.caption)
                            .foregroundStyle(item.answers ? Palette.secondaryText : Palette.alert)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                    }
                }
            }
            if let footnote = overview.footnote {
                Text(footnote.text)
                    .font(QuaiFont.caption)
                    .foregroundStyle(footnote.color)
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
