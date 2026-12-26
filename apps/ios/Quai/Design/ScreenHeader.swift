import SwiftUI

/// The large title of a screen, with its secondary date (or count) above or below it.
struct ScreenHeader<Trailing: View>: View {
    var eyebrow: String?
    var title: String
    var subtitle: String?
    @ViewBuilder var trailing: Trailing
    /// Beside the title: a spinner while the app looks for the server, a green dot once it answered.
    var mark: ServerMark?

    var body: some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 2) {
                if let eyebrow {
                    Text(eyebrow)
                        .font(QuaiFont.eyebrow)
                        .foregroundStyle(Palette.secondaryText)
                        .oneLineUnlessLarge()
                }
                HStack(spacing: 12) {
                    Text(title)
                        .font(QuaiFont.largeTitle)
                        .tracking(-0.5)
                        .foregroundStyle(Palette.primaryText)
                        .accessibilityAddTraits(.isHeader)
                    if let mark {
                        ServerMarkView(mark: mark)
                            .transition(.opacity)
                    }
                }
                .animation(.smooth(duration: 0.25), value: mark)
                if let subtitle {
                    Text(subtitle)
                        .font(QuaiFont.subheadline)
                        .foregroundStyle(Palette.secondaryText)
                        .padding(.top, 2)
                }
            }
            Spacer(minLength: 12)
            trailing
        }
        .padding(.horizontal, 4)
        .padding(.bottom, 6)
    }
}

extension ScreenHeader where Trailing == EmptyView {
    init(eyebrow: String? = nil, title: String, subtitle: String? = nil) {
        self.init(eyebrow: eyebrow, title: title, subtitle: subtitle) { EmptyView() }
    }
}

extension TabHeader where Trailing == EmptyView {
    init(eyebrow: String, title: String) {
        self.init(eyebrow: eyebrow, title: title) { EmptyView() }
    }
}

/// A tab's large title, the same on every tab so it never moves when switching: one eyebrow
/// line, always there (the date, a count, the connection), then the title.
struct TabHeader<Trailing: View>: View {
    let eyebrow: String
    let title: String
    /// Beside the title, on its right: the Home's boards.
    @ViewBuilder var trailing: Trailing
    @Environment(Connection.self) private var connection
    @State private var showsSearching = false

    /// The link to the server next to every tab's title: the red dot says it's out of reach, there
    /// and nowhere else.
    private var mark: ServerMark? {
        ServerMark.of(status: connection.status, searching: showsSearching, error: connection.lastError)
    }

    var body: some View {
        ScreenHeader(eyebrow: eyebrow.isEmpty ? " " : eyebrow.uppercased(), title: title, subtitle: nil, trailing: { trailing }, mark: mark)
            // At home the server answers at once: the spinner only shows a search that takes a while.
            .task(id: connection.isSearching) {
                guard connection.isSearching else {
                    showsSearching = false
                    return
                }
                try? await Task.sleep(for: .milliseconds(600))
                if !Task.isCancelled { showsSearching = true }
            }
    }
}

/// What a title shows of the link to the server.
enum ServerMark: Equatable {
    case searching, connected
    /// The last refresh failed, and why.
    case unreachable(String)

    /// A spinner while a search for the server takes a while, a green dot once it answered, a red
    /// one once it failed.
    static func of(status: ServerStatus, searching: Bool, error: String?) -> ServerMark? {
        if searching { return .searching }
        switch status {
        case .connected: return .connected
        case .unreachable: return .unreachable(error ?? ServerStatus.unreachable.label)
        case .connecting: return nil
        }
    }
}

/// A spinner while the server is sought, a green dot once it answered, a red one when it doesn't:
/// a tap says why.
struct ServerMarkView: View {
    let mark: ServerMark
    @State private var explains = false

    var body: some View {
        switch mark {
        case .searching:
            ProgressView()
                .tint(Palette.secondaryText)
                .accessibilityLabel("Reaching the server")
        case .connected:
            dot(Palette.ok)
                .accessibilityLabel(ServerStatus.connected.label)
        case let .unreachable(reason):
            Button { explains = true } label: {
                dot(Palette.alert)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(-17)
            .accessibilityLabel(ServerStatus.unreachable.label)
            .alert("Can't refresh", isPresented: $explains) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(reason)
            }
        }
    }

    private func dot(_ color: Color) -> some View {
        Circle().fill(color).frame(width: 10, height: 10)
    }
}

extension Date {
    /// "WEDNESDAY, NOVEMBER 18": the eyebrow over a large title.
    var eyebrow: String {
        formatted(.dateTime.weekday(.wide).month(.wide).day()).uppercased()
    }

    /// The Home's title: "Morning" until noon, "Afternoon" until 6 pm, then "Tonight".
    var partOfDay: String {
        switch Calendar.current.component(.hour, from: self) {
        case 5..<12: String(localized: "Morning")
        case 12..<18: String(localized: "Afternoon")
        default: String(localized: "Tonight")
        }
    }
}
