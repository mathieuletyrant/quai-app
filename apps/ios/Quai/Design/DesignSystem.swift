import SwiftUI

/// Quai's type scale (the mockups': SF at fixed sizes, tabular digits where numbers move).
/// The app's type scale, on iOS's text styles: it follows the iPhone's text size (`TextSize.swift`).
enum QuaiFont {
    static let largeTitle = Font.system(.largeTitle, weight: .bold)
    static let title = Font.system(.title, weight: .bold)
    /// The date above a large title, a section's header, a tile's label.
    static let eyebrow = Font.system(.footnote, weight: .semibold)
    static let headline = Font.system(.body, weight: .semibold)
    static let value = Font.system(.title, weight: .bold)
    static let body = Font.system(.callout)
    static let bodyEmphasized = Font.system(.callout, weight: .semibold)
    static let subheadline = Font.system(.subheadline)
    static let caption = Font.system(.footnote)
    /// A service's name over a title, in small capitals.
    static let tag = Font.system(.caption2, weight: .bold)
}

enum Metrics {
    static let gutter: CGFloat = 16
    static let tileRadius: CGFloat = 26
    /// Inside a tile, all around (`Quai/Tiles/TileSystem.swift`).
    static let tilePadding: CGFloat = 16
    static let cardRadius: CGFloat = 22
    static let tileSpacing: CGFloat = 12
    /// Room under the scroll content for the floating tab bar.
    static let tabBarClearance: CGFloat = 24

    /// Room over a page's header, under what iOS keeps for itself at the top (`safeArea`). Where it
    /// keeps nothing, the clock being on the side (iPhone Duo, an iPhone on its side), the header
    /// still stays clear of the screen's edge and its round corners. A sheet has its own edge.
    static func headerClearance(safeArea: CGFloat, inSheet: Bool) -> CGFloat {
        inSheet ? 8 : max(8, 28 - safeArea)
    }
}

// MARK: Screen

/// A page: dark background, the large header, then the content, scrolling together. A tab's root
/// has no navigation bar; a pushed page keeps the system's, for its back button and the swipe back
/// from the edge and from anywhere on the page, which UIKit turns off once the bar is hidden.
struct Screen<Header: View, Content: View>: View {
    /// The root of a sheet's own stack: presented, yet with nothing to go back to, so no bar either.
    var isSheetRoot = false
    /// Each view of the content a row of a List, so a row can take `swipeActions` (only a List's
    /// rows can): laid out as the plain page, the List's own look taken away.
    var swipeableRows = false
    @ViewBuilder var header: Header
    @ViewBuilder var content: Content
    /// True on a pushed page, and on a sheet's root: SwiftUI tells the two apart no further.
    @Environment(\.isPresented) private var isPresented
    @State private var topSafeArea: CGFloat = 0

    private var headerClearance: CGFloat { Metrics.headerClearance(safeArea: topSafeArea, inSheet: isSheetRoot) }

    var body: some View {
        Group {
            if swipeableRows { rows } else { page }
        }
        .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { topSafeArea = $0 }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        // The content scrolls under a blurred status bar, never through the clock.
        .overlay(alignment: .top) {
            Rectangle()
                .fill(.ultraThinMaterial)
                .overlay(Palette.background.opacity(0.6))
                .frame(height: 0)
                .ignoresSafeArea(edges: .top)
                .allowsHitTesting(false)
        }
        .toolbar(isPresented && !isSheetRoot ? .visible : .hidden, for: .navigationBar)
        .toolbarBackground(.hidden, for: .navigationBar)
    }

    private var page: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Metrics.tileSpacing) {
                header
                content
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.top, headerClearance)
            .padding(.bottom, Metrics.tabBarClearance)
        }
    }

    private var rows: some View {
        List {
            // A Group's modifiers reach each of its views: every row, the header's too.
            Group {
                header
                content
            }
            .listRowInsets(EdgeInsets(top: 0, leading: Metrics.gutter, bottom: 0, trailing: Metrics.gutter))
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
        }
        .listStyle(.plain)
        .listRowSpacing(Metrics.tileSpacing)
        .scrollContentBackground(.hidden)
        .contentMargins(.top, headerClearance, for: .scrollContent)
        .contentMargins(.bottom, Metrics.tabBarClearance, for: .scrollContent)
    }
}

// MARK: Sheet bar

extension View {
    /// A sheet's bar, as iOS draws it: the title and its subtitle inline, the system's close button
    /// beside them. It stays put while the sheet scrolls; a swipe down closes the sheet too.
    func sheetBar(_ title: String, subtitle: String) -> some View {
        modifier(SheetBar(title: title, subtitle: subtitle))
    }
}

