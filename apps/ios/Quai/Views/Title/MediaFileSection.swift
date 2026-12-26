import SwiftUI

/// A movie's file: its quality, its video and its size, then its audio and its subtitles.
struct MediaFileSection: View {
    let file: Components.Schemas.MediaFile
    /// Its subtitles with Bazarr's; nil when they weren't read (no Bazarr, or it didn't answer).
    let subtitles: SubtitlesOnDisk?
    let subtitlesSearch: SubtitlesSearch
    let searchSubtitles: (String) -> Void

    var body: some View {
        DetailHeading(title: String(localized: "File"))
        GroupedSection {
            if let quality = file.quality { ListRow(title: String(localized: "Quality"), value: quality) }
            if let codec = file.videoCodec { ListRow(title: String(localized: "Video"), value: codec) }
            ListRow(title: String(localized: "Size"), value: Format.bytes(file.sizeBytes))
        }
        DetailHeading(title: String(localized: "Audio & subtitles"))
        Card {
            AudioAndSubtitles(
                audio: file.audioLanguages, inside: file.subtitleLanguages, onDisk: subtitles,
                state: subtitlesSearch, search: searchSubtitles
            )
        }
    }
}
