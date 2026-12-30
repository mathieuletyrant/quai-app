import SwiftUI

typealias TitleTorrents = Components.Schemas.TitleTorrents
typealias TitleTorrent = Components.Schemas.TitleTorrent

extension TitleTorrent {
    /// "Season 2", "Season 1, Season 3 and Specials": the seasons whose files it seeds; nil for a movie's.
    func seasonsLabel(locale: Locale = .current) -> String? {
        guard !seasons.isEmpty else { return nil }
        let names = seasons.filter { $0 != 0 }.map { String(localized: "Season \($0)") } + (seasons.contains(0) ? [String(localized: "Specials")] : [])
        return names.formatted(.list(type: .and).locale(locale))
    }
}

extension TitleTorrents {
    /// What to show of them: that there is none once every download client of the home answered, and
    /// nil (nothing said) otherwise.
    func shown(hasSeedingClient: Bool) -> [TitleTorrent]? {
        torrents.isEmpty && !(unavailable.isEmpty && hasSeedingClient) ? nil : torrents
    }

    /// "Deluge didn't answer: the torrents it has aren't shown."; nil when every client answered.
    var unavailableLine: String? {
        let clients = unavailableNames ?? unavailable.map { ServiceLook.name($0.rawValue) }
        guard !clients.isEmpty else { return nil }
        let names = clients.joined(separator: ", ")
        return clients.count == 1
            ? String(localized: "\(names) didn't answer: the torrents it has aren't shown.")
            : String(localized: "\(names) didn't answer: the torrents they have aren't shown.")
    }
}

extension [TitleTorrent] {
    /// These torrents alone in Transfers, under the title's name.
    func focus(title: String) -> TorrentFocus {
        TorrentFocus(title: title, hashes: Set(map { $0.torrent.hash.lowercased() }))
    }
}

/// A title's torrents (GLOSSARY): each one's ratio, its seed time, where it seeds and, for a series,
/// the seasons it holds, a line each. The first ones only of a long list, until asked for the others. A tap on one
/// opens them in Transfers, where each says what it does now.
struct TitleTorrentsSection: View {
    let torrents: [TitleTorrent]
    /// The title's name, over its torrents in Transfers; nil with a Quai Home that doesn't list them: a row opens nothing.
    var opensTransfersAs: String?
    @State private var showsAll = false
    private static let first = 3

    var body: some View {
        DetailHeading(title: String(localized: "Torrents"))
        GroupedSection {
            if torrents.isEmpty {
                ListRow(title: String(localized: "None seeding its files"))
            }
            ForEach(showsAll ? torrents : Array(torrents.prefix(Self.first)), id: \.torrent.hash) { one in
                row(one)
            }
            if torrents.count > Self.first, !showsAll {
                Button { withAnimation(.smooth(duration: 0.25)) { showsAll = true } } label: {
                    ListRow(title: String(localized: "Show all \(torrents.count)"), chevron: true)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("torrents-all")
            }
        }
    }

    @ViewBuilder private func row(_ one: TitleTorrent) -> some View {
        if let title = opensTransfersAs {
            NavigationLink {
                TransfersView(focus: torrents.focus(title: title))
            } label: {
                HStack(spacing: 0) {
                    lines(one)
                    Image(systemName: "chevron.right")
                        .font(.system(.footnote, weight: .semibold))
                        .foregroundStyle(Palette.tertiaryText)
                        .padding(.trailing, 14)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the title's torrents in Transfers")
        } else {
            lines(one)
        }
    }

    private func lines(_ one: TitleTorrent) -> some View {
        SeedingTorrentLines(torrent: one.torrent, note: one.seasonsLabel(), oneLine: opensTransfersAs != nil)
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}