/// The stack `sheetBar` puts the sheet in: it is what gives the sheet a navigation bar.
private struct SheetBar: ViewModifier {
    let title: String
    let subtitle: String
    // Read outside the stack: the sheet's own dismiss, not a page's pop.
    @Environment(\.dismiss) private var dismiss

    func body(content: Content) -> some View {
        NavigationStack {
            content
                .navigationTitle(title)
                .navigationSubtitle(subtitle)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(role: .close) { dismiss() }
                    }
                }
        }
    }
}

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

/// A tab's large title, the same on every tab so it never moves when switching: one eyebrow
/// line, always there (the date, a count, the connection), then the title.
struct TabHeader: View {
    let eyebrow: String
    let title: String
    @Environment(Connection.self) private var connection
    @State private var showsSearching = false

    /// The link to the server next to every tab's title: the red dot says it's out of reach, there
    /// and nowhere else.
    private var mark: ServerMark? {
        ServerMark.of(status: connection.status, searching: showsSearching, error: connection.lastError)
    }

    var body: some View {
        ScreenHeader(eyebrow: eyebrow.isEmpty ? " " : eyebrow.uppercased(), title: title, subtitle: nil, trailing: { EmptyView() }, mark: mark)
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
        case 5..<12: "Morning"
        case 12..<18: "Afternoon"
        default: "Tonight"
        }
    }
}

// MARK: Cards

/// A block of content on a detail screen.
struct Card<Content: View>: View {
    var spacing: CGFloat = 14
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: spacing) { content }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
    }
}

/// A thin progress bar on the tile's track.
struct ProgressBar: View {
    var value: Double
    var color: Color
    var height: CGFloat = 6

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.barTrack)
                Capsule().fill(color).frame(width: geometry.size.width * min(max(value, 0), 1))
            }
        }
        .frame(height: height)
        .accessibilityElement()
        .accessibilityValue(Text(value, format: .percent.precision(.fractionLength(0))))
    }
}

/// A small rounded tag on a poster or a row.
struct Badge: View {
    var text: String
    var fill: Color
    var color: Color

