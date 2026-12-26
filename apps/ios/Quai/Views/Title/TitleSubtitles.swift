import SwiftUI

typealias TitleSubtitles = Components.Schemas.TitleSubtitles
typealias SubtitlesOnDisk = Components.Schemas.SubtitlesOnDisk
typealias MissingSubtitles = Components.Schemas.MissingSubtitles

extension TitleSubtitles {
    /// The subtitles of the movie or the season of this id; nil with nothing of it on disk.
    func of(_ id: String) -> SubtitlesOnDisk? { items.first { $0.id == id } }
}

extension SubtitlesOnDisk {
    /// The languages an episode has subtitles in; nil when it isn't known here.
    func languages(of episode: Int) -> [String]? { episodes.first { $0.episode == episode }?.languages }

    /// What an episode misses.
    func missing(in episode: Int) -> [MissingSubtitles] { missing.filter { $0.episodes.contains(episode) } }
}

extension MissingSubtitles {
    /// "French", "French (forced)", "French (hearing impaired)".
    func name(locale: Locale = .current) -> String {
        let kinds = [forced ? String(localized: "forced") : nil, hearingImpaired ? String(localized: "hearing impaired") : nil].compactMap(\.self)
        let name = Languages.names([language], locale: locale) ?? language
        return kinds.isEmpty ? name : "\(name) (\(kinds.joined(separator: ", ")))"
    }
}

/// Search subtitles (GLOSSARY) on a title's page: what it is running for, and what it ran for.
struct SubtitlesSearch {
    /// The id (the movie's, or a season's) Bazarr is being asked for.
    var running: String?
    var asked: Set<String> = []
}

/// The languages a movie is heard and read in, then those Bazarr misses, and Search subtitles under
/// them. Bazarr takes the search and looks on its own: what it found shows when the page is opened again.
struct AudioAndSubtitles: View {
    let audio: [String]
    /// The subtitles inside the files, shown until Bazarr's are read, or without Bazarr.
    let inside: [String]
    let onDisk: SubtitlesOnDisk?
    let state: SubtitlesSearch
    let search: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            line(String(localized: "Audio"), audio, none: String(localized: "Unknown"))
            line(String(localized: "Subtitles"), onDisk?.languages ?? inside, missing: onDisk?.missing ?? [], none: onDisk == nil ? String(localized: "None inside") : String(localized: "None"))
            if let onDisk, !onDisk.missing.isEmpty { SearchSubtitles(id: onDisk.id, state: state, search: search) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func line(_ title: String, _ codes: [String], missing: [MissingSubtitles] = [], none: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
            FlowLayout(spacing: 6) {
                ForEach(codes, id: \.self) { code in
                    capsule(Languages.names([code]) ?? code, fill: Palette.raised, color: Palette.chipText)
                }
                if codes.isEmpty, missing.isEmpty { capsule(none, fill: Palette.raised, color: Palette.tertiaryText) }
                ForEach(missing, id: \.self) { one in
                    capsule(String(localized: "\(one.name()) missing"), fill: Palette.wantedFill, color: Palette.wantedText)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func capsule(_ text: String, fill: Color, color: Color) -> some View {
        Text(text)
            .font(QuaiFont.caption)
            .foregroundStyle(color)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(fill, in: Capsule())
    }
}

/// Search subtitles, for a movie or a season.
struct SearchSubtitles: View {
    let id: String
    var caption: String?
    let state: SubtitlesSearch
    let search: (String) -> Void

    var body: some View {
        SearchAction(
            title: String(localized: "Search subtitles"), caption: caption, systemImage: "captions.bubble", asked: String(localized: "Bazarr is searching"),
            state: state.asked.contains(id) ? .asked : state.running == id ? .running : .idle,
            identifier: "search-subtitles-\(id)"
        ) { search(id) }
    }
}

/// A search a service is asked for, at the foot of what it looks for. The same height asked or not:
/// the page doesn't move under the finger.
struct SearchAction: View {
    enum State { case idle, running, asked }

    let title: String
    /// Who picks what, where several searches stand together.
    var caption: String?
    let systemImage: String
    /// What it says once the service took the search; none for one that opens a page.
    var asked = ""
    var state = State.idle
    let identifier: String
    let search: () -> Void

    var body: some View {
        if state == .asked {
            SearchLabel(text: asked, caption: caption, systemImage: "checkmark", color: Palette.ok)
        } else {
            Button(action: search) { SearchLabel(text: title, caption: caption, systemImage: systemImage, color: Palette.accent) }
                .buttonStyle(.plain)
                .disabled(state == .running)
                .opacity(state == .running ? 0.5 : 1)
                .accessibilityIdentifier(identifier)
        }
    }
}

/// A search's words at the foot of what it looks for: its button's, or what came of it.
struct SearchLabel: View {
    let text: String
    var caption: String?
    let systemImage: String
    let color: Color

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: systemImage).frame(minWidth: 22).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(text)
                if let caption {
                    Text(caption).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                }
            }
        }
        .font(.system(.subheadline, weight: .semibold))
        .foregroundStyle(color)
        // A line as thin as its neighbours, easier to tap than it looks.
        .contentShape(Rectangle().inset(by: caption == nil ? -12 : -7))
    }
}
