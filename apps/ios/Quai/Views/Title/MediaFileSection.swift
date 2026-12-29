import SwiftUI

/// A movie's file: its name, its quality, its video and its size, with an interactive search to replace it; then its
/// audio and its subtitles.
struct MediaFileSection: View {
    let file: Components.Schemas.MediaFile
    /// Its subtitles with Bazarr's; nil when they weren't read (no Bazarr, or it didn't answer).
    let subtitles: SubtitlesOnDisk?
    let subtitlesSearch: SubtitlesSearch
    let searchSubtitles: (String) -> Void
    /// Opens the interactive search that replaces it; nil from a Quai Home that can't.
    var interactiveSearch: (() -> Void)?
    /// A release was grabbed for it since the page was opened.
    var grabbed = false

    var body: some View {
        DetailHeading(title: String(localized: "File"))
        GroupedSection {
            if let name = file.name { nameRow(name) }
            if let quality = file.quality { ListRow(title: String(localized: "Quality"), value: quality) }
            if let codec = file.videoCodec { ListRow(title: String(localized: "Video"), value: codec) }
            ListRow(title: String(localized: "Size"), value: Format.bytes(file.sizeBytes))
            if grabbed {
                ListRow(title: String(localized: "Grabbed"), systemImage: "checkmark", iconColor: Palette.ok)
            } else if let interactiveSearch {
                Button(action: interactiveSearch) {
                    ListRow(title: String(localized: "Interactive search"), systemImage: "list.bullet", chevron: true)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("interactive-search")
            }
        }
        DetailHeading(title: String(localized: "Audio & subtitles"))
        Card {
            AudioAndSubtitles(
                audio: file.audioLanguages, inside: file.subtitleLanguages, onDisk: subtitles,
                state: subtitlesSearch, search: searchSubtitles
            )
        }
    }

    /// Whole, under its title: a file's name is too long to stand beside it. Held, it can be copied.
    private func nameRow(_ name: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Name").font(QuaiFont.body).foregroundStyle(Palette.primaryText)
            Text(name.breakingAfterDots)
                .font(QuaiFont.subheadline)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityLabel(name)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
        .contextMenu {
            Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = name }
        }
    }
}