    var body: some View {
        Text(text)
            .font(.system(size: 10, weight: .bold))
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .foregroundStyle(color)
            .background(fill, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}

// MARK: Posters

/// TMDB lists the original poster (several MB): screens ask for one as wide as they show it.
/// Other hosts (TheTVDB) have one size: their URL is kept.
enum PosterSize: String {
    /// A row's thumbnail.
    case small = "w185"
    /// The Library grid (104 pt wide, 312 px at 3x).
    case grid = "w342"
    /// A title's page, whose poster is twice as wide on a wide screen.
    case page = "w500"

    func url(_ poster: String?) -> URL? {
        // Radarr's and Sonarr's come in full, Seerr's at the grid's width.
        poster.flatMap { URL(string: $0.replacing(/\/t\/p\/(original|w342)\//, with: "/t/p/\(rawValue)/")) }
    }
}

/// A poster loaded from its public URL; the title on a plain tile until (or unless) it loads.
struct Poster: View {
    let url: URL?
    let title: String
    var cornerRadius: CGFloat = 12

    var body: some View {
        Color.clear
            .aspectRatio(2.0 / 3.0, contentMode: .fit)
            .background(Palette.poster)
            .overlay {
                RemoteImage(url: url) { phase in
                    if case let .loaded(image) = phase {
                        image.resizable().scaledToFill()
                    } else {
                        Text(title)
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Palette.tertiaryText)
                            .multilineTextAlignment(.center)
                            .padding(8)
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// A symbol on a black rounded square: a card's kind when it has no poster.
struct SymbolSquare: View {
    let systemImage: String
    let color: Color
    var size: CGFloat = 34

    var body: some View {
        Image(systemName: systemImage)
            .font(.system(size: size * 0.47, weight: .semibold))
            .foregroundStyle(color)
            .onSymbolSquare()
            .frame(width: size, height: size)
            .background(Palette.symbolSquare, in: RoundedRectangle(cornerRadius: size * 0.3, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// A small 2:3 poster, with a symbol badge on its corner. A shimmering block while it loads;
/// `fallback` when it fails or there is no poster.
struct PosterThumbnail<Fallback: View>: View {
    let url: URL?
    var width: CGFloat = 52
    var cornerRadius: CGFloat = 10
    var badge: (systemImage: String, color: Color)?
    @ViewBuilder var fallback: Fallback

    var body: some View {
        RemoteImage(url: url) { phase in
            if case let .loaded(image) = phase {
                image
                    .resizable()
                    .scaledToFill()
                    .frame(width: width, height: width * 1.5)
                    .background(Palette.poster)
                    .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                    .overlay(alignment: .bottomTrailing) {
                        if let badge {
                            Image(systemName: badge.systemImage)
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(badge.color)
                                .onSymbolSquare()
                                .frame(width: 22, height: 22)
                                .background(Palette.symbolSquare, in: Circle())
                                .overlay(Circle().strokeBorder(Palette.tile, lineWidth: 2))
                                .offset(x: 5, y: 5)
                        }
                    }
            } else if case .loading = phase {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(Palette.raised)
                    .frame(width: width, height: width * 1.5)
                    .shimmering()
            } else {
                fallback
            }
        }
        .accessibilityHidden(true)
    }
}

/// A round glass button: a sheet's close.
struct GlassIconButton: View {
    var systemImage: String
    var label: String
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .frame(width: 44, height: 44)
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: Circle())
        .accessibilityLabel(label)
    }
}

/// A full-width capsule button: the accent one for the main action, raised for the others.
struct PillButtonStyle: ButtonStyle {
    var prominent = true
    /// What can't be undone: red.
    var destructive = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(.subheadline, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 50)
            .foregroundStyle(ink)
            .background(fill, in: Capsule())
            .opacity(configuration.isPressed ? 0.8 : 1)
    }

    private var ink: Color { destructive ? Palette.inkOnDeep : prominent ? Palette.onAccent : Palette.primaryText }
    private var fill: Color { destructive ? Palette.alert : prominent ? Palette.accent : Palette.raised }
}

/// What a screen shows when there is nothing yet, or an error.
struct MessageTile: View {
    var title: String
    var message: String
    var systemImage: String
    var color: Color = Palette.secondaryText

    var body: some View {
        Tile {
            TileLabel(title: title, systemImage: systemImage, color: color)
            Text(message)
                .font(QuaiFont.subheadline)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

// MARK: Loading

/// A grey block standing for text or a number that hasn't loaded yet.
struct SkeletonBar: View {
    var width: CGFloat?
    var height: CGFloat = 14

    var body: some View {
        RoundedRectangle(cornerRadius: height / 2.5, style: .continuous)
            .fill(Palette.raised)
            .frame(width: width, height: height)
            .frame(maxWidth: width == nil ? .infinity : nil, alignment: .leading)
    }
}

/// A Home tile's shape while it loads: its label, its count, then rows with a small poster.
struct SkeletonTile: View {
    var rows = 3
    var showsValue = true

    /// Rows of different lengths, so the shape reads as text.
    private let rowWidths: [CGFloat] = [190, 140, 170]

    var body: some View {
        Tile {
            VStack(alignment: .leading, spacing: 12) {
                SkeletonBar(width: 96, height: 12)
                if showsValue {
                    SkeletonBar(width: 132, height: 26)
                }
                ForEach(0..<rows, id: \.self) { row in
                    HStack(spacing: 10) {
                        RoundedRectangle(cornerRadius: 5, style: .continuous)
                            .fill(Palette.raised)
                            .frame(width: 24, height: 36)
                        SkeletonBar(width: rowWidths[row % rowWidths.count])
                    }
                }
            }
            .shimmering()
        }
    }
}

/// The disk tile's shape while the library loads.
struct SkeletonStorageTile: View {
    var body: some View {
        Tile {
            VStack(alignment: .leading, spacing: 12) {
                SkeletonBar(width: 150, height: 14)
                SkeletonBar(height: 6)
            }
            .shimmering()
        }
    }
}

/// A light sweeping across the view's shape, the way iOS hints that content is on its way.
/// Still with Reduce Motion.
private struct Shimmer: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var phase: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .overlay {
                if !reduceMotion {
                    GeometryReader { geometry in
                        let band = geometry.size.width * 0.6
                        LinearGradient(
                            colors: [.clear, Palette.shimmer, .clear],
                            startPoint: .leading,
                            endPoint: .trailing
                        )
                        .frame(width: band)
                        // From fully off the left edge to fully off the right one.
                        .offset(x: -band + phase * (geometry.size.width + band))
                        // On the band alone, not `withAnimation`: that one would loop whatever else
                        // is laid out as the view appears, a List settling under its row included.
                        .animation(.linear(duration: 1.4).delay(0.2).repeatForever(autoreverses: false), value: phase)
                    }
                    .mask(content)
                    .allowsHitTesting(false)
                }
            }
            .onAppear { phase = 1 }
    }
}

extension View {
    func shimmering() -> some View { modifier(Shimmer()) }
}

/// A filter that is on, "Drama ✕": a tap takes it off. A choice among a few is a `SegmentedPicker`.
struct FilterChip: View {
    let title: String
    let remove: () -> Void

    var body: some View {
        Button(action: remove) {
            Text("\(title)  ✕")
                .font(QuaiFont.eyebrow)
                .padding(.horizontal, 12)
                .frame(minHeight: 34)
                .foregroundStyle(Palette.accent)
                .overlay(Capsule().strokeBorder(Palette.accent, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Remove \(title)")
    }
}

/// A menu's button, a symbol alone: sort, filter. `label` says it to VoiceOver.
struct MenuIcon: View {
    let systemImage: String
    let label: String

    var body: some View {
        Image(systemName: systemImage)
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(Palette.primaryText)
            .frame(width: 48, height: 44)
            .contentShape(Rectangle())
            .accessibilityLabel(label)
    }
}

// MARK: Grouped lists

/// The header over a group of rows: "ON THIS IPHONE".
struct SectionHeader: View {
    var title: String

    var body: some View {
        Text(title.uppercased())
            .font(QuaiFont.eyebrow)
            .foregroundStyle(Palette.secondaryText)
            .padding(.leading, 16)
            .padding(.bottom, 6)
            .accessibilityAddTraits(.isHeader)
    }
}

/// Rows on one rounded tile, a hairline between each (the Settings screens).
struct GroupedSection<Content: View>: View {
    var header: String?
    var footer: String?
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let header { SectionHeader(title: header) }
            VStack(spacing: 0) {
                Group(subviews: content) { rows in
                    ForEach(rows) { row in
                        if row.id != rows.first?.id {
                            Rectangle().fill(Palette.separator).frame(height: 1)
                        }
                        row
                    }
                }
            }
            .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
            // A row's own background (a selected one) never leaves the card's corners.
            .clipShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
            if let footer {
                Text(footer)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.secondaryText)
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// One row of a grouped list: an optional tinted symbol, a title, a value on the right.
struct ListRow<Trailing: View>: View {
    var title: String
    var systemImage: String?
    var iconColor: Color = Palette.accent
    var chevron = false
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(spacing: 12) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(iconColor)
                    .frame(width: 30, height: 30)
                    .background(iconColor.opacity(0.18), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            TitleAndValue {
                Text(title)
                    .font(QuaiFont.body)
                    .foregroundStyle(Palette.primaryText)
            } value: {
                trailing
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
            }
            if chevron {
                Image(systemName: "chevron.right")
                    .font(.system(.footnote, weight: .semibold))
                    .foregroundStyle(Palette.tertiaryText)
            }
        }
        .padding(.horizontal, 14)
        .rowHeight(48)
        .contentShape(Rectangle())
    }
}

extension ListRow where Trailing == Text {
    init(title: String, systemImage: String? = nil, iconColor: Color = Palette.accent, value: String, chevron: Bool = false) {
        self.init(title: title, systemImage: systemImage, iconColor: iconColor, chevron: chevron) { Text(value) }
    }
}

extension ListRow where Trailing == EmptyView {
    init(title: String, systemImage: String? = nil, iconColor: Color = Palette.accent, chevron: Bool = false) {
        self.init(title: title, systemImage: systemImage, iconColor: iconColor, chevron: chevron) { EmptyView() }
    }
}

/// One choice among a few, shown the same on every screen: All, Movies, Series; a period; Now,
/// Later. A choice among many is a menu (`MenuPickerRow`); a filter on, a chip that takes it off.
struct SegmentedPicker<Value: Hashable>: View {
    let title: String
    @Binding var selection: Value
    let options: [Value]
    let label: (Value) -> String

    var body: some View {
        Picker(title, selection: $selection) {
            ForEach(options, id: \.self) { Text(label($0)).tag($0) }
        }
        .pickerStyle(.segmented)
    }
}

/// A row whose value is picked from a menu: Appearance, an add's profile and folder.
struct MenuPickerRow<Value: Hashable>: View {
    let title: String
    var systemImage: String?
    var iconColor: Color = Palette.accent
    @Binding var selection: Value
    let options: [Value]
    let label: (Value) -> String

    var body: some View {
        Menu {
            Picker(title, selection: $selection) {
                ForEach(options, id: \.self) { Text(label($0)).tag($0) }
            }
        } label: {
            ListRow(title: title, systemImage: systemImage, iconColor: iconColor) {
                HStack(spacing: 4) {
                    Text(label(selection))
                    Image(systemName: "chevron.up.chevron.down").font(.system(.caption2, weight: .semibold))
                }
            }
        }
        .buttonStyle(.plain)
    }
}

/// A labelled text field on Quai's dark surface.
struct FormField<Content: View>: View {
    let label: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(QuaiFont.eyebrow).foregroundStyle(Palette.secondaryText)
            content
                .font(QuaiFont.body)
                .foregroundStyle(Palette.primaryText)
                .padding(.horizontal, 14)
                .frame(minHeight: 50)
                .background(Palette.field, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Palette.outline, lineWidth: 1))
        }
    }
}

// MARK: Formatting

enum Format {
    /// "12.4 MB/s"
    static func speed(_ bytesPerSecond: Double) -> String {
        Int64(bytesPerSecond).formatted(.byteCount(style: .file)) + "/s"
    }

    /// "759 GB"
    static func bytes(_ bytes: Double) -> String {
        Int64(bytes).formatted(.byteCount(style: .file))
    }

    /// A count, whole and grouped: "18,240".
    static func count(_ count: Double, locale: Locale = .current) -> String {
        // A tracker says what it likes, and a number past Int's range traps the conversion (Double(Int.max)
        // rounds up past it, so the cap is lower).
        Int(min(max(count, 0), Double(Int.max / 2)).rounded()).formatted(.number.locale(locale))
    }

    /// "2.41": a tracker's ratio, always two decimals.
    static func ratio(_ ratio: Double, locale: Locale = .current) -> String {
        ratio.formatted(.number.precision(.fractionLength(2)).locale(locale))
    }

    /// "≈ 2 min", "≈ 1 hr 5 min"; under a minute: "< 1 min".
    static func remaining(_ seconds: Double) -> String {
        guard seconds >= 60 else { return "< 1 min" }
        let rounded = Duration.seconds(Int64(seconds / 60) * 60)
        return "≈ " + rounded.formatted(.units(allowed: [.hours, .minutes], width: .abbreviated))
    }

    /// How long something has lasted (a seed time, a release's age), to the unit that matters: "5 hours", "41 days" (under two months), "7 months",
    /// "1 year 3 months"; `short` under a size: "5 h", "41 d", "7 mo", "1 y 3 mo".
    static func duration(_ seconds: Double, short: Bool = false) -> String {
        let hours = Int(min(max(seconds, 0), Double(Int.max / 2)) / 3600)
        let days = hours / 24
        func part(_ count: Int, _ unit: String, _ abbreviated: String) -> String {
            short ? "\(count) \(abbreviated)" : "\(count) \(unit)\(count == 1 ? "" : "s")"
        }
        if hours < 1 { return short ? "< 1 h" : "less than an hour" }
        if days < 1 { return part(hours, "hour", "h") }
        if days < 60 { return part(days, "day", "d") }
        if days < 365 { return part(days / 30, "month", "mo") }
        let years = part(days / 365, "year", "y"), months = days % 365 / 30
        return months == 0 ? years : years + " " + part(months, "month", "mo")
    }

    /// A title's runtime: "1h 36m", "45m"; nil when unknown.
    static func runtime(_ minutes: Int?) -> String? {
        guard let minutes, minutes > 0 else { return nil }
        return minutes < 60 ? "\(minutes)m" : "\(minutes / 60)h \(String(format: "%02d", minutes % 60))m"
    }

    /// "42:07", "1:05:12"
    static func clock(_ seconds: TimeInterval) -> String {
        let total = Int(seconds.rounded(.down))
        let hours = total / 3600, minutes = total / 60 % 60, rest = total % 60
        return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, rest) : String(format: "%d:%02d", minutes, rest)
    }

    /// "17 Nov 2026", from a day as the server sends it ("2026-11-17"); nil when it isn't one. A day,
    /// not an instant: read and shown in UTC so it never slips to the day before.
    static func day(_ day: String, locale: Locale = .current) -> String? {
        let parts = day.split(separator: "-", omittingEmptySubsequences: false)
        guard day.count == 10, parts.map(\.count) == [4, 2, 2] else { return nil }
        let numbers = parts.compactMap { Int($0) }
        guard numbers.count == 3 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let components = DateComponents(year: numbers[0], month: numbers[1], day: numbers[2])
        // The calendar rolls an impossible day over ("02-31" is 3 March): only a day it keeps as given is one.
        guard let date = calendar.date(from: components),
              calendar.dateComponents([.year, .month, .day], from: date) == components else { return nil }
        return date.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, locale: locale, calendar: calendar, timeZone: .gmt))
    }

    static func percent(_ value: Double) -> String {
        value.formatted(.percent.precision(.fractionLength(0)))
    }
}
