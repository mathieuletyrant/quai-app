import SwiftUI

typealias ServiceStatus = Components.Schemas.ServiceStatus
typealias ServiceControl = Components.Schemas.ServiceControl

extension Components.Schemas.ServiceStatus: Identifiable {
    var id: String { service.rawValue }
    var name: String { ServiceLook.name(service.rawValue) }

    /// The controls under its row on the Services screen; the others are on its page.
    var onScreen: [ServiceControl] { controls.filter(\.onScreen) }
    /// Some controls are only on its page: the row links to it.
    var hasPage: Bool { controls.contains { !$0.onScreen } }

    /// What its row says under its name: its figures, or since when it doesn't answer.
    var detail: String {
        if answers { return summary ?? "Answers" }
        guard let since = notAnsweringSince else { return "Didn't answer" }
        return "No answer since \(Date(timeIntervalSince1970: since / 1000).formatted(date: .omitted, time: .shortened))"
    }

    var tint: Color {
        if !answers { return Palette.alert }
        return attention ? Palette.toFix : Palette.secondaryText
    }
}

extension Components.Schemas.ServiceControl: Identifiable {
    /// "Paused after failures, until 14:20", in this iPhone's time.
    var noteText: String? {
        guard let note else { return nil }
        guard let noteUntil else { return note }
        return "\(note), until \(Date(timeIntervalSince1970: noteUntil / 1000).formatted(date: .omitted, time: .shortened))"
    }
}

extension Components.Schemas.ServicesOverview {
    var notAnswering: [ServiceStatus] { items.filter { !$0.answers } }

    /// "All 7 answer", "6 of 7 answer".
    var headline: String {
        let answering = items.count - notAnswering.count
        if notAnswering.isEmpty { return items.count == 1 ? "It answers" : "All \(items.count) answer" }
        return "\(answering) of \(items.count) answer"
    }

    /// The tile's last line: who doesn't answer, else its figures.
    var footnote: (text: String, color: Color)? {
        if let first = notAnswering.first { return (first.name + ": " + first.detail.lowercasedFirst, Palette.alert) }
        guard let glance else { return nil }
        return (glance, glanceAttention ? Palette.toFix : Palette.tertiaryText)
    }
}

private extension String {
    var lowercasedFirst: String { prefix(1).lowercased() + dropFirst() }
}

/// The Home's Services tile (ADR 4): a dot per service, how many answer, and a line of figures.
/// Always on the Home, unless this iPhone hid it.
struct ServicesTile: View {
    let overview: Components.Schemas.ServicesOverview

    private var color: Color { overview.notAnswering.isEmpty ? Palette.ok : Palette.alert }
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 10, alignment: .leading), count: 4)

    var body: some View {
        Tile {
            HStack {
                TileLabel(title: "Services", systemImage: "server.rack", color: color)
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Palette.tertiaryText)
            }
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
        .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the services")
    }
}

/// The Services screen (GLOSSARY): each service Quai Home reaches, whether it answers, its figures
/// and the controls worth a look. It repeats nothing shown elsewhere: an alert is only counted.
struct ServicesView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss

    private var overview: Components.Schemas.ServicesOverview? { connection.services }

    var body: some View {
        Screen {
            HStack {
                GlassIconButton(systemImage: "chevron.left", label: "Back") { dismiss() }
                Spacer()
            }
            ScreenHeader(title: "Services")
        } content: {
            if let error = connection.servicesError {
                MessageTile(title: "Can't read the services", message: error, systemImage: "exclamationmark.triangle.fill", color: Palette.toFix)
            }
            if connection.awaits(overview, failure: connection.servicesError) {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            } else if let overview {
                GroupedSection(footer: "Addresses and keys are set up in Quai's console.") {
                    ForEach(overview.items) { item in
                        ServiceRow(item: item)
                    }
                }
            }
        }
        .task { await connection.loadServices() }
        .refreshable { await connection.loadServices() }
    }
}

/// One service: a dot, its name and figures, its alerts, then its controls on the screen and the
/// way to its page.
private struct ServiceRow: View {
    let item: ServiceStatus

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                Circle().fill(item.answers ? Palette.ok : Palette.alert).frame(width: 10, height: 10)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.name)
                        .font(QuaiFont.bodyEmphasized)
                        .foregroundStyle(Palette.primaryText)
                    Text(item.detail)
                        .font(QuaiFont.caption)
                        .foregroundStyle(item.tint)
                }
                Spacer(minLength: 8)
                if item.alerts > 0 {
                    Text(item.alerts == 1 ? "1 alert" : "\(item.alerts) alerts")
                        .font(QuaiFont.tag)
                        .foregroundStyle(Palette.alert)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(Palette.alert.opacity(0.16), in: Capsule())
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .accessibilityElement(children: .combine)
            ForEach(item.onScreen) { control in
                ControlRow(control: control)
                    .padding(.leading, 22)
            }
            if item.hasPage {
                NavigationLink { ServiceControlsView(service: item.service) } label: {
                    ListRow(title: "All \(item.controls.count) \((item.controlsTitle ?? "controls").lowercased())", chevron: true)
                        .foregroundStyle(Palette.accent)
                        .padding(.leading, 22)
                }
                .buttonStyle(.plain)
            }
        }
    }
}

/// One control: a switch applied at once (ADR 4). It moves as soon as it's flipped; a refusal puts
/// it back and says why.
struct ControlRow: View {
    @Environment(Connection.self) private var connection
    let control: ServiceControl
    @State private var shown: Bool?
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Toggle(isOn: Binding(get: { shown ?? control.on }, set: { flip(to: $0) })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(control.label)
                        .font(QuaiFont.body)
                        .foregroundStyle(Palette.primaryText)
                    if let note = control.noteText {
                        Text(note)
                            .font(QuaiFont.caption)
                            .foregroundStyle(Palette.toFix)
                    }
                }
            }
            .tint(Palette.ok)
            if let failure {
                Text(failure)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.alert)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .frame(minHeight: 48)
        .onChange(of: control.on) { shown = nil }
    }

    private func flip(to on: Bool) {
        shown = on
        failure = nil
        Task {
            do {
                try await connection.setControl(control, on: on)
            } catch {
                shown = nil
                failure = error.message(replacing: nil)
            }
        }
    }
}

/// A service's page: all its controls, those worth a look first (Prowlarr's indexers turned off
/// or paused), then the others.
struct ServiceControlsView: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    let service: Components.Schemas.Service

    private var item: ServiceStatus? { connection.services?.items.first { $0.service == service } }

    var body: some View {
        Screen {
            HStack {
                GlassIconButton(systemImage: "chevron.left", label: "Back") { dismiss() }
                Spacer()
            }
            ScreenHeader(title: ServiceLook.name(service.rawValue), subtitle: item?.detail)
        } content: {
            if let item {
                let needLook = item.controls.filter(\.onScreen)
                let others = item.controls.filter { !$0.onScreen }
                if !needLook.isEmpty {
                    GroupedSection(header: "Off or paused") {
                        ForEach(needLook) { ControlRow(control: $0) }
                    }
                }
                if !others.isEmpty {
                    GroupedSection(header: "On") {
                        ForEach(others) { ControlRow(control: $0) }
                    }
                }
            } else {
                MessageTile(title: "Not reached", message: "Quai Home doesn't reach this service now.", systemImage: "server.rack")
            }
        }
        .refreshable { await connection.loadServices() }
    }
}
