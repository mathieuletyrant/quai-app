import SwiftUI

/// What a service tile (GLOSSARY) shows of one service, worked out from what Quai Home read of it:
/// its figure, what the figure counts, and its lines, each a label and a value.
struct ServiceTileReading: Equatable {
    struct Line: Equatable, Identifiable {
        let label: String
        let value: String
        var id: String { label }
    }

    /// The tile's figure: a count ("12,480"), or words ("Down", "Amsterdam, Netherlands").
    let figure: String
    /// Whether the figure is words: drawn smaller, on two lines when it needs them.
    let worded: Bool
    /// Under the figure: what it counts ("movies"), or since when the service doesn't answer.
    let caption: String
    let lines: [Line]
    /// The service doesn't answer, or its VPN is down: the figure and its caption in the alert red.
    let alert: Bool

    /// The words for what a figure counts: under the tile's figure (one, several), and as a line's label.
    private struct Words {
        let one: String
        let many: String
        let label: String
    }

    // The same English, two French words: one's ("série") and several's ("séries") have a key each.
    private static let words: [String: Words] = [
        "movies": Words(one: String(localized: "movie"), many: String(localized: "movies"), label: String(localized: "Movies")),
        "series": Words(one: String(localized: "series.one", defaultValue: "series"), many: String(localized: "series"), label: String(localized: "Series.plural", defaultValue: "Series")),
        "episodes": Words(one: String(localized: "episode"), many: String(localized: "episodes"), label: String(localized: "Episodes")),
        "wanted": Words(one: String(localized: "wanted.one", defaultValue: "wanted"), many: String(localized: "wanted.many", defaultValue: "wanted"), label: String(localized: "Wanted")),
        "size": Words(one: String(localized: "on disk"), many: String(localized: "on disk"), label: String(localized: "Size")),
        "indexers": Words(one: String(localized: "indexer"), many: String(localized: "indexers"), label: String(localized: "Indexers")),
        "failing": Words(one: String(localized: "failing"), many: String(localized: "failing"), label: String(localized: "Failing")),
        "torrents": Words(one: "torrent", many: "torrents", label: "Torrents"),
        "seeding": Words(one: String(localized: "seeding"), many: String(localized: "seeding"), label: String(localized: "Seeding")),
        "toAnswer": Words(one: String(localized: "to answer"), many: String(localized: "to answer"), label: String(localized: "To answer")),
        "approved": Words(one: String(localized: "approved.one", defaultValue: "approved"), many: String(localized: "approved.requests", defaultValue: "approved"), label: String(localized: "Approved.requests", defaultValue: "Approved")),
        "available": Words(one: String(localized: "available.one", defaultValue: "available"), many: String(localized: "available"), label: String(localized: "Available")),
        "subtitlesMissing": Words(one: String(localized: "missing.one", defaultValue: "missing"), many: String(localized: "missing"), label: String(localized: "Missing")),
        "going": Words(one: String(localized: "going.one", defaultValue: "going"), many: String(localized: "going"), label: String(localized: "Going")),
        "next": Words(one: String(localized: "next.deletion", defaultValue: "next"), many: String(localized: "next.deletion", defaultValue: "next"), label: String(localized: "Next.deletion", defaultValue: "Next")),
        "toWinBack": Words(one: String(localized: "to win back"), many: String(localized: "to win back"), label: String(localized: "To win back")),
        "struck": Words(one: String(localized: "with strikes"), many: String(localized: "with strikes"), label: String(localized: "With strikes")),
        "nextRun": Words(one: String(localized: "next run"), many: String(localized: "next run"), label: String(localized: "Next run")),
    ]

    /// A figure's value: its count ("12,480", "128K" from 100,000), its bytes ("4.2 TB") or its
    /// moment (today, its time; another day, its date). Nil when it carries none.
    static func value(of figure: Components.Schemas.ServiceFigure, now: Date = .now, calendar: Calendar = .current) -> String? {
        if let count = figure.count {
            return count >= 100_000 ? Int(count).formatted(.number.notation(.compactName)) : Int(count).formatted()
        }
        if let bytes = figure.bytes { return Format.bytes(bytes) }
        guard let at = figure.at else { return nil }
        let date = Date(timeIntervalSince1970: at / 1000)
        return calendar.isDate(date, inSameDayAs: now)
            ? date.formatted(date: .omitted, time: .shortened)
            : date.formatted(.dateTime.month(.abbreviated).day())
    }

    /// From a service's state: not answering, "Down" and since when; Gluetun, its VPN; else its
    /// figures, the ones the app has no words for skipped; none it can show, "Up".
    init(_ item: ServiceState, vpn: Components.Schemas.VpnState?, now: Date = .now, calendar: Calendar = .current) {
        guard item.answers else {
            var caption = String(localized: "no answer")
            if let since = item.notAnsweringSince {
                let time = Date(timeIntervalSince1970: since / 1000).formatted(date: .omitted, time: .shortened)
                caption = String(localized: "since \(time)")
            }
            self.init(figure: String(localized: "Down"), worded: true, caption: caption, lines: [], alert: true)
            return
        }
        if item.service == .gluetun, let vpn {
            self.init(vpn)
            return
        }
        // Each figure the app has words for, as a line; the first one is the tile's figure.
        let known = (item.figures ?? []).compactMap { figure -> (caption: String, line: Line)? in
            guard let words = Self.words[figure.what], let value = Self.value(of: figure, now: now, calendar: calendar) else { return nil }
            return (figure.count == 1 ? words.one : words.many, Line(label: words.label, value: value))
        }
        guard let first = known.first else {
            self.init(figure: String(localized: "Up"), worded: true, caption: String(localized: "answers"), lines: [], alert: false)
            return
        }
        self.init(figure: first.line.value, worded: false, caption: first.caption, lines: known.dropFirst().prefix(2).map(\.line), alert: false)
    }

