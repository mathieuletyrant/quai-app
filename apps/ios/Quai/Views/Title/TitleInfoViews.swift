import SwiftUI

typealias TitleInfo = Components.Schemas.TitleInfo
typealias Credit = Components.Schemas.Credit
typealias StreamingService = Components.Schemas.StreamingService

// MARK: Words

extension Credit {
    /// "MH": a face without a photo.
    var initials: String {
        let words = name.split(separator: " ").filter { $0.first?.isLetter == true }
        let letters = [words.first, words.count > 1 ? words.last : nil].compactMap { $0?.first }
        return String(letters).uppercased()
    }
}

extension SearchResult {
    /// Under a poster: "★ 7.8 · 2024"; "Not out yet" when it has neither.
    var cardLine: String {
        let parts = [Rating.label(rating), year.map(String.init)].compactMap(\.self)
        return parts.isEmpty ? String(localized: "Not out yet") : parts.joined(separator: " · ")
    }

    /// Under a narrow poster, where `cardLine` doesn't fit: the year alone ("2021"), the rating
    /// without one, "Not out yet" with neither.
    var shortCardLine: String {
        year.map(String.init) ?? cardLine
    }
}

enum WhereToWatch {
    /// The region the app asks for, as the iPhone is set: "FR".
    static var region: String? { Locale.current.region?.identifier }

    /// "On subscription in France", or nil when the iPhone has no region.
    static func footnote(region: String?, locale: Locale = .current) -> String? {
        guard let region, let name = locale.localizedString(forRegionCode: region) else { return nil }
        return String(localized: "On subscription in \(name) · JustWatch, via TMDB")
    }

    /// "Not on a subscription in France."
    static func nowhere(region: String?, locale: Locale = .current) -> String? {
        guard let region, let name = locale.localizedString(forRegionCode: region) else { return nil }
        return String(localized: "Not on a subscription in \(name).")
    }
}

// MARK: Navigation

/// What a title's sheet opens in place: a person's page, another title, or its collection.
enum DiscoverPage: Hashable {
    case person(id: Int, name: String)
    case title(SearchResult)
    /// `read`: its movies, when the tile that opens it has them.
    case collection(CollectionRef, read: MovieCollection?)
}

/// The stack a title's page opens in: a face or a poster opens its page in place, with a back button.
/// The root keeps its own close button; a pushed page has the system's bar, for the swipe back.
struct TitleSheet<Root: View>: View {
    // Read outside the stack: the sheet's own dismiss, not a page's pop.
    @Environment(\.dismiss) private var dismiss
    @ViewBuilder var root: Root

    var body: some View {
        NavigationStack {
            root
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(for: DiscoverPage.self) { page in
                    DiscoverDestination(page: page) { dismiss() }
                }
        }
    }
}

/// The stack a collection opens in from the Home: as a title's sheet, but the collection has the system's bar.
struct CollectionStack: View {
    @Environment(\.dismiss) private var dismiss
    let collection: CollectionRef

    var body: some View {
        NavigationStack {
            CollectionView(collection: collection) { dismiss() }
                .navigationDestination(for: DiscoverPage.self) { page in
                    DiscoverDestination(page: page) { dismiss() }
                }
        }
    }
}

/// A page pushed in a title's sheet: a title of the library opens on its Library page, any other
/// on Seerr's.
private struct DiscoverDestination: View {
    @Environment(Connection.self) private var connection
    let page: DiscoverPage
    let close: () -> Void

    var body: some View {
        switch page {
        case let .person(id, name):
            PersonView(id: id, name: name, close: close)
        case let .collection(collection, read):
            CollectionView(collection: collection, read: read, close: close)
        case let .title(result):
            if let item = result.match(in: connection.library) {
                TitleDetailView(item: item, closeSheet: close)
            } else {
                SeerrTitlePage(result: result, close: close)
            }
        }
    }
}

extension View {
    /// On a page pushed in a title's sheet (`close` set): the system's bar, see-through, with the
    /// title's shortcuts and the sheet's close. On the root, nothing: it has its own.
    func pushedInTitleSheet(_ close: (() -> Void)?, shortcuts: [TitleShortcut] = []) -> some View {
        modifier(PushedInTitleSheet(close: close, shortcuts: shortcuts))
    }
}

private struct PushedInTitleSheet: ViewModifier {
    let close: (() -> Void)?
    let shortcuts: [TitleShortcut]

    func body(content: Content) -> some View {
        if let close {
            content
                .navigationBarTitleDisplayMode(.inline)
                // No hidden bar background here: it would take the scroll edge blur with it, and
                // the page would scroll sharp under the back and close buttons.
                .toolbar {
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        ForEach(shortcuts) { shortcut in
                            Button(action: shortcut.open) {
                                if shortcut.opening {
                                    ProgressView().controlSize(.small)
                                } else {
                                    Image(systemName: shortcut.systemImage)
                                }
                            }
                            .accessibilityLabel(shortcut.label)
                            .disabled(shortcut.opening)
                            .accessibilityIdentifier(shortcut.id)
                        }
                    }
                    ToolbarSpacer(.fixed, placement: .topBarTrailing)
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(role: .close) { close() }
                    }
                }
        } else {
            content
        }
    }
}

