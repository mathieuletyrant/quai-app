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

    /// Whether Quai Home gave a web address to open its site at.
    var hasSite: Bool { !(webUrls ?? []).isEmpty }

    /// The row's line on the Services screen: "Answers", "No answer since 4:31 PM".
    var stateLine: String {
        answers ? "Answers" : notAnswering.prefix(1).uppercased() + notAnswering.dropFirst()
    }

    /// What the row says under its name: what the service says of itself when it does and answers
    /// (Gluetun's VPN), else its state line; then "no site set" on the last line when it has none.
    var lines: [String] {
        var said = answers ? (details ?? []) : []
        if said.isEmpty { said = [stateLine] }
        if !hasSite { said[said.count - 1] += " · no site set" }
        return said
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
        if let first = notAnswering.first { return ("\(first.name): \(first.notAnswering)", TileInk.alert) }
        return glance.map { ($0, TileInk.faint) }
    }
}

/// The Services screen, behind the tile: each service Quai Home reaches, whether it
/// answers, and its site in one tap, at its address at home when it answers there, else from outside.
struct ServicesView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.openURL) private var openURL
    @State private var opening: String?

    private var items: [ServiceState] { connection.services?.items ?? [] }

    var body: some View {
        Screen {
            ScreenHeader(title: "Services", subtitle: connection.services?.headline)
        } content: {
            if let error = connection.servicesError {
                MessageTile(title: "Can't load the services", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.alert)
            }
            if connection.awaits(connection.services, failure: connection.servicesError) {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            } else if !items.isEmpty {
                GroupedSection(footer: footer) {
                    ForEach(items) { item in
                        ServiceRow(item: item, opening: opening == item.id) { open(item) }
                    }
                }
            }
        }
        .refreshable { await connection.loadServices() }
        .task { await connection.loadServices() }
    }

    private var footer: String {
        items.contains(where: { !$0.hasSite })
            ? "A site opens at its address at home when it answers there, else from outside. Set a service's sites in the console's Services page."
            : "A site opens at its address at home when it answers there, else from outside."
    }

    private func open(_ item: ServiceState) {
        opening = item.id
        Task {
            if let site = await connection.siteToOpen(item.webUrls) { openURL(site) }
            opening = nil
        }
    }
}

/// One service on the Services screen: its dot, its name, whether it answers, and a tap to its site.
private struct ServiceRow: View {
    let item: ServiceState
    let opening: Bool
    let open: () -> Void

    var body: some View {
        if item.hasSite {
            Button(action: open) { row }
                .buttonStyle(.plain)
                .disabled(opening)
                .accessibilityHint("Opens \(item.name)'s site")
                .accessibilityIdentifier("open-site-\(item.id)")
        } else {
            row
        }
    }

    private var row: some View {
        HStack(spacing: 12) {
            Circle().fill(item.answers ? Palette.ok : Palette.alert).frame(width: 10, height: 10)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.name)
                    .font(QuaiFont.body)
                    .foregroundStyle(Palette.primaryText)
                ForEach(item.lines, id: \.self) { line in
                    Text(line)
                        .font(QuaiFont.caption)
                        .foregroundStyle(item.answers ? Palette.secondaryText : Palette.alert)
                }
            }
            Spacer(minLength: 8)
            if opening {
                ProgressView()
            } else if item.hasSite {
                Image(systemName: "arrow.up.right.square")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Palette.accent)
            }
        }
        .padding(.horizontal, 14)
        .rowHeight(56)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
