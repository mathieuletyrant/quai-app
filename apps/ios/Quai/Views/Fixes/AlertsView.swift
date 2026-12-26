import SwiftUI

/// The alerts going on, from the Home's alerts count: one card each, with Test again where it
/// applies. Read while the screen is open, as the Home does.
struct AlertsView: View {
    @Environment(Connection.self) private var connection

    private var alerts: [Components.Schemas.ActiveAlert] { connection.alerts?.items ?? [] }

    private var summary: String? {
        guard connection.alerts != nil else { return nil }
        return alerts.isEmpty ? String(localized: "Nothing wrong") : String(localized: "\(alerts.count) going on")
    }

    var body: some View {
        Screen {
            ScreenHeader(title: String(localized: "Alerts"), subtitle: summary)
        } content: {
            if connection.alerts == nil {
                ScreenLoading()
            } else if alerts.isEmpty {
                MessageTile(title: String(localized: "All well"), message: String(localized: "No alert is going on."), systemImage: "checkmark.seal.fill", color: Palette.ok)
            }
            ForEach(alerts, id: \.id) { alert in
                Card { AlertRow(alert: alert) }
                    // Contained, not combined: a card's Test again stays a button of its own.
                    .accessibilityElement(children: .contain)
            }
        }
        .refreshable { await connection.loadAlerts() }
        .task {
            while !Task.isCancelled {
                await connection.loadAlerts()
                try? await Task.sleep(for: .seconds(15))
            }
        }
    }
}

/// One alert: what, since when, its detail and service, and its button when it has one (Test again,
/// Restart the VPN).
struct AlertRow: View {
    let alert: Components.Schemas.ActiveAlert
    @Environment(Connection.self) private var connection
    @State private var asking = Asking()
    @State private var freesUpSpace = false

    private var since: Text {
        Text(Date(timeIntervalSince1970: alert.since / 1000), format: .dateTime.hour().minute())
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(alert.title)
                .font(.system(.subheadline, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
            if let detail = alert.detail {
                Text(detail)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
            }
            if let source = alert.source {
                ServiceLine(services: [source.rawValue], detail: since)
            } else {
                since
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
            }
            if alert.actions?.contains(.testAgain) == true { testAgainButton }
            if alert.actions?.contains(.restartVpn) == true { restartVpnButton }
            // The app's own button, not the alert's: an older app wouldn't read a new action.
            if alert.kind == .diskLow { freeUpSpaceButton }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .failureAlert(asking)
        .sheet(isPresented: $freesUpSpace) {
            FreeUpSpaceSheet()
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        }
    }

    /// Free up space's sheet, the same as Storage's: what only seeds, to take out.
    private var freeUpSpaceButton: some View {
        Button("Free up space") { freesUpSpace = true }
            .buttonStyle(FixButtonStyle())
            .padding(.top, 6)
    }

    private var testAgainButton: some View {
        Button {
            asking.run("test", failing: String(localized: "Still failing")) { try await connection.testAgain(alert) }
        } label: {
            HStack(spacing: 6) {
                if asking.isWaiting(for: "test") { ProgressView().controlSize(.small) }
                Text("Test again")
            }
        }
        .buttonStyle(FixButtonStyle(prominent: false))
        .disabled(asking.isWaiting(for: "test"))
        .padding(.top, 6)
    }

    /// Gluetun stops its VPN and starts it again: it takes a few seconds, the button waits.
    private var restartVpnButton: some View {
        Button {
            asking.run("restart", failing: String(localized: "The VPN wasn't restarted")) { try await connection.restartVpn(alert) }
        } label: {
            HStack(spacing: 6) {
                if asking.isWaiting(for: "restart") { ProgressView().controlSize(.small) }
                Text("Restart the VPN")
            }
        }
        .buttonStyle(FixButtonStyle(prominent: false))
        .disabled(asking.isWaiting(for: "restart"))
        .padding(.top, 6)
        .accessibilityIdentifier("restart-vpn")
    }
}