/// A title Seerr knows that isn't in the library, opened from a face's filmography or a
/// recommendation: its page, and its own Add or Request (the add flow asks the rest).
private struct SeerrTitlePage: View {
    let result: SearchResult
    let close: () -> Void
    @State private var state: TitleState?
    @State private var adding: SearchResult?
    @State private var outcome: AddOutcome?

    var body: some View {
        SearchResultDetail(
            result: result,
            state: state ?? result.state,
            notice: outcome?.notice,
            noticeTitle: outcome?.title ?? String(localized: "Added"),
            closeSheet: close
        ) {
            adding = result
        } placed: { state = $0 }
            .addFlow($adding) { done in
                state = done.state
                outcome = done
            }
    }
}

// MARK: Sections

extension Components.Schemas.TitleInfo {
    /// On YouTube (the app, else Safari): TMDB's trailer, else its teaser.
    var trailer: URL? { trailerUrl.flatMap(URL.init(string:)) }
}

/// What opens a title elsewhere: an icon at the top of its page, a line of its long press in the Library.
struct TitleShortcut: Identifiable {
    let id: String
    let label: String
    let systemImage: String
    let opening: Bool
    let open: () -> Void

    static func trailer(open: @escaping () -> Void) -> TitleShortcut {
        TitleShortcut(id: "watch-trailer", label: String(localized: "Watch the trailer"), systemImage: "play.rectangle", opening: false, open: open)
    }

    static let serviceId = "open-in-service"

    /// Its page in Radarr or Sonarr.
    static func service(_ name: String, opening: Bool = false, open: @escaping () -> Void) -> TitleShortcut {
        TitleShortcut(id: serviceId, label: String(localized: "Open in \(name)"), systemImage: "arrow.up.right.square", opening: opening, open: open)
    }
}

/// Title info's sections on a title's page: Cast & Crew, Where to watch, Recommendations, Studios.
/// Each shows only when it has something, but Where to watch, which says so.
struct TitleInfoSections: View {
    let info: TitleInfo

    private var people: [Credit] {
        // The crew first: who made it, then who's in it. A person both (a director who plays) once.
        var seen = Set<Int>()
        return (info.crew + info.cast).filter { seen.insert($0.personId).inserted }
    }

    var body: some View {
        if !people.isEmpty {
            DetailHeading(title: String(localized: "Cast & Crew"))
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 14) {
                    ForEach(people, id: \.personId) { person in
                        NavigationLink(value: DiscoverPage.person(id: person.personId, name: person.name)) {
                            CreditFace(credit: person)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, Metrics.gutter)
            }
            .scrollIndicators(.hidden)
            .padding(.horizontal, -Metrics.gutter)
        }
        WhereToWatchSection(services: info.streaming)
        if !info.recommendations.isEmpty {
            DetailHeading(title: String(localized: "Recommendations"))
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 12) {
                    ForEach(info.recommendations) { title in
                        NavigationLink(value: DiscoverPage.title(title)) {
                            TitleCard(title: title).frame(width: 112)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, Metrics.gutter)
            }
            .scrollIndicators(.hidden)
            .padding(.horizontal, -Metrics.gutter)
        }
        if !info.studios.isEmpty {
            DetailHeading(title: String(localized: "Studios"))
            FlowChips(texts: info.studios)
        }
    }
}

/// What a title is about; nothing without an overview.
struct StoryCard: View {
    let overview: String?

