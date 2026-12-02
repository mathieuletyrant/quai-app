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

/// The Home's Services tile (ADR 4): large, a dot per service Quai Home reaches, how many answer,
/// and a line of figures; small, how many answer out of how many, the first that doesn't by name,
/// and the dots. Always on the Home, unless this iPhone hid it. It opens the Services screen,
/// where each service's site is one tap away (ADR 5).
struct ServicesTile: View {
    let overview: Components.Schemas.ServicesOverview
    var small = false

    private var color: Color { overview.notAnswering.isEmpty ? Palette.ok : Palette.alert }
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 10, alignment: .leading), count: 4)

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var smallBody: some View {
        SquareTile {
            TileLabel(title: "Services", systemImage: "server.rack", color: color)
            Spacer(minLength: 8)
            HStack(alignment: .firstTextBaseline, spacing: 1) {
                Text("\(overview.items.count - overview.notAnswering.count)")
                    .font(.system(size: 40, weight: .bold, design: .rounded))
                    .foregroundStyle(color)
                Text("/\(overview.items.count)")
                    .font(.system(size: 20, weight: .bold, design: .rounded))
                    .foregroundStyle(Palette.tertiaryText)
            }
            .monospacedDigit()
            Text(overview.notAnswering.first.map { "\($0.name) down" } ?? "answer")
                .font(QuaiFont.subheadline.weight(overview.notAnswering.isEmpty ? .regular : .semibold))
                .foregroundStyle(overview.notAnswering.isEmpty ? Palette.secondaryText : Palette.alert)
                .lineLimit(1)
            HStack(spacing: 5) {
                ForEach(overview.items) { item in
                    Circle().fill(item.answers ? Palette.ok : Palette.alert).frame(width: 8, height: 8)
                }
            }
            .padding(.top, 8)
            .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
    }

    private var largeBody: some View {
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

/// The Services screen, behind the tile (ADR 5): each service Quai Home reaches, whether it
/// answers, and its site in one tap, at its address at home when it answers there, else from outside.
struct ServicesView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var opening: String?

    private var items: [ServiceState] { connection.services?.items ?? [] }

    var body: some View {
        Screen {
            HStack {
                GlassIconButton(systemImage: "chevron.left", label: "Back") { dismiss() }
                Spacer()
            }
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
                Text(item.hasSite ? item.stateLine : "\(item.stateLine) · no site set")
                    .font(QuaiFont.caption)
                    .foregroundStyle(item.answers ? Palette.secondaryText : Palette.alert)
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
        .frame(minHeight: 56)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
