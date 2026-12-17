import SwiftUI

typealias TitleTorrents = Components.Schemas.TitleTorrents
typealias TitleTorrent = Components.Schemas.TitleTorrent

extension TitleTorrent {
    /// "Also holds Season 1", "Also holds Seasons 1 and 3 and Specials": the other seasons a pack
    /// shown under this one seeds; nil when it has none.
    func alsoHolds(besides season: Int, locale: Locale = .current) -> String? {
        let others = seasons.filter { $0 != season }
        guard !others.isEmpty else { return nil }
        let names = others.filter { $0 != 0 }.map { "Season \($0)" } + (others.contains(0) ? ["Specials"] : [])
        return "Also holds " + names.formatted(.list(type: .and).locale(locale))
    }
}

extension TitleTorrents {
    /// The torrents that hold files of this season, the pack of several among them.
    func of(season: Int) -> [TitleTorrent] {
        torrents.filter { $0.seasons.contains(season) }
    }

    /// What to show of the ones found: none is 0 once every download client of the home answered, and
    /// nil (nothing said) otherwise.
    func shown(_ found: [TitleTorrent], hasDownloadClient: Bool) -> [TitleTorrent]? {
        found.isEmpty && !(unavailable.isEmpty && hasDownloadClient) ? nil : found
    }

    /// "Deluge didn't answer: the torrents it has aren't shown."; nil when every client answered.
    var unavailableLine: String? {
        guard !unavailable.isEmpty else { return nil }
        let names = unavailable.map { ServiceLook.name($0.rawValue) }
        return "\(names.joined(separator: ", ")) didn't answer: the torrents \(names.count == 1 ? "it has" : "they have") aren't shown."
    }
}

/// A title's torrents (GLOSSARY), folded under their count: where each seeds, its ratio and its seed
/// time unfold on a tap, as in Free up space. A row of a movie's File, or a line of a season's card.
/// 0 when Quai found none: a plain line, nothing to unfold.
struct TitleTorrentsFold: View {
    let torrents: [TitleTorrent]
    /// The season whose card it is in; nil in a movie's File.
    var season: Int?
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if torrents.isEmpty {
                line.accessibilityElement(children: .combine)
            } else {
                Button {
                    withAnimation(.smooth(duration: 0.25)) { open.toggle() }
                } label: {
                    line
                }
                .buttonStyle(.plain)
                .accessibilityHint(open ? "Hides them" : "Shows where each seeds, its ratio and its seed time")
                .accessibilityIdentifier(season.map { "torrents-season-\($0)" } ?? "torrents")
            }
            if open {
                SeedingTorrents(torrents: torrents.map(\.torrent), notes: notes)
                    .padding(season == nil ? [.horizontal, .bottom] : [], 14)
                    .transition(.opacity)
            }
        }
    }

    @ViewBuilder private var line: some View {
        if season == nil {
            ListRow(title: "Torrents") { count }
        } else {
            HStack(alignment: .firstTextBaseline) {
                Text("Torrents").foregroundStyle(Palette.secondaryText)
                Spacer(minLength: 8)
                count.foregroundStyle(Palette.primaryText)
            }
            .font(QuaiFont.caption)
            // A line as thin as its neighbours, easier to tap than it looks.
            .contentShape(Rectangle().inset(by: -8))
        }
    }

    private var count: some View {
        HStack(spacing: 8) {
            Text("\(torrents.count)")
            if !torrents.isEmpty {
                Image(systemName: "chevron.down")
                    .font(.system(.caption2, weight: .semibold))
                    .foregroundStyle(Palette.tertiaryText)
                    .rotationEffect(.degrees(open ? 180 : 0))
                    .accessibilityHidden(true)
            }
        }
    }

    /// What a pack holds besides this season, by its hash.
    private var notes: [String: String] {
        guard let season else { return [:] }
        return Dictionary(torrents.compactMap { one in one.alsoHolds(besides: season).map { (one.torrent.hash, $0) } }) { first, _ in first }
    }
}