    var body: some View {
        if let overview {
            Card(spacing: 8) {
                Text("STORY").font(QuaiFont.eyebrow).foregroundStyle(Palette.secondaryText)
                Text(overview)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// A face, round: the photo, or the initials; the name and the part under it.
private struct CreditFace: View {
    let credit: Credit

    var body: some View {
        VStack(spacing: 6) {
            Avatar(url: credit.photoUrl.flatMap(URL.init(string:)), initials: credit.initials, size: 72)
            Text(credit.name)
                .font(.system(.caption, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(2)
                .multilineTextAlignment(.center)
            if let role = credit.role {
                Text(role)
                    .font(.system(.caption2))
                    .foregroundStyle(Palette.secondaryText)
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
            }
        }
        .frame(width: 80)
        .largestTextSizeInFixedRoom()
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

/// A round photo, or the initials on a plain disc until (or unless) it loads.
struct Avatar: View {
    let url: URL?
    let initials: String
    let size: CGFloat

    var body: some View {
        RemoteImage(url: url) { phase in
            if case let .loaded(image) = phase {
                image.resizable().scaledToFill()
            } else {
                Text(initials)
                    .font(.system(size: size * 0.3, weight: .bold))
                    .foregroundStyle(Palette.primaryText)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Palette.raised)
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .accessibilityHidden(true)
    }
}

/// The streaming services, by subscription in the iPhone's region; says so when there are none.
private struct WhereToWatchSection: View {
    let services: [StreamingService]

    var body: some View {
        if services.isEmpty {
            if let nowhere = WhereToWatch.nowhere(region: WhereToWatch.region) {
                DetailHeading(title: String(localized: "Where to watch"))
                Text(nowhere)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.secondaryText)
                    .padding(.horizontal, 4)
            }
        } else {
            DetailHeading(title: String(localized: "Where to watch"))
            ScrollView(.horizontal) {
                HStack(spacing: 10) {
                    ForEach(services, id: \.name) { service in
                        HStack(spacing: 8) {
                            RemoteImage(url: service.logoUrl.flatMap(URL.init(string:))) { phase in
                                if case let .loaded(image) = phase {
                                    image.resizable().scaledToFill()
                                } else {
                                    Text(String(service.name.prefix(1)))
                                        .font(.system(size: 14, weight: .heavy))
                                        .foregroundStyle(Palette.primaryText)
                                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                                        .background(Palette.raised)
                                }
                            }
                            .frame(width: 30, height: 30)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            .accessibilityHidden(true)
                            Text(service.name)
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(Palette.primaryText)
                        }
                        .padding(.leading, 8)
                        .padding(.trailing, 12)
                        .padding(.vertical, 8)
                        .background(Palette.tile, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                }
                .padding(.horizontal, Metrics.gutter)
            }
            .scrollIndicators(.hidden)
            .padding(.horizontal, -Metrics.gutter)
            if let footnote = WhereToWatch.footnote(region: WhereToWatch.region) {
                Text(footnote)
                    .font(.system(.caption2))
                    .foregroundStyle(Palette.tertiaryText)
                    .padding(.horizontal, 4)
            }
        }
    }
}

/// A poster with where the title stands, its name, and its rating and year under it.
struct TitleCard: View {
    let title: SearchResult
    var role: String?
    /// Where it stands now, when an add or a request just changed it; nil: as the title says.
    var state: TitleState?

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Poster(url: PosterSize.small.url(title.posterUrl), title: title.title, cornerRadius: 12)
                .overlay(alignment: .topLeading) {
                    if let badge = (state ?? title.state).badge {
                        Badge(text: badge.text, fill: Palette.symbolSquare.opacity(0.7), color: badge.color)
                            .padding(6)
                    }
                }
            Text(title.title)
                .font(.system(.footnote, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(1)
                .padding(.top, 3)
            Text(title.cardLine)
                .font(.system(.caption2))
                .foregroundStyle(Palette.secondaryText)
                .lineLimit(1)
            if let role {
                Text(role)
                    .font(.system(.caption2))
                    .foregroundStyle(Palette.tertiaryText)
                    .lineLimit(2)
            }
        }
        .largestTextSizeInFixedRoom()
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

/// Words on small capsules, wrapping to the next line.
private struct FlowChips: View {
    let texts: [String]

    var body: some View {
        FlowLayout(spacing: 8) {
            ForEach(texts, id: \.self) { text in
                Text(text)
                    .font(QuaiFont.caption)
                    .foregroundStyle(Palette.chipText)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(Palette.tile, in: Capsule())
            }
        }
    }
}

/// Lays its views out in rows, left to right, starting a new row when one is full.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let rows = rows(width: proposal.width ?? .infinity, subviews: subviews)
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
        let width = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        var top = bounds.minY
        for row in rows(width: bounds.width, subviews: subviews) {
            var left = bounds.minX
            for index in row.indices {
                let size = size(of: subviews[index], in: bounds.width)
                subviews[index].place(at: CGPoint(x: left, y: top), proposal: ProposedViewSize(size))
                left += size.width + spacing
            }
            top += row.height + spacing
        }
    }

    private struct Row {
        var indices: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    /// A view's own size; one wider than a row (a long line of languages) is wrapped to the row's width.
    private func size(of subview: LayoutSubview, in width: CGFloat) -> CGSize {
        let own = subview.sizeThatFits(.unspecified)
        return own.width > width ? subview.sizeThatFits(ProposedViewSize(width: width, height: nil)) : own
    }

    private func rows(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var row = Row()
        for index in subviews.indices {
            let size = size(of: subviews[index], in: width)
            let needed = row.indices.isEmpty ? size.width : row.width + spacing + size.width
            if needed > width, !row.indices.isEmpty {
                rows.append(row)
                row = Row()
            }
            row.width = row.indices.isEmpty ? size.width : row.width + spacing + size.width
            row.height = max(row.height, size.height)
            row.indices.append(index)
        }
        if !row.indices.isEmpty { rows.append(row) }
        return rows
    }
}
