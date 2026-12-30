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
        } else if let first = transfers.notAnsweringNames?.first ?? transfers.notAnswering.first.map({ ServiceLook.name($0.rawValue) }) {
            self = .notAnswering(first)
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
        case .idle: String(localized: "Idle")
        case let .notAnswering(name): String(localized: "\(name) down")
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
        case let .moving(down, up): String(localized: "Transfers, down \(Format.speed(down)), up \(Format.speed(up))")
        case .idle: String(localized: "Transfers, idle")
        case let .notAnswering(name): String(localized: "Transfers, \(name) down")
        }
    }
}

extension Components.Schemas.ServicesOverview {
    /// The home's download clients in a word or two: the only one's name, or how many they are.
    var downloadClients: String? {
        let clients = items.filter(\.isDownloadClient)
        guard let first = clients.first else { return nil }
        return clients.count == 1 ? first.name : String(localized: "\(clients.count) clients")
    }
}

extension Components.Schemas.ServiceState {
    /// Whether its downloads are Transfers', torrents or Usenet.
    var isDownloadClient: Bool { Components.Schemas.Transfers.NotAnsweringPayload.Element(rawValue: service.rawValue) != nil }
}

extension Components.Schemas.TorrentCounts {
    /// "2 downloading · 8 seeding · 1 stopped", in Transfers' own filters' words: always the three,
    /// a state none is in at zero, so the line never changes shape.
    func line(locale: Locale = .current) -> String {
        [
            String(localized: "\(Format.count(downloading, locale: locale)) downloading"),
            String(localized: "\(Format.count(seeding, locale: locale)) seeding"),
            String(localized: "\(Format.count(stopped, locale: locale)) stopped"),
        ]
        .joined(separator: " · ")
    }
}

/// The Transfers tile's last 24 hours (GLOSSARY: Transfer readings): what they add up to, and how
/// tall each hour's bars are.
struct TransfersDay: Equatable {
    /// Bytes sent and taken over the 24 hours.
    let uploaded: Double
    let downloaded: Double
    /// Each hour's share of the busiest one, 0 to 1, oldest first. What is sent and what is taken
    /// are each on their own scale: a home that seeds kilobytes and downloads gigabytes shows both.
    let sent: [Double]
    let taken: [Double]

    nonisolated static let periodLabel = "24 h"

    /// Nil from a Quai Home that keeps no hours, or before it kept a first one: no bars.
    init?(_ hours: [Components.Schemas.TransferHour]?) {
        guard let hours, !hours.isEmpty else { return nil }
        uploaded = hours.reduce(0) { $0 + $1.uploadedBytes }
        downloaded = hours.reduce(0) { $0 + $1.downloadedBytes }
        sent = Self.shares(hours.map(\.uploadedBytes))
        taken = Self.shares(hours.map(\.downloadedBytes))
    }

    /// Each value over the largest; all zero when nothing moved.
    static func shares(_ values: [Double]) -> [Double] {
        let largest = values.max() ?? 0
        return values.map { largest > 0 ? max($0, 0) / largest : 0 }
    }

    /// "↑ 1.4 GB"
    var sentLine: String { "↑ \(Format.bytes(uploaded))" }
    /// "↓ 18.6 GB"
    var takenLine: String { "↓ \(Format.bytes(downloaded))" }
    var sends: Bool { uploaded > 0 }
    var takes: Bool { downloaded > 0 }

    /// "sent 1.4 GB and took 18.6 GB in 24 hours"
    var spoken: String { String(localized: "sent \(Format.bytes(uploaded)) and took \(Format.bytes(downloaded)) in 24 hours") }
}

/// The day's bars: a column an hour, this hour last; what was sent goes up from the middle, what
/// was taken goes down from it. An hour that took nothing leaves a dash, so the line of hours stays.
struct TransfersBars: View {
    let day: TransfersDay

    /// The share of the height what was sent gets; the rest is for what was taken.
    nonisolated static let sentShare: CGFloat = 0.56

    var body: some View {
        Canvas { context, size in
            let gap: CGFloat = 2
            let hours = CGFloat(max(day.sent.count, 1))
            let width = max((size.width - gap * (hours - 1)) / hours, 1)
            let middle = (size.height * Self.sentShare).rounded()
            let radius = min(width / 2, 2)
            for (hour, share) in day.sent.enumerated() {
                let left = CGFloat(hour) * (width + gap)
                let up = Self.height(share, in: middle - 1)
                if up > 0 {
                    let rect = CGRect(x: left, y: middle - 1 - up, width: width, height: up)
                    context.fill(Path(roundedRect: rect, cornerRadius: radius), with: .color(Palette.ok))
                }
                let down = Self.height(day.taken[hour], in: size.height - middle - 1)
                let rect = CGRect(x: left, y: middle + 1, width: width, height: max(down, 2))
                context.fill(Path(roundedRect: rect, cornerRadius: down > 0 ? radius : 1), with: .color(down > 0 ? Palette.transfers : Palette.separator))
            }
        }
        .accessibilityHidden(true)
    }

