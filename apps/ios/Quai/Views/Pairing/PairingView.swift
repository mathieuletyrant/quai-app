import SwiftUI

/// The first screen, until this iPhone is paired: scan the console's QR code, or try the demo home;
/// typing the code and getting a Quai Home come after.
struct PairingView: View {
    @Environment(Connection.self) private var connection
    @Binding var link: PairingLink?
    @State private var sheet: PairingSheet?
    @State private var pairing: Pairing?
    @State private var error: String?

    private enum PairingSheet: Identifiable {
        case scanner, code
        var id: Self { self }
    }

    /// What is being paired with, so that its own button waits.
    private enum Pairing { case home, demo }

    private static let setup = URL(string: "https://quai.stream/#setup")

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 32) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("WELCOME TO QUAI")
                        .font(QuaiFont.eyebrow)
                        .foregroundStyle(Palette.accent)
                    Text("Your movies and series, from your iPhone")
                        .font(.system(.largeTitle, weight: .bold))
                        .tracking(-0.5)
                        .foregroundStyle(Palette.primaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("Quai follows your media stack through Quai Home, which runs on your server.")
                        .font(QuaiFont.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }

                VStack(spacing: 12) {
                    Button { sheet = .scanner } label: {
                        label(String(localized: "Scan the QR code"), systemImage: "qrcode.viewfinder", waits: pairing == .home)
                    }
                    .buttonStyle(PillButtonStyle())
                    .accessibilityIdentifier("scan")
                    Button {
                        Task { await pair(.demo, showing: .demo) }
                    } label: {
                        label(String(localized: "Try the demo home"), systemImage: "play.fill", waits: pairing == .demo)
                    }
                    .buttonStyle(PillButtonStyle(prominent: false))
                    .accessibilityIdentifier("demo")
                    Text(error ?? String(localized: "The demo home is made up: nothing to install, and you leave it whenever you like."))
                        .font(QuaiFont.caption)
                        .foregroundStyle(error == nil ? Palette.secondaryText : Palette.alert)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity)
                        .padding(.horizontal, 12)
                    if error != nil { HelpMenu() }
                }
                .disabled(pairing != nil)

                GroupedSection {
                    if let setup = Self.setup {
                        Link(destination: setup) {
                            ListRow(title: String(localized: "Set up Quai Home"), systemImage: "server.rack", chevron: true)
                        }
                    }
                    Button { sheet = .code } label: {
                        ListRow(title: String(localized: "Type the code"), systemImage: "keyboard", chevron: true)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("type-code")
                }

                // Under the error once there is one, where the eyes are.
                if error == nil { HelpMenu() }
            }
            .padding(.horizontal, 24)
            .padding(.top, 72)
            .padding(.bottom, 32)
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(Palette.background.ignoresSafeArea())
        .sheet(item: $sheet) { shown in
            switch shown {
            case .scanner:
                PairingScanner(
                    found: { found in
                        // Once: the camera keeps reading until the sheet is gone.
                        guard sheet == .scanner else { return }
                        sheet = nil
                        Task { await pair(found, showing: .home) }
                    },
                    typeCode: { sheet = .code }
                )
            case .code:
                PairingCodeForm()
            }
        }
        // The Camera app read the QR code and opened Quai.
        .onChange(of: link, initial: true) { _, link in
            guard let link else { return }
            sheet = nil
            Task { await pair(link, showing: .home) }
        }
    }

    private func label(_ title: String, systemImage: String, waits: Bool) -> some View {
        HStack(spacing: 8) {
            if waits { ProgressView() } else { Image(systemName: systemImage) }
            Text(title)
        }
    }

    private func pair(_ link: PairingLink, showing: Pairing) async {
        pairing = showing
        defer { pairing = nil }
        do {
            try await connection.pair(link, name: "iPhone")
            error = nil
        } catch {
            self.error = error.message(replacing: self.error)
        }
    }
}

/// Pairing without a camera: the address and the code the console shows under its QR code.
private struct PairingCodeForm: View {
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var address = PairingLink.hostedCloud
    @State private var code = ""
    @State private var name = "iPhone"
    @State private var busy = false
    @State private var error: String?

    private var link: PairingLink? { PairingLink(typedCode: code, address: address) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    FormField(label: String(localized: "Code")) {
                        TextField("Code", text: $code, prompt: Text(verbatim: "ABCD2345"))
                            .textInputAutocapitalization(.characters)
                            .autocorrectionDisabled()
                            .font(.body.monospaced())
                    }
                    Text("Under the QR code in Quai Home's console, **iPhones**. Not Jellyfin's Quick Connect.")
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    FormField(label: String(localized: "Quai Cloud address")) {
                        TextField("Quai Cloud address", text: $address, prompt: Text(verbatim: PairingLink.hostedCloud))
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }
                    Text("Change it only if you host your own Quai Cloud. Never Quai Home's address.")
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    FormField(label: String(localized: "This iPhone's name in the console")) {
                        TextField("Name in the console", text: $name)
                    }
                    Button {
                        Task { await submit() }
                    } label: {
                        HStack(spacing: 8) {
                            if busy { ProgressView().tint(Palette.onAccent) }
                            Text("Connect")
                        }
                    }
                    .buttonStyle(PillButtonStyle())
                    .disabled(busy || link == nil)
                    .opacity(busy || link == nil ? 0.5 : 1)
                    .padding(.top, 8)
                    if let error {
                        Text(error)
                            .font(QuaiFont.caption)
                            .foregroundStyle(Palette.alert)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity)
                        HelpMenu()
                    }
                }
                .padding(24)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Palette.background.ignoresSafeArea())
            .navigationTitle("Type the code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .tint(.quaiAccent)
    }

    private func submit() async {
        guard let link else { return }
        busy = true
        defer { busy = false }
        do {
            try await connection.pair(link, name: name)
            dismiss()
        } catch {
            self.error = error.message(replacing: self.error)
        }
    }
}