    /// Gluetun's: where its VPN comes out, its address and the port it forwards; down, its status.
    private init(_ vpn: Components.Schemas.VpnState) {
        let lines = [vpn.address.map { Line(label: String(localized: "Address"), value: $0) }, vpn.port.map { Line(label: String(localized: "Port"), value: $0) }]
        self.init(
            figure: vpn.up ? vpn.place ?? String(localized: "Up") : String(localized: "Down"), worded: true,
            caption: vpn.up ? String(localized: "VPN up") : [vpn.status, vpn.since].compactMap(\.self).joined(separator: " · "),
            lines: vpn.up ? lines.compactMap(\.self) : [], alert: !vpn.up
        )
    }

    init(figure: String, worded: Bool, caption: String, lines: [Line], alert: Bool) {
        self.figure = figure
        self.worded = worded
        self.caption = caption
        self.lines = lines
        self.alert = alert
    }
}

extension Components.Schemas.ServiceState {
    /// Its version as its tile's header has room for it: its first three numbers ("6.0.4" of "6.0.4.10291").
    static func short(_ version: String) -> String { version.split(separator: ".").prefix(3).joined(separator: ".") }

    /// The header's end: the later version it can be updated to, else the one it runs; nil when it said none.
    var shownVersion: (text: String, isNew: Bool)? {
        if let newVersion { return (Self.short(newVersion), true) }
        return version.map { (Self.short($0), false) }
    }
}

/// A service tile (GLOSSARY): one service on the Home, a square in its color. Its name and its
/// version, the later one in green with an arrow when it can be updated; its figure and what it
/// counts; two lines more. Not answering, "Down" in the alert red. It opens
/// the Services screen; a download client's, Transfers.
struct ServiceTile: View {
    let item: ServiceState
    let vpn: Components.Schemas.VpnState?

    private var reading: ServiceTileReading { ServiceTileReading(item, vpn: vpn) }
    private var color: Color { ServiceLook.color(item.id) }

    var body: some View {
        let reading = reading
        SquareTile {
            header
            Spacer(minLength: 6)
            // With all it has to say when it fits; else a smaller figure, then one line less.
            ViewThatFits(in: .vertical) {
                facts(reading, large: true, lines: 2)
                facts(reading, large: false, lines: 2)
                facts(reading, large: false, lines: 1)
                facts(reading, large: false, lines: 0)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken(reading))
    }

    private var header: some View {
        HStack(spacing: 6) {
            TileLabel(title: item.name, systemImage: ServiceLook.symbol(item.id), color: color, bouncesOn: item.answers ? [] : [item.id])
                .lineLimit(1)
                .layoutPriority(1)
            Spacer(minLength: 4)
            if let version = item.shownVersion {
                HStack(spacing: 2) {
                    if version.isNew { Image(systemName: "arrow.up").font(TileFont.trend) }
                    Text(version.text).font(TileFont.caption).lineLimit(1)
                }
                .foregroundStyle(version.isNew ? Palette.ok : TileInk.faint)
            }
        }
    }

    private func facts(_ reading: ServiceTileReading, large: Bool, lines: Int) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            figure(reading.figure, large: large && !reading.worded)
                .foregroundStyle(reading.alert ? TileInk.alert : color)
                .lineLimit(reading.worded ? 2 : 1)
                .minimumScaleFactor(0.6)
                .monospacedDigit()
                .rolls(with: reading.figure)
            if reading.worded {
                TileCaption(text: reading.caption, alert: reading.alert)
            } else {
                // What the figure counts ("movies"): under it, as readable as a name.
                Text(reading.caption).font(TileFont.headline).foregroundStyle(TileInk.text).lineLimit(1)
            }
            if lines > 0, !reading.lines.isEmpty {
                VStack(spacing: 2) {
                    ForEach(reading.lines.prefix(lines)) { line in
                        HStack(spacing: 6) {
                            Text(line.label).foregroundStyle(TileInk.muted)
                            Spacer(minLength: 4)
                            Text(line.value).foregroundStyle(TileInk.text).monospacedDigit()
                        }
                        .font(TileFont.caption)
                        .lineLimit(1)
                    }
                }
                .padding(.top, 6)
            }
        }
    }

    /// The figure at a count's size, or at a reading's when it is words or the tile lacks room.
    @ViewBuilder private func figure(_ text: String, large: Bool) -> some View {
        if large {
            Text(text).font(TileFont.figure)
        } else {
            Text(text).font(TileFont.reading)
        }
    }

    /// "Radarr, 12,480 movies, Wanted 1,112, Size 4.2 TB, version 6.0.4, 6.1.0 available".
    private func spoken(_ reading: ServiceTileReading) -> String {
        let version = item.version.map { String(localized: "version \(Components.Schemas.ServiceState.short($0))") }
        let later = item.newVersion.map { String(localized: "\(Components.Schemas.ServiceState.short($0)) available") }
        return ([item.name, "\(reading.figure) \(reading.caption)"] + reading.lines.map { "\($0.label) \($0.value)" } + [version, later].compactMap(\.self))
            .joined(separator: ", ")
    }
}