    /// A bar's height in `room`: at least 2 points once anything moved, so a small hour still shows.
    nonisolated static func height(_ share: Double, in room: CGFloat) -> CGFloat {
        share > 0 ? max(CGFloat(share) * room, 2) : 0
    }
}

/// The Home's Transfers tile: what the download clients take and send now, followed (GLOSSARY:
/// Follow) while the Home is shown, which its dot says. Large, its two speeds side by side under
/// its header, each read whole, and under them how many torrents download, seed or are stopped; small, the download speed over the upload's. It opens Transfers,
/// in a home whose Quai Home lists the torrents. With a Quai Home that keeps the transfer readings, it
/// also draws the last 24 hours (`TransfersBars`) with what they add up to: large, between the speeds
/// and the counts; small, in place of the speeds, unless no client answers. Its other view, the
/// speeds alone, is a tile of its own (`HomeTile.transfersSpeeds`), which gets no day.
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
    /// The last 24 hours; nil from a Quai Home that keeps none, and on the tile shown as its speeds.
    var day: TransfersDay?
    /// "qBittorrent", "2 clients": whose speeds these are; nil until the home's services are read.
    var clients: String?

    private var color: Color { reading.isNotAnswering ? Palette.alert : Palette.transfers }
    private var dotBeats: Bool { follows && !reading.isNotAnswering }

    var body: some View {
        Group {
            if small { smallBody } else { largeBody }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([reading.spoken, whose, small ? nil : counts, drawsDay ? day?.spoken : nil].compactMap(\.self).joined(separator: ", "))
        .accessibilityHint(opens ? String(localized: "Opens Transfers: every torrent") : "")
    }

    /// The day is on the tile, so VoiceOver says it.
    private var drawsDay: Bool { Self.drawsDay(small: small, reading: reading) }

    /// Large, the day is always drawn; small, unless no client answers: a client down is what it says first.
    nonisolated static func drawsDay(small: Bool, reading: TransfersReading) -> Bool {
        !small || !reading.isNotAnswering
    }

    @ViewBuilder private var smallBody: some View {
        if let day, drawsDay { smallDay(day) } else { smallSpeeds }
    }

    /// The header's: whose speeds these are, and over how long what is drawn goes: "qBittorrent · 24 h".
    private func detail(_ day: TransfersDay?) -> String? { Self.detail(whose: whose, day: day) }

    nonisolated static func detail(whose: String?, day: TransfersDay?) -> String? {
        let parts = [whose, day == nil ? nil : TransfersDay.periodLabel].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// The home's download clients, unless none answers: the reading then says which is down.
    private var whose: String? { Self.whose(clients, reading: reading) }

    nonisolated static func whose(_ clients: String?, reading: TransfersReading) -> String? {
        reading.isNotAnswering ? nil : clients
    }

    /// The day's bars, and under them what they add up to.
    private func smallDay(_ day: TransfersDay) -> some View {
        SquareTile {
            TileHeader(
                title: String(localized: "Transfers"), systemImage: "arrow.up.arrow.down", color: color,
                detail: detail(day), stacked: true, follows: dotBeats
            )
            TransfersBars(day: day)
                .frame(maxWidth: .infinity)
                .frame(height: 56)
                .padding(.top, 8)
            Spacer(minLength: 8)
            HStack(spacing: 8) {
                total(day.sentLine, moves: day.sends)
                Spacer(minLength: 0)
                total(day.takenLine, moves: day.takes)
            }
        }
    }

    /// One of the day's two totals: in the text color once anything moved, grey at zero.
    private func total(_ text: String, moves: Bool) -> some View {
        Text(text)
            .font(TileFont.nameEmphasized)
            .monospacedDigit()
            .foregroundStyle(moves ? TileInk.text : TileInk.muted)
            .rolls(with: text)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
    }

    private var smallSpeeds: some View {
        SquareTile {
            TileHeader(
                title: String(localized: "Transfers"), systemImage: "arrow.up.arrow.down", color: color,
                detail: detail(nil), stacked: true, follows: dotBeats
            )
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
            TileHeader(
                title: String(localized: "Transfers"), systemImage: "arrow.up.arrow.down", color: color,
                detail: detail(day), opens: opens, follows: dotBeats
            )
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
            if let day { largeDay(day) }
            if let counts {
                TileCaption(text: counts)
                    .monospacedDigit()
                    .rolls(with: counts)
            }
        }
    }

    /// The day on the large tile: what was sent beside its bars, what was taken beside its own.
    private func largeDay(_ day: TransfersDay) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 0) {
                dayTotal(day.sentLine, color: day.sends ? Palette.ok : TileInk.muted)
                Spacer(minLength: 0)
                dayTotal(day.takenLine, color: day.takes ? Palette.transfers : TileInk.muted)
            }
            TransfersBars(day: day)
                .frame(maxWidth: .infinity)
        }
        .frame(height: 50)
    }

    /// A total in its bars' color: it says which bars are which.
    private func dayTotal(_ text: String, color: Color) -> some View {
        Text(text)
            .font(TileFont.captionEmphasized)
            .monospacedDigit()
            .foregroundStyle(color)
            .rolls(with: text)
            .lineLimit(1)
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
