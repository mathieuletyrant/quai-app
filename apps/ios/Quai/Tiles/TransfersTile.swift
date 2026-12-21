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

    /// Under the download speed: "↑ 1.1 MB/s", "Idle", "qBittorrent down".
    var under: String {
        switch self {
        case let .moving(_, up): "↑ \(Format.speed(up))"
        case .idle: "Idle"
        case let .notAnswering(name): "\(name) down"
        }
    }

    /// Something comes down: the download speed is the reading, not a grey zero.
    var downloads: Bool {
        if case let .moving(down, _) = self { down > 0 } else { false }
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

/// The Home's Transfers tile: what the download clients take and send now, followed (GLOSSARY:
/// Follow) while the Home is shown, which its dot says. Large, both speeds on one low line,
/// as the Storage tile. It opens nothing.
struct TransfersTile: View {
    let reading: TransfersReading
    /// The last read answered: the dot beats.
    var follows = true
    var small = false

    private var color: Color { reading.isNotAnswering ? Palette.alert : Palette.transfers }
    private var dotBeats: Bool { follows && !reading.isNotAnswering }

    var body: some View {
        Group {
            if small { smallBody } else { largeBody }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(reading.spoken)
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
            // The tile's name stands between its symbol and the speeds' own arrows; the dot is
            // centered on the line's height, where on the text's baseline it would sit low.
            HStack(spacing: 10) {
                TileLabel(title: "Transfers", systemImage: "arrow.up.arrow.down", color: color)
                Spacer(minLength: 0)
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(reading.down)
                        .font(TileFont.value)
                        .monospacedDigit()
                        .foregroundStyle(reading.downloads ? TileInk.text : TileInk.muted)
                        .rolls(with: reading.down)
                        .fixedSize()
                    under
                }
                FollowDot(follows: dotBeats, color: color)
            }
        }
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
