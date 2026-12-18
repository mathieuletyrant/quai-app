import SwiftUI

/// The alerts going on, from the Home's alerts count: one card each, with Test again where it
/// applies. Read while the screen is open, as the Home does.
struct AlertsView: View {
    @Environment(Connection.self) private var connection

    private var alerts: [Components.Schemas.ActiveAlert] { connection.alerts?.items ?? [] }

    private var summary: String? {
        guard connection.alerts != nil else { return nil }
        return alerts.isEmpty ? "Nothing wrong" : "\(alerts.count) going on"
    }

    var body: some View {
        Screen {
            ScreenHeader(title: "Alerts", subtitle: summary)
        } content: {
            if connection.alerts == nil {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            } else if alerts.isEmpty {
                MessageTile(title: "All well", message: "No alert is going on.", systemImage: "checkmark.seal.fill", color: Palette.ok)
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
    @State private var testing = false
    @State private var restarting = false
    @State private var failure: String?
    /// What the failure is of: a test that still fails, or a VPN that wasn't restarted.
    @State private var failureTitle = "Still failing"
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
        .alert(failureTitle, isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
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
            testing = true
            Task {
                do { try await Felt.result(await connection.testAgain(alert)) } catch {
                    failureTitle = "Still failing"
                    failure = error.message(replacing: failure)
                }
                testing = false
            }
        } label: {
            HStack(spacing: 6) {
                if testing { ProgressView().controlSize(.small) }
                Text("Test again")
            }
        }
        .buttonStyle(FixButtonStyle(prominent: false))
        .disabled(testing)
        .padding(.top, 6)
    }

    /// Gluetun stops its VPN and starts it again: it takes a few seconds, the button waits.
    private var restartVpnButton: some View {
        Button {
            restarting = true
            Task {
                do { try await Felt.result(await connection.restartVpn(alert)) } catch {
                    failureTitle = "The VPN wasn't restarted"
                    failure = error.message(replacing: failure)
                }
                restarting = false
            }
        } label: {
            HStack(spacing: 6) {
                if restarting { ProgressView().controlSize(.small) }
                Text("Restart the VPN")
            }
        }
        .buttonStyle(FixButtonStyle(prominent: false))
        .disabled(restarting)
        .padding(.top, 6)
        .accessibilityIdentifier("restart-vpn")
    }
}
