import SwiftUI

typealias TitleTorrents = Components.Schemas.TitleTorrents
typealias TitleTorrent = Components.Schemas.TitleTorrent

extension TitleTorrent {
    /// "Season 2", "Season 1, Season 3 and Specials": the seasons whose files it seeds; nil for a movie's.
    func seasonsLabel(locale: Locale = .current) -> String? {
        guard !seasons.isEmpty else { return nil }
        let names = seasons.filter { $0 != 0 }.map { "Season \($0)" } + (seasons.contains(0) ? ["Specials"] : [])
        return names.formatted(.list(type: .and).locale(locale))
    }
}

extension TitleTorrents {
    /// What to show of them: that there is none once every download client of the home answered, and
    /// nil (nothing said) otherwise.
    func shown(hasDownloadClient: Bool) -> [TitleTorrent]? {
        torrents.isEmpty && !(unavailable.isEmpty && hasDownloadClient) ? nil : torrents
    }

    /// "Deluge didn't answer: the torrents it has aren't shown."; nil when every client answered.
    var unavailableLine: String? {
        guard !unavailable.isEmpty else { return nil }
        let names = unavailable.map { ServiceLook.name($0.rawValue) }
        return "\(names.joined(separator: ", ")) didn't answer: the torrents \(names.count == 1 ? "it has" : "they have") aren't shown."
    }
}

/// A title's torrents (GLOSSARY): where each seeds, its ratio, its seed time and, for a series, the
/// seasons it holds. The first ones only of a long list, until asked for the others.
struct TitleTorrentsSection: View {
    let torrents: [TitleTorrent]
    @State private var showsAll = false
    private static let first = 3

    var body: some View {
        DetailHeading(title: "Torrents")
        GroupedSection {
            if torrents.isEmpty {
                ListRow(title: "None seeding its files")
            }
            ForEach(showsAll ? torrents : Array(torrents.prefix(Self.first)), id: \.torrent.hash) { one in
                SeedingTorrentLines(torrent: one.torrent, note: one.seasonsLabel())
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if torrents.count > Self.first, !showsAll {
                Button { withAnimation(.smooth(duration: 0.25)) { showsAll = true } } label: {
                    ListRow(title: "Show all \(torrents.count)", chevron: true)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("torrents-all")
            }
        }
    }
}
