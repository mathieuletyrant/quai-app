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
    private static let words: [String: (one: String, many: String, label: String)] = [
        "movies": ("movie", "movies", "Movies"), "series": ("series", "series", "Series"),
        "episodes": ("episode", "episodes", "Episodes"), "wanted": ("wanted", "wanted", "Wanted"),
        "size": ("on disk", "on disk", "Size"), "indexers": ("indexer", "indexers", "Indexers"),
        "failing": ("failing", "failing", "Failing"), "torrents": ("torrent", "torrents", "Torrents"),
        "seeding": ("seeding", "seeding", "Seeding"),
        "toAnswer": ("request to answer", "requests to answer", "To answer"),
        "approved": ("approved", "approved", "Approved"), "available": ("available", "available", "Available"),
        "subtitlesMissing": ("subtitle missing", "subtitles missing", "Missing"),
        "going": ("title going", "titles going", "Going"), "next": ("next", "next", "Next"),
        "toWinBack": ("to win back", "to win back", "To win back"),
        "struck": ("download with strikes", "downloads with strikes", "With strikes"),
        "nextRun": ("next run", "next run", "Next run"),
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
            self.init(figure: "Down", worded: true, caption: item.notAnsweringSince == nil ? "no answer" : String(item.notAnswering.dropFirst("no answer ".count)), lines: [], alert: true)
            return
        }
        if item.service == .gluetun, let vpn {
            self.init(vpn)
            return
        }
        let known = (item.figures ?? []).compactMap { figure -> (figure: Components.Schemas.ServiceFigure, value: String, words: (one: String, many: String, label: String))? in
            guard let words = Self.words[figure.what], let value = Self.value(of: figure, now: now, calendar: calendar) else { return nil }
            return (figure, value, words)
        }
        guard let first = known.first else {
            self.init(figure: "Up", worded: true, caption: "answers", lines: [], alert: false)
            return
        }
        self.init(
            figure: first.value, worded: false, caption: first.figure.count == 1 ? first.words.one : first.words.many,
            lines: known.dropFirst().prefix(2).map { Line(label: $0.words.label, value: $0.value) }, alert: false
        )
    }

    /// Gluetun's: where its VPN comes out, its address and the port it forwards; down, its status.
    private init(_ vpn: Components.Schemas.VpnState) {
        let lines = [vpn.address.map { Line(label: "Address", value: $0) }, vpn.port.map { Line(label: "Port", value: $0) }]
        self.init(
            figure: vpn.up ? vpn.place ?? "Up" : "Down", worded: true,
            caption: vpn.up ? "VPN up" : [vpn.status, vpn.since].compactMap(\.self).joined(separator: " · "),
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
/// counts; two lines more. Not answering, "Down" in the alert red. It opens the Services screen.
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
            // With its two lines when they fit; else one line less.
            ViewThatFits(in: .vertical) {
                facts(reading, lines: 2)
                facts(reading, lines: 1)
                facts(reading, lines: 0)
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

    private func facts(_ reading: ServiceTileReading, lines: Int) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            if reading.worded {
                figure(reading, font: TileFont.reading).lineLimit(2).minimumScaleFactor(0.6)
                TileCaption(text: reading.caption, alert: reading.alert)
            } else {
                // The figure and what it counts, read together: side by side, the figure smaller
                // when it must be, and what it counts under it only when no line holds both.
                ViewThatFits(in: .horizontal) {
                    counted(reading, font: TileFont.figure)
                    counted(reading, font: TileFont.reading)
                    VStack(alignment: .leading, spacing: 0) {
                        figure(reading, font: TileFont.reading).lineLimit(1).minimumScaleFactor(0.6)
                        counts(reading).lineLimit(2)
                    }
                }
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

    private func counted(_ reading: ServiceTileReading, font: Font) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            figure(reading, font: font)
            counts(reading)
        }
        .lineLimit(1)
        .fixedSize()
    }

    private func figure(_ reading: ServiceTileReading, font: Font) -> some View {
        Text(reading.figure)
            .font(font)
            .foregroundStyle(reading.alert ? TileInk.alert : color)
            .monospacedDigit()
            .rolls(with: reading.figure)
    }

    /// What the figure counts ("movies"): as readable as a name, not a caption.
    private func counts(_ reading: ServiceTileReading) -> some View {
        Text(reading.caption).font(TileFont.headline).foregroundStyle(TileInk.text)
    }

    /// "Radarr, 12,480 movies, Wanted 1,112, Size 4.2 TB, version 6.0.4, 6.1.0 available".
    private func spoken(_ reading: ServiceTileReading) -> String {
        let version = item.version.map { "version \(Components.Schemas.ServiceState.short($0))" }
        let later = item.newVersion.map { "\(Components.Schemas.ServiceState.short($0)) available" }
        return ([item.name, "\(reading.figure) \(reading.caption)"] + reading.lines.map { "\($0.label) \($0.value)" } + [version, later].compactMap(\.self))
            .joined(separator: ", ")
    }
}
