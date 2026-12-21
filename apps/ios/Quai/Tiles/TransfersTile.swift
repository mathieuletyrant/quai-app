import SwiftUI

/// What the Transfers tile shows (GLOSSARY: Transfers): the download clients' speeds now.
enum TransfersReading: Equatable {
    /// Something downloads or seeds: bytes per second.
    case moving(down: Double, up: Double)
    /// Every client answered, and nothing moves.
    case idle
    /// None answered: the first one's name.
    case notAnswering(String)

    /// Nil for a home without a download client: no tile.
    init?(_ transfers: Components.Schemas.Transfers) {
        if let speeds = transfers.speeds {
            self = speeds.down > 0 || speeds.up > 0 ? .moving(down: speeds.down, up: speeds.up) : .idle
        } else if let first = transfers.notAnswering.first {
            self = .notAnswering(ServiceLook.name(first.rawValue))
        } else {
            return nil
        }
    }

    /// "↓ 12.4 MB/s"; "—" when no client answered.
    var down: String {
        switch self {
        case let .moving(down, _): "↓ \(Format.speed(down))"
        case .idle: "↓ \(Format.speed(0))"
        case .notAnswering: "—"
        }
    }

    /// "↑ 1.1 MB/s", beside the download speed on the large tile.
    var up: String {
        switch self {
        case let .moving(_, up): "↑ \(Format.speed(up))"
        case .idle, .notAnswering: "↑ \(Format.speed(0))"
        }
    }

    /// Under the download speed on the small tile, alone on the large one's line when nothing
    /// moves: "↑ 1.1 MB/s", "Idle", "qBittorrent down".
    var under: String {
        switch self {
        case .moving: up
        case .idle: "Idle"
        case let .notAnswering(name): "\(name) down"
        }
    }

    var isMoving: Bool {
        if case .moving = self { true } else { false }
    }

    /// Something comes down: the download speed is the reading, not a grey zero.
    var downloads: Bool {
        if case let .moving(down, _) = self { down > 0 } else { false }
    }

    /// Something goes up.
    var uploads: Bool {
        if case let .moving(_, up) = self { up > 0 } else { false }
    }

    /// Only the upload moves: it is what is read.
    var onlySeeds: Bool {
        if case let .moving(down, up) = self { down == 0 && up > 0 } else { false }
    }

    var isNotAnswering: Bool {
        if case .notAnswering = self { true } else { false }
    }

    /// "Transfers, down 12.4 MB/s, up 1.1 MB/s"
    var spoken: String {
        switch self {
        case let .moving(down, up): "Transfers, down \(Format.speed(down)), up \(Format.speed(up))"
        case .idle: "Transfers, idle"
        case let .notAnswering(name): "Transfers, \(name) down"
        }
    }
}

extension Components.Schemas.TorrentCounts {
    /// "2 downloading · 8 seeding · 1 stopped", in Transfers' own filters' words: always the three,
    /// a state none is in at zero, so the line never changes shape.
    func line(locale: Locale = .current) -> String {
        [(downloading, "downloading"), (seeding, "seeding"), (stopped, "stopped")]
            .map { "\(Format.count($0.0, locale: locale)) \($0.1)" }
            .joined(separator: " · ")
    }
}

/// The Home's Transfers tile: what the download clients take and send now, followed (GLOSSARY:
/// Follow) while the Home is shown, which its dot says. Large, its two speeds side by side under
/// its header, each read whole, and under them how many torrents download, seed or are stopped; small, the download speed over the upload's. It opens Transfers,
/// in a home whose Quai Home lists the torrents.
struct TransfersTile: View {
    let reading: TransfersReading
    /// The last read answered: the dot beats.
    var follows = true
    var small = false
    /// A tap opens Transfers.
    var opens = false
    /// "2 downloading · 8 seeding · 0 stopped": under the large tile's speeds; nil from a Quai Home
    /// that doesn't count them.
    var counts: String?

    private var color: Color { reading.isNotAnswering ? Palette.alert : Palette.transfers }
    private var dotBeats: Bool { follows && !reading.isNotAnswering }

    var body: some View {
        Group {
            if small { smallBody } else { largeBody }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([reading.spoken, small ? nil : counts].compactMap(\.self).joined(separator: ", "))
        .accessibilityHint(opens ? "Opens Transfers: every torrent" : "")
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: "Transfers", systemImage: "arrow.up.arrow.down", color: color, follows: dotBeats)
            Spacer(minLength: 8)
            Text(reading.down)
                .font(TileFont.reading)
                .monospacedDigit()
                .foregroundStyle(reading.downloads ? TileInk.text : TileInk.muted)
                .rolls(with: reading.down)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            under
        }
    }

    private var largeBody: some View {
        Tile {
            TileHeader(title: "Transfers", systemImage: "arrow.up.arrow.down", color: color, opens: opens, follows: dotBeats)
            if reading.isMoving {
                HStack(alignment: .firstTextBaseline, spacing: 16) {
                    speed(reading.down, moves: reading.downloads)
                    speed(reading.up, moves: reading.uploads)
                }
            } else {
                Text(reading.under)
                    .font(TileFont.value)
                    .foregroundStyle(reading.isNotAnswering ? TileInk.alert : TileInk.muted)
                    .lineLimit(1)
            }
            if let counts {
                TileCaption(text: counts)
                    .monospacedDigit()
                    .rolls(with: counts)
            }
        }
    }

    /// One of the large tile's two speeds: in the text color while it moves, grey at zero.
    private func speed(_ text: String, moves: Bool) -> some View {
        Text(text)
            .font(TileFont.value)
            .monospacedDigit()
            .foregroundStyle(moves ? TileInk.text : TileInk.muted)
            .rolls(with: text)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
    }

    /// The upload speed, in the text color when it is all that moves; "Idle"; the client down.
    @ViewBuilder private var under: some View {
        if reading.onlySeeds {
            Text(reading.under)
                .font(TileFont.caption)
                .monospacedDigit()
                .foregroundStyle(TileInk.text)
                .rolls(with: reading.under)
                .lineLimit(1)
        } else {
            TileCaption(text: reading.under, alert: reading.isNotAnswering)
                .monospacedDigit()
                .rolls(with: reading.under)
        }
    }
}
